import type {
  DocumentTemplate,
  DocumentTemplateType,
  IssuedDocumentRecord,
  IssuedDocumentType,
  PublicVerificationRecord,
  PublicVerifiedDocument,
} from '../types.ts';
import {
  buildDefaultTemplateForDomain,
  deriveCodePrefix,
  getSafeThemeColor,
} from './domainDocumentThemes.ts';

export function normalizeVerificationId(raw: unknown): string {
  return String(raw ?? '').trim();
}

export function buildVerificationIdCandidates(raw: unknown): string[] {
  const clean = normalizeVerificationId(raw);
  if (!clean) return [];
  const compact = clean.replace(/\s+/g, '');
  const list = [clean, clean.toUpperCase(), compact, compact.toUpperCase()];
  return Array.from(new Set(list.filter(Boolean)));
}

export function buildPrivacySafeStudentIdentifier(uid: string): string {
  const clean = String(uid || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  const suffix = (clean.slice(0, 4) + clean.slice(-4)).slice(0, 6) || '000000';
  return `VI-INT-${new Date().getFullYear()}-${suffix}`;
}

function secureRandomInt(minInclusive: number, maxExclusive: number): number {
  const range = maxExclusive - minInclusive;
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Cryptographically secure random generator unavailable.');
  }
  const maxUnbiased = Math.floor(0xffffffff / range) * range;
  const buf = new Uint32Array(1);
  let value = 0;
  do {
    cryptoObj.getRandomValues(buf);
    value = buf[0];
  } while (value >= maxUnbiased);
  return minInclusive + (value % range);
}

export function generateUniqueDocumentId(
  type: IssuedDocumentType,
  codePrefix: string,
  year = new Date().getFullYear()
): string {
  const cleanPrefix = (codePrefix || 'VI')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 5) || 'VI';
  const rand = secureRandomInt(100000, 1000000);
  const tag =
    type === 'offer_letter'
      ? 'OFF'
      : type === 'appreciation_certificate'
      ? 'APP'
      : 'CERT';
  return `VI-${tag}-${year}-${cleanPrefix}-${rand}`;
}

/**
 * Resolves the exact matching template for a domainId.
 * Never returns a template from another domainId.
 */
export function resolveTemplateForDomain(
  templates: DocumentTemplate[],
  domainId: string,
  domainName: string,
  documentType: DocumentTemplateType,
  options?: { allowInactiveFallbackToDefault?: boolean }
): DocumentTemplate {
  const cleanDomainId = String(domainId || '').trim();
  const exact = templates.find(
    (t) => t.domainId === cleanDomainId && t.documentType === documentType
  );
  if (exact && exact.isActive) {
    return exact;
  }
  if (exact && !exact.isActive && options?.allowInactiveFallbackToDefault === false) {
    return exact;
  }
  return buildDefaultTemplateForDomain(
    { id: cleanDomainId || 'general', name: domainName || cleanDomainId || 'Internship Track' },
    documentType
  );
}

export function getDocumentTypeLabel(docType: IssuedDocumentType): string {
  if (docType === 'offer_letter') return 'Official Internship Offer Letter';
  if (docType === 'appreciation_certificate') return 'Certificate of Appreciation';
  return 'Certificate of Internship Completion';
}

export function normalizeIssuedDocumentType(
  rawType: unknown,
  fallbackId?: string
): IssuedDocumentType {
  const val = String(rawType || '').trim().toLowerCase();
  if (val === 'offer_letter' || val === 'offer' || val === 'offer letter') {
    return 'offer_letter';
  }
  if (val === 'appreciation_certificate' || val === 'appreciation') {
    return 'appreciation_certificate';
  }
  if (val === 'completion_certificate' || val === 'completion' || val === 'certificate') {
    return 'certificate';
  }
  const upperId = String(fallbackId || '').toUpperCase();
  if (upperId.includes('-OFF-')) return 'offer_letter';
  if (upperId.includes('-APP-')) return 'appreciation_certificate';
  return 'certificate';
}

