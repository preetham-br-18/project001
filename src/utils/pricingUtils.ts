import type {
  CouponValidationResult,
  MonetizationAnalytics,
  OfferCoupon,
  PaidProduct,
  PurchaseRecord,
} from '../types.ts';
import { parseGoogleDriveProductUrl } from './googleDriveUtils.ts';

export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val * 100) / 100);
}

/**
 * Parses numeric or formatted currency strings (e.g., "₹1,499", "$29.50", "INR 999")
 * into a finite number, or NaN if invalid.
 */
export function parsePriceNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  if (typeof val === 'string') {
    const cleaned = val
      .trim()
      .replace(/^(?:INR|USD|EUR|GBP|CAD|AUD)\s+/i, '')
      .replace(/[₹$€£,\s]/g, '');
    if (!cleaned) return NaN;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

/**
 * Normalizes a product ID to strictly satisfy Firestore `isValidId` (`^[a-zA-Z0-9_-]{1,128}$`).
 */
export function normalizeProductId(rawId?: string | null, fallbackSlug?: string | null): string {
  const sanitize = (input?: string | null) =>
    String(input || '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 128);
  return sanitize(rawId) || sanitize(fallbackSlug) || `prod-${Date.now()}`;
}

export function formatCurrency(amount: number, currency = 'INR'): string {
  const safe = roundMoney(amount);
  const code = (currency || 'INR').toUpperCase();
  if (code === 'INR') {
    return `₹${safe.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  }
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `${code} ${safe.toFixed(2)}`;
  }
}

export function computeDiscountPercentage(originalPrice: number, sellingPrice: number): number {
  if (!Number.isFinite(originalPrice) || originalPrice <= 0) return 0;
  if (!Number.isFinite(sellingPrice) || sellingPrice < 0) return 0;
  if (sellingPrice >= originalPrice) return 0;
  return Math.min(100, Math.max(0, Math.round(((originalPrice - sellingPrice) / originalPrice) * 100)));
}

export function computeSellingPriceFromPercent(originalPrice: number, discountPct: number): number {
  const safeOrig = Math.max(0, Number(originalPrice) || 0);
  const safePct = Math.min(100, Math.max(0, Number(discountPct) || 0));
  return roundMoney(safeOrig * (1 - safePct / 100));
}

export function computeSellingPriceFromFixedDiscount(originalPrice: number, fixedDiscount: number): number {
  const safeOrig = Math.max(0, Number(originalPrice) || 0);
  const safeDisc = Math.max(0, Math.min(safeOrig, Number(fixedDiscount) || 0));
  return roundMoney(safeOrig - safeDisc);
}

export function isDateRangeCurrentlyActive(
  startDate?: string,
  endDate?: string,
  nowMs = Date.now()
): { active: boolean; scheduled: boolean; expired: boolean } {
  const startMs = startDate ? Date.parse(startDate) : NaN;
  const endMs = endDate ? Date.parse(endDate) : NaN;

  if (!Number.isNaN(startMs) && nowMs < startMs) {
    return { active: false, scheduled: true, expired: false };
  }
  if (!Number.isNaN(endMs) && nowMs > endMs) {
    return { active: false, scheduled: false, expired: true };
  }
  return { active: true, scheduled: false, expired: false };
}

export interface CanonicalProductVisibilityFlags {
  status: 'draft' | 'published' | 'unpublished';
  published: boolean;
  isActive: boolean;
  active: boolean;
  isVisible: boolean;
  visibleToStudents: boolean;
}

export function resolveProductBooleanFlags(product?: Partial<PaidProduct> | null): {
  active: boolean;
  visibleToStudents: boolean;
  published: boolean;
  status: 'draft' | 'published' | 'unpublished';
} {
  if (!product) {
    return {
      active: false,
      visibleToStudents: false,
      published: false,
      status: 'draft',
    };
  }

  const hasIsActive = typeof product.isActive === 'boolean';
  const hasActive = typeof product.active === 'boolean';
  const hasIsVisible = typeof product.isVisible === 'boolean';
  const hasVisibleToStudents = typeof product.visibleToStudents === 'boolean';
  const hasExplicitStatus =
    product.status === 'draft' || product.status === 'published' || product.status === 'unpublished';
  const hasPublished = typeof product.published === 'boolean';

  // Prefer explicit boolean checkboxes when present; fall back to status/published for legacy docs.
  const active = hasIsActive
    ? Boolean(product.isActive)
    : hasActive
    ? Boolean(product.active)
    : hasPublished && product.published
    ? true
    : hasExplicitStatus
    ? product.status !== 'draft'
    : false;

  const visibleToStudents = hasIsVisible
    ? Boolean(product.isVisible)
    : hasVisibleToStudents
    ? Boolean(product.visibleToStudents)
    : hasPublished && product.published
    ? true
    : hasExplicitStatus
    ? product.status === 'published'
    : false;

  // Determine canonical publish status directly from boolean visibility when flags exist,
  // preserving explicit 'published' when neither boolean contradicts it.
  let status: 'draft' | 'published' | 'unpublished';
  if (hasIsActive || hasActive || hasIsVisible || hasVisibleToStudents) {
    if (active && visibleToStudents) {
      status = 'published';
    } else if (active) {
      status = 'unpublished';
    } else {
      status = 'draft';
    }
  } else if (hasPublished) {
    status = product.published ? 'published' : 'draft';
  } else if (hasExplicitStatus) {
    status = product.status as 'draft' | 'published' | 'unpublished';
  } else {
    status = 'draft';
  }

  const published = status === 'published' && active && visibleToStudents;

  return { active, visibleToStudents, published, status };
}

export function normalizeProductVisibilityFlags<T extends Partial<PaidProduct>>(product: T): T & CanonicalProductVisibilityFlags {
  const resolved = resolveProductBooleanFlags(product);
  return {
    ...product,
    status: resolved.status,
    published: resolved.published,
    isActive: resolved.active,
    active: resolved.active,
    isVisible: resolved.visibleToStudents,
    visibleToStudents: resolved.visibleToStudents,
  };
}

export function isProductAvailableForPurchase(product: PaidProduct, nowMs = Date.now()): boolean {
  if (!product || product.isDeleted) return false;
  const resolved = resolveProductBooleanFlags(product);
  if (product.published === false) return false;
  if (!resolved.active || !resolved.visibleToStudents || resolved.status !== 'published') return false;
  if (product.originalPrice < 0 || product.sellingPrice < 0) return false;
  if (product.sellingPrice > product.originalPrice) return false;

  // Note: if product has limitedTimeOffer or explicit offer dates, validate expiry window
  if (product.limitedTimeOffer || product.offerExpiryDate || product.offerStartDate) {
    const windowState = isDateRangeCurrentlyActive(product.offerStartDate, product.offerExpiryDate, nowMs);
    if (!windowState.active) return false;
  }
  return true;
}

export function getOfferStatus(offer: OfferCoupon, nowMs = Date.now()): 'active' | 'scheduled' | 'expired' | 'disabled' | 'exhausted' {
  if (!offer || offer.isDeleted || !offer.isActive) return 'disabled';
  if (offer.usageLimit && offer.usageLimit > 0 && offer.usedCount >= offer.usageLimit) {
    return 'exhausted';
  }
  const windowState = isDateRangeCurrentlyActive(offer.validFrom, offer.validTo, nowMs);
  if (windowState.scheduled) return 'scheduled';
  if (windowState.expired) return 'expired';
  return 'active';
}

export function deriveProductStatus(
  product: Partial<PaidProduct>
): 'draft' | 'published' | 'unpublished' {
  return resolveProductBooleanFlags(product).status;
}

export function applyProductStatusFlags(
  status: 'draft' | 'published' | 'unpublished'
): CanonicalProductVisibilityFlags {
  if (status === 'published') {
    return {
      status: 'published',
      published: true,
      isActive: true,
      active: true,
      isVisible: true,
      visibleToStudents: true,
    };
  }
  if (status === 'unpublished') {
    return {
      status: 'unpublished',
      published: false,
      isActive: true,
      active: true,
      isVisible: false,
      visibleToStudents: false,
    };
  }
  return {
    status: 'draft',
    published: false,
    isActive: false,
    active: false,
    isVisible: false,
    visibleToStudents: false,
  };
}

export interface ProductFieldValidationErrors {
  name?: string;
  category?: string;
  description?: string;
  thumbnailUrl?: string;
  sellingPrice?: string;
  originalPrice?: string;
  discountPercentage?: string;
  offerDates?: string;
  version?: string;
  googleDriveUrl?: string;
  digitalFileId?: string;
  contentBounds?: string;
}

export function validateProductCoverImageUrl(rawUrl?: string | null):
  | { ok: true; normalizedUrl: string }
  | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: true, normalizedUrl: '' };
  }
  if (trimmed.length > 2048) {
    return { ok: false, error: 'Product cover image URL must be 2,048 characters or fewer.' };
  }
  if (/^\/api\/store\/assets\/public\/[a-zA-Z0-9_-]{4,100}$/.test(trimmed)) {
    return { ok: true, normalizedUrl: trimmed };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid image URL starting with https:// or http://.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only https:// or http:// image URLs are allowed.' };
  }
  if (!parsed.hostname || parsed.hostname.length < 3) {
    return { ok: false, error: 'Enter a valid image host URL.' };
  }
  return { ok: true, normalizedUrl: trimmed };
}

export function validateProductDraftFields(product: Partial<PaidProduct>): ProductFieldValidationErrors {
  const errors: ProductFieldValidationErrors = {};
  const trimmedName = (product.name || '').trim();
  const trimmedCat = (product.category || '').trim();
  const trimmedDesc = (product.description || '').trim();
  const trimmedDetails = (product.fullDetails || '').trim();

  if (!trimmedName) {
    errors.name = 'Product name is required.';
  } else if (trimmedName.length > 200) {
    errors.name = 'Product name must be 200 characters or fewer.';
  }
  if (!trimmedCat) {
    errors.category = 'Product category is required.';
  } else if (trimmedCat.length > 100) {
    errors.category = 'Product category must be 100 characters or fewer.';
  }
  if (!trimmedDesc) {
    errors.description = 'Short description is required.';
  } else if (trimmedDesc.length > 1000) {
    errors.description = 'Short description must be 1,000 characters or fewer.';
  } else if (trimmedDetails.length > 10000) {
    errors.description = 'Full overview description must be 10,000 characters or fewer.';
  }

  if (product.thumbnailUrl !== undefined && String(product.thumbnailUrl).trim()) {
    const parsedCover = validateProductCoverImageUrl(product.thumbnailUrl);
    if (parsedCover.ok === false) {
      errors.thumbnailUrl = parsedCover.error;
    }
  }

  const sellRaw = product.sellingPrice;
  const sell = parsePriceNumber(sellRaw);
  if (sellRaw === undefined || sellRaw === null || !Number.isFinite(sell) || sell < 0) {
    errors.sellingPrice = 'Selling price must be a valid non-negative number.';
  }

  const hasOriginalPrice =
    product.originalPrice !== undefined &&
    product.originalPrice !== null &&
    String(product.originalPrice).trim() !== '';
  const orig = hasOriginalPrice ? parsePriceNumber(product.originalPrice) : sell;
  if (!Number.isFinite(orig) || orig < 0) {
    errors.originalPrice = 'Original price must be a valid non-negative number.';
  } else if (Number.isFinite(sell) && sell >= 0 && sell > orig) {
    errors.sellingPrice = 'Selling price cannot exceed original price.';
  }

  const pct = Number(product.discountPercentage ?? 0);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    errors.discountPercentage = 'Discount percentage must be between 0 and 100.';
  }

  if (product.version !== undefined && product.version.trim() && !/^[a-zA-Z0-9._-]{1,24}$/.test(product.version.trim())) {
    errors.version = 'Version must be 1–24 alphanumeric characters (e.g. 1.0 or 2.1.0).';
  }

  if (product.offerStartDate && product.offerExpiryDate) {
    const s = Date.parse(product.offerStartDate);
    const e = Date.parse(product.offerExpiryDate);
    if (!Number.isNaN(s) && !Number.isNaN(e) && e < s) {
      errors.offerDates = 'Offer expiry date must be after the offer start date.';
    }
  }

  // Validate Google Drive URL if provided (for Draft, Unpublished, or Published Store products)
  const rawDriveUrl = String(product.googleDriveUrl || '').trim();
  if (rawDriveUrl) {
    if (rawDriveUrl.length > 2048) {
      errors.googleDriveUrl = 'Google Drive Download URL must be 2,048 characters or fewer.';
    } else {
      const parsedDrive = parseGoogleDriveProductUrl(rawDriveUrl);
      if (parsedDrive.ok === false) {
        errors.googleDriveUrl = parsedDrive.error;
      }
    }
  }

  // Publish gating for VirIntern Store products: require Google Drive Download URL (or legacy digitalFileId)
  const status = deriveProductStatus(product);
  const scope = product.catalogScope || (isStoreProduct(product as PaidProduct) ? 'store' : 'career_kit');
  if (status === 'published' && scope === 'store') {
    const hasLegacyFile = Boolean(product.digitalFileId && product.digitalFileId.trim());
    if (!rawDriveUrl && !hasLegacyFile) {
      errors.googleDriveUrl = 'Google Drive Download URL is required before publishing a Store product.';
    }
  }

  if (product.badgeLabel && product.badgeLabel.trim().length > 64) {
    errors.contentBounds = 'Badge label must be 64 characters or fewer.';
  } else if (product.previewSampleText && product.previewSampleText.trim().length > 12000) {
    errors.contentBounds = 'Sample excerpt text must be 12,000 characters or fewer.';
  } else if (product.pageCount !== undefined && (!Number.isFinite(Number(product.pageCount)) || Number(product.pageCount) < 0 || Number(product.pageCount) > 50000)) {
    errors.contentBounds = 'Page count must be between 0 and 50,000.';
  } else if (Array.isArray(product.features) && product.features.filter((f) => f && f.trim()).length > 40) {
    errors.contentBounds = 'Products support up to 40 key benefit items.';
  } else if (Array.isArray(product.whatYouWillLearn) && product.whatYouWillLearn.filter((f) => f && f.trim()).length > 40) {
    errors.contentBounds = 'Products support up to 40 learning outcomes.';
  } else if (Array.isArray(product.chapters) && product.chapters.filter((f) => f && f.trim()).length > 80) {
    errors.contentBounds = 'Products support up to 80 chapter items.';
  } else if (Array.isArray(product.whoShouldBuy) && product.whoShouldBuy.filter((f) => f && f.trim()).length > 40) {
    errors.contentBounds = 'Products support up to 40 target audience items.';
  } else if (Array.isArray(product.faq) && product.faq.filter((f) => f?.question?.trim() && f?.answer?.trim()).length > 30) {
    errors.contentBounds = 'Products support up to 30 FAQ items.';
  }

  return errors;
}

export function validateProductDraft(product: Partial<PaidProduct>): string | null {
  const errors = validateProductDraftFields(product);
  const firstError =
    errors.name ||
    errors.category ||
    errors.description ||
    errors.thumbnailUrl ||
    errors.originalPrice ||
    errors.sellingPrice ||
    errors.discountPercentage ||
    errors.version ||
    errors.offerDates ||
    errors.googleDriveUrl ||
    errors.digitalFileId ||
    errors.contentBounds;
  return firstError || null;
}

export const ALLOWED_PAID_PRODUCT_FIRESTORE_KEYS = [
  'id', 'slug', 'name', 'subtitle', 'description', 'fullDetails', 'category',
  'catalogScope', 'productType', 'status', 'version', 'uploadStatus', 'storageProvider', 'digitalFileSha256',
  'googleDriveUrl', 'googleDriveFileId', 'hasGoogleDriveDelivery',
  'thumbnailUrl',
  'originalPrice', 'sellingPrice', 'discountPercentage', 'discountAmount',
  'features', 'whatYouWillLearn', 'chapters', 'whoShouldBuy', 'faq',
  'previewSampleText', 'previewFileUrl', 'previewFileName',
  'digitalFileId', 'digitalFileName', 'digitalFileSizeBytes', 'digitalFormat', 'pageCount',
  'ratingAverage', 'reviewCount',
  'accessDuration', 'currency', 'isActive', 'isVisible',
  'active', 'visibleToStudents', 'published',
  'isFeatured', 'isBestSeller', 'isNewArrival', 'isPopular', 'isRecommended',
  'badgeLabel', 'limitedTimeOffer', 'offerStartDate', 'offerExpiryDate',
  'displayOrder', 'isDeleted', 'createdAt', 'updatedAt',
] as const;

const ALLOWED_PRODUCT_TYPES = new Set([
  'ebook',
  'pdf',
  'notes',
  'template',
  'guide',
  'prep_kit',
  'bundle',
  'course_material',
  'other',
]);

const ALLOWED_CATALOG_SCOPES = new Set(['career_kit', 'store']);
const ALLOWED_PRODUCT_STATUSES = new Set(['draft', 'published', 'unpublished']);
// Restrict to the subset accepted by both legacy and updated firestore.rules
const COMPATIBLE_UPLOAD_STATUSES = new Set(['none', 'uploading', 'ready', 'failed']);

function toBoundedString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function toIsoDateString(val: unknown): string | undefined {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed ? trimmed.slice(0, 64) : undefined;
  }
  if (val && typeof val === 'object' && typeof (val as any).toDate === 'function') {
    try {
      const d = (val as any).toDate();
      if (d instanceof Date && !Number.isNaN(d.getTime())) {
        return d.toISOString().slice(0, 64);
      }
    } catch {}
  }
  return undefined;
}

function toStringList(val: unknown, maxItems: number): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  return val
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

function toOptionalFiniteNumber(val: unknown): number | undefined {
  if (val === undefined || val === null || typeof val === 'boolean') return undefined;
  if (typeof val === 'string' && !val.trim()) return undefined;
  const num = Number(val);
  return Number.isFinite(num) ? num : undefined;
}

/**
 * Produces a clean, normalized Firestore payload containing only keys permitted by
 * firestore.rules `isValidPaidProduct` with strictly validated types, enums, and bounds.
 */
export function sanitizePaidProductForFirestore(
  product: PaidProduct,
  docIdOverride?: string
): Record<string, any> {
  const source = product as unknown as Record<string, any>;
  const now = new Date().toISOString().slice(0, 64);
  const resolvedId = normalizeProductId(docIdOverride || source.id, source.slug);
  const rawSell = parsePriceNumber(source.sellingPrice);
  const rawOrig = parsePriceNumber(source.originalPrice);
  const safeOrig = roundMoney(Number.isFinite(rawOrig) && rawOrig >= 0 ? rawOrig : Number.isFinite(rawSell) && rawSell >= 0 ? rawSell : 0);
  const safeSell = roundMoney(Number.isFinite(rawSell) && rawSell >= 0 ? rawSell : 0);
  const clampedSell = safeSell <= safeOrig ? safeSell : safeOrig;

  const vis = source.isDeleted
    ? applyProductStatusFlags('draft')
    : normalizeProductVisibilityFlags(product);

  const rawDrive = typeof source.googleDriveUrl === 'string' ? source.googleDriveUrl.trim() : '';
  const parsedDrive = rawDrive ? parseGoogleDriveProductUrl(rawDrive) : null;
  const canonicalDriveUrl =
    parsedDrive && parsedDrive.ok && parsedDrive.normalizedUrl.length <= 2048
      ? parsedDrive.normalizedUrl
      : '';
  const canonicalDriveFileId =
    parsedDrive && parsedDrive.ok ? parsedDrive.fileId.slice(0, 128) : toBoundedString(source.googleDriveFileId, 128);

  const rawUploadStatus = typeof source.uploadStatus === 'string' ? source.uploadStatus.trim() : '';
  let normalizedUploadStatus: string | undefined;
  if (COMPATIBLE_UPLOAD_STATUSES.has(rawUploadStatus)) {
    normalizedUploadStatus = rawUploadStatus;
  } else if (rawUploadStatus === 'external_drive') {
    normalizedUploadStatus = canonicalDriveUrl ? 'ready' : 'none';
  } else if (rawUploadStatus === 'missing') {
    normalizedUploadStatus = 'none';
  }

  const fileSizeBytes = toOptionalFiniteNumber(source.digitalFileSizeBytes);
  const pageCount = toOptionalFiniteNumber(source.pageCount);
  const ratingAverage = toOptionalFiniteNumber(source.ratingAverage);
  const reviewCount = toOptionalFiniteNumber(source.reviewCount);
  const displayOrder = toOptionalFiniteNumber(source.displayOrder);

  const candidate: Record<string, any> = {
    id: resolvedId,
    slug: toBoundedString(source.slug, 128),
    name: toBoundedString(source.name, 200) || '',
    subtitle: toBoundedString(source.subtitle, 240),
    description: typeof source.description === 'string' ? source.description.trim().slice(0, 1000) : undefined,
    fullDetails: typeof source.fullDetails === 'string' ? source.fullDetails.trim().slice(0, 10000) : undefined,
    category: toBoundedString(source.category, 100) || '',
    catalogScope: ALLOWED_CATALOG_SCOPES.has(source.catalogScope) ? source.catalogScope : undefined,
    productType: ALLOWED_PRODUCT_TYPES.has(source.productType) ? source.productType : undefined,
    status: ALLOWED_PRODUCT_STATUSES.has(vis.status) ? vis.status : 'draft',
    version: toBoundedString(source.version, 24),
    uploadStatus: normalizedUploadStatus,
    storageProvider: toBoundedString(source.storageProvider, 64),
    digitalFileSha256: toBoundedString(source.digitalFileSha256, 128),
    googleDriveUrl: canonicalDriveUrl || undefined,
    googleDriveFileId: canonicalDriveUrl ? canonicalDriveFileId : undefined,
    hasGoogleDriveDelivery: Boolean(canonicalDriveUrl),
    thumbnailUrl: toBoundedString(source.thumbnailUrl, 2048) ?? '',
    originalPrice: safeOrig,
    sellingPrice: clampedSell,
    discountPercentage: computeDiscountPercentage(safeOrig, clampedSell),
    discountAmount: roundMoney(Math.max(0, safeOrig - clampedSell)),
    features: toStringList(source.features, 40) ?? [],
    whatYouWillLearn: toStringList(source.whatYouWillLearn, 40),
    chapters: toStringList(source.chapters, 80),
    whoShouldBuy: toStringList(source.whoShouldBuy, 40),
    faq: Array.isArray(source.faq)
      ? source.faq
          .filter((item: any) => item && typeof item === 'object' && !Array.isArray(item))
          .map((item: any) => ({
            question: typeof item.question === 'string' ? item.question.trim() : '',
            answer: typeof item.answer === 'string' ? item.answer.trim() : '',
          }))
          .filter((item) => item.question && item.answer)
          .slice(0, 30)
      : undefined,
    previewSampleText: toBoundedString(source.previewSampleText, 12000),
    previewFileUrl: toBoundedString(source.previewFileUrl, 2048),
    previewFileName: toBoundedString(source.previewFileName, 255),
    digitalFileId: toBoundedString(source.digitalFileId, 128),
    digitalFileName: toBoundedString(source.digitalFileName, 255),
    digitalFileSizeBytes: fileSizeBytes !== undefined ? Math.max(0, Math.round(fileSizeBytes)) : undefined,
    digitalFormat: toBoundedString(source.digitalFormat, 100),
    pageCount: pageCount !== undefined ? Math.max(0, Math.min(50000, Math.round(pageCount))) : undefined,
    ratingAverage: ratingAverage !== undefined ? Math.max(0, Math.min(5, ratingAverage)) : undefined,
    reviewCount: reviewCount !== undefined ? Math.max(0, Math.round(reviewCount)) : undefined,
    accessDuration: toBoundedString(source.accessDuration, 100) || 'Lifetime',
    currency: (toBoundedString(source.currency, 12) || 'INR').toUpperCase().slice(0, 12),
    isActive: Boolean(vis.isActive),
    isVisible: Boolean(vis.isVisible),
    active: Boolean(vis.active),
    visibleToStudents: Boolean(vis.visibleToStudents),
    published: Boolean(vis.published),
    isFeatured: Boolean(source.isFeatured),
    isBestSeller: Boolean(source.isBestSeller),
    isNewArrival: Boolean(source.isNewArrival),
    isPopular: Boolean(source.isPopular),
    isRecommended: Boolean(source.isRecommended),
    badgeLabel: toBoundedString(source.badgeLabel, 64),
    limitedTimeOffer: Boolean(source.limitedTimeOffer),
    offerStartDate: toBoundedString(source.offerStartDate, 64),
    offerExpiryDate: toBoundedString(source.offerExpiryDate, 64),
    displayOrder: displayOrder !== undefined ? Math.max(0, Math.round(displayOrder)) : 0,
    isDeleted: Boolean(source.isDeleted),
    createdAt: toIsoDateString(source.createdAt) || now,
    updatedAt: toIsoDateString(source.updatedAt) || now,
  };

  const payload: Record<string, any> = {};
  for (const key of ALLOWED_PAID_PRODUCT_FIRESTORE_KEYS) {
    const val = candidate[key];
    if (val === undefined || val === null) continue;
    if (typeof val === 'number' && !Number.isFinite(val)) continue;
    payload[key] = val;
  }
  return payload;
}

export interface PaidProductRuleCheckResult {
  field: string;
  rule: string;
  passed: boolean;
  reason?: string;
}

export interface PaidProductRulesDiagnostic {
  valid: boolean;
  productId: string;
  firstFailure: PaidProductRuleCheckResult | null;
  summary: {
    passed: number;
    failed: number;
    total: number;
  };
  checks: PaidProductRuleCheckResult[];
  note: string;
}

const REQUIRED_PAID_PRODUCT_KEYS = [
  'id',
  'name',
  'category',
  'originalPrice',
  'sellingPrice',
  'isActive',
  'isVisible',
] as const;

const REDACTED_URL_FIELDS = new Set(['googleDriveUrl', 'previewFileUrl']);
const REDACTED_ID_FIELDS = new Set(['googleDriveFileId', 'digitalFileId', 'digitalFileSha256']);

function redactSensitiveValue(key: string, val: unknown): unknown {
  if (val === undefined || val === null) return val;
  if (REDACTED_URL_FIELDS.has(key) && typeof val === 'string') {
    if (!val) return '';
    try {
      const parsed = new URL(val);
      return `[REDACTED_URL host=${parsed.hostname} length=${val.length}]`;
    } catch {
      return `[REDACTED_URL length=${val.length}]`;
    }
  }
  if (REDACTED_ID_FIELDS.has(key) && typeof val === 'string') {
    if (!val) return '';
    return `[REDACTED_ID len=${val.length} prefix=${val.slice(0, 4)}***]`;
  }
  if (key === 'thumbnailUrl' && typeof val === 'string' && val.startsWith('data:')) {
    return `[REDACTED_DATA_URI length=${val.length}]`;
  }
  if (key === 'previewSampleText' && typeof val === 'string' && val.length > 120) {
    return `${val.slice(0, 60)}… [truncated len=${val.length}]`;
  }
  return val;
}

export function redactPaidProductPayloadForLog(payload: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of Object.keys(payload)) {
    out[key] = redactSensitiveValue(key, payload[key]);
  }
  return out;
}

/**
 * Client-side diagnostic mirroring firestore.rules `isValidId(productId)` and
 * `isValidPaidProduct(data, productId)`. For diagnostics only — never replaces
 * server-side Firestore security rule enforcement.
 */
export function diagnosePaidProductForFirestoreRules(
  data: Record<string, any>,
  productId: string
): PaidProductRulesDiagnostic {
  const checks: PaidProductRuleCheckResult[] = [];
  const push = (field: string, rule: string, passed: boolean, reason?: string) => {
    checks.push(passed ? { field, rule, passed: true } : { field, rule, passed: false, reason });
  };

  const keys = Object.keys(data || {});
  const allowedSet = new Set<string>(ALLOWED_PAID_PRODUCT_FIRESTORE_KEYS);

  // 1. Required keys
  const missingKeys = REQUIRED_PAID_PRODUCT_KEYS.filter((k) => !(k in data));
  push(
    'requiredKeys',
    'data.keys().hasAll([id, name, category, originalPrice, sellingPrice, isActive, isVisible])',
    missingKeys.length === 0,
    missingKeys.length > 0 ? `Missing required field(s): ${missingKeys.join(', ')}` : undefined
  );

  // 2. Allowed keys
  const extraKeys = keys.filter((k) => !allowedSet.has(k));
  push(
    'allowedKeys',
    'data.keys().hasOnly(57 whitelisted keys)',
    extraKeys.length === 0,
    extraKeys.length > 0 ? `Disallowed extra field(s): ${extraKeys.join(', ')}` : undefined
  );

  // 3. Document ID & product.id parity
  const idRegexOk =
    typeof productId === 'string' &&
    productId.length >= 1 &&
    productId.length <= 128 &&
    /^[a-zA-Z0-9_-]+$/.test(productId);
  push(
    'productId',
    'isValidId(productId): string, 1..128 chars, ^[a-zA-Z0-9_-]+$',
    idRegexOk,
    !idRegexOk ? `Document ID "${String(productId)}" fails ^[a-zA-Z0-9_-]{1,128}$` : undefined
  );

  const idMatchOk =
    typeof data.id === 'string' && data.id === productId && data.id.length <= 128;
  push(
    'id',
    'data.id is string && data.id == productId && data.id.size() <= 128',
    idMatchOk,
    !idMatchOk
      ? `Payload id "${String(data.id)}" (${typeof data.id}) does not match doc ID "${String(productId)}"`
      : undefined
  );

  // 4. Required name & category lengths
  const nameOk = typeof data.name === 'string' && data.name.length >= 1 && data.name.length <= 200;
  push(
    'name',
    'string, 1..200 chars',
    nameOk,
    !nameOk ? `name must be a non-empty string up to 200 chars (got ${typeof data.name}, len=${String(data.name ?? '').length})` : undefined
  );

  const categoryOk =
    typeof data.category === 'string' && data.category.length >= 1 && data.category.length <= 100;
  push(
    'category',
    'string, 1..100 chars',
    categoryOk,
    !categoryOk
      ? `category must be a non-empty string up to 100 chars (got ${typeof data.category}, len=${String(data.category ?? '').length})`
      : undefined
  );

  // 5. Enums: catalogScope, productType, status, uploadStatus
  if ('catalogScope' in data) {
    const ok = typeof data.catalogScope === 'string' && ALLOWED_CATALOG_SCOPES.has(data.catalogScope);
    push(
      'catalogScope',
      "in ['career_kit', 'store']",
      ok,
      !ok ? `Invalid catalogScope "${String(data.catalogScope)}"` : undefined
    );
  }
  if ('productType' in data) {
    const ok = typeof data.productType === 'string' && ALLOWED_PRODUCT_TYPES.has(data.productType);
    push(
      'productType',
      "in ['ebook','pdf','notes','template','guide','prep_kit','bundle','course_material','other']",
      ok,
      !ok ? `Invalid productType "${String(data.productType)}"` : undefined
    );
  }
  if ('status' in data) {
    const ok = typeof data.status === 'string' && ALLOWED_PRODUCT_STATUSES.has(data.status);
    push(
      'status',
      "in ['draft', 'published', 'unpublished']",
      ok,
      !ok ? `Invalid status "${String(data.status)}"` : undefined
    );
  }
  if ('uploadStatus' in data) {
    const ok = typeof data.uploadStatus === 'string' && COMPATIBLE_UPLOAD_STATUSES.has(data.uploadStatus);
    const updatedOnly = data.uploadStatus === 'missing' || data.uploadStatus === 'external_drive';
    push(
      'uploadStatus',
      "in ['none','uploading','ready','failed'] (legacy+updated rules compatible)",
      ok,
      !ok
        ? updatedOnly
          ? `uploadStatus "${String(data.uploadStatus)}" fails older deployed rules; normalize to 'ready' or 'none'`
          : `Invalid uploadStatus "${String(data.uploadStatus)}"`
        : undefined
    );
  }

  // 6. Google Drive URL format
  if ('googleDriveUrl' in data) {
    const ok =
      typeof data.googleDriveUrl === 'string' &&
      data.googleDriveUrl.length <= 2048 &&
      (data.googleDriveUrl === '' || /^https:\/\/(drive|docs)\.google\.com\/.*/.test(data.googleDriveUrl));
    push(
      'googleDriveUrl',
      "string <= 2048, empty or matches ^https://(drive|docs)\\.google\\.com/.*",
      ok,
      !ok
        ? `googleDriveUrl must be empty or start with https://drive.google.com/ or https://docs.google.com/ (len=${String(data.googleDriveUrl ?? '').length})`
        : undefined
    );
  }

  // 7. Prices
  const origOk =
    typeof data.originalPrice === 'number' && Number.isFinite(data.originalPrice) && data.originalPrice >= 0;
  push(
    'originalPrice',
    'finite number >= 0',
    origOk,
    !origOk ? `originalPrice must be a finite number >= 0 (got ${typeof data.originalPrice}: ${String(data.originalPrice)})` : undefined
  );

  const sellTypeOk =
    typeof data.sellingPrice === 'number' && Number.isFinite(data.sellingPrice) && data.sellingPrice >= 0;
  push(
    'sellingPrice',
    'finite number >= 0',
    sellTypeOk,
    !sellTypeOk ? `sellingPrice must be a finite number >= 0 (got ${typeof data.sellingPrice}: ${String(data.sellingPrice)})` : undefined
  );

  const priceOrderOk = origOk && sellTypeOk && data.sellingPrice <= data.originalPrice;
  push(
    'sellingPrice<=originalPrice',
    'sellingPrice <= originalPrice',
    priceOrderOk,
    !priceOrderOk
      ? `sellingPrice (${String(data.sellingPrice)}) must be <= originalPrice (${String(data.originalPrice)})`
      : undefined
  );

  // 8. Required & optional booleans
  push(
    'isActive',
    'required bool',
    typeof data.isActive === 'boolean',
    typeof data.isActive !== 'boolean' ? `isActive must be boolean (got ${typeof data.isActive})` : undefined
  );
  push(
    'isVisible',
    'required bool',
    typeof data.isVisible === 'boolean',
    typeof data.isVisible !== 'boolean' ? `isVisible must be boolean (got ${typeof data.isVisible})` : undefined
  );

  const optionalBoolKeys = [
    'hasGoogleDriveDelivery',
    'active',
    'visibleToStudents',
    'published',
    'isFeatured',
    'isBestSeller',
    'isNewArrival',
    'isPopular',
    'isRecommended',
    'limitedTimeOffer',
    'isDeleted',
  ];
  for (const key of optionalBoolKeys) {
    if (key in data) {
      const ok = typeof data[key] === 'boolean';
      push(key, 'bool', ok, !ok ? `${key} must be boolean (got ${typeof data[key]})` : undefined);
    }
  }

  // 9. Optional bounded strings
  const optionalStringMax: Record<string, number> = {
    slug: 128,
    subtitle: 240,
    version: 24,
    storageProvider: 64,
    digitalFileSha256: 128,
    googleDriveFileId: 128,
    description: 1000,
    fullDetails: 10000,
    thumbnailUrl: 2048,
    accessDuration: 100,
    currency: 12,
    previewSampleText: 12000,
    previewFileUrl: 2048,
    previewFileName: 255,
    digitalFileId: 128,
    digitalFileName: 255,
    digitalFormat: 100,
    badgeLabel: 64,
    offerStartDate: 64,
    offerExpiryDate: 64,
    createdAt: 64,
    updatedAt: 64,
  };
  for (const [key, maxLen] of Object.entries(optionalStringMax)) {
    if (key in data) {
      const val = data[key];
      const ok = typeof val === 'string' && val.length <= maxLen;
      push(
        key,
        `string <= ${maxLen} chars`,
        ok,
        !ok ? `${key} must be string <= ${maxLen} chars (got ${typeof val}, len=${String(val ?? '').length})` : undefined
      );
    }
  }

  // 10. Optional numeric ranges
  const optionalNumericRanges: Array<[string, number, number | null]> = [
    ['discountPercentage', 0, 100],
    ['discountAmount', 0, null],
    ['displayOrder', 0, null],
    ['digitalFileSizeBytes', 0, null],
    ['pageCount', 0, 50000],
    ['ratingAverage', 0, 5],
    ['reviewCount', 0, null],
  ];
  for (const [key, minVal, maxVal] of optionalNumericRanges) {
    if (key in data) {
      const val = data[key];
      const finite = typeof val === 'number' && Number.isFinite(val);
      const inRange = finite && val >= minVal && (maxVal === null || val <= maxVal);
      const rangeLabel = maxVal === null ? `>= ${minVal}` : `${minVal}..${maxVal}`;
      push(
        key,
        `finite number ${rangeLabel}`,
        inRange,
        !inRange ? `${key} must be finite number ${rangeLabel} (got ${typeof val}: ${String(val)})` : undefined
      );
    }
  }

  // 11. String arrays
  const stringArrayBounds: Array<[string, number]> = [
    ['features', 40],
    ['whatYouWillLearn', 40],
    ['chapters', 80],
    ['whoShouldBuy', 40],
  ];
  for (const [key, maxItems] of stringArrayBounds) {
    if (key in data) {
      const val = data[key];
      const isArr = Array.isArray(val);
      const sizeOk = isArr && val.length <= maxItems;
      const nonStringIdx = isArr ? val.findIndex((item) => typeof item !== 'string') : -1;
      const ok = isArr && sizeOk && nonStringIdx === -1;
      push(
        key,
        `list<string> <= ${maxItems} items`,
        ok,
        !isArr
          ? `${key} must be an array (got ${typeof val})`
          : !sizeOk
          ? `${key} has ${val.length} items (max ${maxItems})`
          : nonStringIdx >= 0
          ? `${key}[${nonStringIdx}] is ${typeof val[nonStringIdx]} instead of string`
          : undefined
      );
    }
  }

  // 12. FAQ array
  if ('faq' in data) {
    const val = data.faq;
    const isArr = Array.isArray(val);
    const sizeOk = isArr && val.length <= 30;
    const badIdx = isArr
      ? val.findIndex(
          (item) =>
            !item ||
            typeof item !== 'object' ||
            Array.isArray(item) ||
            typeof (item as any).question !== 'string' ||
            typeof (item as any).answer !== 'string'
        )
      : -1;
    const ok = isArr && sizeOk && badIdx === -1;
    push(
      'faq',
      'list<{question: string, answer: string}> <= 30 items',
      ok,
      !isArr
        ? `faq must be an array (got ${typeof val})`
        : !sizeOk
        ? `faq has ${val.length} items (max 30)`
        : badIdx >= 0
        ? `faq[${badIdx}] must be a plain object with string question and answer`
        : undefined
    );
  }

  // Null/undefined check across all present keys
  const nullKeys = keys.filter((k) => data[k] === undefined || data[k] === null);
  push(
    'nonNullValues',
    'no undefined or null values',
    nullKeys.length === 0,
    nullKeys.length > 0 ? `Keys with null/undefined values: ${nullKeys.join(', ')}` : undefined
  );

  const firstFailure = checks.find((c) => !c.passed) || null;
  const passedCount = checks.filter((c) => c.passed).length;

  return {
    valid: firstFailure === null,
    productId,
    firstFailure,
    summary: {
      passed: passedCount,
      failed: checks.length - passedCount,
      total: checks.length,
    },
    checks,
    note: 'Client-side diagnostic only; actual authorization and schema enforcement are performed by Firestore security rules.',
  };
}

export function validateOfferDraft(offer: Partial<OfferCoupon>): string | null {
  if (!offer.title || !offer.title.trim()) return 'Offer title is required.';
  const code = (offer.couponCode || '').trim().toUpperCase();
  if (code && !/^[A-Z0-9_-]{3,32}$/.test(code)) {
    return 'Coupon code must be 3-32 alphanumeric characters (A-Z, 0-9, _ or -).';
  }
  const val = Number(offer.discountValue);
  if (!Number.isFinite(val) || val <= 0) return 'Discount value must be greater than 0.';
  if (offer.discountType === 'percentage' && val > 100) {
    return 'Percentage discount cannot exceed 100%.';
  }
  const minPurchase = Number(offer.minPurchaseAmount ?? 0);
  if (!Number.isFinite(minPurchase) || minPurchase < 0) return 'Minimum purchase amount cannot be negative.';
  if (offer.maxDiscountAmount !== undefined && offer.maxDiscountAmount !== null && offer.maxDiscountAmount < 0) {
    return 'Maximum discount amount cannot be negative.';
  }
  if (offer.usageLimit !== undefined && offer.usageLimit !== null && offer.usageLimit < 0) {
    return 'Usage limit cannot be negative.';
  }
  if (!offer.validFrom || !offer.validTo) return 'Offer start and expiry dates are required.';
  const start = Date.parse(offer.validFrom);
  const end = Date.parse(offer.validTo);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) {
    return 'Offer validTo date must be after validFrom date.';
  }
  return null;
}

