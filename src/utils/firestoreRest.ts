import type {
  DocumentTemplate,
  IssuedDocumentRecord,
  OfferCoupon,
  PaidProduct,
  PublicVerificationRecord,
  PurchaseRecord,
} from '../types.ts';
import { extractGoogleDriveFileId, sanitizeProductSlug } from './googleDriveUtils.ts';
import { normalizeProductVisibilityFlags } from './pricingUtils.ts';
import {
  normalizeIssuedDocumentType,
  normalizeLegacyDocumentToIssuedRecord,
} from './documentSecurity.ts';

export interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, any>;
  createTime?: string;
  updateTime?: string;
}

export function encodeFirestoreRestValue(value: any): any {
  if (value === null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Array.isArray(value)) {
    const encoded = value
      .map(encodeFirestoreRestValue)
      .filter((item) => item !== undefined);
    return { arrayValue: { values: encoded } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      const encoded = encodeFirestoreRestValue(v);
      if (encoded !== undefined) {
        fields[k] = encoded;
      }
    }
    return { mapValue: { fields } };
  }
  return undefined;
}

export function encodeFirestoreFields(obj: Record<string, any>): Record<string, any> {
  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined) continue;
    const encoded = encodeFirestoreRestValue(v);
    if (encoded !== undefined) {
      fields[k] = encoded;
    }
  }
  return fields;
}

