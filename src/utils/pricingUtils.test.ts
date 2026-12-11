import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOfferToProduct,
  applyProductStatusFlags,
  computeDiscountPercentage,
  computeMonetizationAnalytics,
  computeSellingPriceFromFixedDiscount,
  computeSellingPriceFromPercent,
  deriveProductStatus,
  isProductAvailableForPurchase,
  isStoreProduct,
  normalizeProductVisibilityFlags,
  resolveProductBooleanFlags,
  validateOfferDraft,
  validateProductCoverImageUrl,
  validateProductDraft,
} from './pricingUtils';
import { OfferCoupon, PaidProduct, PurchaseRecord } from '../types';

const NOW = Date.parse('2026-12-07T12:00:00.000Z');

const baseProduct: PaidProduct = {
  id: 'virintern-completion-package',
  name: 'VirIntern Official Completion Package',
  description: 'Verified certificates & career kit',
  fullDetails: 'Full kit details',
  category: 'Career Kit',
  originalPrice: 1000,
  sellingPrice: 250,
  discountPercentage: 75,
  features: ['Certificate', 'Resume Kit'],
  accessDuration: 'Lifetime',
  currency: 'INR',
  isActive: true,
  isVisible: true,
  isFeatured: true,
  displayOrder: 1,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('Dynamic Pricing, Offers & Analytics Engine', () => {
  it('computes discounts accurately and rejects invalid or negative pricing', () => {
    assert.equal(computeDiscountPercentage(1000, 250), 75);
    assert.equal(computeSellingPriceFromPercent(1000, 20), 800);
    assert.equal(computeSellingPriceFromFixedDiscount(1000, 300), 700);

    assert.ok(validateProductDraft(baseProduct) === null);
    assert.match(
      validateProductDraft({ ...baseProduct, sellingPrice: -10 }) || '',
      /negative/i
    );
    assert.match(
      validateProductDraft({ ...baseProduct, originalPrice: 100, sellingPrice: 150 }) || '',
      /exceed original/i
    );
    assert.match(
      validateProductDraft({ ...baseProduct, name: 'x'.repeat(201) }) || '',
      /200 characters/i
    );
  });

  it('persists Active and Visible to Students checkboxes without reverting stale draft status and syncs canonical fields', () => {
    // Regression test: new Store draft starts with status: 'draft', isActive: false, isVisible: false.
    // Checking "Active" and "Visible to Students" must promote status -> 'published' and persist all 6 synced fields.
    const storeDraftAfterCheckboxes: PaidProduct = {
      ...baseProduct,
      id: 'ds-playbook',
      slug: 'ds-playbook',
      name: 'Data Structures Ebook',
      category: 'Interview Preparation',
      catalogScope: 'store',
      productType: 'ebook',
      status: 'draft',
      googleDriveUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz123456/view',
      googleDriveFileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz123456',
      isActive: true,
      isVisible: true,
    };

    const normalized = normalizeProductVisibilityFlags(storeDraftAfterCheckboxes);
    assert.equal(normalized.status, 'published');
    assert.equal(normalized.published, true);
    assert.equal(normalized.isActive, true);
    assert.equal(normalized.active, true);
    assert.equal(normalized.isVisible, true);
    assert.equal(normalized.visibleToStudents, true);
    assert.equal(deriveProductStatus(normalized), 'published');
    assert.equal(isStoreProduct(normalized), true);
    assert.equal(isProductAvailableForPurchase(normalized, NOW), true);

    // Editing a product saved with canonical active/visibleToStudents/published flags preserves checked state
    const canonicalOnlyDoc: Partial<PaidProduct> = {
      ...storeDraftAfterCheckboxes,
      isActive: undefined,
      isVisible: undefined,
      status: undefined,
      active: true,
      visibleToStudents: true,
      published: true,
    };
    const resolved = resolveProductBooleanFlags(canonicalOnlyDoc);
    assert.equal(resolved.active, true);
    assert.equal(resolved.visibleToStudents, true);
    assert.equal(resolved.published, true);
    assert.equal(resolved.status, 'published');

    // Explicit draft/unpublished resets all synced booleans cleanly
    const drafted = applyProductStatusFlags('draft');
    assert.deepEqual(drafted, {
      status: 'draft',
      published: false,
      isActive: false,
      active: false,
      isVisible: false,
      visibleToStudents: false,
    });
  });

  it('blocks inactive, hidden, deleted, or expired products from availability', () => {
    assert.equal(isProductAvailableForPurchase(baseProduct, NOW), true);
    assert.equal(isProductAvailableForPurchase({ ...baseProduct, isActive: false }, NOW), false);
    assert.equal(isProductAvailableForPurchase({ ...baseProduct, isVisible: false }, NOW), false);
    assert.equal(isProductAvailableForPurchase({ ...baseProduct, published: false }, NOW), false);
    assert.equal(isProductAvailableForPurchase({ ...baseProduct, isDeleted: true }, NOW), false);
    assert.equal(
      isProductAvailableForPurchase(
        { ...baseProduct, limitedTimeOffer: true, offerExpiryDate: '2026-12-01' },
        NOW
      ),
      false
    );
  });

  it('validates active coupons, caps, minimum purchase, product scope, and rejects expired coupons', () => {
    const activePercentOffer: OfferCoupon = {
      id: 'off_save20',
      title: 'Winter 20%',
      discountType: 'percentage',
      discountValue: 20,
      couponCode: 'SAVE20',
      minPurchaseAmount: 100,
      maxDiscountAmount: 40,
      usageLimit: 10,
      usedCount: 2,
      validFrom: '2026-12-01',
      validTo: '2026-12-31',
      applicableProductIds: [],
      isActive: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const expiredOffer: OfferCoupon = {
      ...activePercentOffer,
      id: 'off_expired',
      couponCode: 'OLD50',
      validFrom: '2026-01-01',
      validTo: '2026-02-01',
    };

    assert.equal(validateOfferDraft(activePercentOffer), null);

    // 20% of 250 = 50, capped at maxDiscountAmount 40 -> final = 210
    const resValid = applyOfferToProduct(baseProduct, [activePercentOffer, expiredOffer], 'save20', NOW);
    assert.equal(resValid.valid, true);
    assert.equal(resValid.discountAmount, 40);
    assert.equal(resValid.finalAmount, 210);

    // Expired coupon rejected
    const resExpired = applyOfferToProduct(baseProduct, [activePercentOffer, expiredOffer], 'OLD50', NOW);
    assert.equal(resExpired.valid, false);
    assert.match(resExpired.reason || '', /expired/i);

    // Unmet minimum purchase rejected
    const highMinOffer: OfferCoupon = { ...activePercentOffer, couponCode: 'VIP500', minPurchaseAmount: 500 };
    const resMin = applyOfferToProduct(baseProduct, [highMinOffer], 'VIP500', NOW);
    assert.equal(resMin.valid, false);
    assert.match(resMin.reason || '', /minimum/i);
  });

  it('computes real analytics using only successful purchases and retains historical price snapshots', () => {
    const purchases: PurchaseRecord[] = [
      {
        id: 'pur_1',
        orderId: 'ord_1',
        paymentGateway: 'cashfree',
        userId: 'u1',
        userName: 'Student One',
        userEmail: 's1@example.com',
        productId: baseProduct.id,
        productName: 'VirIntern Official Completion Package',
        productCategory: 'Career Kit',
        accessDuration: 'Lifetime',
        originalPrice: 999,
        sellingPriceAtPurchase: 99,
        offerDiscount: 0,
        finalAmount: 99,
        currency: 'INR',
        status: 'successful',
        accessStatus: 'granted',
        createdAt: '2026-12-05T10:00:00.000Z',
        updatedAt: '2026-12-05T10:00:00.000Z',
      },
      {
        id: 'pur_2',
        orderId: 'ord_2',
        paymentGateway: 'cashfree',
        userId: 'u2',
        userName: 'Student Two',
        userEmail: 's2@example.com',
        productId: baseProduct.id,
        productName: 'VirIntern Official Completion Package',
        productCategory: 'Career Kit',
        accessDuration: 'Lifetime',
        originalPrice: 1000,
        sellingPriceAtPurchase: 250,
        offerDiscount: 0,
        finalAmount: 250,
        currency: 'INR',
        status: 'pending',
        accessStatus: 'none',
        createdAt: '2026-12-06T10:00:00.000Z',
        updatedAt: '2026-12-06T10:00:00.000Z',
      },
    ];

    const analytics = computeMonetizationAnalytics([baseProduct], [], purchases, NOW);
    // Only pur_1 (successful) counts toward revenue -> 99, NOT 250 (pending)
    assert.equal(analytics.totalRevenue, 99);
    assert.equal(analytics.successfulPurchases, 1);
    assert.equal(analytics.pendingPurchases, 1);
    assert.equal(purchases[0].sellingPriceAtPurchase, 99); // snapshot unaffected by baseProduct change to 250
  });

  it('validates product cover image URLs, blocks unsafe protocols, and accepts empty fallback', () => {
    const emptyRes = validateProductCoverImageUrl('   ');
    assert.equal(emptyRes.ok, true);
    if (emptyRes.ok) assert.equal(emptyRes.normalizedUrl, '');

    const validHttps = validateProductCoverImageUrl('  https://cdn.example.com/covers/system-design.png  ');
    assert.equal(validHttps.ok, true);
    if (validHttps.ok) {
      assert.equal(validHttps.normalizedUrl, 'https://cdn.example.com/covers/system-design.png');
    }

    const unsafeJs = validateProductCoverImageUrl('javascript:alert(1)');
    assert.equal(unsafeJs.ok, false);

    const malformed = validateProductCoverImageUrl('not-a-valid-url');
    assert.equal(malformed.ok, false);

    const tooLong = validateProductCoverImageUrl(`https://cdn.example.com/${'a'.repeat(2050)}.png`);
    assert.equal(tooLong.ok, false);

    assert.match(
      validateProductDraft({ ...baseProduct, thumbnailUrl: 'javascript:alert(1)' }) || '',
      /https:\/\//i
    );
    assert.equal(
      validateProductDraft({ ...baseProduct, thumbnailUrl: 'https://cdn.example.com/cover.webp' }),
      null
    );
    assert.equal(validateProductDraft({ ...baseProduct, thumbnailUrl: '' }), null);
  });
});
