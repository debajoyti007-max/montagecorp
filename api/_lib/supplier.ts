import { createHash } from 'node:crypto';
import {
  isUnlimitedStock,
  normalizePlatform,
  normalizeProductVariants,
  parseDurationDays,
  roundMoney,
  type ProductItem,
  type ProductVariant,
  type SupplierBalanceSnapshot,
  type SupplierConfigPublic
} from './portalConfig.js';
import { cachedFetch, invalidateCacheKey } from './cache.js';
import {
  decryptApiToken,
  encryptApiToken,
  invalidateConfigCache,
  invalidateProductsCache,
  loadConfigMap,
  sbFetch
} from './supabase.js';

interface StoredSupplierConfig {
  apiUrl?: string;
  tokenEnc?: string;
  defaultMarkupPercent?: number;
  lastSyncedAt?: string;
}

interface SupplierCatalogItem {
  duration_id: number;
  product_id: number;
  name: string;
  duration: string;
  price: number;
  is_custom: number;
  stock: number;
}

interface ExistingProductDbRow {
  id: string;
  name: string;
  platform: string;
  version: string;
  download_url: string;
  status: string;
  variants: unknown;
  sort_order?: number;
  supplier_product_id?: number | null;
  source?: string;
}

const DEFAULT_SUPPLIER_URL = 'https://sellerdashboard.store/api/v1';

function sanitizeSupplierUrl(raw: string): string {
  const clean = raw.trim().replace(/\/+$/, '');
  if (!clean) return DEFAULT_SUPPLIER_URL;
  if (!/^https:\/\//i.test(clean) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(clean)) {
    throw new Error('Supplier API URL must use HTTPS.');
  }
  return clean;
}

function makeProductSlug(productId: number, name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 42);
  return `sup-${productId}-${slug || 'item'}`;
}

export async function loadSupplierSettings(bypassCache = false): Promise<{
  apiUrl: string;
  token: string;
  publicConfig: SupplierConfigPublic;
  stored: StoredSupplierConfig;
}> {
  const map = await loadConfigMap(bypassCache);
  const stored = (map.supplier_settings as StoredSupplierConfig) || {};
  const apiUrl = (stored.apiUrl || process.env.SUPPLIER_API_URL || DEFAULT_SUPPLIER_URL).trim().replace(/\/+$/, '');
  const decrypted = stored.tokenEnc ? decryptApiToken(stored.tokenEnc) : '';
  const token = (decrypted || process.env.SUPPLIER_API_TOKEN || '').trim();
  const defaultMarkupPercent = Number.isFinite(Number(stored.defaultMarkupPercent))
    ? Math.max(0, Math.min(500, roundMoney(Number(stored.defaultMarkupPercent))))
    : 0;

  return {
    apiUrl,
    token,
    stored,
    publicConfig: {
      apiUrl,
      hasToken: Boolean(token),
      maskedToken: token ? `••••••••${token.slice(-4)}` : '',
      defaultMarkupPercent,
      lastSyncedAt: typeof stored.lastSyncedAt === 'string' ? stored.lastSyncedAt : ''
    }
  };
}

export async function saveSupplierSettings(params: {
  apiUrl?: string;
  apiToken?: string;
  defaultMarkupPercent?: number;
  lastSyncedAt?: string;
}): Promise<SupplierConfigPublic> {
  const current = await loadSupplierSettings();
  const nextUrl =
    typeof params.apiUrl === 'string' && params.apiUrl.trim()
      ? sanitizeSupplierUrl(params.apiUrl)
      : current.apiUrl;

  let nextTokenEnc = current.stored.tokenEnc || '';
  if (typeof params.apiToken === 'string') {
    const trimmed = params.apiToken.trim();
    if (trimmed && !trimmed.startsWith('••••')) {
      nextTokenEnc = encryptApiToken(trimmed);
    }
  }

  const nextMarkup =
    params.defaultMarkupPercent !== undefined && Number.isFinite(Number(params.defaultMarkupPercent))
      ? Math.max(0, Math.min(500, roundMoney(Number(params.defaultMarkupPercent))))
      : current.publicConfig.defaultMarkupPercent;

  const nextValue: StoredSupplierConfig = {
    apiUrl: nextUrl,
    tokenEnc: nextTokenEnc,
    defaultMarkupPercent: nextMarkup,
    lastSyncedAt: typeof params.lastSyncedAt === 'string' ? params.lastSyncedAt : current.publicConfig.lastSyncedAt
  };

  await sbFetch('/rest/v1/montage_config?on_conflict=key', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      key: 'supplier_settings',
      value: nextValue,
      updated_at: new Date().toISOString()
    })
  });

  invalidateConfigCache();
  const refreshed = await loadSupplierSettings(true);
  return refreshed.publicConfig;
}

