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
  sanitizePaidProductForFirestore,
  validateProductDraft,
} from './pricingUtils';
import { parseGoogleDriveProductUrl } from './googleDriveUtils';
import { PaidProduct } from '../types';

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
  it('strips undefined, null, NaN, and unknown fields while preserving allowed keys', () => {
    const dirtyProduct = {
      ...makeValidProduct({
        subtitle: undefined,
        pageCount: Number.NaN,
      }),
      nullField: null,
      legacyGhostKey: 'should-be-removed',
    } as unknown as PaidProduct;

    const clean = sanitizePaidProductForFirestore(dirtyProduct);
    const allowedSet = new Set<string>(ALLOWED_PAID_PRODUCT_FIRESTORE_KEYS);

    for (const key of Object.keys(clean)) {
      assert.equal(allowedSet.has(key), true, `Unexpected key leaked into Firestore payload: ${key}`);
      assert.notEqual(clean[key], undefined);
      assert.notEqual(clean[key], null);
      if (typeof clean[key] === 'number') {
        assert.equal(Number.isFinite(clean[key]), true);
      }
    }

    assert.equal('legacyGhostKey' in clean, false);
    assert.equal('nullField' in clean, false);
    assert.equal('subtitle' in clean, false);
    assert.equal('pageCount' in clean, false);
  });

  it('supports draft, published, unpublished, and soft-delete state transitions cleanly', () => {
    const published = makeValidProduct(applyProductStatusFlags('published'));
    assert.equal(validateProductDraft(published), null);
    assert.equal(published.isActive, true);
    assert.equal(published.isVisible, true);
    assert.equal(published.published, true);

    const unpublished = makeValidProduct(applyProductStatusFlags('unpublished'));
    assert.equal(validateProductDraft(unpublished), null);
    assert.equal(unpublished.isActive, true);
    assert.equal(unpublished.isVisible, false);
    assert.equal(unpublished.published, false);

    const softDeleted = sanitizePaidProductForFirestore(
      makeValidProduct({
        ...applyProductStatusFlags('draft'),
        isDeleted: true,
      })
    );
    assert.equal(softDeleted.isDeleted, true);
    assert.equal(softDeleted.isActive, false);
    assert.equal(softDeleted.isVisible, false);
    assert.equal(softDeleted.published, false);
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
