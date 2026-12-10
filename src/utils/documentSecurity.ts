import {
  DocumentTemplate,
  DocumentTemplateType,
  IssuedDocumentRecord,
  IssuedDocumentType,
  PublicVerifiedDocument,
} from '../types';
import {
  buildDefaultTemplateForDomain,
  deriveCodePrefix,
  getSafeThemeColor,
} from './domainDocumentThemes';

export function buildPrivacySafeStudentIdentifier(uid: string): string {
  const clean = String(uid || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  const suffix = (clean.slice(0, 4) + clean.slice(-4)).slice(0, 6) || '000000';
  return `VI-INT-${new Date().getFullYear()}-${suffix}`;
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
  const rand = Math.floor(100000 + Math.random() * 900000);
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

export function toPublicVerifiedDocument(
  doc: IssuedDocumentRecord
): PublicVerifiedDocument {
  return {
    documentId: doc.documentId,
    documentType: doc.documentType,
    documentTypeLabel: getDocumentTypeLabel(doc.documentType),
    studentName: doc.studentName,
    studentIdentifier: doc.studentIdentifier,
    domainId: doc.domainId,
    domainName: doc.domainName,
    roleTitle: doc.roleTitle,
    issueDate: doc.issueDate,
    durationLabel: doc.durationLabel,
    grade: doc.grade,
    status: doc.status,
    revokedReason: doc.status === 'revoked' ? doc.revokedReason || 'Revoked by administrator' : undefined,
    templateVersion: doc.templateVersion,
    authenticityVerified: doc.status === 'valid',
    theme: doc.templateSnapshot?.theme,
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