export function toPublicVerifiedDocument(
  doc: IssuedDocumentRecord
): PublicVerifiedDocument {
  const docType = normalizeIssuedDocumentType(doc.documentType, doc.documentId);
  const status: 'valid' | 'revoked' = doc.status === 'revoked' ? 'revoked' : 'valid';
  return {
    documentId: String(doc.documentId || doc.id || '').trim(),
    documentType: docType,
    documentTypeLabel: getDocumentTypeLabel(docType),
    studentName: String(doc.studentName || 'Student Intern').trim(),
    studentIdentifier:
      String(doc.studentIdentifier || '').trim() ||
      buildPrivacySafeStudentIdentifier(doc.userId || doc.documentId),
    domainId: String(doc.domainId || 'web-dev').trim(),
    domainName: String(doc.domainName || 'Virtual Internship').trim(),
    roleTitle: String(doc.roleTitle || 'Virtual Intern').trim(),
    issueDate: String(doc.issueDate || '').trim() || 'Issued',
    ...(doc.startDate ? { startDate: String(doc.startDate) } : {}),
    ...(doc.endDate ? { endDate: String(doc.endDate) } : {}),
    ...(doc.completionDate ? { completionDate: String(doc.completionDate) } : {}),
    durationLabel: String(doc.durationLabel || '30 Days (1 Month)').trim(),
    ...(doc.grade ? { grade: String(doc.grade) } : {}),
    issuingOrganization: 'VirIntern',
    status,
    ...(status === 'revoked'
      ? { revokedReason: doc.revokedReason || 'Revoked by administrator' }
      : {}),
    templateVersion: Number(doc.templateVersion || 1),
    authenticityVerified: status === 'valid',
    ...(doc.templateSnapshot?.theme ? { theme: doc.templateSnapshot.theme } : {}),
  };
}

export function toPublicVerificationRecord(
  doc: IssuedDocumentRecord
): PublicVerificationRecord {
  const verified = toPublicVerifiedDocument(doc);
  const nowIso = new Date().toISOString();
  const safeTheme = verified.theme
    ? {
        primaryColor: getSafeThemeColor(verified.theme.primaryColor, '#0A66C2'),
        secondaryColor: getSafeThemeColor(verified.theme.secondaryColor, '#06B6D4'),
        surfaceTint: getSafeThemeColor(verified.theme.surfaceTint, '#EFF6FF'),
        patternStyle: verified.theme.patternStyle,
        emblemKey: verified.theme.emblemKey,
        codePrefix: String(verified.theme.codePrefix || 'VI').slice(0, 12),
        badgeText: String(verified.theme.badgeText || verified.domainName).slice(0, 48),
      }
    : undefined;

  return {
    documentId: verified.documentId.slice(0, 128),
    documentType: verified.documentType,
    documentTypeLabel: verified.documentTypeLabel.slice(0, 100),
    studentName: verified.studentName.slice(0, 150),
    studentIdentifier: verified.studentIdentifier.slice(0, 64),
    domainId: verified.domainId.slice(0, 128),
    domainName: verified.domainName.slice(0, 160),
    roleTitle: verified.roleTitle.slice(0, 160),
    issueDate: verified.issueDate.slice(0, 64),
    ...(verified.startDate ? { startDate: verified.startDate.slice(0, 64) } : {}),
    ...(verified.endDate ? { endDate: verified.endDate.slice(0, 64) } : {}),
    ...(verified.completionDate ? { completionDate: verified.completionDate.slice(0, 64) } : {}),
    durationLabel: verified.durationLabel.slice(0, 64),
    ...(verified.grade ? { grade: verified.grade.slice(0, 64) } : {}),
    issuingOrganization: 'VirIntern',
    status: verified.status,
    ...(verified.revokedReason ? { revokedReason: verified.revokedReason.slice(0, 500) } : {}),
    templateVersion: Number.isFinite(verified.templateVersion) ? Math.max(1, verified.templateVersion) : 1,
    authenticityVerified: verified.status === 'valid',
    ...(safeTheme ? { theme: safeTheme } : {}),
    createdAt: String(doc.createdAt || nowIso).slice(0, 64),
    updatedAt: String(doc.updatedAt || doc.createdAt || nowIso).slice(0, 64),
  };
}

