import crypto from 'node:crypto';
import type { YoupiConfigPublic } from './portalConfig.js';
import { decryptApiToken, encryptApiToken, sbFetch } from './supabase.js';

export interface StoredYoupiConfig {
  enabled?: boolean;
  apiUrl?: string;
  merchantId?: string;
  merchantKeyEnc?: string;
  webhookSecretEnc?: string;
  paymentMethod?: 'UPI' | 'MANUAL_UPI';
  autoFulfillOnObserved?: boolean;
}

function sanitizeGatewayUrl(raw: string): string {
  const clean = raw.trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) {
    throw new Error('YouPI-PG API URL must start with http:// or https://.');
  }
  return clean;
}

export async function loadYoupiSettings(): Promise<{
  enabled: boolean;
  apiUrl: string;
  merchantId: string;
  merchantKey: string;
  webhookSecret: string;
  paymentMethod: 'UPI' | 'MANUAL_UPI';
  autoFulfillOnObserved: boolean;
  stored: StoredYoupiConfig;
  publicConfig: YoupiConfigPublic;
}> {
  const rows = await sbFetch<{ key: string; value: StoredYoupiConfig }[]>(
    '/rest/v1/montage_config?key=eq.youpi_settings&select=key,value&limit=1'
  );
  const stored = (Array.isArray(rows) && rows[0]?.value) || {};

  const apiUrl = (stored.apiUrl || process.env.YOUPI_API_URL || '').trim().replace(/\/+$/, '');
  const merchantId = (stored.merchantId || process.env.YOUPI_MERCHANT_ID || '').trim();
  const decryptedKey = stored.merchantKeyEnc ? decryptApiToken(stored.merchantKeyEnc) : '';
  const merchantKey = (decryptedKey || process.env.YOUPI_MERCHANT_API_KEY || '').trim();
  const decryptedSecret = stored.webhookSecretEnc ? decryptApiToken(stored.webhookSecretEnc) : '';
  const webhookSecret = (decryptedSecret || process.env.YOUPI_WEBHOOK_SECRET || '').trim();
  const paymentMethod: 'UPI' | 'MANUAL_UPI' =
    stored.paymentMethod === 'MANUAL_UPI' ? 'MANUAL_UPI' : 'UPI';
  const autoFulfillOnObserved =
    typeof stored.autoFulfillOnObserved === 'boolean'
      ? stored.autoFulfillOnObserved
      : process.env.YOUPI_AUTO_FULFILL_OBSERVED === 'true';

  const hasRequired = Boolean(apiUrl && merchantId && merchantKey);
  const enabled =
    typeof stored.enabled === 'boolean'
      ? stored.enabled && hasRequired
      : process.env.YOUPI_ENABLED === 'true' && hasRequired;

  return {
    enabled,
    apiUrl,
    merchantId,
    merchantKey,
    webhookSecret,
    paymentMethod,
    autoFulfillOnObserved,
    stored,
    publicConfig: {
      enabled,
      apiUrl,
      merchantId,
      hasMerchantKey: Boolean(merchantKey),
      maskedMerchantKey: merchantKey ? `••••••••${merchantKey.slice(-4)}` : '',
      hasWebhookSecret: Boolean(webhookSecret),
      maskedWebhookSecret: webhookSecret ? `••••••••${webhookSecret.slice(-4)}` : '',
      paymentMethod,
      autoFulfillOnObserved
    }
  };
}

export async function saveYoupiSettings(params: {
  enabled?: boolean;
  apiUrl?: string;
  merchantId?: string;
  merchantKey?: string;
  webhookSecret?: string;
  paymentMethod?: 'UPI' | 'MANUAL_UPI';
  autoFulfillOnObserved?: boolean;
}): Promise<YoupiConfigPublic> {
  const current = await loadYoupiSettings();

  const nextUrl =
    typeof params.apiUrl === 'string'
      ? (params.apiUrl.trim() ? sanitizeGatewayUrl(params.apiUrl) : '')
      : current.apiUrl;

  const nextMerchantId =
    typeof params.merchantId === 'string' ? params.merchantId.trim() : current.merchantId;

  let nextKeyEnc = current.stored.merchantKeyEnc || '';
  if (typeof params.merchantKey === 'string') {
    const trimmed = params.merchantKey.trim();
    if (trimmed && !trimmed.startsWith('••••')) {
      nextKeyEnc = encryptApiToken(trimmed);
    }
  }

  let nextSecretEnc = current.stored.webhookSecretEnc || '';
  if (typeof params.webhookSecret === 'string') {
    const trimmed = params.webhookSecret.trim();
    if (trimmed && !trimmed.startsWith('••••')) {
      nextSecretEnc = encryptApiToken(trimmed);
    }
  }

  const nextMethod: 'UPI' | 'MANUAL_UPI' =
    params.paymentMethod === 'MANUAL_UPI'
      ? 'MANUAL_UPI'
      : params.paymentMethod === 'UPI'
        ? 'UPI'
        : current.paymentMethod;

  const nextValue: StoredYoupiConfig = {
    enabled: typeof params.enabled === 'boolean' ? params.enabled : current.stored.enabled ?? false,
    apiUrl: nextUrl,
    merchantId: nextMerchantId,
    merchantKeyEnc: nextKeyEnc,
    webhookSecretEnc: nextSecretEnc,
    paymentMethod: nextMethod,
    autoFulfillOnObserved:
      typeof params.autoFulfillOnObserved === 'boolean'
        ? params.autoFulfillOnObserved
        : current.autoFulfillOnObserved
  };

  await sbFetch('/rest/v1/montage_config?on_conflict=key', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      key: 'youpi_settings',
      value: nextValue,
      updated_at: new Date().toISOString()
    })
  });

  const refreshed = await loadYoupiSettings();
  return refreshed.publicConfig;
}

