import test from 'node:test';
import assert from 'node:assert/strict';

const ALLOWED_COMPANY_KEYS = new Set([
  'id', 'userId', 'name', 'officialEmail', 'contactPerson', 'contactPhone',
  'designation', 'website', 'industry', 'location', 'registrationNumber',
  'companySize', 'description', 'hiringRequirements', 'preferredSkills',
  'logoUrl', 'verificationDocumentUrl', 'verificationStatus',
  'rejectionReason', 'verificationNotes', 'reviewedBy', 'reviewedByUid',
  'reviewedAt', 'talentDiscoveryEnabled', 'submittedAt', 'createdAt', 'updatedAt',
]);

const REQUIRED_COMPANY_KEYS = [
  'id', 'userId', 'name', 'officialEmail',
  'verificationStatus', 'talentDiscoveryEnabled', 'createdAt', 'updatedAt',
];

const RESUBMIT_ALLOWED_KEYS = new Set([
  'name', 'officialEmail', 'contactPerson', 'contactPhone', 'designation',
  'website', 'industry', 'location', 'registrationNumber', 'companySize',
  'description', 'hiringRequirements', 'preferredSkills', 'logoUrl',
  'verificationDocumentUrl', 'verificationStatus', 'talentDiscoveryEnabled',
  'submittedAt', 'updatedAt',
]);

function matchesIsValidCompanyRule(data: Record<string, any>, companyId: string): boolean {
  for (const req of REQUIRED_COMPANY_KEYS) {
    if (!(req in data)) return false;
  }
  for (const key of Object.keys(data)) {
    if (!ALLOWED_COMPANY_KEYS.has(key)) return false;
  }
  if (typeof data.id !== 'string' || data.id !== companyId || data.id.length > 128) return false;
  if (typeof data.userId !== 'string' || data.userId.length < 1 || data.userId.length > 128) return false;
  if (typeof data.name !== 'string' || data.name.length < 1 || data.name.length > 200) return false;
  if (typeof data.officialEmail !== 'string' || data.officialEmail.length < 3 || data.officialEmail.length > 254) return false;
  if (!['pending', 'pending_verification', 'approved', 'rejected', 'suspended'].includes(data.verificationStatus)) return false;
  if (typeof data.talentDiscoveryEnabled !== 'boolean') return false;
  if (typeof data.createdAt !== 'string' || data.createdAt.length > 64) return false;
  if (typeof data.updatedAt !== 'string' || data.updatedAt.length > 64) return false;
  return true;
}

function canCompanyOwnerCreate(data: Record<string, any>, companyId: string, authUid: string): boolean {
  if (!matchesIsValidCompanyRule(data, companyId)) return false;
  if (companyId !== authUid || data.userId !== authUid) return false;
  if (!['pending', 'pending_verification'].includes(data.verificationStatus)) return false;
  if (data.talentDiscoveryEnabled !== false) return false;
  for (const forbidden of ['reviewedBy', 'reviewedByUid', 'reviewedAt', 'rejectionReason', 'verificationNotes']) {
    if (forbidden in data) return false;
  }
  return true;
}

test('Company registration payload passes isValidCompany and owner create rules', () => {
  const uid = 'company_uid_123';
  const now = new Date().toISOString();
  const payload = {
    id: uid,
    userId: uid,
    name: 'Acme Tech Pvt Ltd',
    officialEmail: 'talent@acmetech.io',
    contactPerson: 'Jane Doe',
    contactPhone: '+91 9876543210',
    designation: 'HR Lead',
    website: 'https://acmetech.io',
    industry: 'Software & Technology',
    location: 'Bengaluru, India',
    registrationNumber: 'U72900KA2021PTC123456',
    companySize: '11-50 employees',
    description: 'Building cloud software.',
    hiringRequirements: [],
    preferredSkills: [],
    verificationStatus: 'pending',
    talentDiscoveryEnabled: false,
    submittedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  assert.equal(matchesIsValidCompanyRule(payload, uid), true);
  assert.equal(canCompanyOwnerCreate(payload, uid, uid), true);
  // Cannot create under another company ID (prevents duplicate records)
  assert.equal(canCompanyOwnerCreate({ ...payload, id: 'other_id' }, 'other_id', uid), false);
  // Cannot self-approve
  assert.equal(
    canCompanyOwnerCreate({ ...payload, verificationStatus: 'approved', talentDiscoveryEnabled: true }, uid, uid),
    false
  );
});

test('Rejected company resubmission touches only owner-allowed update keys', () => {
  const resubmissionPatch = {
    name: 'Acme Tech Pvt Ltd',
    officialEmail: 'hr@acmetech.io',
    contactPerson: 'Jane Doe',
    contactPhone: '+91 9876543210',
    designation: 'HR Lead',
    website: 'https://acmetech.io',
    industry: 'Software & Technology',
    location: 'Bengaluru, India',
    registrationNumber: 'U72900KA2021PTC123456',
    companySize: '11-50 employees',
    description: 'Updated description',
    hiringRequirements: [],
    preferredSkills: [],
    verificationDocumentUrl: 'https://linkedin.com/company/acmetech',
    verificationStatus: 'pending',
    talentDiscoveryEnabled: false,
    submittedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  for (const key of Object.keys(resubmissionPatch)) {
    assert.equal(RESUBMIT_ALLOWED_KEYS.has(key), true, `Unexpected resubmission key: ${key}`);
  }
});

// Firestore rules parity helpers for /opportunities/{opportunityId}
function canCompanyCreateOpportunity(
  data: Record<string, any>,
  opportunityId: string,
  authUid: string,
  companyStatus: string
): boolean {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(opportunityId)) return false;
  if (data.companyId !== authUid) return false;
  if (companyStatus !== 'approved') return false;
  if (data.approvalStatus !== 'pending') return false;
  return Boolean(data.title && data.description);
}

function canCompanyUpdateOpportunity(
  existing: Record<string, any>,
  incoming: Record<string, any>,
  authUid: string,
  companyStatus: string
): boolean {
  if (existing.companyId !== authUid || incoming.companyId !== existing.companyId) return false;
  if (companyStatus !== 'approved') return false;
  if (incoming.approvalStatus !== existing.approvalStatus) return false;
  return true;
}

test('Verified company opportunity submission enforces pending status and blocks self-approval', () => {
  const companyUid = 'verified_company_uid';
  const oppId = 'opp_1733550000_abc12';
  const now = new Date().toISOString();
  const payload = {
    id: oppId,
    companyId: companyUid,
    companyName: 'Acme Tech Pvt Ltd',
    title: 'Frontend Engineering Intern',
    requiredSkills: ['React', 'TypeScript'],
    description: 'Work on customer dashboards and UI components.',
    locationType: 'Remote',
    deadline: '2027-01-15',
    approvalStatus: 'pending',
    createdAt: now,
    updatedAt: now,
  };

  assert.equal(canCompanyCreateOpportunity(payload, oppId, companyUid, 'approved'), true);
  assert.equal(canCompanyCreateOpportunity(payload, oppId, companyUid, 'pending'), false);
  assert.equal(
    canCompanyCreateOpportunity({ ...payload, approvalStatus: 'approved' }, oppId, companyUid, 'approved'),
    false
  );
  assert.equal(
    canCompanyUpdateOpportunity(payload, { ...payload, approvalStatus: 'approved' }, companyUid, 'approved'),
    false
  );
  assert.equal(
    canCompanyUpdateOpportunity(payload, { ...payload, title: 'Updated Intern Role' }, companyUid, 'approved'),
    true
  );
});