export function normalizeLegacyDocumentToIssuedRecord(
  raw: Record<string, any> | null | undefined,
  templates: DocumentTemplate[] = [],
  fallbackDocId?: string
): IssuedDocumentRecord | null {
  if (!raw || typeof raw !== 'object') return null;

  const documentId = normalizeVerificationId(
    raw.documentId ||
      raw.certificateId ||
      raw.verificationId ||
      raw.verificationCode ||
      raw.id ||
      fallbackDocId
  );
  if (!documentId) return null;

  const documentType = normalizeIssuedDocumentType(raw.documentType || raw.type, documentId);
  const domainId = String(raw.domainId || raw.trackId || 'web-dev').trim() || 'web-dev';
  const domainName =
    String(raw.domainName || raw.internshipDomain || raw.trackName || 'Virtual Internship').trim() ||
    'Virtual Internship';

  const tplType: DocumentTemplateType =
    documentType === 'offer_letter' ? 'offer_letter' : 'certificate';
  const tpl = resolveTemplateForDomain(templates, domainId, domainName, tplType);

  const rawSnapshot =
    raw.templateSnapshot && typeof raw.templateSnapshot === 'object' ? raw.templateSnapshot : null;
  const snapshot = rawSnapshot
    ? {
        templateId: rawSnapshot.templateId || raw.templateId || tpl.id,
        templateVersion: Number(rawSnapshot.templateVersion || raw.templateVersion || tpl.version),
        roleTitle: rawSnapshot.roleTitle || raw.roleTitle || tpl.roleTitle,
        headline:
          rawSnapshot.headline ||
          (documentType === 'appreciation_certificate' ? 'Certificate of Appreciation' : tpl.headline),
        subheadline: rawSnapshot.subheadline ?? tpl.subheadline,
        introText: rawSnapshot.introText || tpl.introText,
        bodyText: rawSnapshot.bodyText || tpl.bodyText,
        termsOrCitation: rawSnapshot.termsOrCitation ?? tpl.termsOrCitation,
        termsList: Array.isArray(rawSnapshot.termsList) ? rawSnapshot.termsList : tpl.termsList,
        signatoryName: rawSnapshot.signatoryName || tpl.signatoryName,
        signatoryTitle: rawSnapshot.signatoryTitle || tpl.signatoryTitle,
        signatoryDepartment: rawSnapshot.signatoryDepartment || tpl.signatoryDepartment,
        theme: rawSnapshot.theme || tpl.theme,
      }
    : {
        templateId: raw.templateId || tpl.id,
        templateVersion: Number(raw.templateVersion || tpl.version),
        roleTitle: raw.roleTitle || raw.internshipTitle || tpl.roleTitle,
        headline:
          documentType === 'appreciation_certificate' ? 'Certificate of Appreciation' : tpl.headline,
        subheadline: tpl.subheadline,
        introText: tpl.introText,
        bodyText: tpl.bodyText,
        termsOrCitation:
          documentType === 'appreciation_certificate'
            ? 'Recognized for exemplary practical execution & milestone excellence'
            : tpl.termsOrCitation,
        termsList: [...tpl.termsList],
        signatoryName: raw.signedBy || tpl.signatoryName,
        signatoryTitle: tpl.signatoryTitle,
        signatoryDepartment: tpl.signatoryDepartment,
        theme: tpl.theme,
      };

  const status: 'valid' | 'revoked' =
    String(raw.status || '').toLowerCase() === 'revoked' ? 'revoked' : 'valid';
  const issueDate =
    String(raw.issueDate || raw.issuedDate || raw.issuedAt || raw.completionDate || '').trim() ||
    new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const nowIso = new Date().toISOString();

  return {
    id: documentId,
    documentId,
    documentType,
    userId: String(raw.userId || raw.uid || ''),
    studentName: String(raw.studentName || raw.recipientName || 'Student Intern').trim(),
    studentIdentifier:
      String(raw.studentIdentifier || '').trim() ||
      buildPrivacySafeStudentIdentifier(String(raw.userId || documentId)),
    ...(raw.internshipId ? { internshipId: String(raw.internshipId) } : {}),
    domainId,
    domainName,
    roleTitle: String(raw.roleTitle || raw.internshipTitle || snapshot.roleTitle || tpl.roleTitle),
    ...(raw.startDate ? { startDate: String(raw.startDate) } : {}),
    ...(raw.endDate || raw.completionDate
      ? { endDate: String(raw.endDate || raw.completionDate) }
      : {}),
    ...(raw.completionDate ? { completionDate: String(raw.completionDate) } : {}),
    durationLabel: String(raw.durationLabel || raw.duration || '30 Days (1 Month)'),
    issueDate,
    ...(raw.grade ? { grade: String(raw.grade) } : {}),
    templateId: String(raw.templateId || tpl.id),
    templateVersion: Number(raw.templateVersion || tpl.version || 1),
    templateSnapshot: snapshot,
    status,
    ...(raw.revokedReason ? { revokedReason: String(raw.revokedReason) } : {}),
    ...(raw.revokedAt ? { revokedAt: String(raw.revokedAt) } : {}),
    ...(raw.replacesDocumentId ? { replacesDocumentId: String(raw.replacesDocumentId) } : {}),
    verificationUrl: String(raw.verificationUrl || `/?verify=${encodeURIComponent(documentId)}`),
    createdAt: String(raw.createdAt || nowIso),
    updatedAt: String(raw.updatedAt || raw.createdAt || nowIso),
  };
}