export async function createYoupiPaymentSession(params: {
  orderId: string;
  amountInr: number;
  returnUrl?: string;
  customer?: { name?: string; email?: string; phoneNumber?: string };
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<{
  paymentId: string;
  checkoutUrl: string;
  status: string;
  amountPaise: string;
}> {
  const cfg = await loadYoupiSettings();
  if (!cfg.enabled || !cfg.apiUrl || !cfg.merchantId || !cfg.merchantKey) {
    throw new Error('YouPI-PG gateway is not enabled or configured.');
  }

  const res = await fetch(`${cfg.apiUrl}/api/v1/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Merchant-Id': cfg.merchantId,
      'X-Merchant-Key': cfg.merchantKey,
      'Idempotency-Key': params.idempotencyKey || params.orderId
    },
    body: JSON.stringify({
      orderId: params.orderId,
      amount: Math.max(1, Number(params.amountInr) || 1).toFixed(2),
      currency: 'INR',
      method: cfg.paymentMethod,
      ...(params.returnUrl ? { returnUrl: params.returnUrl } : {}),
      ...(params.customer ? { customer: params.customer } : {}),
      ...(params.metadata ? { metadata: params.metadata } : {})
    }),
    signal: AbortSignal.timeout(15000)
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`YouPI-PG returned invalid JSON (HTTP ${res.status}).`);
  }

  if (!res.ok || !data.paymentId || !data.checkoutUrl) {
    throw new Error(
      (typeof data.message === 'string' && data.message) ||
        (typeof data.error === 'string' && data.error) ||
        `YouPI-PG payment creation failed (HTTP ${res.status}).`
    );
  }

  return {
    paymentId: String(data.paymentId),
    checkoutUrl: String(data.checkoutUrl),
    status: String(data.status || 'INITIATED'),
    amountPaise: String(data.amountPaise || '')
  };
}

export async function fetchYoupiPaymentStatus(paymentId: string): Promise<Record<string, unknown>> {
  const cfg = await loadYoupiSettings();
  if (!cfg.apiUrl || !cfg.merchantId || !cfg.merchantKey) {
    throw new Error('YouPI-PG gateway is not configured.');
  }

  const res = await fetch(`${cfg.apiUrl}/api/v1/payments/${encodeURIComponent(paymentId)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'X-Merchant-Id': cfg.merchantId,
      'X-Merchant-Key': cfg.merchantKey
    },
    signal: AbortSignal.timeout(12000)
  });

  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    throw new Error(String(data.error || data.message || `YouPI-PG status failed (HTTP ${res.status})`));
  }
  return data;
}

function timingSafeHexEqual(expectedHex: string, presentedRaw: string): boolean {
  const cleanPresented = presentedRaw.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanPresented)) return false;
  const a = Buffer.from(expectedHex.toLowerCase(), 'hex');
  const b = Buffer.from(cleanPresented, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyYoupiWebhookSignature(
  rawBody: string,
  headers: Headers,
  webhookSecret: string
): boolean {
  if (!webhookSecret) return false;

  const sigV2 = headers.get('x-gateway-signature-v2') || headers.get('X-Gateway-Signature-V2') || '';
  const ts = headers.get('x-gateway-timestamp') || headers.get('X-Gateway-Timestamp') || '';
  if (sigV2 && ts) {
    const tsNum = Number(ts);
    if (Number.isFinite(tsNum) && Math.abs(Date.now() - tsNum) > 5 * 60 * 1000) {
      return false;
    }
    const expectedV2 = crypto.createHmac('sha256', webhookSecret).update(`${ts}.${rawBody}`).digest('hex');
    if (timingSafeHexEqual(expectedV2, sigV2)) return true;
  }

  const sigV1 = headers.get('x-gateway-signature') || headers.get('X-Gateway-Signature') || '';
  if (!sigV1) return false;
  const expectedV1 = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
  return timingSafeHexEqual(expectedV1, sigV1);
}
