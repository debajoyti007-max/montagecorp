import crypto from 'node:crypto';
import { cachedFetch, invalidateCacheKey } from './cache.js';
import {
  DEFAULT_SHOP_BOT,
  DEFAULT_SYSTEM_CONFIG,
  isUnlimitedStock,
  mapPermissionsFromDb,
  normalizePlatform,
  normalizeProductVariants,
  normalizeRole,
  roundMoney,
  sanitizePrefix,
  type AccountPermissions,
  type PortalRole,
  type ProductItem,
  type ProductVariant,
  type ShopBotConfig,
  type SystemConfig
} from './portalConfig.js';
import { applyLivePostMintStockUpdate, callSupplierGenerateKey, overlayLiveSupplierStocks } from './supplier.js';

export interface DbAccountRow {
  id: string;
  username: string;
  email: string;
  role: string;
  balance_usd: number | string;
  uplink: string;
  status: string;
  permissions: Record<string, unknown>;
  discount_percent?: number | string;
  allowed_products?: unknown;
  api_key_hash?: string;
  api_key_enc?: string;
  created_at?: string;
}

interface DbProductRow {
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

export interface SessionActor {
  id: string;
  username: string;
  email: string;
  role: PortalRole;
  balanceUsd: number;
  uplink: string;
  status: string;
  permissions: AccountPermissions;
  discountPercent: number;
  allowedProducts: string[];
  sessionToken: string;
}

const KEY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function getSupabaseEnv(): { url: string; secretKey: string } {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const secretKey = (process.env.SUPABASE_SECRET_KEY || '').trim();
  if (!url || !secretKey) {
    throw new Error('Server configuration missing SUPABASE_URL or SUPABASE_SECRET_KEY.');
  }
  return { url, secretKey };
}

function deriveCipherKey(): Buffer {
  const { secretKey } = getSupabaseEnv();
  return crypto.createHash('sha256').update(`montage-corp-cipher:${secretKey}`).digest();
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ah = crypto.createHash('sha256').update(a).digest();
  const bh = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ah, bh);
}

export function encryptApiToken(plain: string): string {
  const key = deriveCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}.${tag.toString('hex')}.${encrypted.toString('hex')}`;
}

export function decryptApiToken(payload: string): string {
  try {
    const parts = payload.split('.');
    if (parts.length !== 3) return '';
    const [ivHex, tagHex, bodyHex] = parts;
    const key = deriveCipherKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const plain = Buffer.concat([decipher.update(Buffer.from(bodyHex, 'hex')), decipher.final()]);
    return plain.toString('utf8');
  } catch {
    return '';
  }
}

function generateSecureRandomSegment(len: number): string {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
  }
  return out;
}

export function formatLicenseKey(prefix: string): string {
  const clean = sanitizePrefix(prefix);
  return `${clean}-${generateSecureRandomSegment(4)}-${generateSecureRandomSegment(4)}-${generateSecureRandomSegment(4)}`;
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

export class HttpError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

export function errorResponse(message: string, status = 400, extra?: Record<string, unknown>): Response {
  return jsonResponse({ success: false, error: message, ...(extra ?? {}) }, status);
}

export function handleRouteError(
  label: string,
  err: unknown,
  fallbackMessage: string,
  fallbackStatus = 500,
  exposeUnexpectedMessage = false
): Response {
  const status = err instanceof HttpError ? err.status : fallbackStatus;
  if (!(err instanceof HttpError) || err.status >= 500) {
    console.error(`${label} error:`, err);
  }
  const message =
    err instanceof HttpError || exposeUnexpectedMessage
      ? err instanceof Error && err.message
        ? err.message
        : fallbackMessage
      : fallbackMessage;
  return errorResponse(message, status);
}

export async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
  maxBytes = 128 * 1024
): Promise<T> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new HttpError('Request payload too large.', 413);
    }
  }

  let text = '';
  if (request.body) {
    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new HttpError('Request payload too large.', 413);
          }
          text += decoder.decode(value, { stream: true });
        }
      }
      text += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  } else {
    text = await request.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new HttpError('Request payload too large.', 413);
    }
  }

  try {
    if (!text.trim()) return {} as T;
    return JSON.parse(text) as T;
  } catch {
    return {} as T;
  }
}

export function extractBearerToken(request: Request): string {
  const header = request.headers.get('authorization') || request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : '';
}

export function getOriginFromRequest(request: Request): string {
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
  const proto = request.headers.get('x-forwarded-proto') || 'https';
  if (host) return `${proto}://${host}`;
  try {
    return new URL(request.url).origin;
  } catch {
    return '';
  }
}

