import type {
  AccountPermissions,
  BuyerOrderRecord,
  DepositTier,
  PortalBootstrapPayload,
  PortalRole,
  ProductItem,
  ShopBotConfig,
  SystemConfig
} from '../types/portal.ts';
import type { RazorpayCheckoutSession, RazorpaySuccessResponse } from '../utils/razorpay.ts';
import { createClientIdempotencyKey } from '../utils/async.ts';

const TOKEN_STORAGE_KEY = 'montage_session_token_v2';
const PUBLIC_CATALOG_CACHE_KEY = 'montage_public_catalog_v1';
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
const LONG_REQUEST_TIMEOUT_MS = 45_000;
const INFLIGHT_BOOTSTRAP = new Map<string, Promise<PortalBootstrapPayload>>();

function hashSessionScope(token: string): string {
  if (!token) return 'anon';
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `sess_${(h >>> 0).toString(16)}`;
}

export function invalidateBootstrapDedup(): void {
  INFLIGHT_BOOTSTRAP.clear();
}

declare global {
  interface Window {
    __MONTAGE_PUBLIC_PREFETCH__?: Promise<PortalBootstrapPayload | null>;
  }
}

export function readPublicBootstrapCache(): Partial<PortalBootstrapPayload> | null {
  try {
    const raw = window.localStorage.getItem(PUBLIC_CATALOG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PortalBootstrapPayload>;
    if (!parsed || !Array.isArray(parsed.products) || parsed.products.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writePublicBootstrapCache(payload: PortalBootstrapPayload): void {
  try {
    const safeSubset = {
      products: payload.products,
      system: payload.system,
      razorpay: payload.razorpay,
      depositTiers: payload.depositTiers
    };
    window.localStorage.setItem(PUBLIC_CATALOG_CACHE_KEY, JSON.stringify(safeSubset));
  } catch {
    // Ignore storage quota errors
  }
}

export function getSessionToken(): string {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function setSessionToken(token: string): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota issues
  }
}

async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<T> {
  const token = getSessionToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  let timedOut = false;
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer =
    typeof window !== 'undefined' && timeoutMs > 0
      ? window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  let res: Response;
  let text = '';
  try {
    res = await fetch(path, { ...init, headers, signal: controller.signal });
    text = await res.text();
  } catch (err) {
    if (timedOut) {
      throw new Error('Request timed out. Please check your connection and try again.');
    }
    throw err;
  } finally {
    if (timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(timer);
    }
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    if (res.status === 429) {
      const retryHeader = res.headers.get('retry-after');
      const waitSec = retryHeader ? Number(retryHeader) : 0;
      throw new Error(
        waitSec > 0
          ? `Too many requests. Please wait ${waitSec} second${waitSec === 1 ? '' : 's'} and try again.`
          : 'Too many requests. Please slow down and try again.'
      );
    }
    throw new Error(`HTTP ${res.status}`);
  }

  if (res.status === 429) {
    const retrySec =
      typeof json.retryAfterSeconds === 'number' && json.retryAfterSeconds > 0
        ? json.retryAfterSeconds
        : Number(res.headers.get('retry-after') || 0);
    const rateMsg =
      typeof json.error === 'string' && json.error
        ? json.error
        : retrySec > 0
          ? `Too many requests. Please wait ${retrySec} second${retrySec === 1 ? '' : 's'} and try again.`
          : 'Too many requests. Please wait a moment and try again.';
    throw new Error(rateMsg);
  }

  if (!res.ok || json.success === false) {
    const msg =
      typeof json.error === 'string'
        ? json.error
        : typeof json.message === 'string'
          ? json.message
          : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  if ((init.method || 'GET').toUpperCase() !== 'GET') {
    invalidateBootstrapDedup();
  }
  return json as T;
}

export const portalApi = {
  async fetchBootstrap(fresh = false): Promise<PortalBootstrapPayload> {
    const sessionToken = getSessionToken();
    const dedupKey = `${fresh ? 'fresh' : 'default'}:${hashSessionScope(sessionToken)}`;
    const existing = INFLIGHT_BOOTSTRAP.get(dedupKey);
    if (existing) {
      return existing;
    }

    const load = (async () => {
      if (!sessionToken && !fresh) {
        const prefetched = window.__MONTAGE_PUBLIC_PREFETCH__;
        if (prefetched) {
          delete window.__MONTAGE_PUBLIC_PREFETCH__;
          const early = await prefetched;
          if (early && Array.isArray(early.products)) {
            writePublicBootstrapCache(early);
            return early;
          }
        }
        const res = await apiRequest<PortalBootstrapPayload>('/api/portal/public');
        writePublicBootstrapCache(res);
        return res;
      }

      const res = await apiRequest<PortalBootstrapPayload>(
        fresh ? '/api/portal/state?fresh=1' : '/api/portal/state',
        {},
        fresh ? 30_000 : DEFAULT_REQUEST_TIMEOUT_MS
      );
      if (sessionToken && !res.user) {
        setSessionToken('');
      }
      if ((!sessionToken || !res.user) && res && Array.isArray(res.products)) {
        writePublicBootstrapCache(res);
      }
      return res;
    })().finally(() => {
      if (INFLIGHT_BOOTSTRAP.get(dedupKey) === load) {
        INFLIGHT_BOOTSTRAP.delete(dedupKey);
      }
    });

    INFLIGHT_BOOTSTRAP.set(dedupKey, load);
    return load;
  },

  async login(username: string, password: string): Promise<{ sessionToken: string; role: PortalRole }> {
    const res = await apiRequest<{ sessionToken: string; user: { role: PortalRole } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    setSessionToken(res.sessionToken);
    return { sessionToken: res.sessionToken, role: res.user.role };
  },

  async registerBuyer(payload: {
    username: string;
    email: string;
    password: string;
  }): Promise<{ sessionToken: string; role: PortalRole }> {
    const res = await apiRequest<{ sessionToken: string; user: { role: PortalRole } }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    setSessionToken(res.sessionToken);
    return { sessionToken: res.sessionToken, role: res.user?.role ?? 'buyer' };
  },

  setupOwner(payload: { setupKey: string; username: string; email: string; password: string }): Promise<{ success: boolean; username: string }> {
    return apiRequest('/api/auth/setup-owner', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async logout(): Promise<void> {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    } finally {
      setSessionToken('');
    }
  },

  generateKeys(payload: {
    productId: string;
    planSlot: string;
    durationId?: number;
    quantity: number;
    devicesMax: number;
    prefix: string;
    idempotencyKey?: string;
  }): Promise<{ keys: string[]; totalCostUsd: number; remainingBalanceUsd: number }> {
    return apiRequest(
      '/api/keys/generate',
      {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          idempotencyKey: payload.idempotencyKey || createClientIdempotencyKey('gen')
        })
      },
      LONG_REQUEST_TIMEOUT_MS
    );
  },

  keyAction(payload: {
    action: 'pause' | 'reset_hwid' | 'ban' | 'unban' | 'delete';
    licenseKey: string;
  }): Promise<{ success: boolean }> {
    return apiRequest('/api/keys/action', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  submitDeposit(payload: {
    tier: DepositTier;
    method: string;
  }): Promise<{ success: boolean; paymentId?: string; status?: string; razorpay?: RazorpayCheckoutSession }> {
    return apiRequest(
      '/api/deposits',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'create', ...payload })
      },
      0
    );
  },

  verifyDepositRazorpay(payload: RazorpaySuccessResponse): Promise<{
    success: boolean;
    fulfilled: boolean;
    balanceUsd?: number;
  }> {
    return apiRequest(
      '/api/deposits',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'verify_razorpay', ...payload })
      },
      LONG_REQUEST_TIMEOUT_MS
    );
  },

  syncDepositRazorpay(razorpayOrderId: string): Promise<{
    success: boolean;
    fulfilled: boolean;
    balanceUsd?: number;
  }> {
    return apiRequest(
      '/api/deposits',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'sync_razorpay', razorpayOrderId })
      },
      LONG_REQUEST_TIMEOUT_MS
    );
  },

  cancelDepositRazorpay(razorpayOrderId: string): Promise<{
    success: boolean;
    cancelled: boolean;
    fulfilled: boolean;
    balanceUsd?: number;
  }> {
    return apiRequest('/api/deposits', {
      method: 'POST',
      body: JSON.stringify({ action: 'cancel_razorpay', razorpayOrderId })
    });
  },

  reviewDeposit(payload: {
    depositId: string;
    decision: 'COMPLETED' | 'REJECTED';
  }): Promise<{ success: boolean }> {
    return apiRequest(
      '/api/admin/action',
      {
        method: 'POST',
        body: JSON.stringify({ type: 'review_deposit', ...payload })
      },
      0
    );
  },

  reviewBuyerOrder(payload: {
    orderId: string;
    decision: 'COMPLETED' | 'REJECTED';
  }): Promise<{ success: boolean; key?: string }> {
    return apiRequest(
      '/api/admin/action',
      {
        method: 'POST',
        body: JSON.stringify({ type: 'review_order', ...payload })
      },
      0
    );
  },

  createAccount(payload: {
    username: string;
    email: string;
    password: string;
    role: 'reseller' | 'buyer';
    initialBalanceUsd: number;
    permissions: AccountPermissions;
    discountPercent?: number;
    allowedProducts?: string[];
  }): Promise<{ success: boolean }> {
    return apiRequest(
      '/api/accounts/manage',
      {
        method: 'POST',
        body: JSON.stringify({ type: 'create', ...payload })
      },
      0
    );
  },

  updateAccountPermissions(
    targetUsername: string,
    permissions: AccountPermissions,
    discountPercent?: number,
    allowedProducts?: string[]
  ): Promise<{ success: boolean }> {
    return apiRequest('/api/accounts/manage', {
      method: 'POST',
      body: JSON.stringify({ type: 'permissions', targetUsername, permissions, discountPercent, allowedProducts })
    });
  },

  adjustBalance(targetUsername: string, amountUsd: number, mode: 'add' | 'set'): Promise<{ success: boolean }> {
    return apiRequest(
      '/api/accounts/manage',
      {
        method: 'POST',
        body: JSON.stringify({ type: 'balance', targetUsername, amountUsd, mode })
      },
      0
    );
  },

  toggleBanAccount(targetUsername: string, action: 'BAN' | 'UNBAN'): Promise<{ success: boolean }> {
    return apiRequest('/api/accounts/manage', {
      method: 'POST',
      body: JSON.stringify({ type: 'ban', targetUsername, action })
    });
  },

  saveCatalogProduct(product: ProductItem): Promise<{ success: boolean }> {
    return apiRequest('/api/admin/action', {
      method: 'POST',
      body: JSON.stringify({ type: 'save_product', product })
    });
  },

  saveSystemConfig(system: Partial<SystemConfig>): Promise<{ success: boolean }> {
    return apiRequest('/api/admin/action', {
      method: 'POST',
      body: JSON.stringify({ type: 'save_system', system })
    });
  },

  syncSupplierCatalog(): Promise<{ syncedCount: number; variantCount: number; lastSyncedAt: string }> {
    return apiRequest(
      '/api/admin/action',
      {
        method: 'POST',
        body: JSON.stringify({ type: 'sync_supplier' })
      },
      LONG_REQUEST_TIMEOUT_MS
    );
  },

  applyCatalogMarkup(markupPercent: number): Promise<{ syncedCount: number; variantCount: number; lastSyncedAt: string }> {
    return apiRequest(
      '/api/admin/action',
      {
        method: 'POST',
        body: JSON.stringify({ type: 'apply_markup', markupPercent })
      },
      LONG_REQUEST_TIMEOUT_MS
    );
  },

  saveSupplierConfig(supplier: {
    apiUrl?: string;
    apiToken?: string;
    defaultMarkupPercent?: number;
  }): Promise<{ success: boolean }> {
    return apiRequest('/api/admin/action', {
      method: 'POST',
      body: JSON.stringify({ type: 'save_supplier', supplier })
    });
  },

  saveRazorpayConfig(razorpay: {
    enabled?: boolean;
    keyId?: string;
    keySecret?: string;
    webhookSecret?: string;
  }): Promise<{ success: boolean }> {
    return apiRequest('/api/admin/action', {
      method: 'POST',
      body: JSON.stringify({ type: 'save_razorpay', razorpay })
    });
  },

  saveShopBot(shopBot: ShopBotConfig): Promise<{ success: boolean }> {
    return apiRequest('/api/portal/settings', {
      method: 'POST',
      body: JSON.stringify({ type: 'shop_bot', shopBot })
    });
  },

  rotateApiKey(): Promise<{ apiKey: string }> {
    return apiRequest('/api/portal/settings', {
      method: 'POST',
      body: JSON.stringify({ type: 'rotate_api_key' })
    });
  },

  updatePassword(newPassword: string): Promise<{ success: boolean }> {
    return apiRequest('/api/portal/settings', {
      method: 'POST',
      body: JSON.stringify({ type: 'password', newPassword })
    });
  },

  verifyBuyerKey(licenseKey: string): Promise<{
    valid: boolean;
    key: string;
    productName: string;
    plan: string;
    status: string;
    expiresAt: string | null;
    devicesUsed: number;
    devicesMax: number;
    hwidBound: boolean;
    downloadUrl: string;
    allowSelfReset: boolean;
  }> {
    return apiRequest('/api/buyer/public', {
      method: 'POST',
      body: JSON.stringify({ action: 'verify', licenseKey })
    });
  },

  resetBuyerHwid(licenseKey: string): Promise<{ success: boolean }> {
    return apiRequest('/api/buyer/public', {
      method: 'POST',
      body: JSON.stringify({ action: 'reset_hwid', licenseKey })
    });
  },

  placeBuyerOrder(payload: {
    productId: string;
    planSlot: string;
    buyerEmail: string;
    method: string;
    idempotencyKey?: string;
  }): Promise<{ order: BuyerOrderRecord; razorpay?: RazorpayCheckoutSession; remainingBalanceUsd?: number }> {
    return apiRequest(
      '/api/buyer/public',
      {
        method: 'POST',
        body: JSON.stringify({
          action: 'order',
          ...payload,
          idempotencyKey: payload.idempotencyKey || createClientIdempotencyKey('ord')
        })
      },
      LONG_REQUEST_TIMEOUT_MS
    );
  },

  submitBuyerDeposit(payload: {
    tier: DepositTier;
    method: string;
  }): Promise<{ success: boolean; paymentId: string; status: string; razorpay?: RazorpayCheckoutSession }> {
    return apiRequest(
      '/api/buyer/public',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'deposit', ...payload })
      },
      0
    );
  },

  verifyBuyerRazorpay(payload: RazorpaySuccessResponse): Promise<{
    success: boolean;
    fulfilled: boolean;
    kind: 'buyer_order' | 'deposit';
    order?: BuyerOrderRecord;
    balanceUsd?: number;
  }> {
    return apiRequest(
      '/api/buyer/public',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'verify_razorpay', ...payload })
      },
      LONG_REQUEST_TIMEOUT_MS
    );
  },

  syncBuyerRazorpay(params: { orderId?: string; razorpayOrderId?: string }): Promise<{
    success: boolean;
    fulfilled: boolean;
    kind: 'buyer_order' | 'deposit';
    order?: BuyerOrderRecord;
    balanceUsd?: number;
  }> {
    return apiRequest(
      '/api/buyer/public',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'sync_razorpay', ...params })
      },
      LONG_REQUEST_TIMEOUT_MS
    );
  },

  cancelBuyerRazorpay(params: { orderId?: string; razorpayOrderId?: string }): Promise<{
    success: boolean;
    cancelled: boolean;
    fulfilled: boolean;
    order?: BuyerOrderRecord;
    balanceUsd?: number;
  }> {
    return apiRequest('/api/buyer/public', {
      method: 'POST',
      body: JSON.stringify({ action: 'cancel_razorpay', ...params })
    });
  },

  trackBuyerOrder(orderId: string, buyerEmail: string): Promise<{ order: BuyerOrderRecord }> {
    return apiRequest('/api/buyer/public', {
      method: 'POST',
      body: JSON.stringify({ action: 'track_order', orderId, buyerEmail })
    });
  }
};
