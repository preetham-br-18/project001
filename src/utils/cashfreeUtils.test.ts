import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  determineCashfreeOrderOutcome,
  getCashfreeConfig,
  sanitizeCustomerPhone,
  verifyCashfreeWebhookSignature,
} from './cashfreeUtils';

describe('Cashfree Payment Gateway Utilities', () => {
  it('resolves sandbox vs production configuration strictly from CASHFREE_* env vars', () => {
    const unconfigured = getCashfreeConfig({});
    assert.equal(unconfigured.configured, false);
    assert.equal(unconfigured.env, 'SANDBOX');
    assert.equal(unconfigured.mode, 'sandbox');
    assert.equal(unconfigured.baseUrl, 'https://sandbox.cashfree.com/pg');

    const sandboxCfg = getCashfreeConfig({
      CASHFREE_APP_ID: 'TEST_APP_ID',
      CASHFREE_SECRET_KEY: 'TEST_SECRET',
      CASHFREE_ENV: 'SANDBOX',
    });
    assert.equal(sandboxCfg.configured, true);
    assert.equal(sandboxCfg.mode, 'sandbox');
    assert.equal(sandboxCfg.baseUrl, 'https://sandbox.cashfree.com/pg');

    const prodCfg = getCashfreeConfig({
      CASHFREE_APP_ID: 'PROD_APP_ID',
      CASHFREE_SECRET_KEY: 'PROD_SECRET',
      CASHFREE_ENV: 'production',
    });
    assert.equal(prodCfg.configured, true);
    assert.equal(prodCfg.env, 'PRODUCTION');
    assert.equal(prodCfg.mode, 'production');
    assert.equal(prodCfg.baseUrl, 'https://api.cashfree.com/pg');
  });

  it('verifies Cashfree webhook HMAC-SHA256 signatures against exact rawBody and rejects tampered payloads', () => {
    const secret = 'cfsk_ma_test_secret_123456';
    const timestamp = '1733550000000';
    const rawBody = JSON.stringify({
      type: 'PAYMENT_SUCCESS_WEBHOOK',
      data: {
        order: { order_id: 'CF_user1_100', order_amount: 99 },
        payment: { cf_payment_id: '99887766', payment_status: 'SUCCESS' },
      },
    });

    const validSignature = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}${rawBody}`)
      .digest('base64');

    assert.equal(verifyCashfreeWebhookSignature(timestamp, rawBody, validSignature, secret), true);

    // Tampered body (e.g. amount modified) must fail
    const tamperedBody = rawBody.replace('"order_amount":99', '"order_amount":1');
    assert.equal(verifyCashfreeWebhookSignature(timestamp, tamperedBody, validSignature, secret), false);

    // Wrong timestamp must fail
    assert.equal(verifyCashfreeWebhookSignature('1733550000001', rawBody, validSignature, secret), false);

    // Wrong signature or missing secret must fail
    assert.equal(verifyCashfreeWebhookSignature(timestamp, rawBody, 'invalid_sig', secret), false);
    assert.equal(verifyCashfreeWebhookSignature(timestamp, rawBody, validSignature, ''), false);
  });

  it('reconciles Cashfree order and payment outcomes with strict amount check', () => {
    const paid = determineCashfreeOrderOutcome(
      { cf_order_id: 'cf_123', order_status: 'PAID', order_amount: 99 },
      [{ cf_payment_id: 'pay_999', payment_status: 'SUCCESS' }],
      99
    );
    assert.equal(paid.outcome, 'paid');
    assert.equal(paid.cfOrderId, 'cf_123');
    assert.equal(paid.cfPaymentId, 'pay_999');

    // Amount mismatch must never unlock paid access
    const mismatch = determineCashfreeOrderOutcome(
      { cf_order_id: 'cf_124', order_status: 'PAID', order_amount: 10 },
      [{ cf_payment_id: 'pay_998', payment_status: 'SUCCESS' }],
      99
    );
    assert.equal(mismatch.outcome, 'failed');
    assert.match(mismatch.reason || '', /mismatch/i);

    const dropped = determineCashfreeOrderOutcome(
      { cf_order_id: 'cf_125', order_status: 'ACTIVE', order_amount: 99 },
      [{ cf_payment_id: 'pay_997', payment_status: 'USER_DROPPED', payment_message: 'User closed' }],
      99
    );
    assert.equal(dropped.outcome, 'failed');

    const pending = determineCashfreeOrderOutcome(
      { cf_order_id: 'cf_126', order_status: 'ACTIVE', order_amount: 99 },
      [{ cf_payment_id: 'pay_996', payment_status: 'PENDING' }],
      99
    );
    assert.equal(pending.outcome, 'pending');
  });

  it('sanitizes Indian customer phone numbers cleanly for Cashfree customer_details', () => {
    assert.equal(sanitizeCustomerPhone('+91 98765-43210'), '9876543210');
    assert.equal(sanitizeCustomerPhone('919876543210'), '9876543210');
    assert.equal(sanitizeCustomerPhone(''), '9999999999');
  });
});