export function validateDocumentTemplateInput(
  raw: Partial<DocumentTemplate>
): { ok: true; sanitized: Partial<DocumentTemplate> } | { ok: false; error: string } {
  const domainId = String(raw.domainId || '').trim();
  const domainName = String(raw.domainName || '').trim();
  const documentType = raw.documentType;

  if (!domainId || !/^[a-zA-Z0-9_-]{1,128}$/.test(domainId)) {
    return { ok: false, error: 'Valid domainId is required.' };
  }
  if (!domainName) {
    return { ok: false, error: 'domainName is required.' };
  }
  if (documentType !== 'offer_letter' && documentType !== 'certificate') {
    return { ok: false, error: 'documentType must be offer_letter or certificate.' };
  }

  const headline = String(raw.headline || '').trim().slice(0, 200);
  const roleTitle = String(raw.roleTitle || '').trim().slice(0, 160);
  const subheadline = String(raw.subheadline || '').trim().slice(0, 240);
  const introText = String(raw.introText || '').trim().slice(0, 1200);
  const bodyText = String(raw.bodyText || '').trim().slice(0, 3000);
  const termsOrCitation = String(raw.termsOrCitation || '').trim().slice(0, 600);
  const signatoryName = String(raw.signatoryName || '').trim().slice(0, 140);
  const signatoryTitle = String(raw.signatoryTitle || '').trim().slice(0, 160);
  const signatoryDepartment = String(raw.signatoryDepartment || '').trim().slice(0, 180);

  if (!headline || !roleTitle || !signatoryName || !signatoryTitle) {
    return {
      ok: false,
      error: 'Headline, Role Title, Signatory Name, and Signatory Title are required.',
    };
  }

  const termsList = Array.isArray(raw.termsList)
    ? raw.termsList.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 12)
    : [];

  const theme = raw.theme || ({} as any);
  const sanitizedTheme = {
    primaryColor: getSafeThemeColor(theme.primaryColor, '#0A66C2'),
    secondaryColor: getSafeThemeColor(theme.secondaryColor, '#06B6D4'),
    surfaceTint: getSafeThemeColor(theme.surfaceTint, '#EFF6FF'),
    patternStyle: theme.patternStyle || 'architecture_blueprint',
    emblemKey: theme.emblemKey || 'eng_gears',
    codePrefix:
      String(theme.codePrefix || deriveCodePrefix(domainId, domainName))
        .replace(/[^a-zA-Z0-9]/g, '')
        .toUpperCase()
        .slice(0, 6) || 'VIR',
    badgeText:
      String(theme.badgeText || domainName.toUpperCase()).trim().slice(0, 32) ||
      'INTERNSHIP',
  };

  return {
    ok: true,
    sanitized: {
      id: `${domainId}__${documentType}`,
      domainId,
      domainName: domainName.slice(0, 160),
      documentType,
      isActive: raw.isActive !== false,
      roleTitle,
      headline,
      subheadline,
      introText,
      bodyText,
      termsOrCitation,
      termsList,
      signatoryName,
      signatoryTitle,
      signatoryDepartment: signatoryDepartment || 'VirIntern Program Office',
      theme: sanitizedTheme,
    },
  };
}