export function applyOfferToProduct(
  product: PaidProduct,
  offers: OfferCoupon[],
  enteredCode?: string,
  nowMs = Date.now()
): CouponValidationResult {
  const basePrice = roundMoney(product.sellingPrice);
  const cleanCode = (enteredCode || '').trim().toUpperCase();

  if (!isProductAvailableForPurchase(product, nowMs)) {
    return {
      valid: false,
      reason: 'This product is currently unavailable or its offer window has expired.',
      discountAmount: 0,
      finalAmount: basePrice,
    };
  }

  if (!cleanCode) {
    return {
      valid: true,
      discountAmount: 0,
      finalAmount: basePrice,
    };
  }

  const matched = offers.find(
    (o) => !o.isDeleted && (o.couponCode || '').trim().toUpperCase() === cleanCode
  );

  if (!matched) {
    return {
      valid: false,
      reason: `Coupon code "${cleanCode}" was not found.`,
      discountAmount: 0,
      finalAmount: basePrice,
    };
  }

  const status = getOfferStatus(matched, nowMs);
  if (status === 'disabled') {
    return { valid: false, reason: 'This offer is currently disabled.', discountAmount: 0, finalAmount: basePrice };
  }
  if (status === 'scheduled') {
    return { valid: false, reason: 'This offer has not started yet.', discountAmount: 0, finalAmount: basePrice };
  }
  if (status === 'expired') {
    return { valid: false, reason: 'This offer has expired and can no longer be applied.', discountAmount: 0, finalAmount: basePrice };
  }
  if (status === 'exhausted') {
    return { valid: false, reason: 'This coupon has reached its maximum usage limit.', discountAmount: 0, finalAmount: basePrice };
  }

  if (
    Array.isArray(matched.applicableProductIds) &&
    matched.applicableProductIds.length > 0 &&
    !matched.applicableProductIds.includes(product.id)
  ) {
    return {
      valid: false,
      reason: `Coupon "${cleanCode}" does not apply to "${product.name}".`,
      discountAmount: 0,
      finalAmount: basePrice,
    };
  }

  if (basePrice < (matched.minPurchaseAmount || 0)) {
    return {
      valid: false,
      reason: `Minimum purchase of ${formatCurrency(matched.minPurchaseAmount, product.currency)} required for "${cleanCode}".`,
      discountAmount: 0,
      finalAmount: basePrice,
    };
  }

  let rawDiscount =
    matched.discountType === 'percentage'
      ? (basePrice * matched.discountValue) / 100
      : matched.discountValue;

  if (matched.maxDiscountAmount && matched.maxDiscountAmount > 0) {
    rawDiscount = Math.min(rawDiscount, matched.maxDiscountAmount);
  }

  const boundedDiscount = roundMoney(Math.min(basePrice, Math.max(0, rawDiscount)));
  const finalAmount = roundMoney(Math.max(0, basePrice - boundedDiscount));

  return {
    valid: true,
    offer: matched,
    discountAmount: boundedDiscount,
    finalAmount,
  };
}