export async function sbFetch<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const { url, secretKey } = getSupabaseEnv();
  const headers = new Headers(init.headers);
  headers.set('apikey', secretKey);
  headers.set('Authorization', `Bearer ${secretKey}`);
  headers.set('User-Agent', 'montage-corporation-server/2.0');
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${url}${path}`, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(12_000)
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    const msg =
      parsed && typeof parsed === 'object' && 'message' in parsed && typeof (parsed as { message: unknown }).message === 'string'
        ? (parsed as { message: string }).message
        : `Supabase error HTTP ${res.status}`;
    throw new Error(msg);
  }
  return parsed as T;
}

export async function sbRpc<T = Record<string, unknown>>(fnName: string, params: Record<string, unknown>): Promise<T> {
  return sbFetch<T>(`/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    body: JSON.stringify(params)
  });
}

function mapAccountToActor(row: DbAccountRow, sessionToken = ''): SessionActor {
  const role = normalizeRole(row.role);
  const rawDisc = Number(row.discount_percent);
  const discountPercent =
    role === 'owner'
      ? 0
      : Number.isFinite(rawDisc)
        ? Math.min(90, Math.max(0, roundMoney(rawDisc)))
        : 0;
  const allowedProducts = Array.isArray(row.allowed_products)
    ? row.allowed_products.map((v) => String(v).trim()).filter(Boolean)
    : [];

  return {
    id: row.id,
    username: row.username,
    email: row.email ?? '',
    role,
    balanceUsd: roundMoney(Number(row.balance_usd) || 0),
    uplink: row.uplink || 'system',
    status: String(row.status || 'ACTIVE').toUpperCase(),
    permissions: mapPermissionsFromDb(row.permissions, role),
    discountPercent,
    allowedProducts,
    sessionToken
  };
}

export async function resolveSessionAccount(request: Request): Promise<SessionActor | null> {
  const token = extractBearerToken(request);
  if (!token) return null;

  const sessions = await sbFetch<{
    account_id: string;
    expires_at: string;
    account?: DbAccountRow | DbAccountRow[] | null;
  }[]>(
    `/rest/v1/montage_sessions?session_token=eq.${encodeURIComponent(token)}&select=account_id,expires_at,account:montage_accounts(id,username,email,role,balance_usd,uplink,status,permissions,discount_percent,allowed_products,created_at)&limit=1`
  );
  const session = Array.isArray(sessions) ? sessions[0] : null;
  if (!session || new Date(session.expires_at).getTime() <= Date.now()) {
    return null;
  }

  let acc = Array.isArray(session.account) ? session.account[0] ?? null : session.account ?? null;
  if (!acc && session.account_id) {
    const accounts = await sbFetch<DbAccountRow[]>(
      `/rest/v1/montage_accounts?id=eq.${encodeURIComponent(session.account_id)}&select=id,username,email,role,balance_usd,uplink,status,permissions,discount_percent,allowed_products,created_at&limit=1`
    );
    acc = Array.isArray(accounts) ? accounts[0] ?? null : null;
  }
  if (!acc || String(acc.status || '').toUpperCase() === 'BANNED') return null;

  return mapAccountToActor(acc, token);
}

export async function resolveApiKeyAccount(apiKey: string): Promise<SessionActor | null> {
  if (!apiKey || apiKey.length < 12) return null;
  const incomingHash = hashToken(apiKey);
  const accounts = await sbFetch<DbAccountRow[]>(
    `/rest/v1/montage_accounts?api_key_hash=eq.${encodeURIComponent(incomingHash)}&select=id,username,email,role,balance_usd,uplink,status,permissions,discount_percent,allowed_products,api_key_hash,created_at&limit=1`
  );
  const acc = Array.isArray(accounts) ? accounts[0] : null;
  if (!acc || !acc.api_key_hash || !timingSafeEqualStr(incomingHash, acc.api_key_hash)) {
    return null;
  }
  if (String(acc.status || '').toUpperCase() === 'BANNED') return null;
  return mapAccountToActor(acc, '');
}

