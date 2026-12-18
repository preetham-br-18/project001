export interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailedResponse {
  error?: {
    code?: string;
    description?: string;
    source?: string;
    step?: string;
    reason?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notes?: Record<string, string>;
  theme?: {
    color?: string;
  };
  modal?: {
    ondismiss?: () => void;
    confirm_close?: boolean;
    escape?: boolean;
  };
  handler: (response: RazorpaySuccessResponse) => void;
}

export interface RazorpayCheckoutInstance {
  open: () => void;
  on: (event: 'payment.failed', handler: (response: RazorpayFailedResponse) => void) => void;
  close?: () => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckoutInstance;
  }
}

const RAZORPAY_CHECKOUT_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';
const PENDING_RAZORPAY_VERIFY_KEY = 'virintern_pending_razorpay_verify';

export function loadRazorpaySdk(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_CHECKOUT_SCRIPT_URL}"]`
    );

    if (existing && existing.dataset.rzpFailed !== 'true') {
      if (window.Razorpay) {
        finish(true);
        return;
      }
      const timeoutId = window.setTimeout(() => {
        finish(Boolean(window.Razorpay));
      }, 10000);
      existing.addEventListener(
        'load',
        () => {
          window.clearTimeout(timeoutId);
          finish(Boolean(window.Razorpay));
        },
        { once: true }
      );
      existing.addEventListener(
        'error',
        () => {
          window.clearTimeout(timeoutId);
          existing.dataset.rzpFailed = 'true';
          finish(false);
        },
        { once: true }
      );
      return;
    }

    if (existing && existing.dataset.rzpFailed === 'true') {
      existing.remove();
    }

    const script = document.createElement('script');
    script.src = RAZORPAY_CHECKOUT_SCRIPT_URL;
    script.async = true;
    const timeoutId = window.setTimeout(() => {
      finish(Boolean(window.Razorpay));
    }, 10000);
    script.onload = () => {
      window.clearTimeout(timeoutId);
      finish(Boolean(window.Razorpay));
    };
    script.onerror = () => {
      window.clearTimeout(timeoutId);
      script.dataset.rzpFailed = 'true';
      finish(false);
    };
    document.body.appendChild(script);
  });
}

export interface StoredRazorpayVerificationPayload {
  purchaseId: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
  productName?: string;
  customerEmail?: string;
}

export function savePendingRazorpayVerification(payload: StoredRazorpayVerificationPayload): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(PENDING_RAZORPAY_VERIFY_KEY, JSON.stringify(payload));
  } catch {}
}

export function readPendingRazorpayVerification(
  purchaseIdOrOrderId?: string
): StoredRazorpayVerificationPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_RAZORPAY_VERIFY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredRazorpayVerificationPayload;
    if (!parsed?.purchaseId || !parsed?.razorpay_payment_id || !parsed?.razorpay_signature) {
      return null;
    }
    if (
      purchaseIdOrOrderId &&
      parsed.purchaseId !== purchaseIdOrOrderId &&
      parsed.razorpay_order_id !== purchaseIdOrOrderId
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getPublicRazorpayKeyId(serverKeyId?: string): string {
  const fromServer = String(serverKeyId || '').trim();
  if (fromServer) return fromServer;
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return String(metaEnv?.VITE_RAZORPAY_KEY_ID || '').trim();
}

export function clearPendingRazorpayVerification(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(PENDING_RAZORPAY_VERIFY_KEY);
  } catch {}
}
