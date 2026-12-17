import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  buildRazorpayReceipt,
  convertInrToPaise,
  determineRazorpayPaymentOutcome,
  extractRazorpayApiErrorDetails,
  getRazorpayConfig,
  maskRazorpayKeyId,
  verifyRazorpayPaymentSignature,
} from './razorpayUtils.ts';
import { getCashfreeConfig } from './cashfreeUtils.ts';
import { normalizePurchaseFromFirestoreDoc } from './firestoreRest.ts';

describe('Razorpay Utility & Verification Security', () => {
  it('parses RAZORPAY_* environment variables safely without affecting Cashfree config', () => {
    const testCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_test_ABC123',
      RAZORPAY_KEY_SECRET: 'super_secret_key',
      RAZORPAY_ENV: 'TEST',
    });
    assert.equal(testCfg.configured, true);
    assert.equal(testCfg.env, 'TEST');
    assert.equal(testCfg.mode, 'sandbox');
    assert.equal(testCfg.keyId, 'rzp_test_ABC123');

    const quotedCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: ' "rzp_test_Quoted123" \n',
      RAZORPAY_KEY_SECRET: "'quoted_secret_456'",
      RAZORPAY_ENV: '"test"',
    });
    assert.equal(quotedCfg.configured, true);
    assert.equal(quotedCfg.keyId, 'rzp_test_Quoted123');
    assert.equal(quotedCfg.keySecret, 'quoted_secret_456');
    assert.equal(quotedCfg.env, 'TEST');

    const prefixedCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: 'RAZORPAY_KEY_ID=rzp_test_Prefixed123',
      RAZORPAY_KEY_SECRET: 'RAZORPAY_KEY_SECRET=secret_prefixed_999',
      RAZORPAY_ENV: 'RAZORPAY_ENV=LIVE',
    });
    assert.equal(prefixedCfg.keyId, 'rzp_test_Prefixed123');
    assert.equal(prefixedCfg.keySecret, 'secret_prefixed_999');
    assert.equal(prefixedCfg.env, 'LIVE');

    assert.equal(maskRazorpayKeyId('rzp_test_UCzoYBqaTcknws'), 'rzp_test_***nws');
    assert.equal(maskRazorpayKeyId(''), '(unset)');

    const err401 = extractRazorpayApiErrorDetails({
      statusCode: 401,
      error: { code: 'BAD_REQUEST_ERROR', description: 'Authentication failed' },
    });
    assert.equal(err401.httpStatus, 401);
    assert.equal(err401.code, 'BAD_REQUEST_ERROR');
    assert.match(err401.clientMessage, /RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET/);

    const liveCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_live_XYZ789',
      RAZORPAY_KEY_SECRET: 'live_secret_key',
      RAZORPAY_ENV: 'live',
    });
    assert.equal(liveCfg.configured, true);
    assert.equal(liveCfg.env, 'LIVE');
    assert.equal(liveCfg.mode, 'production');

    const missingCfg = getRazorpayConfig({
      RAZORPAY_KEY_ID: 'rzp_test_only',
    });
    assert.equal(missingCfg.configured, false);

    // Confirm Cashfree config remains completely independent
    const cfCfg = getCashfreeConfig({
      CASHFREE_APP_ID: 'cf_app_1',
      CASHFREE_SECRET_KEY: 'cf_sec_1',
      CASHFREE_ENV: 'SANDBOX',
      RAZORPAY_ENV: 'LIVE',
    });
    assert.equal(cfCfg.configured, true);
    assert.equal(cfCfg.env, 'SANDBOX');
    assert.equal(cfCfg.mode, 'sandbox');
  });

  it('converts INR prices to integer paise cleanly and caps receipts at 40 chars', () => {
    assert.equal(convertInrToPaise(199), 19900);
    assert.equal(convertInrToPaise(199.99), 19999);
    assert.equal(convertInrToPaise(0.5), 50);
    assert.equal(convertInrToPaise(-10), 0);
    assert.equal(convertInrToPaise(Number.NaN), 0);

    const longPurchaseId = 'pur_fEzJGHdgeASWWwE86wkUqhJ2Vs92_1777777777777';
    const receipt = buildRazorpayReceipt(longPurchaseId);
    assert.ok(receipt.length <= 40);
    assert.ok(receipt.startsWith('rcpt_'));
  });

  it('validates HMAC-SHA256 payment signatures via timingSafeEqual and rejects tampering', () => {
    const orderId = 'order_RzpTest987654';
    const paymentId = 'pay_RzpTest123456';
    const keySecret = 'rzp_test_secret_998877';

    const validSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    assert.equal(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature: validSignature,
        keySecret,
      }),
      true
    );

    // Tampered orderId, paymentId, wrong secret, invalid hex, or wrong length must fail
    assert.equal(
      verifyRazorpayPaymentSignature({
        orderId: 'order_Other',
        paymentId,
        signature: validSignature,
        keySecret,
      }),
      false
    );
    assert.equal(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId: 'pay_Other',
        signature: validSignature,
        keySecret,
      }),
      false
    );
    assert.equal(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature: validSignature,
        keySecret: 'wrong_secret',
      }),
      false
    );
    assert.equal(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature: validSignature.slice(0, -1) + (validSignature.endsWith('0') ? '1' : '0'),
        keySecret,
      }),
      false
    );
    assert.equal(
      verifyRazorpayPaymentSignature({
        orderId,
        paymentId,
        signature: 'not-valid-hex',
        keySecret,
      }),
      false
    );
  });

  it('reconciles Razorpay payment status, order linkage, currency, and paise amounts strictly', () => {
    const captured = determineRazorpayPaymentOutcome(
      {
        id: 'pay_1',
        order_id: 'order_1',
        status: 'captured',
        currency: 'INR',
        amount: 29900,
      },
      'order_1',
      29900
    );
    assert.equal(captured.outcome, 'paid');
    assert.equal(captured.needsCapture, undefined);

    const authorized = determineRazorpayPaymentOutcome(
      {
        id: 'pay_1',
        order_id: 'order_1',
        status: 'authorized',
        currency: 'INR',
        amount: 29900,
      },
      'order_1',
      29900
    );
    assert.equal(authorized.outcome, 'paid');
    assert.equal(authorized.needsCapture, true);

    const created = determineRazorpayPaymentOutcome(
      {
        id: 'pay_1',
        order_id: 'order_1',
        status: 'created',
        currency: 'INR',
        amount: 29900,
      },
      'order_1',
      29900
    );
    assert.equal(created.outcome, 'pending');

    const amountMismatch = determineRazorpayPaymentOutcome(
      {
        id: 'pay_1',
        order_id: 'order_1',
        status: 'captured',
        currency: 'INR',
        amount: 100,
      },
      'order_1',
      29900
    );
    assert.equal(amountMismatch.outcome, 'failed');

    const orderMismatch = determineRazorpayPaymentOutcome(
      {
        id: 'pay_1',
        order_id: 'order_different',
        status: 'captured',
        currency: 'INR',
        amount: 29900,
      },
      'order_1',
      29900
    );
    assert.equal(orderMismatch.outcome, 'failed');

    const currencyMismatch = determineRazorpayPaymentOutcome(
      {
        id: 'pay_1',
        order_id: 'order_1',
        status: 'captured',
        currency: 'USD',
        amount: 29900,
      },
      'order_1',
      29900
    );
    assert.equal(currencyMismatch.outcome, 'failed');
  });

  it('preserves Razorpay gateway fields in Firestore purchase normalization', () => {
    const normalized = normalizePurchaseFromFirestoreDoc({
      name: 'projects/virintern-a327c/databases/(default)/documents/purchases/pur_123',
      fields: {
        id: { stringValue: 'pur_123' },
        orderId: { stringValue: 'order_Rzp123' },
        razorpayOrderId: { stringValue: 'order_Rzp123' },
        razorpayPaymentId: { stringValue: 'pay_Rzp999' },
        transactionId: { stringValue: 'pay_Rzp999' },
        paymentGateway: { stringValue: 'razorpay' },
        userId: { stringValue: 'uid_1' },
        userName: { stringValue: 'Student One' },
        userEmail: { stringValue: 'student@example.com' },
        productId: { stringValue: 'prod_1' },
        productName: { stringValue: 'Interview Playbook' },
        productCategory: { stringValue: 'Interview Preparation' },
        accessDuration: { stringValue: 'Lifetime' },
        originalPrice: { integerValue: '499' },
        sellingPriceAtPurchase: { integerValue: '299' },
        offerDiscount: { integerValue: '0' },
        finalAmount: { integerValue: '299' },
        currency: { stringValue: 'INR' },
        status: { stringValue: 'successful' },
        accessStatus: { stringValue: 'granted' },
        createdAt: { stringValue: '2026-12-16T00:00:00.000Z' },
        updatedAt: { stringValue: '2026-12-16T00:01:00.000Z' },
      },
    });

    assert.ok(normalized);
    assert.equal(normalized.paymentGateway, 'razorpay');
    assert.equal(normalized.razorpayOrderId, 'order_Rzp123');
    assert.equal(normalized.razorpayPaymentId, 'pay_Rzp999');
    assert.equal(normalized.status, 'successful');
    assert.equal(normalized.accessStatus, 'granted');
  });
});