export function invalidateProductsCache(): void {
  invalidateCacheKey('products');
}

export function invalidateConfigCache(): void {
  invalidateCacheKey('config_map');
}

export async function loadProducts(bypassCache = false): Promise<ProductItem[]> {
  const dbProducts = await cachedFetch<ProductItem[]>(
    'products',
    45_000,
    async () => {
      const rows = await sbFetch<DbProductRow[]>(
        '/rest/v1/montage_products?select=id,name,platform,version,download_url,status,variants,sort_order,supplier_product_id,source&order=sort_order.asc,created_at.asc'
      );
      return (rows ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        platform: normalizePlatform(r.platform),
        version: r.version || '1.0.0',
        downloadUrl: r.download_url || '',
        status: (r.status === 'MAINTENANCE' || r.status === 'INACTIVE' ? r.status : 'ACTIVE') as ProductItem['status'],
        supplierProductId: typeof r.supplier_product_id === 'number' ? r.supplier_product_id : null,
        source: (r.source === 'manual' ? 'manual' : 'supplier') as ProductItem['source'],
        variants: normalizeProductVariants(r.variants)
      }));
    },
    bypassCache
  );
  return overlayLiveSupplierStocks(dbProducts, bypassCache);
}

export async function loadConfigMap(bypassCache = false): Promise<Record<string, Record<string, unknown>>> {
  return cachedFetch(
    'config_map',
    45_000,
    async () => {
      const rows = await sbFetch<{ key: string; value: Record<string, unknown> }[]>(
        '/rest/v1/montage_config?key=in.(system_settings,supplier_settings)&select=key,value'
      );
      const out: Record<string, Record<string, unknown>> = {};
      for (const row of rows ?? []) {
        if (row?.key && row.value && typeof row.value === 'object') {
          out[row.key] = row.value;
        }
      }
      return out;
    },
    bypassCache
  );
}

export async function loadSystemConfig(bypassCache = false): Promise<SystemConfig> {
  const map = await loadConfigMap(bypassCache);
  const stored = map.system_settings as Partial<SystemConfig> | undefined;
  if (!stored) {
    return { ...DEFAULT_SYSTEM_CONFIG };
  }
  const minTopupUsd =
    typeof stored.minTopupUsd === 'number' && Number.isFinite(stored.minTopupUsd) && stored.minTopupUsd >= 1
      ? Math.min(1000, roundMoney(stored.minTopupUsd))
      : DEFAULT_SYSTEM_CONFIG.minTopupUsd ?? 1;
  const maxTopupUsdRaw =
    typeof stored.maxTopupUsd === 'number' && Number.isFinite(stored.maxTopupUsd) && stored.maxTopupUsd >= 1
      ? Math.min(5000, roundMoney(stored.maxTopupUsd))
      : DEFAULT_SYSTEM_CONFIG.maxTopupUsd ?? 100;
  return {
    brandName:
      typeof stored.brandName === 'string' && stored.brandName.trim()
        ? stored.brandName.trim()
        : DEFAULT_SYSTEM_CONFIG.brandName,
    apiBaseUrl: typeof stored.apiBaseUrl === 'string' ? stored.apiBaseUrl.trim() : DEFAULT_SYSTEM_CONFIG.apiBaseUrl,
    usdtToInrRate:
      typeof stored.usdtToInrRate === 'number' && Number.isFinite(stored.usdtToInrRate) && stored.usdtToInrRate > 0
        ? roundMoney(stored.usdtToInrRate)
        : DEFAULT_SYSTEM_CONFIG.usdtToInrRate,
    allowBuyerSelfHwidReset:
      typeof stored.allowBuyerSelfHwidReset === 'boolean'
        ? stored.allowBuyerSelfHwidReset
        : DEFAULT_SYSTEM_CONFIG.allowBuyerSelfHwidReset,
    maintenanceMode:
      typeof stored.maintenanceMode === 'boolean' ? stored.maintenanceMode : DEFAULT_SYSTEM_CONFIG.maintenanceMode,
    minTopupUsd,
    maxTopupUsd: Math.max(minTopupUsd, maxTopupUsdRaw)
  };
}

