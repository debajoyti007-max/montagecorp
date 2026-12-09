import Razorpay from 'razorpay';
import { validatePaymentVerification, validateWebhookSignature } from 'razorpay/dist/utils/razorpay-utils.js';
import type { RazorpayConfigPublic } from './portalConfig.js';
import { decryptApiToken, encryptApiToken, HttpError, invalidateConfigCache, loadConfigMap, sbFetch } from './supabase.js';

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

interface StoredRazorpayConfig {
  enabled?: boolean;
  keyId?: string;
  keySecretEnc?: string;
  webhookSecretEnc?: string;
}

function isValidRazorpayKeyId(keyId: string): boolean {
  return /^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId.trim());
}

function razorpayAuthHeader(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

export async function loadRazorpaySettings(bypassCache = false): Promise<{
  enabled: boolean;
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  stored: StoredRazorpayConfig;
  publicConfig: RazorpayConfigPublic;
}> {
  const map = await loadConfigMap(bypassCache);
  const stored = (map.razorpay_settings as StoredRazorpayConfig) || {};

  const keyId = (stored.keyId || process.env.RAZORPAY_KEY_ID || '').trim();
  const decryptedSecret = stored.keySecretEnc ? decryptApiToken(stored.keySecretEnc) : '';
  const keySecret = (decryptedSecret || process.env.RAZORPAY_KEY_SECRET || '').trim();
  const decryptedWebhook = stored.webhookSecretEnc ? decryptApiToken(stored.webhookSecretEnc) : '';
  const webhookSecret = (decryptedWebhook || process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();

  const hasRequired = Boolean(keyId && keySecret);
  const envEnabled = process.env.RAZORPAY_ENABLED !== 'false';
  const enabled =
    typeof stored.enabled === 'boolean'
      ? stored.enabled && hasRequired
      : envEnabled && hasRequired;

  return {
    enabled,
    keyId,
    keySecret,
    webhookSecret,
    stored,
    publicConfig: {
      enabled,
      keyId,
      hasKeySecret: Boolean(keySecret),
      maskedKeySecret: keySecret ? `••••••••${keySecret.slice(-4)}` : '',
      hasWebhookSecret: Boolean(webhookSecret),
      maskedWebhookSecret: webhookSecret ? `••••••••${webhookSecret.slice(-4)}` : ''
    }
  };
}

export async function saveRazorpaySettings(params: {
  enabled?: boolean;
  keyId?: string;
  keySecret?: string;
  webhookSecret?: string;
}): Promise<RazorpayConfigPublic> {
  const current = await loadRazorpaySettings();

  const nextKeyId =
    typeof params.keyId === 'string' ? params.keyId.trim() : current.keyId;
  if (nextKeyId && !isValidRazorpayKeyId(nextKeyId)) {
    throw new Error('Invalid Razorpay Key ID (expected rzp_test_... or rzp_live_...).');
  }

  let nextKeySecretEnc = current.stored.keySecretEnc || '';
  if (typeof params.keySecret === 'string') {
    const trimmed = params.keySecret.trim();
    if (trimmed && !trimmed.startsWith('••••')) {
      nextKeySecretEnc = encryptApiToken(trimmed);
    }
  }

  let nextWebhookEnc = current.stored.webhookSecretEnc || '';
  if (typeof params.webhookSecret === 'string') {
    const trimmed = params.webhookSecret.trim();
    if (trimmed && !trimmed.startsWith('••••')) {
      nextWebhookEnc = encryptApiToken(trimmed);
    }
  }

  const nextValue: StoredRazorpayConfig = {
    enabled: typeof params.enabled === 'boolean' ? params.enabled : current.stored.enabled ?? false,
    keyId: nextKeyId,
    keySecretEnc: nextKeySecretEnc,
    webhookSecretEnc: nextWebhookEnc
  };

  await sbFetch('/rest/v1/montage_config?on_conflict=key', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      key: 'razorpay_settings',
      value: nextValue,
      updated_at: new Date().toISOString()
    })
  });

  invalidateConfigCache();
  const refreshed = await loadRazorpaySettings(true);
  return refreshed.publicConfig;
}

