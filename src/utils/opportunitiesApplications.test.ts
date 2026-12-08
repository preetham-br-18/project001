import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicApplicationId,
  getSafeExternalHref,
  isOpportunityDeadlineExpired,
  normalizeAndValidateExternalUrl,
  normalizeResumeInput,
} from './urlValidation';

test('External URL validation permits safe https/http URLs and blocks unsafe schemes/hosts', () => {
  const okHttps = normalizeAndValidateExternalUrl('https://careers.acme.io/jobs/123');
  assert.equal(okHttps.valid, true);
  assert.equal(okHttps.normalizedUrl, 'https://careers.acme.io/jobs/123');

  const okHttp = normalizeAndValidateExternalUrl('http://jobs.example.com/apply');
  assert.equal(okHttp.valid, true);

  assert.equal(normalizeAndValidateExternalUrl('javascript:alert(1)').valid, false);
  assert.equal(normalizeAndValidateExternalUrl('data:text/html,<script>alert(1)</script>').valid, false);
  assert.equal(normalizeAndValidateExternalUrl('http://localhost:3000/apply').valid, false);
  assert.equal(normalizeAndValidateExternalUrl('http://127.0.0.1/internal').valid, false);
  assert.equal(normalizeAndValidateExternalUrl('not-a-url').valid, false);

  assert.equal(getSafeExternalHref('javascript:alert(1)'), undefined);
  assert.equal(getSafeExternalHref('https://company.com/apply'), 'https://company.com/apply');
});

test('Resume input validation accepts http(s) links and bounded PDF data URIs while rejecting unsafe URIs', () => {
  assert.equal(normalizeResumeInput('https://drive.google.com/file/d/abc/view').valid, true);
  assert.equal(normalizeResumeInput('javascript:evil()').valid, false);

  const validPdfData = 'data:application/pdf;base64,JVBERi0xLjQK';
  const pdfCheck = normalizeResumeInput(validPdfData);
  assert.equal(pdfCheck.valid, true);
  assert.equal(pdfCheck.isDataUri, true);

  const oversizedPdf = 'data:application/pdf;base64,' + 'A'.repeat(490000);
  assert.equal(normalizeResumeInput(oversizedPdf).valid, false);
});

test('Deterministic application ID prevents duplicate applications and deadline check handles dates', () => {
  const id1 = buildDeterministicApplicationId('opp_123', 'stu_abc');
  const id2 = buildDeterministicApplicationId('opp_123', 'stu_abc');
  assert.equal(id1, 'app_opp_123_stu_abc');
  assert.equal(id1, id2);

  assert.equal(isOpportunityDeadlineExpired('2020-01-01'), true);
  assert.equal(isOpportunityDeadlineExpired('2099-12-31'), false);
  assert.equal(isOpportunityDeadlineExpired(''), false);
});

// Firestore /applications/{applicationId} security rule parity helpers
const APPLICATION_STATUSES = new Set([
  'Applied',
  'Under Review',
  'Shortlisted',
  'Interview Scheduled',
  'Selected',
  'Rejected',
]);

const STUDENT_FORBIDDEN_ON_CREATE = [
  'companyNotes',
  'interviewDetails',
  'interviewScheduledAt',
  'reviewedBy',
  'reviewedByUid',
  'reviewedAt',
];

const COMPANY_UPDATE_ONLY_KEYS = new Set([
  'status',
  'companyNotes',
  'interviewDetails',
  'interviewScheduledAt',
  'reviewedBy',
  'reviewedByUid',
  'reviewedAt',
  'updatedAt',
]);

function canStudentCreateApplication(
  data: Record<string, any>,
  appId: string,
  authUid: string,
  oppDoc: { id: string; companyId: string; approvalStatus: string; isActive?: boolean } | null
): boolean {
  if (!oppDoc || oppDoc.approvalStatus !== 'approved' || oppDoc.isActive === false) return false;
  if (data.studentId !== authUid) return false;
  if (appId !== `app_${data.opportunityId}_${authUid}`) return false;
  if (data.opportunityId !== oppDoc.id || data.companyId !== oppDoc.companyId) return false;
  if (data.status !== 'Applied') return false;
  if (!data.coverMessage || typeof data.coverMessage !== 'string') return false;
  for (const key of STUDENT_FORBIDDEN_ON_CREATE) {
    if (key in data) return false;
  }
  return true;
}