export async function loadShopBotForUser(username: string): Promise<ShopBotConfig> {
  const rows = await sbFetch<{
    bot_username: string;
    bot_token: string;
    enabled: boolean;
    notify_on_key_mint: boolean;
    notify_on_deposit: boolean;
    notify_on_low_balance: boolean;
    low_balance_threshold_usd: number | string;
    welcome_message: string;
  }[]>(
    `/rest/v1/montage_shop_bots?username=eq.${encodeURIComponent(username.toLowerCase())}&limit=1`
  );
  const r = Array.isArray(rows) ? rows[0] : null;
  if (!r) return { ...DEFAULT_SHOP_BOT };
  return {
    botUsername: r.bot_username || DEFAULT_SHOP_BOT.botUsername,
    botToken: r.bot_token ? `••••••••${r.bot_token.slice(-4)}` : '',
    enabled: Boolean(r.enabled),
    notifyOnKeyMint: Boolean(r.notify_on_key_mint),
    notifyOnDeposit: Boolean(r.notify_on_deposit),
    notifyOnLowBalance: Boolean(r.notify_on_low_balance),
    lowBalanceThresholdUsd: roundMoney(Number(r.low_balance_threshold_usd) || 2),
    welcomeMessage: r.welcome_message || DEFAULT_SHOP_BOT.welcomeMessage
  };
}

export function isInDownline(
  accounts: DbAccountRow[],
  actorUsername: string,
  targetUsername: string,
  includeSelf: boolean
): boolean {
  const actor = actorUsername.trim().toLowerCase();
  const target = targetUsername.trim().toLowerCase();
  if (!actor || !target) return false;
  if (includeSelf && actor === target) return true;

  const actorRow = accounts.find((a) => a.username.trim().toLowerCase() === actor);
  if (actorRow?.role.trim().toLowerCase() === 'owner') {
    return includeSelf || target !== actor;
  }

  const byUplink = new Map<string, string[]>();
  for (const row of accounts) {
    const up = (row.uplink || '').trim().toLowerCase();
    const uname = row.username.trim().toLowerCase();
    if (!up || !uname) continue;
    const list = byUplink.get(up) ?? [];
    list.push(uname);
    byUplink.set(up, list);
  }

  const visited = new Set<string>([actor]);
  const queue: string[] = [actor];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const child of byUplink.get(cur) ?? []) {
      if (child === target) return true;
      if (!visited.has(child)) {
        visited.add(child);
        queue.push(child);
      }
    }
  }
  return false;
}