async function razorpayFetch<T>(
  path: string,
  cfg: { keyId: string; keySecret: string },
  init: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${RAZORPAY_API_BASE}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: razorpayAuthHeader(cfg.keyId, cfg.keySecret),
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {})
    },
    signal: AbortSignal.timeout(15000)
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Razorpay returned invalid JSON (HTTP ${res.status}).`);
  }

  if (!res.ok) {
    const errObj = data.error as Record<string, unknown> | undefined;
    const rawMsg =
      (errObj && typeof errObj.description === 'string' && errObj.description) ||
      (typeof data.message === 'string' && data.message) ||
      `Razorpay API request failed (HTTP ${res.status}).`;
    const msg =
      res.status === 401
        ? 'Razorpay API authentication failed — check Key ID and Key Secret in Gateway Settings.'
        : rawMsg;
    throw new HttpError(msg, res.status >= 400 && res.status < 500 && res.status !== 401 ? 400 : 500);
  }

  return data as T;
}

export async function createRazorpayOrder(params: {
  receipt: string;
  amountInr: number;
  notes?: Record<string, string>;
}): Promise<{
  razorpayOrderId: string;
  amountPaise: number;
  currency: 'INR';
  status: string;
  keyId: string;
}> {
  const cfg = await loadRazorpaySettings(true);
  if (!cfg.enabled || !cfg.keyId || !cfg.keySecret) {
    throw new HttpError('Razorpay payment gateway is not enabled or configured.', 400);
  }

  const rawPaise = Math.round((Number(params.amountInr) || 0) * 100);
  if (!Number.isFinite(rawPaise) || rawPaise < 100) {
    throw new HttpError('Minimum Razorpay order amount is ₹1.00 (100 paise).', 400);
  }
  const amountPaise = rawPaise;
  // Touch Razorpay SDK reference so package version & utils stay bound cleanly
  void Razorpay.VERSION;
  const data = await razorpayFetch<{
    id?: string;
    amount?: number;
    currency?: string;
    status?: string;
  }>('/orders', cfg, {
    method: 'POST',
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: params.receipt.slice(0, 40),
      payment_capture: 1,
      ...(params.notes ? { notes: params.notes } : {})
    })
  });

  if (!data.id) {
    throw new Error('Razorpay order creation returned no order ID.');
  }

  return {
    razorpayOrderId: String(data.id),
    amountPaise: Number(data.amount) || amountPaise,
    currency: 'INR',
    status: String(data.status || 'created'),
    keyId: cfg.keyId
  };
}

export interface RazorpayPaymentEntity {
  id: string;
  order_id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  method?: string;
  captured?: boolean;
}

export async function fetchRazorpayPayment(paymentId: string): Promise<RazorpayPaymentEntity> {
  const cfg = await loadRazorpaySettings(true);
  if (!cfg.keyId || !cfg.keySecret) {
    throw new Error('Razorpay payment gateway is not configured.');
  }
  return razorpayFetch<RazorpayPaymentEntity>(`/payments/${encodeURIComponent(paymentId)}`, cfg);
}

export async function fetchRazorpayOrderPayments(orderId: string): Promise<RazorpayPaymentEntity[]> {
  const cfg = await loadRazorpaySettings(true);
  if (!cfg.keyId || !cfg.keySecret) {
    throw new Error('Razorpay payment gateway is not configured.');
  }
  const data = await razorpayFetch<{ items?: RazorpayPaymentEntity[] }>(
    `/orders/${encodeURIComponent(orderId)}/payments`,
    cfg
  );
  return Array.isArray(data.items) ? data.items : [];
}

export function verifyRazorpayCheckoutSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  if (!params.orderId || !params.paymentId || !params.signature || !params.keySecret) return false;
  return validatePaymentVerification(
    { order_id: params.orderId, payment_id: params.paymentId },
    params.signature.trim(),
    params.keySecret
  );
}

export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  webhookSecret: string
): boolean {
  if (!rawBody || !signatureHeader || !webhookSecret) return false;
  return validateWebhookSignature(rawBody, signatureHeader.trim(), webhookSecret);
}