export function computeMonetizationAnalytics(
  products: PaidProduct[],
  offers: OfferCoupon[],
  purchases: PurchaseRecord[],
  nowMs = Date.now()
): MonetizationAnalytics {
  const successful = purchases.filter((p) => p.status === 'successful');
  const pending = purchases.filter((p) => p.status === 'pending');
  const failed = purchases.filter((p) => p.status === 'failed');
  const refunded = purchases.filter((p) => p.status === 'refunded');

  const totalRevenue = roundMoney(successful.reduce((sum, p) => sum + (Number(p.finalAmount) || 0), 0));

  const productStatsMap = new Map<
    string,
    { productId: string; productName: string; category: string; purchaseCount: number; revenue: number }
  >();

  for (const p of successful) {
    const existing = productStatsMap.get(p.productId) || {
      productId: p.productId,
      productName: p.productName,
      category: p.productCategory || 'Package',
      purchaseCount: 0,
      revenue: 0,
    };
    existing.purchaseCount += 1;
    existing.revenue = roundMoney(existing.revenue + (Number(p.finalAmount) || 0));
    productStatsMap.set(p.productId, existing);
  }

  const statsList = Array.from(productStatsMap.values());
  const topPackages = [...statsList]
    .sort((a, b) => b.purchaseCount - a.purchaseCount || b.revenue - a.revenue)
    .slice(0, 5);
  const revenueByProduct = [...statsList].sort((a, b) => b.revenue - a.revenue);

  let activeOffersCount = 0;
  let expiredOffersCount = 0;
  for (const o of offers) {
    if (o.isDeleted) continue;
    const st = getOfferStatus(o, nowMs);
    if (st === 'active') activeOffersCount += 1;
    if (st === 'expired') expiredOffersCount += 1;
  }

  const activeProductsCount = products.filter((prod) => isProductAvailableForPurchase(prod, nowMs)).length;

  const recentTransactions = [...purchases]
    .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
    .slice(0, 15);

  return {
    totalRevenue,
    successfulPurchases: successful.length,
    pendingPurchases: pending.length,
    failedPurchases: failed.length,
    refundedPurchases: refunded.length,
    activeOffersCount,
    expiredOffersCount,
    activeProductsCount,
    topPackages,
    revenueByProduct,
    recentTransactions,
  };
}

