import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOfferToProduct,
  computeDiscountPercentage,
  computeMonetizationAnalytics,
  computeSellingPriceFromFixedDiscount,
  computeSellingPriceFromPercent,
  isProductAvailableForPurchase,
  validateOfferDraft,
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
  });

  it('blocks inactive, hidden, deleted, or expired products from availability', () => {
    assert.equal(isProductAvailableForPurchase(baseProduct, NOW), true);
    assert.equal(isProductAvailableForPurchase({ ...baseProduct, isActive: false }, NOW), false);
    assert.equal(isProductAvailableForPurchase({ ...baseProduct, isVisible: false }, NOW), false);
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
});
