import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultTemplateForDomain,
  getDomainThemePreset,
  seedDefaultDocumentTemplates,
} from './domainDocumentThemes';
import {
  buildPrivacySafeStudentIdentifier,
  buildVerificationIdCandidates,
  generateUniqueDocumentId,
  normalizeIssuedDocumentType,
  normalizeLegacyDocumentToIssuedRecord,
  normalizeVerificationId,
  resolveTemplateForDomain,
  toPublicVerificationRecord,
  toPublicVerifiedDocument,
  validateDocumentTemplateInput,
} from './documentSecurity';
import {
  decodeFirestoreDocument,
  encodeFirestoreFields,
  normalizeIssuedDocumentFromFirestoreDoc,
  normalizePublicVerificationFromFirestoreDoc,
} from './firestoreRest';
import { DocumentTemplate, IssuedDocumentRecord } from '../types';

const INITIAL_21_DOMAINS = [
  { id: 'ai-ml', name: 'Artificial Intelligence and Machine Learning' },
  { id: 'web-dev', name: 'Web Development' },
  { id: 'data-science', name: 'Data Science and Data Analytics' },
  { id: 'cybersecurity', name: 'Cybersecurity' },
  { id: 'app-dev', name: 'App Development' },
  { id: 'ui-ux', name: 'UI/UX Design' },
  { id: 'business-analytics', name: 'Business Analytics' },
  { id: 'cloud-computing', name: 'Cloud Computing' },
  { id: 'iot', name: 'Internet of Things (IoT)' },
  { id: 'digital-marketing', name: 'Digital Marketing' },
  { id: 'software-engineering', name: 'Software Engineering' },
  { id: 'python-dev', name: 'Python Programming' },
  { id: 'java-dev', name: 'Java Programming' },
  { id: 'database-management', name: 'Database Management' },
  { id: 'blockchain-dev', name: 'Blockchain Development' },
  { id: 'graphic-design', name: 'Graphic Design' },
  { id: 'content-creation', name: 'Content Creation' },
  { id: 'fintech', name: 'Finance and FinTech' },
  { id: 'hr-management', name: 'Human Resources and Management' },
  { id: 'entrepreneurship', name: 'Entrepreneurship and Business Development' },
  { id: 'ece-engineering', name: 'Electronics & Communication (ECE)' },
];

