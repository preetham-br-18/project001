import crypto from 'crypto';

export type CashfreeEnvironment = 'SANDBOX' | 'PRODUCTION';
export type CashfreeSdkMode = 'sandbox' | 'production';

export interface CashfreeConfig {
  appId: string;
  secretKey: string;
  env: CashfreeEnvironment;
  mode: CashfreeSdkMode;
  baseUrl: string;
  apiVersion: string;
  configured: boolean;
}

export function getCashfreeConfig(
  sourceEnv: Record<string, string | undefined> = process.env
): CashfreeConfig {
  const appId = String(sourceEnv.CASHFREE_APP_ID || '').trim();
  const secretKey = String(sourceEnv.CASHFREE_SECRET_KEY || '').trim();
  const rawEnv = String(sourceEnv.CASHFREE_ENV || 'SANDBOX').trim().toUpperCase();
  const env: CashfreeEnvironment = rawEnv === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX';
  const mode: CashfreeSdkMode = env === 'PRODUCTION' ? 'production' : 'sandbox';
  const baseUrl =
    env === 'PRODUCTION'
      ? 'https://api.cashfree.com/pg'
      : 'https://sandbox.cashfree.com/pg';

  return {
    appId,
    secretKey,
    env,
    mode,
    baseUrl,
    apiVersion: '2023-08-01',
    configured: Boolean(appId && secretKey),
  };
}

/**
 * Verifies Cashfree webhook HMAC-SHA256 signature using exact raw body + timestamp:
 * signature = base64(HMAC_SHA256(secretKey, x-webhook-timestamp + rawBody))
 */
export function verifyCashfreeWebhookSignature(
  timestamp: string,
  rawBody: string,
  signature: string,
  secretKey: string
): boolean {
  const ts = String(timestamp || '').trim();
  const sig = String(signature || '').trim();
  const secret = String(secretKey || '').trim();
  if (!ts || !rawBody || !sig || !secret) return false;

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${ts}${rawBody}`)
    .digest('base64');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function sanitizeCustomerPhone(rawPhone?: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length > 10) return digits.slice(-10);
  return '9999999999';
}

export interface CashfreeReconcileResult {
  outcome: 'paid' | 'failed' | 'pending';
  cfOrderId?: string;
  cfPaymentId?: string;
  reason?: string;
}

export function determineCashfreeOrderOutcome(
  orderData: any,
  paymentsList: any[],
  expectedAmount: number
): CashfreeReconcileResult {
  const payments = Array.isArray(paymentsList) ? paymentsList : [];
  const cfOrderId = orderData?.cf_order_id ? String(orderData.cf_order_id) : undefined;
  const orderStatus = String(orderData?.order_status || '').toUpperCase();
  const orderAmount = Number(orderData?.order_amount);

  const successPayment = payments.find(
    (p) => String(p?.payment_status || '').toUpperCase() === 'SUCCESS'
  );

  if (orderStatus === 'PAID' || successPayment) {
    if (
      Number.isFinite(orderAmount) &&
      Math.abs(orderAmount - expectedAmount) > 0.01
    ) {
      return {
        outcome: 'failed',
        cfOrderId,
        cfPaymentId: successPayment?.cf_payment_id ? String(successPayment.cf_payment_id) : undefined,
        reason: `Cashfree order amount mismatch (${orderAmount} vs expected ${expectedAmount}).`,
      };
    }

    return {
      outcome: 'paid',
      cfOrderId,
      cfPaymentId: successPayment?.cf_payment_id ? String(successPayment.cf_payment_id) : undefined,
    };
  }

  const failedPayment = payments.find((p) =>
    ['FAILED', 'CANCELLED', 'USER_DROPPED', 'VOID'].includes(
      String(p?.payment_status || '').toUpperCase()
    )
  );
  const pendingPayment = payments.find((p) =>
    ['PENDING', 'NOT_ATTEMPTED', 'FLAGGED'].includes(
      String(p?.payment_status || '').toUpperCase()
    )
  );

  if (
    ['EXPIRED', 'TERMINATED', 'CANCELLED'].includes(orderStatus) ||
    (failedPayment && !pendingPayment)
  ) {
    return {
      outcome: 'failed',
      cfOrderId,
      cfPaymentId: failedPayment?.cf_payment_id ? String(failedPayment.cf_payment_id) : undefined,
      reason:
        failedPayment?.payment_message ||
        failedPayment?.error_details?.error_description ||
        `Order ended with status ${orderStatus || failedPayment?.payment_status || 'FAILED'}.`,
    };
  }

  return {
    outcome: 'pending',
    cfOrderId,
    cfPaymentId: pendingPayment?.cf_payment_id ? String(pendingPayment.cf_payment_id) : undefined,
    reason: 'Payment is awaiting completion or confirmation from Cashfree.',
  };
}