export async function mintLicenseKeys(params: {
  actor: SessionActor;
  productId?: string;
  planSlot?: string;
  durationId?: number;
  quantity?: number;
  devicesMax?: number;
  prefix?: string;
  idempotencyKey?: string;
}): Promise<{
  keys: string[];
  totalCostUsd: number;
  supplierCostUsd: number;
  profitUsd: number;
  remainingBalanceUsd: number;
  product: string;
  plan: string;
  idempotent: boolean;
}> {
  const { actor } = params;
  if (actor.role !== 'owner' && !actor.permissions.generateKeys) {
    throw new Error('Permission denied: Key generation is disabled for your account.');
  }

  const products = await loadProducts();
  const activeProducts = products.filter((p) => p.status === 'ACTIVE');
  if (activeProducts.length === 0) {
    throw new Error('No active products available in catalog. Sync supplier catalog first.');
  }

  const reqProd = (params.productId || '').trim().toLowerCase();
  let selectedProduct: ProductItem | undefined;
  let selectedVariant: ProductVariant | undefined;

  if (!reqProd && typeof params.durationId === 'number' && Number.isInteger(params.durationId)) {
    for (const p of activeProducts) {
      const match = p.variants.find((v) => v.durationId === params.durationId);
      if (match) {
        selectedProduct = p;
        selectedVariant = match;
        break;
      }
    }
  }

  if (!selectedProduct) {
    selectedProduct = reqProd
      ? activeProducts.find(
          (p) =>
            p.id.toLowerCase() === reqProd ||
            p.name.toLowerCase() === reqProd ||
            (typeof p.supplierProductId === 'number' && String(p.supplierProductId) === reqProd)
        )
      : activeProducts[0];
  }

  if (!selectedProduct) {
    throw new Error(`Product "${params.productId}" not found or inactive.`);
  }

  if (actor.role !== 'owner' && actor.allowedProducts.length > 0 && !actor.allowedProducts.includes(selectedProduct.id)) {
    throw new Error(`Product "${selectedProduct.name}" is not enabled for your reseller tier.`);
  }

  const variants = selectedProduct.variants;
  if (variants.length === 0) {
    throw new Error(`No duration plans available for ${selectedProduct.name}.`);
  }

  if (!selectedVariant) {
    if (typeof params.durationId === 'number' && Number.isInteger(params.durationId)) {
      const bySupDur = variants.find((v) => v.durationId === params.durationId);
      if (bySupDur) {
        selectedVariant = bySupDur;
      } else if (
        variants.every((v) => v.durationId === undefined) &&
        params.durationId >= 0 &&
        params.durationId < variants.length
      ) {
        selectedVariant = variants[params.durationId];
      } else {
        throw new Error(`Invalid duration_id ${params.durationId} for ${selectedProduct.name}.`);
      }
    } else if (typeof params.planSlot === 'string' && params.planSlot.trim()) {
      const targetPlan = params.planSlot.trim().toLowerCase();
      const matched = variants.find(
        (v) => v.slot.toLowerCase() === targetPlan || v.id.toLowerCase() === targetPlan
      );
      if (!matched) {
        throw new Error(`Invalid plan "${params.planSlot}" for ${selectedProduct.name}.`);
      }
      selectedVariant = matched;
    } else {
      selectedVariant = variants[0];
    }
  }

  const qty = Math.min(20, Math.max(1, Math.floor(Number(params.quantity) || 1)));
  const isSupplierBacked =
    typeof selectedVariant.durationId === 'number' || typeof selectedProduct.supplierProductId === 'number';
  const devicesMax = isSupplierBacked ? 1 : Math.min(300, Math.max(1, Math.floor(Number(params.devicesMax) || 1)));

  if (
    isSupplierBacked &&
    !selectedVariant.isCustom &&
    !isUnlimitedStock(selectedVariant.stock) &&
    selectedVariant.stock !== undefined &&
    selectedVariant.stock < qty
  ) {
    // Re-check live supplier catalog once before rejecting on stale cached stock
    const requestedDurId = selectedVariant.durationId;
    const requestedSlot = selectedVariant.slot.toLowerCase();
    const freshProducts = await loadProducts(true);
    const freshProd = freshProducts.find((p) => p.id === selectedProduct.id);
    const freshVar = freshProd?.variants.find(
      (v) =>
        (typeof requestedDurId === 'number' && v.durationId === requestedDurId) ||
        v.slot.toLowerCase() === requestedSlot
    );
    if (freshVar) {
      selectedVariant = freshVar;
    }
    if (
      !selectedVariant.isCustom &&
      !isUnlimitedStock(selectedVariant.stock) &&
      selectedVariant.stock !== undefined &&
      selectedVariant.stock < qty
    ) {
      if (actor.role === 'buyer') {
        throw new Error(`${selectedProduct.name} (${selectedVariant.slot}) is currently out of stock.`);
      }
      throw new Error(
        `Insufficient supplier stock for ${selectedProduct.name} (${selectedVariant.slot}): requested ${qty}, available ${selectedVariant.stock}.`
      );
    }
  }

  const cleanIdem = typeof params.idempotencyKey === 'string' ? params.idempotencyKey.trim() : '';
  const supplierUnitCost = roundMoney(selectedVariant.supplierPriceUsd ?? selectedVariant.priceUsd);

  const reserve = await sbRpc<{
    success?: boolean;
    error?: string;
    idempotent?: boolean;
    orderRef?: string;
    keys?: string[];
    totalCostUsd?: number;
    supplierCostUsd?: number;
    profitUsd?: number;
    remainingBalanceUsd?: number;
    product?: string;
    plan?: string;
  }>('rpc_montage_reserve_mint', {
    p_actor_username: actor.username,
    p_product_id: selectedProduct.id,
    p_unit_price_usd: selectedVariant.priceUsd,
    p_supplier_unit_cost_usd: supplierUnitCost,
    p_quantity: qty,
    p_devices_max: devicesMax,
    p_idem_key: cleanIdem
  });

  if (!reserve?.success) {
    throw new Error(reserve?.error || 'Balance reservation failed.');
  }

  if (reserve.idempotent) {
    return {
      keys: Array.isArray(reserve.keys) ? reserve.keys : [],
      totalCostUsd: roundMoney(Number(reserve.totalCostUsd) || 0),
      supplierCostUsd: roundMoney(Number(reserve.supplierCostUsd) || 0),
      profitUsd: roundMoney(Number(reserve.profitUsd) || 0),
      remainingBalanceUsd: roundMoney(Number(reserve.remainingBalanceUsd) || 0),
      product: reserve.product || selectedProduct.name,
      plan: reserve.plan || selectedVariant.slot,
      idempotent: true
    };
  }

  const orderRef = reserve.orderRef || `ORD-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const reservedCost = roundMoney(Number(reserve.totalCostUsd) || 0);
  const reservedSupCost = roundMoney(Number(reserve.supplierCostUsd) || 0);
  const supIdemKey = cleanIdem ? `${actor.username}:${cleanIdem}` : orderRef;

  let issuedKeys: string[] = [];
  if (isSupplierBacked) {
    try {
      const upstream = await callSupplierGenerateKey({
        durationId: selectedVariant.durationId,
        productId: selectedProduct.supplierProductId ?? undefined,
        quantity: qty,
        idempotencyKey: supIdemKey
      });
      issuedKeys = upstream.keys;
      void applyLivePostMintStockUpdate(selectedProduct.id, selectedVariant.durationId, selectedVariant.slot, qty);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Upstream supplier error.';
      await sbRpc('rpc_montage_refund_mint', {
        p_actor_username: actor.username,
        p_refund_usd: reservedCost,
        p_order_ref: orderRef,
        p_reason: reason,
        p_idem_key: cleanIdem
      }).catch((refundErr) => console.error('CRITICAL refund error for', orderRef, refundErr));
      throw new Error(reason);
    }
  } else {
    const prefix = sanitizePrefix(params.prefix || 'MONTAGE');
    issuedKeys = Array.from({ length: qty }, () => formatLicenseKey(prefix));
  }

  const finalized = await sbRpc<{
    success?: boolean;
    error?: string;
    keys?: string[];
    totalCostUsd?: number;
    supplierCostUsd?: number;
    profitUsd?: number;
    remainingBalanceUsd?: number;
    product?: string;
    plan?: string;
  }>('rpc_montage_finalize_mint', {
    p_actor_username: actor.username,
    p_order_ref: orderRef,
    p_product_id: selectedProduct.id,
    p_product_name: selectedProduct.name,
    p_plan_duration: selectedVariant.slot,
    p_plan_days: selectedVariant.days,
    p_devices_max: devicesMax,
    p_keys: issuedKeys,
    p_supplier_duration_id: selectedVariant.durationId ?? null,
    p_supplier_cost_usd: reservedSupCost,
    p_client_price_usd: reservedCost,
    p_idem_key: cleanIdem
  });

  if (!finalized?.success) {
    throw new Error(finalized?.error || `Failed finalizing minted order ${orderRef}.`);
  }

  return {
    keys: Array.isArray(finalized.keys) ? finalized.keys : issuedKeys,
    totalCostUsd: roundMoney(Number(finalized.totalCostUsd) ?? reservedCost),
    supplierCostUsd: roundMoney(Number(finalized.supplierCostUsd) ?? reservedSupCost),
    profitUsd: roundMoney(Number(finalized.profitUsd) ?? reservedCost - reservedSupCost),
    remainingBalanceUsd: roundMoney(Number(finalized.remainingBalanceUsd) || 0),
    product: finalized.product || selectedProduct.name,
    plan: finalized.plan || selectedVariant.slot,
    idempotent: false
  };
}