describe('Domain-Specific Offer Letter & Certificate Generation System', () => {
  it('seeds 42 distinct templates (21 offer letters + 21 certificates) with unique emblems, patterns, and domain matching', () => {
    const templates = seedDefaultDocumentTemplates(INITIAL_21_DOMAINS, '2026-12-01T00:00:00.000Z');
    assert.equal(templates.length, 42);

    const offerTemplates = templates.filter((t) => t.documentType === 'offer_letter');
    const certTemplates = templates.filter((t) => t.documentType === 'certificate');
    assert.equal(offerTemplates.length, 21);
    assert.equal(certTemplates.length, 21);

    // Every initial domain has a distinct emblemKey, patternStyle, and codePrefix
    const emblems = new Set(offerTemplates.map((t) => t.theme.emblemKey));
    const patterns = new Set(offerTemplates.map((t) => t.theme.patternStyle));
    const prefixes = new Set(offerTemplates.map((t) => t.theme.codePrefix));
    assert.equal(emblems.size, 21);
    assert.equal(patterns.size, 21);
    assert.equal(prefixes.size, 21);

    // Exact domainId resolution never mismatches across domains
    for (const dom of INITIAL_21_DOMAINS) {
      const resolvedOffer = resolveTemplateForDomain(templates, dom.id, dom.name, 'offer_letter');
      const resolvedCert = resolveTemplateForDomain(templates, dom.id, dom.name, 'certificate');
      assert.equal(resolvedOffer.domainId, dom.id);
      assert.equal(resolvedOffer.documentType, 'offer_letter');
      assert.equal(resolvedCert.domainId, dom.id);
      assert.equal(resolvedCert.documentType, 'certificate');
      assert.equal(resolvedOffer.theme.emblemKey, resolvedCert.theme.emblemKey);
    }
  });

  it('dynamically generates unique Offer Letter and Certificate templates for any newly added domain', () => {
    const dynamicDomain = { id: 'quantum-computing', name: 'Quantum Computing' };
    const preset = getDomainThemePreset(dynamicDomain.id, dynamicDomain.name);
    assert.equal(preset.domainId, 'quantum-computing');
    assert.equal(preset.codePrefix, 'QC');
    assert.match(preset.primaryColor, /^#[0-9a-fA-F]{6}$/);
    assert.match(preset.secondaryColor, /^#[0-9a-fA-F]{6}$/);

    const offer = buildDefaultTemplateForDomain(dynamicDomain, 'offer_letter');
    const cert = buildDefaultTemplateForDomain(dynamicDomain, 'certificate');
    assert.equal(offer.id, 'quantum-computing__offer_letter');
    assert.equal(cert.id, 'quantum-computing__certificate');
    assert.equal(offer.isActive, true);
    assert.equal(cert.isActive, true);
    assert.ok(offer.roleTitle.includes('Quantum Computing'));
    assert.ok(cert.termsOrCitation.includes('Quantum Computing'));

    // Resolving a brand new domain with empty store falls back strictly to that domain, never another
    const resolvedDynamic = resolveTemplateForDomain([], 'legal-tech', 'Legal Technology', 'offer_letter');
    assert.equal(resolvedDynamic.domainId, 'legal-tech');
    assert.equal(resolvedDynamic.domainName, 'Legal Technology');
  });

  it('validates and sanitizes admin template updates while rejecting invalid inputs', () => {
    const badId = validateDocumentTemplateInput({
      domainId: '../bad/id',
      domainName: 'Test',
      documentType: 'offer_letter',
      headline: 'H',
      roleTitle: 'R',
      signatoryName: 'S',
      signatoryTitle: 'T',
    });
    assert.equal(badId.ok, false);

    const missingFields = validateDocumentTemplateInput({
      domainId: 'ai-ml',
      domainName: 'AI & ML',
      documentType: 'certificate',
      headline: '',
      roleTitle: 'AI Intern',
    });
    assert.equal(missingFields.ok, false);

    const valid = validateDocumentTemplateInput({
      domainId: 'ai-ml',
      domainName: 'Artificial Intelligence and Machine Learning',
      documentType: 'offer_letter',
      headline: 'Updated AI Offer Appointment',
      roleTitle: 'AI Research Intern',
      signatoryName: 'Dr. Ananya Rao',
      signatoryTitle: 'Head of AI Programs',
      theme: {
        primaryColor: 'not-a-hex' as any,
        secondaryColor: '#22D3EE',
        surfaceTint: '#EEF2FF',
        patternStyle: 'neural_mesh',
        emblemKey: 'ai_brain',
        codePrefix: 'aiml!!99',
        badgeText: 'AI & ML TRACK',
      },
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.sanitized.theme?.primaryColor, '#0A66C2');
      assert.equal(valid.sanitized.theme?.secondaryColor, '#22D3EE');
      assert.equal(valid.sanitized.theme?.codePrefix, 'AIML99');
    }
  });

  it('preserves historical issued document snapshots across template version increments', () => {
    const v1Template: DocumentTemplate = {
      ...buildDefaultTemplateForDomain({ id: 'cybersecurity', name: 'Cybersecurity' }, 'certificate'),
      version: 1,
    };

    // Simulate issuing a document with deep-copied v1 snapshot
    const issuedV1: IssuedDocumentRecord = {
      documentId: 'VI-CERT-2026-CYB-482190',
      documentType: 'certificate',
      userId: 'uid_student_42',
      studentName: 'Aarav Kulkarni',
      studentIdentifier: buildPrivacySafeStudentIdentifier('uid_student_42'),
      domainId: 'cybersecurity',
      domainName: 'Cybersecurity',
      roleTitle: v1Template.roleTitle,
      issueDate: '2026-12-02',
      durationLabel: '1 Month Intensive Track',
      grade: 'A+',
      completionPercentage: 100,
      templateId: v1Template.id,
      templateVersion: v1Template.version,
      templateSnapshot: structuredClone(v1Template),
      status: 'valid',
      verificationUrl: 'https://virintern.example/?verify=VI-CERT-2026-CYB-482190',
      createdAt: '2026-12-02T10:00:00.000Z',
      updatedAt: '2026-12-02T10:00:00.000Z',
    };

    // Admin updates template to v2
    const v2Template: DocumentTemplate = {
      ...v1Template,
      version: 2,
      headline: 'Certificate of Elite Cyber Defense Mastery',
      theme: {
        ...v1Template.theme,
        primaryColor: '#1E293B',
      },
    };

    assert.equal(issuedV1.templateVersion, 1);
    assert.equal(issuedV1.templateSnapshot.headline, 'Certificate of Internship Completion');
    assert.equal(issuedV1.templateSnapshot.theme.primaryColor, '#0F172A');
    assert.notEqual(v2Template.headline, issuedV1.templateSnapshot.headline);
  });

  it('produces privacy-safe public QR verification payloads with zero PII and proper revocation state', () => {
    const tmpl = buildDefaultTemplateForDomain({ id: 'fintech', name: 'Finance and FinTech' }, 'offer_letter');
    const docRecord: IssuedDocumentRecord = {
      documentId: generateUniqueDocumentId('offer_letter', tmpl.theme.codePrefix, 2026),
      documentType: 'offer_letter',
      userId: 'secret_firebase_uid_9981',
      studentName: 'Meera Krishnan',
      studentIdentifier: buildPrivacySafeStudentIdentifier('secret_firebase_uid_9981'),
      domainId: 'fintech',
      domainName: 'Finance and FinTech',
      roleTitle: tmpl.roleTitle,
      issueDate: '2026-12-03',
      durationLabel: '1 Month Intensive Track',
      templateId: tmpl.id,
      templateVersion: 1,
      templateSnapshot: tmpl,
      status: 'valid',
      verificationUrl: 'https://virintern.example/?verify=VI-OFF-2026-FIN-123456',
      createdAt: '2026-12-03T12:00:00.000Z',
      updatedAt: '2026-12-03T12:00:00.000Z',
    };

    assert.match(docRecord.documentId, /^VI-OFF-2026-FIN-\d{6}$/);
    assert.match(docRecord.studentIdentifier, /^VI-INT-\d{4}-[A-Z0-9]+$/);

    const publicValid = toPublicVerifiedDocument(docRecord);
    assert.equal(publicValid.authenticityVerified, true);
    assert.equal(publicValid.status, 'valid');
    assert.equal(publicValid.studentName, 'Meera Krishnan');
    assert.equal((publicValid as any).userId, undefined);
    assert.equal((publicValid as any).email, undefined);
    assert.equal((publicValid as any).phone, undefined);

    const revokedRecord: IssuedDocumentRecord = {
      ...docRecord,
      status: 'revoked',
      revokedReason: 'Academic integrity review',
    };
    const publicRevoked = toPublicVerifiedDocument(revokedRecord);
    assert.equal(publicRevoked.authenticityVerified, false);
    assert.equal(publicRevoked.status, 'revoked');
    assert.equal(publicRevoked.revokedReason, 'Academic integrity review');
  });

  it('generates distinct formatted document IDs for offer letters, completion certificates, and appreciation certificates', () => {
    const offId = generateUniqueDocumentId('offer_letter', 'AIML', 2026);
    const certId = generateUniqueDocumentId('certificate', 'AIML', 2026);
    const appId = generateUniqueDocumentId('appreciation_certificate', 'AIML', 2026);

    assert.match(offId, /^VI-OFF-2026-AIML-\d{6}$/);
    assert.match(certId, /^VI-CERT-2026-AIML-\d{6}$/);
    assert.match(appId, /^VI-APP-2026-AIML-\d{6}$/);
  });

  it('normalizes and generates lookup candidates for trimmed, case-insensitive, and space-padded IDs', () => {
    assert.equal(normalizeVerificationId('  vi-cert-2026-web-123456  '), 'vi-cert-2026-web-123456');
    assert.equal(normalizeVerificationId('   '), '');
    assert.equal(normalizeVerificationId(null), '');
    assert.deepEqual(buildVerificationIdCandidates('   '), []);

    const candidates = buildVerificationIdCandidates('  vi-cert-2026-web-123456 ');
    assert.ok(candidates.includes('vi-cert-2026-web-123456'));
    assert.ok(candidates.includes('VI-CERT-2026-WEB-123456'));
  });

  it('adapts legacy certificate schema variants and produces strict zero-PII publicVerifications records', () => {
    const templates = seedDefaultDocumentTemplates(INITIAL_21_DOMAINS, '2026-12-01T00:00:00.000Z');
    const legacyRaw = {
      certificateId: 'CERT-WEB-2025-9901',
      verificationCode: 'CERT-WEB-2025-9901',
      userId: 'uid_legacy_student_1',
      userEmail: 'private.student@example.com',
      studentName: 'Rohan Mehta',
      domainId: 'web-dev',
      internshipDomain: 'Web Development',
      internshipTitle: 'Full Stack Web Intern',
      type: 'Appreciation',
      issuedDate: 'Jan 15, 2026',
      duration: '30 Days (1 Month)',
      status: 'valid',
    };

    const normalized = normalizeLegacyDocumentToIssuedRecord(legacyRaw, templates);
    assert.ok(normalized);
    assert.equal(normalized.documentId, 'CERT-WEB-2025-9901');
    assert.equal(normalized.documentType, 'appreciation_certificate');
    assert.equal(normalized.domainName, 'Web Development');
    assert.equal(normalized.issueDate, 'Jan 15, 2026');
    assert.equal(normalizeIssuedDocumentType('completion_certificate'), 'certificate');

    const publicDoc = toPublicVerificationRecord(normalized);
    assert.equal(publicDoc.documentId, 'CERT-WEB-2025-9901');
    assert.equal(publicDoc.issuingOrganization, 'VirIntern');
    assert.equal(publicDoc.authenticityVerified, true);
    assert.equal((publicDoc as any).userId, undefined);
    assert.equal((publicDoc as any).userEmail, undefined);
    assert.equal((publicDoc as any).email, undefined);
    assert.equal((publicDoc as any).revokedBy, undefined);
  });

  it('round-trips IssuedDocumentRecord and PublicVerificationRecord through Firestore REST encoding/decoding', () => {
    const tmpl = buildDefaultTemplateForDomain({ id: 'ai-ml', name: 'AI & ML' }, 'certificate');
    const docRecord: IssuedDocumentRecord = {
      id: 'VI-CERT-2026-AIML-777888',
      documentId: 'VI-CERT-2026-AIML-777888',
      documentType: 'certificate',
      userId: 'uid_roundtrip_1',
      studentName: 'Ananya Verma',
      studentIdentifier: 'VI-INT-2026-UID1',
      domainId: 'ai-ml',
      domainName: 'AI & ML',
      roleTitle: tmpl.roleTitle,
      issueDate: 'Dec 16, 2026',
      durationLabel: '30 Days (1 Month)',
      templateId: tmpl.id,
      templateVersion: 1,
      templateSnapshot: tmpl,
      status: 'revoked',
      revokedReason: 'Duplicate issuance corrected',
      verificationUrl: '/?verify=VI-CERT-2026-AIML-777888',
      createdAt: '2026-12-16T10:00:00.000Z',
      updatedAt: '2026-12-16T11:00:00.000Z',
    };

    const encodedIssued = {
      name: 'projects/virintern-a327c/databases/(default)/documents/issuedDocuments/VI-CERT-2026-AIML-777888',
      fields: encodeFirestoreFields(docRecord),
    };
    const decodedIssued = decodeFirestoreDocument(encodedIssued);
    assert.ok(decodedIssued);
    assert.equal(decodedIssued.documentId, 'VI-CERT-2026-AIML-777888');

    const normalizedIssued = normalizeIssuedDocumentFromFirestoreDoc(encodedIssued, [tmpl]);
    assert.ok(normalizedIssued);
    assert.equal(normalizedIssued.status, 'revoked');
    assert.equal(normalizedIssued.revokedReason, 'Duplicate issuance corrected');

    const publicRecord = toPublicVerificationRecord(normalizedIssued);
    const encodedPublic = {
      name: 'projects/virintern-a327c/databases/(default)/documents/publicVerifications/VI-CERT-2026-AIML-777888',
      fields: encodeFirestoreFields(publicRecord),
    };
    const normalizedPublic = normalizePublicVerificationFromFirestoreDoc(encodedPublic);
    assert.ok(normalizedPublic);
    assert.equal(normalizedPublic.documentId, 'VI-CERT-2026-AIML-777888');
    assert.equal(normalizedPublic.status, 'revoked');
    assert.equal(normalizedPublic.authenticityVerified, false);
    assert.equal(normalizedPublic.issuingOrganization, 'VirIntern');
    assert.equal((normalizedPublic as any).userId, undefined);
  });
});
