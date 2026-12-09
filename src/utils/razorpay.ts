import type { RazorpayConfigPublic } from '../types/portal.ts';

export interface RazorpayCheckoutSession {
  keyId: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  name: string;
  description: string;
  receiptId: string;
  prefill?: { name?: string; email?: string };
}

export class RazorpayCancelledError extends Error {
  readonly cancelled = true;
  constructor() {
    super('Razorpay checkout cancelled.');
    this.name = 'RazorpayCancelledError';
  }
}

export interface RazorpaySuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

function resolveRazorpayKeyId(razorpay?: RazorpayConfigPublic): string {
  return (razorpay?.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID || '').trim();
}

export function isRazorpayReady(razorpay?: RazorpayConfigPublic): boolean {
  return Boolean(razorpay?.enabled && resolveRazorpayKeyId(razorpay));
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, cb: (resp: { error?: { description?: string; reason?: string } }) => void) => void;
}

interface RazorpayConstructor {
  new (options: Record<string, unknown>): RazorpayInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let scriptPromise: Promise<void> | null = null;

function loadRazorpayCheckoutScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay checkout requires a browser environment.'));
  }
  if (window.Razorpay) {
    return Promise.resolve();
  }
  if (scriptPromise) {
    return scriptPromise;
  }

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => {
        scriptPromise = null;
        reject(new Error('Failed to load Razorpay Checkout SDK.'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Failed to load Razorpay Checkout SDK. Check network connection.'));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export async function openRazorpayCheckout(session: RazorpayCheckoutSession): Promise<RazorpaySuccessResponse> {
  const key = session.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID || '';
  if (!key) {
    throw new Error('Razorpay Key ID is missing. Configure Razorpay in Gateway Settings.');
  }

  await loadRazorpayCheckoutScript();
  const RazorpayCtor = window.Razorpay;
  if (!RazorpayCtor) {
    throw new Error('Razorpay Checkout SDK unavailable after script load.');
  }

  return new Promise<RazorpaySuccessResponse>((resolve, reject) => {
    let settled = false;
    const finishResolve = (val: RazorpaySuccessResponse) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const rzp = new RazorpayCtor({
      key,
      amount: session.amountPaise,
      currency: session.currency || 'INR',
      name: session.name || 'MONTAGE CORPORATION',
      description: session.description || 'Order Checkout',
      order_id: session.orderId,
      prefill: session.prefill,
      theme: { color: '#2ea8ff' },
      handler: (resp: Partial<RazorpaySuccessResponse>) => {
        if (!resp.razorpay_order_id || !resp.razorpay_payment_id || !resp.razorpay_signature) {
          finishReject(new Error('Razorpay returned incomplete payment verification data.'));
          return;
        }
        finishResolve({
          razorpay_order_id: resp.razorpay_order_id,
          razorpay_payment_id: resp.razorpay_payment_id,
          razorpay_signature: resp.razorpay_signature
        });
      },
      modal: {
        ondismiss: () => {
          finishReject(new RazorpayCancelledError());
        }
      }
    });

    rzp.on('payment.failed', (errResp) => {
      const msg = errResp?.error?.description || errResp?.error?.reason || 'Razorpay payment failed.';
      finishReject(new Error(msg));
    });

    rzp.open();
  });
}
