import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_UID,
  SECONDARY_ADMIN_UID,
  SUPER_ADMIN_UID,
  isAuthorizedAdmin,
  isBootstrapAdminEmail,
} from '../firebase/config';
import {
  ALLOWED_PAID_PRODUCT_FIRESTORE_KEYS,
  applyProductStatusFlags,
  diagnosePaidProductForFirestoreRules,
  isProductAvailableForPurchase,
  normalizeProductId,
  parsePriceNumber,
  redactPaidProductPayloadForLog,
  sanitizePaidProductForFirestore,
  validateProductDraft,
} from './pricingUtils';
import { parseGoogleDriveProductUrl } from './googleDriveUtils';
import { PaidProduct } from '../types';

function isValidFirestoreId(id: string): boolean {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

/**
 * Mirrors firestore.rules `isValidPaidProduct(data, productId)` line-for-line,
 * using the strict legacy uploadStatus set so payloads pass BOTH older live rules
 * and updated firestore.rules.
 */
function assertPassesFirestorePaidProductRules(
  data: Record<string, any>,
  productId: string
): void {
  assert.equal(isValidFirestoreId(productId), true, `Invalid doc ID: ${productId}`);

  const required = [
    'id',
    'name',
    'category',
    'originalPrice',
    'sellingPrice',
    'isActive',
    'isVisible',
  ];
  for (const key of required) {
    assert.equal(key in data, true, `Missing required field: ${key}`);
  }

  const allowed = new Set<string>(ALLOWED_PAID_PRODUCT_FIRESTORE_KEYS);
  for (const key of Object.keys(data)) {
    assert.equal(allowed.has(key), true, `Disallowed extra key: ${key}`);
    assert.notEqual(data[key], undefined, `Key ${key} must not be undefined`);
    assert.notEqual(data[key], null, `Key ${key} must not be null`);
  }

  assert.equal(typeof data.id, 'string');
  assert.equal(data.id, productId);
  assert.ok(data.id.length <= 128);

  if ('slug' in data) {
    assert.equal(typeof data.slug, 'string');
    assert.ok(data.slug.length <= 128);
  }
  assert.equal(typeof data.name, 'string');
  assert.ok(data.name.length >= 1 && data.name.length <= 200);
  if ('subtitle' in data) {
    assert.equal(typeof data.subtitle, 'string');
    assert.ok(data.subtitle.length <= 240);
  }
  assert.equal(typeof data.category, 'string');
  assert.ok(data.category.length >= 1 && data.category.length <= 100);

  if ('catalogScope' in data) {
    assert.ok(['career_kit', 'store'].includes(data.catalogScope));
  }
  if ('productType' in data) {
    assert.ok(
      ['ebook', 'pdf', 'notes', 'template', 'guide', 'prep_kit', 'bundle', 'course_material', 'other'].includes(
        data.productType
      )
    );
  }
  if ('status' in data) {
    assert.ok(['draft', 'published', 'unpublished'].includes(data.status));
  }
  if ('version' in data) {
    assert.equal(typeof data.version, 'string');
    assert.ok(data.version.length <= 24);
  }
  if ('uploadStatus' in data) {
    assert.ok(
      ['none', 'uploading', 'ready', 'failed'].includes(data.uploadStatus),
      `uploadStatus "${data.uploadStatus}" must be compatible with both live and updated rules`
    );
  }
  if ('storageProvider' in data) {
    assert.equal(typeof data.storageProvider, 'string');
    assert.ok(data.storageProvider.length <= 64);
  }
  if ('digitalFileSha256' in data) {
    assert.equal(typeof data.digitalFileSha256, 'string');
    assert.ok(data.digitalFileSha256.length <= 128);
  }
  if ('googleDriveUrl' in data) {
    assert.equal(typeof data.googleDriveUrl, 'string');
    assert.ok(data.googleDriveUrl.length <= 2048);
    assert.ok(
      data.googleDriveUrl === '' || /^https:\/\/(drive|docs)\.google\.com\/.*/.test(data.googleDriveUrl),
      `Invalid googleDriveUrl: ${data.googleDriveUrl}`
    );
  }
  if ('googleDriveFileId' in data) {
    assert.equal(typeof data.googleDriveFileId, 'string');
    assert.ok(data.googleDriveFileId.length <= 128);
  }
  if ('hasGoogleDriveDelivery' in data) {
    assert.equal(typeof data.hasGoogleDriveDelivery, 'boolean');
  }

  assert.equal(typeof data.originalPrice, 'number');
  assert.ok(Number.isFinite(data.originalPrice) && data.originalPrice >= 0);
  assert.equal(typeof data.sellingPrice, 'number');
  assert.ok(
    Number.isFinite(data.sellingPrice) && data.sellingPrice >= 0 && data.sellingPrice <= data.originalPrice
  );

  assert.equal(typeof data.isActive, 'boolean');
  assert.equal(typeof data.isVisible, 'boolean');
  for (const boolKey of [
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
  ]) {
    if (boolKey in data) {
      assert.equal(typeof data[boolKey], 'boolean', `${boolKey} must be boolean`);
    }
  }

  if ('discountPercentage' in data) {
    assert.equal(typeof data.discountPercentage, 'number');
    assert.ok(data.discountPercentage >= 0 && data.discountPercentage <= 100);
  }
  if ('discountAmount' in data) {
    assert.equal(typeof data.discountAmount, 'number');
    assert.ok(data.discountAmount >= 0);
  }
  if ('displayOrder' in data) {
    assert.equal(typeof data.displayOrder, 'number');
    assert.ok(data.displayOrder >= 0);
  }

  const stringBounds: Record<string, number> = {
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
  for (const [k, maxLen] of Object.entries(stringBounds)) {
    if (k in data) {
      assert.equal(typeof data[k], 'string', `${k} must be string`);
      assert.ok(data[k].length <= maxLen, `${k} exceeds ${maxLen} chars`);
    }
  }

  const listBounds: Record<string, number> = {
    features: 40,
    whatYouWillLearn: 40,
    chapters: 80,
    whoShouldBuy: 40,
  };
  for (const [k, maxLen] of Object.entries(listBounds)) {
    if (k in data) {
      assert.ok(Array.isArray(data[k]), `${k} must be array`);
      assert.ok(data[k].length <= maxLen, `${k} exceeds ${maxLen} items`);
      for (const item of data[k]) {
        assert.equal(typeof item, 'string', `${k} elements must be strings`);
      }
    }
  }

  if ('faq' in data) {
    assert.ok(Array.isArray(data.faq) && data.faq.length <= 30);
    for (const item of data.faq) {
      assert.ok(item && typeof item === 'object' && !Array.isArray(item));
      assert.equal(typeof item.question, 'string');
      assert.equal(typeof item.answer, 'string');
    }
  }

  if ('digitalFileSizeBytes' in data) {
    assert.equal(typeof data.digitalFileSizeBytes, 'number');
    assert.ok(data.digitalFileSizeBytes >= 0);
  }
  if ('pageCount' in data) {
    assert.equal(typeof data.pageCount, 'number');
    assert.ok(data.pageCount >= 0 && data.pageCount <= 50000);
  }
  if ('ratingAverage' in data) {
    assert.equal(typeof data.ratingAverage, 'number');
    assert.ok(data.ratingAverage >= 0 && data.ratingAverage <= 5);
  }
  if ('reviewCount' in data) {
    assert.equal(typeof data.reviewCount, 'number');
    assert.ok(data.reviewCount >= 0);
  }
}

function makeValidProduct(overrides: Partial<PaidProduct> = {}): PaidProduct {
  return {
    id: 'store-sys-design-1',
    slug: 'system-design-playbook',
    name: 'System Design Interview Playbook',
    subtitle: 'Real distributed systems case studies',
    description: 'Comprehensive guide to cracking system design rounds.',
    fullDetails: 'Covers caching, queues, sharding, and consistency.',
    category: 'Interview Preparation',
    catalogScope: 'store',
    productType: 'ebook',
    status: 'published',
    published: true,
    isActive: true,
    active: true,
    isVisible: true,
    visibleToStudents: true,
    googleDriveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view',
    googleDriveFileId: '1AbCdEfGhIjKlMnOpQrStUvWx',
    hasGoogleDriveDelivery: true,
    thumbnailUrl: 'https://cdn.example.com/cover.png',
    originalPrice: 999,
    sellingPrice: 299,
    discountPercentage: 70,
    discountAmount: 700,
    features: ['Lifetime access'],
    accessDuration: 'Lifetime',
    currency: 'INR',
    isFeatured: true,
    displayOrder: 1,
    isDeleted: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Admin Authorization Alignment with Firestore Rules', () => {
  it('recognizes primary, secondary, and new super admin UIDs regardless of email verification flag', () => {
    assert.equal(SUPER_ADMIN_UID, '5nq3W9HD52cZDfodGLjJaSy6Bmr1');
    assert.equal(isAuthorizedAdmin(ADMIN_UID, 'preethamirl@gmail.com', false), true);
    assert.equal(isAuthorizedAdmin(SECONDARY_ADMIN_UID, 'admin@virintern.org', false), true);
    assert.equal(isAuthorizedAdmin(SUPER_ADMIN_UID, 'virintern.in@gmail.com', false), true);
  });

  it('requires email_verified=true for bootstrap admin emails without hardcoded UID match', () => {
    assert.equal(isBootstrapAdminEmail('Preethu1845@gmail.com'), true);
    assert.equal(isBootstrapAdminEmail('VirIntern.in@gmail.com'), true);
    assert.equal(isAuthorizedAdmin('non-bootstrap-uid', 'preethu1845@gmail.com', true), true);
    assert.equal(isAuthorizedAdmin('non-bootstrap-uid', 'preethu1845@gmail.com', false), false);
    assert.equal(isAuthorizedAdmin('non-bootstrap-uid', 'virintern.in@gmail.com', true), true);
    assert.equal(isAuthorizedAdmin('non-bootstrap-uid', 'virintern.in@gmail.com', false), false);
    assert.equal(isAuthorizedAdmin('spoofer-uid', 'preethamirl@gmail.com', false), false);
  });

  it('denies non-admin student UIDs and emails', () => {
    assert.equal(isBootstrapAdminEmail('student@example.com'), false);
    assert.equal(isAuthorizedAdmin('student-uid-123', 'student@example.com', true), false);
  });
});

describe('PaidProduct Firestore Payload Sanitization & Rules Compliance', () => {
  it('validates Store Digital Product creation payload against strict isValidPaidProduct rules', () => {
    const storeDraft = makeValidProduct({
      id: 'store-dsa-notes-2026',
      slug: 'dsa-master-notes',
      catalogScope: 'store',
      productType: 'guide',
      ...applyProductStatusFlags('draft'),
      uploadStatus: 'external_drive',
      storageProvider: 'google_drive',
      originalPrice: 699,
      sellingPrice: 249,
      features: ['180+ pages', 'Solved problems', '  '],
      whatYouWillLearn: ['Arrays', 'Dynamic Programming'],
      chapters: ['Chapter 1: Complexity', 'Chapter 2: Trees'],
      whoShouldBuy: ['CS students'],
      faq: [{ question: 'How do I access?', answer: 'Via Google Drive after purchase.' }],
      previewSampleText: 'Sample chapter excerpt...',
      badgeLabel: 'Bestseller',
      isBestSeller: true,
      isNewArrival: true,
    });

    assert.equal(validateProductDraft(storeDraft), null);
    const payload = sanitizePaidProductForFirestore(storeDraft, storeDraft.id);
    assertPassesFirestorePaidProductRules(payload, storeDraft.id);
    assert.equal(payload.id, 'store-dsa-notes-2026');
    assert.equal(payload.uploadStatus, 'ready');
    assert.equal(payload.isActive, false);
    assert.equal(payload.isVisible, false);
    assert.equal(payload.discountPercentage, 64);
    assert.equal(payload.discountAmount, 450);
    assert.deepEqual(payload.features, ['180+ pages', 'Solved problems']);
    assert.equal(isProductAvailableForPurchase(payload as PaidProduct), false);
  });

  it('validates Career Package creation payload against strict isValidPaidProduct rules', () => {
    const careerPkg = makeValidProduct({
      id: 'pkg-career-kit-pro',
      slug: 'career-kit-pro',
      name: 'Career Kit Pro Bundle',
      category: 'Career Kit',
      catalogScope: 'career_kit',
      productType: 'bundle',
      ...applyProductStatusFlags('published'),
      googleDriveUrl: '',
      hasGoogleDriveDelivery: false,
      uploadStatus: 'missing',
      originalPrice: 999,
      sellingPrice: 199,
    });

    assert.equal(validateProductDraft(careerPkg), null);
    const payload = sanitizePaidProductForFirestore(careerPkg, careerPkg.id);
    assertPassesFirestorePaidProductRules(payload, careerPkg.id);
    assert.equal(payload.uploadStatus, 'none');
    assert.equal(payload.hasGoogleDriveDelivery, false);
    assert.equal('googleDriveUrl' in payload, false);
    assert.equal(payload.isActive, true);
    assert.equal(payload.isVisible, true);
    assert.equal(isProductAvailableForPurchase(payload as PaidProduct), true);
  });

  it('parses formatted currency strings into finite numbers and rejects sellingPrice > originalPrice', () => {
    assert.equal(parsePriceNumber('₹1,499'), 1499);
    assert.equal(parsePriceNumber('$299.50'), 299.5);
    assert.equal(parsePriceNumber('INR 999'), 999);

    const edited = makeValidProduct({
      originalPrice: '₹1,499' as unknown as number,
      sellingPrice: '₹499.50' as unknown as number,
    });
    assert.equal(validateProductDraft(edited), null);
    const payload = sanitizePaidProductForFirestore(edited, edited.id);
    assertPassesFirestorePaidProductRules(payload, edited.id);
    assert.equal(payload.originalPrice, 1499);
    assert.equal(payload.sellingPrice, 499.5);
    assert.equal(payload.discountAmount, 999.5);

    const invalidPrice = makeValidProduct({
      originalPrice: 200,
      sellingPrice: 250,
    });
    assert.ok(validateProductDraft(invalidPrice));
  });

  it('strips undefined, null, NaN, empty numerics, non-string array items, and unknown fields', () => {
    const dirtyId = normalizeProductId('  --My Product! 2026--  ', 'fallback-slug');
    assert.equal(isValidFirestoreId(dirtyId), true);
    assert.equal(dirtyId, 'My-Product-2026');

    const dirtyProduct = {
      ...makeValidProduct({
        id: '  --My Product! 2026--  ',
        subtitle: undefined,
        pageCount: Number.NaN,
        digitalFileSizeBytes: '' as unknown as number,
        reviewCount: null as unknown as number,
        ratingAverage: false as unknown as number,
        uploadStatus: 'external_drive',
        features: ['Valid item', 42, null, '  ', 'Second item'] as unknown as string[],
        faq: [
          { question: 'Q1', answer: 'A1' },
          'bad-entry',
          { question: '', answer: 'Missing Q' },
        ] as unknown as PaidProduct['faq'],
        createdAt: {
          toDate: () => new Date('2026-12-10T12:00:00.000Z'),
        } as unknown as string,
      }),
      nullField: null,
      legacyGhostKey: 'should-be-removed',
    } as unknown as PaidProduct;

    const clean = sanitizePaidProductForFirestore(dirtyProduct);
    assertPassesFirestorePaidProductRules(clean, clean.id);

    assert.equal(clean.id, 'My-Product-2026');
    assert.equal(clean.uploadStatus, 'ready');
    assert.equal(clean.createdAt, '2026-12-10T12:00:00.000Z');
    assert.deepEqual(clean.features, ['Valid item', 'Second item']);
    assert.deepEqual(clean.faq, [{ question: 'Q1', answer: 'A1' }]);
    assert.equal('legacyGhostKey' in clean, false);
    assert.equal('nullField' in clean, false);
    assert.equal('subtitle' in clean, false);
    assert.equal('pageCount' in clean, false);
    assert.equal('digitalFileSizeBytes' in clean, false);
    assert.equal('reviewCount' in clean, false);
    assert.equal('ratingAverage' in clean, false);
  });

  it('supports draft, published, unpublished, and soft-delete transitions with student visibility', () => {
    const published = sanitizePaidProductForFirestore(
      makeValidProduct(applyProductStatusFlags('published')),
      'store-sys-design-1'
    );
    assertPassesFirestorePaidProductRules(published, 'store-sys-design-1');
    assert.equal(published.isActive, true);
    assert.equal(published.isVisible, true);
    assert.equal(published.published, true);
    assert.equal(isProductAvailableForPurchase(published as PaidProduct), true);

    const unpublished = sanitizePaidProductForFirestore(
      makeValidProduct(applyProductStatusFlags('unpublished')),
      'store-sys-design-1'
    );
    assertPassesFirestorePaidProductRules(unpublished, 'store-sys-design-1');
    assert.equal(unpublished.isActive, true);
    assert.equal(unpublished.isVisible, false);
    assert.equal(unpublished.published, false);
    assert.equal(isProductAvailableForPurchase(unpublished as PaidProduct), false);

    const softDeleted = sanitizePaidProductForFirestore(
      makeValidProduct({
        ...applyProductStatusFlags('draft'),
        isDeleted: true,
      }),
      'store-sys-design-1'
    );
    assertPassesFirestorePaidProductRules(softDeleted, 'store-sys-design-1');
    assert.equal(softDeleted.isDeleted, true);
    assert.equal(softDeleted.isActive, false);
    assert.equal(softDeleted.isVisible, false);
    assert.equal(softDeleted.published, false);
    assert.equal(isProductAvailableForPurchase(softDeleted as PaidProduct), false);
  });

  it('canonicalizes mixed-case Google Drive hosts to satisfy Firestore regex rules', () => {
    const parsed = parseGoogleDriveProductUrl(
      'https://Drive.Google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view?usp=sharing'
    );
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.match(parsed.normalizedUrl, /^https:\/\/(drive|docs)\.google\.com\/.*/);
    }
  });

  it('rejects out-of-bounds fields before hitting Firestore rules', () => {
    const tooLongBadge = makeValidProduct({ badgeLabel: 'x'.repeat(65) });
    assert.ok(validateProductDraft(tooLongBadge));

    const tooManyChapters = makeValidProduct({
      chapters: Array.from({ length: 81 }, (_, idx) => `Chapter ${idx + 1}`),
    });
    assert.ok(validateProductDraft(tooManyChapters));
  });
});

describe('Client-side isValidPaidProduct() Diagnostics & Payload Redaction', () => {
  it('passes valid sanitized payloads and reports exact condition counts', () => {
    const payload = sanitizePaidProductForFirestore(makeValidProduct(), 'store-sys-design-1');
    const diag = diagnosePaidProductForFirestoreRules(payload, 'store-sys-design-1');
    assert.equal(diag.valid, true);
    assert.equal(diag.firstFailure, null);
    assert.equal(diag.summary.failed, 0);
    assert.ok(diag.summary.passed >= 25);
  });

  it('reports human-readable firstFailure for each distinct rule violation', () => {
    const base = sanitizePaidProductForFirestore(makeValidProduct(), 'store-sys-design-1');

    const missing = { ...base };
    delete missing.category;
    assert.equal(diagnosePaidProductForFirestoreRules(missing, 'store-sys-design-1').firstFailure?.field, 'requiredKeys');

    const extra = { ...base, unexpectedKey: 'nope' };
    assert.equal(diagnosePaidProductForFirestoreRules(extra, 'store-sys-design-1').firstFailure?.field, 'allowedKeys');

    assert.equal(
      diagnosePaidProductForFirestoreRules(base, 'other-doc-id').firstFailure?.field,
      'id'
    );
    assert.equal(
      diagnosePaidProductForFirestoreRules({ ...base, uploadStatus: 'external_drive' }, 'store-sys-design-1').firstFailure?.field,
      'uploadStatus'
    );
    assert.equal(
      diagnosePaidProductForFirestoreRules({ ...base, googleDriveUrl: 'https://evil.example.com/file' }, 'store-sys-design-1').firstFailure?.field,
      'googleDriveUrl'
    );
    assert.equal(
      diagnosePaidProductForFirestoreRules({ ...base, originalPrice: 100, sellingPrice: 150 }, 'store-sys-design-1').firstFailure?.field,
      'sellingPrice<=originalPrice'
    );
    assert.equal(
      diagnosePaidProductForFirestoreRules({ ...base, isVisible: 'true' }, 'store-sys-design-1').firstFailure?.field,
      'isVisible'
    );
    assert.equal(
      diagnosePaidProductForFirestoreRules({ ...base, features: ['ok', 123] }, 'store-sys-design-1').firstFailure?.field,
      'features'
    );
    assert.equal(
      diagnosePaidProductForFirestoreRules({ ...base, faq: [{ question: 'q' }] }, 'store-sys-design-1').firstFailure?.field,
      'faq'
    );
  });

  it('redacts sensitive URLs and file identifiers before logging', () => {
    const payload = sanitizePaidProductForFirestore(
      makeValidProduct({
        googleDriveUrl: 'https://drive.google.com/file/d/1SecretFileId123456789/view',
        googleDriveFileId: '1SecretFileId123456789',
        digitalFileId: 'file_999888777',
        digitalFileSha256: 'abcdef1234567890abcdef',
        previewFileUrl: 'https://storage.example.com/secret-preview.pdf',
      }),
      'store-sys-design-1'
    );

    const redacted = redactPaidProductPayloadForLog(payload);
    assert.match(String(redacted.googleDriveUrl), /^\[REDACTED_URL host=drive\.google\.com/);
    assert.match(String(redacted.previewFileUrl), /^\[REDACTED_URL host=storage\.example\.com/);
    assert.match(String(redacted.googleDriveFileId), /^\[REDACTED_ID /);
    assert.match(String(redacted.digitalFileId), /^\[REDACTED_ID /);
    assert.match(String(redacted.digitalFileSha256), /^\[REDACTED_ID /);
    assert.equal(redacted.name, payload.name);
    assert.equal(redacted.originalPrice, payload.originalPrice);
    assert.equal(redacted.sellingPrice, payload.sellingPrice);
  });
});