export function decodeFirestoreRestValue(value: any): any {
  if (!value || typeof value !== 'object') return undefined;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('integerValue' in value) {
    const n = Number(value.integerValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ('doubleValue' in value) {
    const n = Number(value.doubleValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ('stringValue' in value) return String(value.stringValue);
  if ('timestampValue' in value) return String(value.timestampValue);
  if ('arrayValue' in value) {
    const values = Array.isArray(value.arrayValue?.values) ? value.arrayValue.values : [];
    return values.map(decodeFirestoreRestValue).filter((v: any) => v !== undefined);
  }
  if ('mapValue' in value) {
    const fields = value.mapValue?.fields || {};
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(fields)) {
      const decoded = decodeFirestoreRestValue(v);
      if (decoded !== undefined) out[k] = decoded;
    }
    return out;
  }
  return undefined;
}

export function decodeFirestoreDocument<T = Record<string, any>>(
  doc: FirestoreRestDocument
): (T & { id: string }) | null {
  if (!doc || !doc.fields || typeof doc.fields !== 'object') return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(doc.fields)) {
    const decoded = decodeFirestoreRestValue(v);
    if (decoded !== undefined) {
      out[k] = decoded;
    }
  }
  if (!out.id && doc.name) {
    const segments = doc.name.split('/');
    out.id = segments[segments.length - 1] || '';
  }
  if (!out.id) return null;
  if (!out.updatedAt && doc.updateTime) {
    out.updatedAt = doc.updateTime;
  }
  if (!out.createdAt && doc.createTime) {
    out.createdAt = doc.createTime;
  }
  return out as T & { id: string };
}

export function normalizeIssuedDocumentFromFirestoreDoc(
  doc: FirestoreRestDocument,
  templates: DocumentTemplate[] = []
): IssuedDocumentRecord | null {
  const raw = decodeFirestoreDocument<Record<string, any>>(doc);
  if (!raw) return null;
  return normalizeLegacyDocumentToIssuedRecord(raw, templates, raw.id);
}

export function normalizePublicVerificationFromFirestoreDoc(
  doc: FirestoreRestDocument
): PublicVerificationRecord | null {
  const raw = decodeFirestoreDocument<Record<string, any>>(doc);
  if (!raw) return null;
  const documentId = String(raw.documentId || raw.id || '').trim();
  if (!documentId || !raw.studentName) return null;
  const documentType = normalizeIssuedDocumentType(raw.documentType, documentId);
  const status: 'valid' | 'revoked' =
    String(raw.status || '').toLowerCase() === 'revoked' ? 'revoked' : 'valid';
  return {
    documentId,
    documentType,
    documentTypeLabel:
      String(raw.documentTypeLabel || '').trim() ||
      (documentType === 'offer_letter'
        ? 'Official Internship Offer Letter'
        : documentType === 'appreciation_certificate'
        ? 'Certificate of Appreciation'
        : 'Certificate of Internship Completion'),
    studentName: String(raw.studentName),
    studentIdentifier: String(raw.studentIdentifier || 'VI-INT-VERIFIED'),
    domainId: String(raw.domainId || 'web-dev'),
    domainName: String(raw.domainName || 'Virtual Internship'),
    roleTitle: String(raw.roleTitle || 'Virtual Intern'),
    issueDate: String(raw.issueDate || 'Issued'),
    ...(raw.startDate ? { startDate: String(raw.startDate) } : {}),
    ...(raw.endDate ? { endDate: String(raw.endDate) } : {}),
    ...(raw.completionDate ? { completionDate: String(raw.completionDate) } : {}),
    durationLabel: String(raw.durationLabel || '30 Days (1 Month)'),
    ...(raw.grade ? { grade: String(raw.grade) } : {}),
    issuingOrganization: String(raw.issuingOrganization || 'VirIntern'),
    status,
    ...(status === 'revoked'
      ? { revokedReason: String(raw.revokedReason || 'Revoked by administrator') }
      : {}),
    templateVersion: Number(raw.templateVersion || 1),
    authenticityVerified: status === 'valid',
    ...(raw.theme && typeof raw.theme === 'object' ? { theme: raw.theme } : {}),
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
  };
}

export function normalizePaidProductFromFirestoreDoc(
  doc: FirestoreRestDocument
): PaidProduct | null {
  const raw = decodeFirestoreDocument<Partial<PaidProduct>>(doc);
  if (!raw || !raw.id || !raw.name || !raw.category) return null;

  const orig = Number(raw.originalPrice ?? 0);
  const sell = Number(raw.sellingPrice ?? orig);
  const visibility = normalizeProductVisibilityFlags(raw);
  const rawDriveUrl = String(raw.googleDriveUrl || '').trim();
  const parsedDrive = rawDriveUrl ? extractGoogleDriveFileId(rawDriveUrl) : { fileId: null, isFolder: false };
  const resolvedDriveId =
    (raw.googleDriveFileId ? String(raw.googleDriveFileId).trim() : '') || parsedDrive.fileId || '';
  const slug = sanitizeProductSlug(raw.slug, raw.name) || sanitizeProductSlug(raw.id, raw.name) || raw.id;

  return {
    ...raw,
    ...visibility,
    id: String(raw.id),
    slug,
    name: String(raw.name),
    description: String(raw.description || ''),
    fullDetails: String(raw.fullDetails || raw.description || ''),
    category: String(raw.category),
    originalPrice: Number.isFinite(orig) ? Math.max(0, orig) : 0,
    sellingPrice: Number.isFinite(sell) ? Math.max(0, sell) : 0,
    discountPercentage: Number.isFinite(Number(raw.discountPercentage))
      ? Number(raw.discountPercentage)
      : orig > 0
      ? Math.min(100, Math.max(0, Math.round(((orig - sell) / orig) * 100)))
      : 0,
    features: Array.isArray(raw.features) ? raw.features.map(String) : [],
    accessDuration: String(raw.accessDuration || 'Lifetime'),
    currency: String(raw.currency || 'INR').toUpperCase(),
    isFeatured: Boolean(raw.isFeatured),
    displayOrder: Number.isFinite(Number(raw.displayOrder)) ? Number(raw.displayOrder) : 999,
    googleDriveUrl: rawDriveUrl || undefined,
    googleDriveFileId: resolvedDriveId || undefined,
    hasGoogleDriveDelivery: Boolean(raw.hasGoogleDriveDelivery || resolvedDriveId || rawDriveUrl),
    isDeleted: Boolean(raw.isDeleted),
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
  };
}

export function normalizeOfferFromFirestoreDoc(
  doc: FirestoreRestDocument
): OfferCoupon | null {
  const raw = decodeFirestoreDocument<Partial<OfferCoupon>>(doc);
  if (!raw || !raw.id || !raw.title) return null;
  return {
    ...raw,
    id: String(raw.id),
    title: String(raw.title),
    description: raw.description ? String(raw.description) : '',
    discountType: raw.discountType === 'fixed' ? 'fixed' : 'percentage',
    discountValue: Number(raw.discountValue || 0),
    couponCode: String(raw.couponCode || '').trim().toUpperCase(),
    minPurchaseAmount: Number(raw.minPurchaseAmount || 0),
    maxDiscountAmount: raw.maxDiscountAmount !== undefined ? Number(raw.maxDiscountAmount) : undefined,
    usageLimit: raw.usageLimit !== undefined ? Number(raw.usageLimit) : undefined,
    usedCount: Number(raw.usedCount || 0),
    validFrom: String(raw.validFrom || ''),
    validTo: String(raw.validTo || ''),
    applicableProductIds: Array.isArray(raw.applicableProductIds)
      ? raw.applicableProductIds.map(String)
      : [],
    isActive: raw.isActive !== false,
    isDeleted: Boolean(raw.isDeleted),
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
  };
}

export function normalizePurchaseFromFirestoreDoc(
  doc: FirestoreRestDocument
): PurchaseRecord | null {
  const raw = decodeFirestoreDocument<Partial<PurchaseRecord>>(doc);
  if (!raw || !raw.id || !raw.orderId || !raw.userId || !raw.productId) return null;
  return {
    ...raw,
    id: String(raw.id),
    orderId: String(raw.orderId),
    paymentGateway:
      raw.paymentGateway === 'cashfree' ||
      raw.paymentGateway === 'razorpay' ||
      raw.paymentGateway === 'admin_grant'
        ? raw.paymentGateway
        : 'none',
    ...(raw.razorpayOrderId ? { razorpayOrderId: String(raw.razorpayOrderId) } : {}),
    ...(raw.razorpayPaymentId ? { razorpayPaymentId: String(raw.razorpayPaymentId) } : {}),
    ...(raw.razorpaySignature ? { razorpaySignature: String(raw.razorpaySignature) } : {}),
    userId: String(raw.userId),
    userName: String(raw.userName || 'Student'),
    userEmail: String(raw.userEmail || '').toLowerCase(),
    productId: String(raw.productId),
    productName: String(raw.productName || 'VirIntern Product'),
    productCategory: String(raw.productCategory || 'Digital Resource'),
    accessDuration: String(raw.accessDuration || 'Lifetime'),
    originalPrice: Number(raw.originalPrice || 0),
    sellingPriceAtPurchase: Number(raw.sellingPriceAtPurchase || 0),
    offerDiscount: Number(raw.offerDiscount || 0),
    finalAmount: Number(raw.finalAmount || 0),
    currency: String(raw.currency || 'INR'),
    status:
      raw.status === 'successful' ||
      raw.status === 'failed' ||
      raw.status === 'refunded'
        ? raw.status
        : 'pending',
    accessStatus:
      raw.accessStatus === 'granted' || raw.accessStatus === 'revoked'
        ? raw.accessStatus
        : 'none',
    createdAt: String(raw.createdAt || new Date().toISOString()),
    updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
  };
}