export const STORE_CATEGORY_SECTIONS = [
  'Interview Preparation',
  'Placement Preparation',
  'Programming and Technical Skills',
  'AI and Machine Learning',
  'Career Development',
] as const;

export function isStoreProduct(product: PaidProduct): boolean {
  if (!product) return false;
  if (product.catalogScope === 'store') return true;
  if (product.catalogScope === 'career_kit') return false;
  return (STORE_CATEGORY_SECTIONS as readonly string[]).includes(product.category);
}

export interface StoreSectionGroup {
  id: string;
  title: string;
  subtitle: string;
  kind: 'curated' | 'category';
  items: PaidProduct[];
}

export function buildDynamicStoreSections(
  activeStoreProducts: PaidProduct[]
): StoreSectionGroup[] {
  const ordered = [...activeStoreProducts].sort(
    (a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999)
  );
  const sections: StoreSectionGroup[] = [];

  const featured = ordered.filter((p) => p.isFeatured);
  if (featured.length > 0) {
    sections.push({
      id: 'featured',
      title: 'Featured Products',
      subtitle: 'Editor-selected digital editions built for immediate technical progression.',
      kind: 'curated',
      items: featured,
    });
  }

  const bestSellers = ordered.filter((p) => p.isBestSeller || p.isPopular);
  if (bestSellers.length > 0) {
    sections.push({
      id: 'best-sellers',
      title: 'Best Sellers',
      subtitle: 'Most chosen guides and preparation kits across VirIntern learners.',
      kind: 'curated',
      items: bestSellers,
    });
  }

  const newArrivals = ordered.filter((p) => p.isNewArrival);
  if (newArrivals.length > 0) {
    sections.push({
      id: 'new-arrivals',
      title: 'New Arrivals',
      subtitle: 'Recently published editions with current industry benchmarks.',
      kind: 'curated',
      items: newArrivals,
    });
  }

  const categorySubtitles: Record<string, string> = {
    'Interview Preparation': 'Structured question banks, system design playbooks, and behavioral frameworks.',
    'Placement Preparation': 'Aptitude drills, campus hiring roadmaps, and company-ready cheat sheets.',
    'Programming and Technical Skills': 'Production engineering handbooks, DSA patterns, and architecture blueprints.',
    'AI and Machine Learning': 'Applied LLM engineering, ML evaluation pipelines, and math foundations.',
    'Career Development': 'ATS resume systems, portfolio engineering, and offer negotiation guides.',
  };

  for (const cat of STORE_CATEGORY_SECTIONS) {
    const items = ordered.filter((p) => p.category === cat);
    if (items.length > 0) {
      sections.push({
        id: `cat-${cat.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        title: cat,
        subtitle: categorySubtitles[cat] || `${cat} digital editions.`,
        kind: 'category',
        items,
      });
    }
  }

  // Also include any custom store category created by admin outside the 5 standard labels
  const customCategories = Array.from(
    new Set(
      ordered
        .map((p) => p.category)
        .filter((cat) => !(STORE_CATEGORY_SECTIONS as readonly string[]).includes(cat))
    )
  );
  for (const customCat of customCategories) {
    const items = ordered.filter((p) => p.category === customCat);
    if (items.length > 0) {
      sections.push({
        id: `cat-${customCat.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        title: customCat,
        subtitle: `Digital learning editions in ${customCat}.`,
        kind: 'category',
        items,
      });
    }
  }

  return sections;
}