export async function fetchSupplierCatalog(override?: {
  apiUrl?: string;
  token?: string;
  timeoutMs?: number;
}): Promise<SupplierCatalogItem[]> {
  const settings = await loadSupplierSettings();
  const apiUrl = sanitizeSupplierUrl(override?.apiUrl ?? settings.apiUrl);
  const token = (override?.token ?? settings.token).trim();

  if (!token) {
    throw new Error('Upstream SUPPLIER_API_TOKEN is not configured.');
  }

  const res = await fetch(`${apiUrl}/catalog.php`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-API-Token': token,
      Accept: 'application/json',
      'User-Agent': 'montage-corporation-server/2.0'
    },
    signal: AbortSignal.timeout(override?.timeoutMs ?? 15000)
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Supplier catalog returned invalid JSON (HTTP ${res.status}).`);
  }

  if (!res.ok || data.ok === false || data.success === false) {
    throw new Error(
      (typeof data.error === 'string' && data.error) ||
        (typeof data.message === 'string' && data.message) ||
        `Supplier catalog request failed (HTTP ${res.status}).`
    );
  }

  const rawCatalog = Array.isArray(data.catalog) ? data.catalog : Array.isArray(data.products) ? data.products : [];
  return rawCatalog
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      duration_id: Number(item.duration_id) || 0,
      product_id: Number(item.product_id) || 0,
      name: String(item.name || '').trim(),
      duration: String(item.duration || '').trim() || '1 Day',
      price: Math.max(0, roundMoney(Number(item.price) || 0)),
      is_custom: Number(item.is_custom) ? 1 : 0,
      stock: Math.max(0, Math.floor(Number(item.stock) || 0))
    }))
    .filter((item) => item.product_id > 0 && item.name.length > 0);
}

let activeCatalogSync: {
  configKey: string;
  promise: Promise<{ syncedCount: number; variantCount: number; lastSyncedAt: string }>;
} | null = null;

export async function syncSupplierCatalogToDb(options?: {
  forceResetPricing?: boolean;
  markupPercent?: number;
}): Promise<{
  syncedCount: number;
  variantCount: number;
  lastSyncedAt: string;
}> {
  const settings = await loadSupplierSettings(true);
  const credSig = createHash('sha256')
    .update(`${settings.apiUrl}|${settings.token}|${settings.publicConfig.defaultMarkupPercent}`)
    .digest('hex')
    .slice(0, 12);
  const configKey = `${credSig}:${Boolean(options?.forceResetPricing)}:${options?.markupPercent ?? 'default'}`;

  if (activeCatalogSync) {
    if (activeCatalogSync.configKey === configKey) {
      return activeCatalogSync.promise;
    }
    // Different supplier config saved while older sync is running: wait before starting fresh sync.
    await activeCatalogSync.promise.catch(() => {});
    return syncSupplierCatalogToDb(options);
  }

  const syncEntry: {
    configKey: string;
    promise: Promise<{ syncedCount: number; variantCount: number; lastSyncedAt: string }>;
  } = {
    configKey,
    promise: performSyncSupplierCatalogToDb(settings, options).finally(() => {
      if (activeCatalogSync === syncEntry) {
        activeCatalogSync = null;
      }
    })
  };
  activeCatalogSync = syncEntry;
  return syncEntry.promise;
}

async function performSyncSupplierCatalogToDb(
  settings: Awaited<ReturnType<typeof loadSupplierSettings>>,
  options?: {
    forceResetPricing?: boolean;
    markupPercent?: number;
  }
): Promise<{
  syncedCount: number;
  variantCount: number;
  lastSyncedAt: string;
}> {
  const [supplierItems, existingRows] = await Promise.all([
    fetchSupplierCatalog({ apiUrl: settings.apiUrl, token: settings.token }),
    sbFetch<ExistingProductDbRow[]>(
      '/rest/v1/montage_products?select=id,name,platform,version,download_url,status,variants,sort_order,supplier_product_id,source'
    )
  ]);

  if (supplierItems.length === 0) {
    throw new Error('Supplier API returned an empty catalog. Sync aborted to prevent catalog wipe.');
  }

  const markup =
    options?.markupPercent !== undefined && Number.isFinite(Number(options.markupPercent))
      ? Math.max(0, Math.min(500, roundMoney(Number(options.markupPercent))))
      : settings.publicConfig.defaultMarkupPercent;

  const grouped = new Map<number, { name: string; items: SupplierCatalogItem[] }>();
  for (const item of supplierItems) {
    const existingGroup = grouped.get(item.product_id);
    if (existingGroup) {
      existingGroup.items.push(item);
    } else {
      grouped.set(item.product_id, { name: item.name, items: [item] });
    }
  }

  const bySupId = new Map<number, ExistingProductDbRow>();
  const byName = new Map<string, ExistingProductDbRow>();
  for (const row of existingRows ?? []) {
    if (typeof row.supplier_product_id === 'number') {
      bySupId.set(row.supplier_product_id, row);
    }
    byName.set(row.name.trim().toLowerCase(), row);
  }

  const nowIso = new Date().toISOString();
  const upsertPayloads: Record<string, unknown>[] = [];
  const activeProductIds = new Set<string>();
  let sortIdx = 1;
  let variantCount = 0;

  for (const [supProdId, group] of grouped.entries()) {
    const existing = bySupId.get(supProdId) ?? byName.get(group.name.toLowerCase());
    const id = existing?.id || makeProductSlug(supProdId, group.name);
    activeProductIds.add(id);

    const prevVariants = normalizeProductVariants(existing?.variants);
    const nextVariants: ProductVariant[] = group.items
      .map((item) => {
        const prevVar = prevVariants.find(
          (v) => v.durationId === item.duration_id || v.slot.toLowerCase() === item.duration.toLowerCase()
        );
        const supPrice = roundMoney(item.price);
        const computedRetail = roundMoney(supPrice * (1 + markup / 100));
        const priceUsd =
          !options?.forceResetPricing && prevVar && prevVar.priceUsd >= 0 && existing
            ? roundMoney(prevVar.priceUsd)
            : computedRetail;

        return {
          id: `dur-${item.duration_id}`,
          slot: item.duration,
          label: `${item.duration} — $${priceUsd.toFixed(2)}`,
          days: parseDurationDays(item.duration),
          priceUsd,
          supplierPriceUsd: supPrice,
          durationId: item.duration_id,
          stock: item.stock,
          isCustom: item.is_custom === 1
        };
      })
      .sort((a, b) => a.days - b.days || a.priceUsd - b.priceUsd);

    variantCount += nextVariants.length;

    upsertPayloads.push({
      id,
      name: group.name,
      platform: existing?.platform ? normalizePlatform(existing.platform) : normalizePlatform(group.name),
      version: existing?.version || '1.0.0',
      download_url: existing?.download_url || '',
      status:
        existing?.status === 'MAINTENANCE' || existing?.status === 'INACTIVE' || existing?.status === 'ACTIVE'
          ? existing.status
          : 'ACTIVE',
      variants: nextVariants,
      sort_order: existing?.sort_order ?? sortIdx,
      supplier_product_id: supProdId,
      source: 'supplier',
      updated_at: nowIso
    });
    sortIdx += 1;
  }

  await sbFetch('/rest/v1/montage_products?on_conflict=id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(upsertPayloads)
  });

  // Archive supplier rows missing from upstream response without breaking existing license FKs
  for (const row of existingRows ?? []) {
    if (row.source !== 'supplier' || activeProductIds.has(row.id)) continue;
    const refs = await sbFetch<{ id: string }[]>(
      `/rest/v1/montage_licenses?product_id=eq.${encodeURIComponent(row.id)}&select=id&limit=1`
    );
    if (Array.isArray(refs) && refs.length > 0) {
      await sbFetch(`/rest/v1/montage_products?id=eq.${encodeURIComponent(row.id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'INACTIVE', updated_at: nowIso })
      });
    } else {
      await sbFetch(`/rest/v1/montage_products?id=eq.${encodeURIComponent(row.id)}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' }
      });
    }
  }

  await saveSupplierSettings({
    ...(options?.markupPercent !== undefined ? { defaultMarkupPercent: markup } : {}),
    lastSyncedAt: nowIso
  });

  invalidateProductsCache();
  invalidateConfigCache();

  return {
    syncedCount: upsertPayloads.length,
    variantCount,
    lastSyncedAt: nowIso
  };
}

export async function callSupplierGenerateKey(params: {
  durationId?: number;
  productId?: number;
  quantity: number;
  idempotencyKey: string;
}): Promise<{ keys: string[]; raw: Record<string, unknown> }> {
  const settings = await loadSupplierSettings();
  const token = settings.token.trim();
  if (!token) {
    throw new Error('Supplier API token is not configured on the server.');
  }

  const useDurationEndpoint =
    typeof params.durationId === 'number' && Number.isInteger(params.durationId) && params.durationId >= 0;
  const endpoint = useDurationEndpoint ? 'generate_key.php' : 'generate.php';
  const payload = useDurationEndpoint
    ? {
        duration_id: params.durationId,
        quantity: Math.max(1, Math.floor(params.quantity || 1)),
        idempotency_key: params.idempotencyKey
      }
    : {
        product_id: params.productId,
        quantity: Math.max(1, Math.floor(params.quantity || 1)),
        idempotency_key: params.idempotencyKey
      };

  const res = await fetch(`${settings.apiUrl}/${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-API-Token': token,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'montage-corporation-server/2.0'
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000)
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Supplier endpoint returned invalid JSON (HTTP ${res.status}).`);
  }

  if (!res.ok || data.ok === false || data.success === false || typeof data.error === 'string') {
    throw new Error(
      (typeof data.error === 'string' && data.error) ||
        (typeof data.message === 'string' && data.message) ||
        `Supplier key generation failed (HTTP ${res.status}).`
    );
  }

  const rawDataObj = data.data && typeof data.data === 'object' ? (data.data as Record<string, unknown>) : null;
  const candidateArrays = [data.keys, data.licenses, rawDataObj?.keys, rawDataObj?.licenses];
  const keys: string[] = [];

  for (const arr of candidateArrays) {
    if (!Array.isArray(arr)) continue;
    for (const item of arr) {
      if (typeof item === 'string' && item.trim()) {
        keys.push(item.trim());
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        const val = rec.key ?? rec.license_key ?? rec.code;
        if (typeof val === 'string' && val.trim()) {
          keys.push(val.trim());
        }
      }
    }
    if (keys.length > 0) break;
  }

  if (keys.length === 0) {
    const single = data.key ?? data.license_key ?? rawDataObj?.key ?? rawDataObj?.license_key;
    if (typeof single === 'string' && single.trim()) {
      keys.push(single.trim());
    }
  }

  if (keys.length === 0) {
    throw new Error((typeof data.message === 'string' && data.message) || 'Supplier response contained no license keys.');
  }

  return { keys, raw: data };
}

function extractNumericBalance(obj: Record<string, unknown> | null | undefined): number | null {
  if (!obj || typeof obj !== 'object') return null;
  const candidates = [
    obj.balance,
    obj.balance_usd,
    obj.wallet,
    obj.credits,
    obj.credit,
    obj.amount
  ];
  for (const raw of candidates) {
    const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (Number.isFinite(num)) return roundMoney(num);
  }
  return null;
}

export async function fetchSupplierBalance(bypassCache = false): Promise<SupplierBalanceSnapshot> {
  const settings = await loadSupplierSettings(bypassCache);
  const token = settings.token.trim();

  if (!token) {
    return {
      available: false,
      error: 'Upstream supplier API token is not configured.',
      syncedAt: new Date().toISOString()
    };
  }

  const credDigest = createHash('sha256').update(`${settings.apiUrl}|${token}`).digest('hex').slice(0, 16);

  return cachedFetch<SupplierBalanceSnapshot>(
    `supplier_balance:${credDigest}`,
    20_000,
    async () => {
      try {
        const safeApiUrl = sanitizeSupplierUrl(settings.apiUrl);
        const res = await fetch(`${safeApiUrl}/balance.php`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-API-Token': token,
            Accept: 'application/json',
            'User-Agent': 'montage-corporation-server/2.0'
          },
          signal: AbortSignal.timeout(5000)
        });
        const syncedAt = new Date().toISOString();
        const text = await res.text();
        let data: Record<string, unknown> = {};
        try {
          data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
        } catch {
          return { available: false, error: `Invalid supplier balance response (HTTP ${res.status}).`, syncedAt };
        }

        if (!res.ok || data.ok === false || data.success === false) {
          const errObj = data.error && typeof data.error === 'object' ? (data.error as Record<string, unknown>) : null;
          const msg =
            (errObj && typeof errObj.message === 'string' && errObj.message) ||
            (typeof data.error === 'string' && data.error) ||
            (typeof data.message === 'string' && data.message) ||
            `Supplier balance unavailable (HTTP ${res.status}).`;
          return { available: false, error: msg, syncedAt };
        }

        const nested =
          (data.data && typeof data.data === 'object' ? (data.data as Record<string, unknown>) : null) ||
          (data.user && typeof data.user === 'object' ? (data.user as Record<string, unknown>) : null) ||
          (data.account && typeof data.account === 'object' ? (data.account as Record<string, unknown>) : null);

        const bal = extractNumericBalance(data) ?? extractNumericBalance(nested);
        if (bal === null) {
          return { available: false, error: 'Supplier balance field missing in response.', syncedAt };
        }

        return {
          available: true,
          balanceUsd: bal,
          currency: typeof data.currency === 'string' && data.currency.trim() ? data.currency.trim().toUpperCase() : 'USD',
          syncedAt
        };
      } catch (err) {
        return {
          available: false,
          error: err instanceof Error ? err.message : 'Unable to reach supplier balance endpoint.',
          syncedAt: new Date().toISOString()
        };
      }
    },
    bypassCache
  );
}

const LIVE_STOCK_TTL_MS = 20_000;
const AUTO_SYNC_MAX_AGE_MS = 10 * 60_000;
const AUTO_SYNC_COOLDOWN_MS = 5 * 60_000;
let lastAutoSyncTriggerAt = 0;

function makeLiveStockCacheKey(apiUrl: string, token: string): string {
  const digest = createHash('sha256').update(`${apiUrl}|${token}`).digest('hex').slice(0, 16);
  return `live_supplier_stock:${digest}`;
}

export async function invalidateLiveStockCache(): Promise<void> {
  try {
    const settings = await loadSupplierSettings();
    if (settings.token) {
      invalidateCacheKey(makeLiveStockCacheKey(settings.apiUrl, settings.token));
    }
  } catch {
    // Ignore cache invalidation errors when supplier config is unavailable
  }
}

export async function overlayLiveSupplierStocks(
  products: ProductItem[],
  bypassCache = false
): Promise<ProductItem[]> {
  if (products.length === 0 || !products.some((p) => typeof p.supplierProductId === 'number')) {
    return products;
  }

  let settings: Awaited<ReturnType<typeof loadSupplierSettings>>;
  try {
    settings = await loadSupplierSettings(bypassCache);
  } catch {
    return products;
  }

  const token = settings.token.trim();
  if (!token) {
    return products;
  }

  const cacheKey = makeLiveStockCacheKey(settings.apiUrl, token);
  let liveItems: SupplierCatalogItem[] = [];
  try {
    liveItems = await cachedFetch<SupplierCatalogItem[]>(
      cacheKey,
      LIVE_STOCK_TTL_MS,
      () => fetchSupplierCatalog({ apiUrl: settings.apiUrl, token, timeoutMs: 4000 }),
      bypassCache
    );
  } catch (err) {
    console.warn('Live supplier stock overlay failed, falling back to DB snapshot:', err instanceof Error ? err.message : err);
    return products;
  }

  if (!Array.isArray(liveItems) || liveItems.length === 0) {
    return products;
  }

  const byDurKey = new Map<string, SupplierCatalogItem>();
  const bySlotKey = new Map<string, SupplierCatalogItem>();
  const liveProdIds = new Set<number>();
  for (const item of liveItems) {
    liveProdIds.add(item.product_id);
    byDurKey.set(`${item.product_id}:${item.duration_id}`, item);
    bySlotKey.set(`${item.product_id}:${item.duration.toLowerCase()}`, item);
  }

  const knownSupIds = new Set<number>();
  const overlaid = products.map((prod) => {
    if (typeof prod.supplierProductId !== 'number') return prod;
    const supId = prod.supplierProductId;
    knownSupIds.add(supId);
    return {
      ...prod,
      variants: prod.variants.map((v) => {
        const match =
          (typeof v.durationId === 'number' ? byDurKey.get(`${supId}:${v.durationId}`) : undefined) ??
          bySlotKey.get(`${supId}:${v.slot.toLowerCase()}`);
        if (!match) return v;
        const nextStock = match.stock;
        const nextCustom = match.is_custom === 1;
        return {
          ...v,
          stock: nextStock,
          isCustom: nextCustom,
          inStock: nextCustom || nextStock > 0
        };
      })
    };
  });

  // Trigger non-blocking background full sync when upstream introduces new products or DB sync is stale
  const supUrl = (process.env.SUPABASE_URL || '').trim();
  const isMockEnv = !supUrl || supUrl.includes('mock') || process.env.NODE_ENV === 'test';
  if (!isMockEnv) {
    let hasNewSupplierProduct = false;
    for (const pid of liveProdIds) {
      if (!knownSupIds.has(pid)) {
        hasNewSupplierProduct = true;
        break;
      }
    }
    const lastSyncMs = settings.publicConfig.lastSyncedAt ? Date.parse(settings.publicConfig.lastSyncedAt) : 0;
    const isSyncStale = !Number.isFinite(lastSyncMs) || Date.now() - lastSyncMs > AUTO_SYNC_MAX_AGE_MS;
    if ((hasNewSupplierProduct || isSyncStale) && Date.now() - lastAutoSyncTriggerAt > AUTO_SYNC_COOLDOWN_MS) {
      lastAutoSyncTriggerAt = Date.now();
      void syncSupplierCatalogToDb().catch((syncErr) => {
        console.warn('Background supplier catalog sync failed:', syncErr instanceof Error ? syncErr.message : syncErr);
      });
    }
  }

  return overlaid;
}

export async function applyLivePostMintStockUpdate(
  productId: string,
  durationId: number | undefined,
  planSlot: string,
  qty: number
): Promise<void> {
  await invalidateLiveStockCache();
  invalidateProductsCache();

  const supUrl = (process.env.SUPABASE_URL || '').trim();
  if (!supUrl || supUrl.includes('mock') || process.env.NODE_ENV === 'test') {
    return;
  }

  try {
    const rows = await sbFetch<{ id: string; variants: unknown }[]>(
      `/rest/v1/montage_products?id=eq.${encodeURIComponent(productId)}&select=id,variants&limit=1`
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return;
    const variants = normalizeProductVariants(row.variants);
    let updated = false;
    const nextVariants = variants.map((v) => {
      const matched =
        (typeof durationId === 'number' && v.durationId === durationId) ||
        v.slot.toLowerCase() === planSlot.toLowerCase();
      if (!matched || v.isCustom || typeof v.stock !== 'number' || isUnlimitedStock(v.stock)) {
        return v;
      }
      updated = true;
      return {
        ...v,
        stock: Math.max(0, v.stock - Math.max(1, qty))
      };
    });

    if (updated) {
      await sbFetch(`/rest/v1/montage_products?id=eq.${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          variants: nextVariants,
          updated_at: new Date().toISOString()
        })
      });
      invalidateProductsCache();
    }
  } catch (err) {
    console.warn('Post-mint DB stock update skipped:', err instanceof Error ? err.message : err);
  }
}

export function stripSupplierMarginsForReseller(products: ProductItem[]): ProductItem[] {
  return products.map((p) => ({
    ...p,
    supplierProductId: undefined,
    source: undefined,
    variants: p.variants.map((v) => ({
      id: v.id,
      slot: v.slot,
      label: v.label,
      days: v.days,
      priceUsd: v.priceUsd,
      stock: v.stock,
      inStock: Boolean(v.isCustom || v.stock === undefined || v.stock > 0),
      isCustom: v.isCustom
    }))
  }));
}

export function stripSupplierMarginsForPublic(products: ProductItem[]): ProductItem[] {
  return products.map((p) => ({
    ...p,
    supplierProductId: undefined,
    source: undefined,
    variants: p.variants.map((v) => ({
      id: v.id,
      slot: v.slot,
      label: v.label,
      days: v.days,
      priceUsd: v.priceUsd,
      inStock: Boolean(v.isCustom || v.stock === undefined || v.stock > 0),
      isCustom: v.isCustom
    }))
  }));
}
