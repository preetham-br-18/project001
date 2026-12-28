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

export interface StandardRazorpayCheckoutParams {
  keyId: string;
  amount: number;
  currency?: string;
  name: string;
  description: string;
  orderId: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  notes?: Record<string, string>;
  onSuccess: (response: RazorpaySuccessResponse) => Promise<void> | void;
  onDismiss?: () => Promise<void> | void;
  onPaymentFailed?: (response: RazorpayFailedResponse) => Promise<void> | void;
}

/**
 * Shared Razorpay Standard Checkout launcher reused by both the VirIntern Store
 * and the VTU Exam Preparation Store so there is only one checkout implementation.
 */
export async function openRazorpayStandardCheckout(
  params: StandardRazorpayCheckoutParams
): Promise<{ opened: boolean; reason?: string }> {
  const loaded = await loadRazorpaySdk();
  if (!loaded || !window.Razorpay) {
    return {
      opened: false,
      reason: 'Razorpay Standard Checkout SDK could not be loaded.',
    };
  }
  const key = getPublicRazorpayKeyId(params.keyId);
  if (!key) {
    return {
      opened: false,
      reason: 'Razorpay public key is not configured.',
    };
  }

  let settled = false;
  const rzp = new window.Razorpay({
    key,
    amount: params.amount,
    currency: params.currency || 'INR',
    name: params.name,
    description: params.description,
    order_id: params.orderId,
    prefill: params.prefill,
    notes: params.notes,
    theme: { color: '#0A66C2' },
    handler: async (response) => {
      if (settled) return;
      settled = true;
      await params.onSuccess(response);
    },
    modal: {
      ondismiss: async () => {
        if (settled) return;
        settled = true;
        await params.onDismiss?.();
      },
    },
  });

  rzp.on('payment.failed', async (failEvent) => {
    if (settled) return;
    settled = true;
    await params.onPaymentFailed?.(failEvent);
  });

  rzp.open();
  return { opened: true };
}