function canCompanyUpdateApplication(
  existing: Record<string, any>,
  incoming: Record<string, any>,
  authUid: string,
  isApprovedCompany: boolean
): boolean {
  if (!isApprovedCompany || existing.companyId !== authUid) return false;
  if (incoming.companyId !== existing.companyId) return false;
  if (incoming.opportunityId !== existing.opportunityId) return false;
  if (incoming.studentId !== existing.studentId) return false;
  if (incoming.appliedAt !== existing.appliedAt) return false;
  if (!APPLICATION_STATUSES.has(incoming.status)) return false;

  for (const key of Object.keys(incoming)) {
    if (incoming[key] !== existing[key] && !COMPANY_UPDATE_ONLY_KEYS.has(key)) {
      return false;
    }
  }
  return true;
}

function canReadApplication(
  existing: Record<string, any>,
  authUid: string,
  isAdmin: boolean,
  isApprovedCompany: boolean
): boolean {
  if (isAdmin) return true;
  if (existing.studentId === authUid) return true;
  if (isApprovedCompany && existing.companyId === authUid) return true;
  return false;
}

test('Application Firestore security rules parity enforces ownership, deterministic IDs, and review boundaries', () => {
  const studentUid = 'student_01';
  const otherStudentUid = 'student_02';
  const companyUid = 'company_01';
  const otherCompanyUid = 'company_02';
  const opp = {
    id: 'opp_100',
    companyId: companyUid,
    approvalStatus: 'approved',
    isActive: true,
  };
  const now = new Date().toISOString();
  const validApp = {
    id: 'app_opp_100_student_01',
    opportunityId: 'opp_100',
    opportunityTitle: 'Backend Intern',
    companyId: companyUid,
    companyName: 'Acme Corp',
    studentId: studentUid,
    studentName: 'Aarav',
    studentEmail: 'aarav@example.com',
    coverMessage: 'Built REST APIs with TypeScript and Express.',
    status: 'Applied',
    appliedAt: now,
    updatedAt: now,
  };

  // Student create valid
  assert.equal(canStudentCreateApplication(validApp, validApp.id, studentUid, opp), true);
  // Cannot submit for pending/suspended opp
  assert.equal(
    canStudentCreateApplication(validApp, validApp.id, studentUid, { ...opp, approvalStatus: 'pending' }),
    false
  );
  assert.equal(
    canStudentCreateApplication(validApp, validApp.id, studentUid, { ...opp, approvalStatus: 'suspended', isActive: false }),
    false
  );
  // Cannot spoof another student or custom non-deterministic doc ID
  assert.equal(canStudentCreateApplication(validApp, validApp.id, otherStudentUid, opp), false);
  assert.equal(canStudentCreateApplication(validApp, 'custom_dup_id', studentUid, opp), false);
  // Cannot pre-set status to Shortlisted or inject review fields
  assert.equal(
    canStudentCreateApplication({ ...validApp, status: 'Shortlisted' }, validApp.id, studentUid, opp),
    false
  );
  assert.equal(
    canStudentCreateApplication({ ...validApp, companyNotes: 'Auto pass' }, validApp.id, studentUid, opp),
    false
  );

  // Read permissions
  assert.equal(canReadApplication(validApp, studentUid, false, false), true);
  assert.equal(canReadApplication(validApp, otherStudentUid, false, false), false);
  assert.equal(canReadApplication(validApp, companyUid, false, true), true);
  assert.equal(canReadApplication(validApp, companyUid, false, false), false);
  assert.equal(canReadApplication(validApp, otherCompanyUid, false, true), false);
  assert.equal(canReadApplication(validApp, 'admin_uid', true, false), true);

  // Company review update permissions
  const validCompanyUpdate = {
    ...validApp,
    status: 'Interview Scheduled',
    interviewScheduledAt: '2026-12-20T10:30',
    interviewDetails: 'Technical interview via Google Meet.',
    companyNotes: 'Strong project deliverables.',
    reviewedBy: 'HR Lead',
    reviewedByUid: companyUid,
    reviewedAt: now,
    updatedAt: now,
  };
  assert.equal(canCompanyUpdateApplication(validApp, validCompanyUpdate, companyUid, true), true);
  // Student cannot update own application status
  assert.equal(canCompanyUpdateApplication(validApp, validCompanyUpdate, studentUid, false), false);
  // Another approved company cannot update someone else's application
  assert.equal(canCompanyUpdateApplication(validApp, validCompanyUpdate, otherCompanyUid, true), false);
  // Company cannot alter immutable studentId or coverMessage
  assert.equal(
    canCompanyUpdateApplication(validApp, { ...validCompanyUpdate, coverMessage: 'Tampered' }, companyUid, true),
    false
  );
});
