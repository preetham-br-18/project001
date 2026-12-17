import crypto from 'crypto';

export type RazorpayEnvironment = 'TEST' | 'LIVE';

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  env: RazorpayEnvironment;
  mode: 'sandbox' | 'production';
  configured: boolean;
}

function sanitizeEnvValue(raw: string | undefined, optionalPrefixKey?: string): string {
  let val = String(raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  if (optionalPrefixKey) {
    const prefixRegex = new RegExp(`^${optionalPrefixKey}\\s*=\\s*`, 'i');
    if (prefixRegex.test(val)) {
      val = val.replace(prefixRegex, '').trim();
      if (
        (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
        (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
      ) {
        val = val.slice(1, -1).trim();
      }
    }
  }
  return val;
}

export function maskRazorpayKeyId(keyId?: string | null): string {
  const clean = sanitizeEnvValue(keyId || '');
  if (!clean) return '(unset)';
  if (clean.length <= 12) return `${clean.slice(0, 4)}***`;
  return `${clean.slice(0, 9)}***${clean.slice(-3)}`;
}

export interface SafeRazorpayApiErrorInfo {
  httpStatus: number;
  razorpayStatusCode: number | null;
  code: string;
  description: string;
  reason?: string;
  source?: string;
  step?: string;
  clientMessage: string;
}

export function extractRazorpayApiErrorDetails(
  apiErr: any,
  fallbackMessage = 'Unable to create Razorpay payment order. Please check Razorpay API configuration and try again.'
): SafeRazorpayApiErrorInfo {
  const statusNum = Number(apiErr?.statusCode ?? apiErr?.status ?? apiErr?.error?.statusCode);
  const razorpayStatusCode = Number.isFinite(statusNum) && statusNum > 0 ? statusNum : null;
  const code = String(apiErr?.error?.code || apiErr?.code || 'RAZORPAY_API_ERROR').trim();
  const description = String(
    apiErr?.error?.description ||
      apiErr?.description ||
      apiErr?.message ||
      fallbackMessage
  ).trim();
  const reason = apiErr?.error?.reason ? String(apiErr.error.reason).trim() : undefined;
  const source = apiErr?.error?.source ? String(apiErr.error.source).trim() : undefined;
  const step = apiErr?.error?.step ? String(apiErr.error.step).trim() : undefined;

  let httpStatus = 500;
  let clientMessage = description || fallbackMessage;

  if (razorpayStatusCode === 401 || /authentication failed/i.test(description)) {
    httpStatus = 401;
    clientMessage =
      'Razorpay gateway authentication failed. Please verify RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in your server environment variables.';
  } else if (razorpayStatusCode && razorpayStatusCode >= 400 && razorpayStatusCode < 500) {
    httpStatus = razorpayStatusCode === 400 ? 400 : 502;
  } else if (razorpayStatusCode && razorpayStatusCode >= 500) {
    httpStatus = 502;
  }

  return {
    httpStatus,
    razorpayStatusCode,
    code,
    description,
    reason,
    source,
    step,
    clientMessage,
  };
}

export function getRazorpayConfig(
  sourceEnv: Record<string, string | undefined> = process.env
): RazorpayConfig {
  const keyId = sanitizeEnvValue(sourceEnv.RAZORPAY_KEY_ID, 'RAZORPAY_KEY_ID');
  const keySecret = sanitizeEnvValue(sourceEnv.RAZORPAY_KEY_SECRET, 'RAZORPAY_KEY_SECRET');
  const rawEnv = sanitizeEnvValue(sourceEnv.RAZORPAY_ENV || 'TEST', 'RAZORPAY_ENV').toUpperCase();
  const env: RazorpayEnvironment =
    rawEnv === 'LIVE' || rawEnv === 'PRODUCTION' ? 'LIVE' : 'TEST';
  const mode: 'sandbox' | 'production' = env === 'LIVE' ? 'production' : 'sandbox';

  return {
    keyId,
    keySecret,
    env,
    mode,
    configured: Boolean(keyId && keySecret),
  };
}

/**
 * Converts INR decimal price cleanly to integer paise.
 * Razorpay requires amount in smallest currency unit (paise), minimum 100 paise (INR 1.00).
 */
export function convertInrToPaise(amountInr: number): number {
  const num = Number(amountInr);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

/**
 * Generates a Razorpay-compliant receipt string (max 40 chars).
 */
export function buildRazorpayReceipt(purchaseId: string): string {
  const clean = String(purchaseId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 34);
  if (clean) {
    return `rcpt_${clean}`.slice(0, 40);
  }
  return `rcpt_${Date.now()}`.slice(0, 40);
}

/**
 * Verifies Razorpay Standard Checkout HMAC-SHA256 payment signature:
 * expected = hex(HMAC_SHA256(keySecret, `${orderId}|${paymentId}`))
 * Compared strictly via crypto.timingSafeEqual.
 */
export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  const orderId = String(params.orderId || '').trim();
  const paymentId = String(params.paymentId || '').trim();
  const signature = String(params.signature || '').trim().toLowerCase();
  const secret = String(params.keySecret || '').trim();

  if (!orderId || !paymentId || !signature || !secret) {
    return false;
  }
  if (!/^[a-f0-9]{64}$/.test(signature)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Verifies Razorpay Webhook X-Razorpay-Signature header against raw JSON request body:
 * expected = hex(HMAC_SHA256(webhookSecret, rawBody))
 */
export function verifyRazorpayWebhookSignature(params: {
  rawBody: string;
  signature: string;
  webhookSecret: string;
}): boolean {
  const rawBody = String(params.rawBody || '');
  const signature = String(params.signature || '').trim().toLowerCase();
  const secret = String(params.webhookSecret || '').trim();

  if (!rawBody || !signature || !secret) {
    return false;
  }
  if (!/^[a-f0-9]{64}$/.test(signature)) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export interface RazorpayReconcileResult {
  outcome: 'paid' | 'pending' | 'failed';
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  needsCapture?: boolean;
  reason?: string;
}

export function determineRazorpayPaymentOutcome(
  paymentObj: any,
  expectedOrderId: string,
  expectedAmountPaise: number
): RazorpayReconcileResult {
  if (!paymentObj || typeof paymentObj !== 'object') {
    return {
      outcome: 'pending',
      reason: 'Payment details could not be retrieved from Razorpay yet.',
    };
  }

  const rzpOrderId = paymentObj.order_id ? String(paymentObj.order_id).trim() : '';
  const rzpPaymentId = paymentObj.id ? String(paymentObj.id).trim() : '';
  const status = String(paymentObj.status || '').trim().toLowerCase();
  const currency = String(paymentObj.currency || '').trim().toUpperCase();
  const paidPaise = Number(paymentObj.amount);

  if (!rzpOrderId || rzpOrderId !== expectedOrderId) {
    return {
      outcome: 'failed',
      razorpayOrderId: rzpOrderId || undefined,
      razorpayPaymentId: rzpPaymentId || undefined,
      reason: 'Razorpay payment does not belong to the expected order.',
    };
  }

  if (currency !== 'INR') {
    return {
      outcome: 'failed',
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || undefined,
      reason: `Unexpected Razorpay payment currency (${currency || 'unknown'}).`,
    };
  }

  if (!Number.isFinite(paidPaise) || paidPaise !== expectedAmountPaise) {
    return {
      outcome: 'failed',
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || undefined,
      reason: `Razorpay payment amount mismatch (${paidPaise} paise vs expected ${expectedAmountPaise} paise).`,
    };
  }

  if (status === 'captured') {
    return {
      outcome: 'paid',
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || undefined,
    };
  }

  if (status === 'authorized') {
    return {
      outcome: 'paid',
      needsCapture: true,
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || undefined,
    };
  }

  if (status === 'created') {
    return {
      outcome: 'pending',
      razorpayOrderId: rzpOrderId,
      razorpayPaymentId: rzpPaymentId || undefined,
      reason: 'Payment is awaiting confirmation from Razorpay.',
    };
  }

  return {
    outcome: 'failed',
    razorpayOrderId: rzpOrderId,
    razorpayPaymentId: rzpPaymentId || undefined,
    reason:
      paymentObj.error_description ||
      paymentObj.error_reason ||
      `Razorpay payment ended with status ${status || 'failed'}.`,
  };
}
