import crypto from 'node:crypto';
import {
  buildDefaultVariants,
  DEFAULT_KEY_PRICES,
  DEFAULT_SHOP_BOT,
  DEFAULT_SYSTEM_CONFIG,
  mapPermissionsFromDb,
  mergeCatalogProducts,
  normalizeRole,
  roundMoney,
  sanitizePrefix,
  type AccountPermissions,
  type BuyerOrderRecord,
  type PortalRole,
  type ProductItem,
  type ShopBotConfig,
  type SystemConfig
} from './portalConfig.js';

export interface DbAccountRow {
  id: string;
  username: string;
  email: string | null;
  role: string;
  balance: number | string;
  uplink: string | null;
  status: string;
  permissions: Record<string, unknown> | null;
  expires_at: string | null;
  created_at?: string;
}

export interface SessionActor {
  id: string;
  username: string;
  email: string;
  role: PortalRole;
  rawRole: string;
  balance: number;
  uplink: string;
  status: string;
  permissions: AccountPermissions;
  rawPermissions: Record<string, unknown>;
  sessionToken: string;
}

interface StoredApiKeyEntry {
  username: string;
  tokenHash: string;
  encryptedToken: string;
  updatedAt: string;
}

interface IdempotencyEntry {
  keys: string[];
  totalCost: number;
  remainingBalance: number;
  product: string;
  plan: string;
  createdAt: number;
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
  return crypto.createHash('sha256').update(`montage-token-cipher:${secretKey}`).digest();
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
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

export function generateSecureRandomSegment(len: number): string {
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

export function errorResponse(message: string, status = 400, extra?: Record<string, unknown>): Response {
  return jsonResponse({ success: false, error: message, ...(extra ?? {}) }, status);
}

export async function readJsonBody<T = Record<string, unknown>>(request: Request): Promise<T> {
  try {
    const text = await request.text();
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
  headers.set('User-Agent', 'montage-corporation-server/1.0');
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${url}${path}`, { ...init, headers });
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

export async function getSysConfig<T>(key: string, fallback: T): Promise<T> {
  const rows = await sbFetch<{ key: string; value: T }[]>(
    `/rest/v1/rymon_system_config?key=eq.${encodeURIComponent(key)}&select=key,value&limit=1`
  );
  if (Array.isArray(rows) && rows.length > 0 && rows[0].value !== null && rows[0].value !== undefined) {
    return rows[0].value;
  }
  return fallback;
}

export async function getSysConfigMap(keys: string[]): Promise<Record<string, unknown>> {
  if (keys.length === 0) return {};
  const list = keys.map((k) => encodeURIComponent(k)).join(',');
  const rows = await sbFetch<{ key: string; value: unknown }[]>(
    `/rest/v1/rymon_system_config?select=key,value&key=in.(${list})`
  );
  const map: Record<string, unknown> = {};
  for (const row of rows ?? []) {
    map[row.key] = row.value;
  }
  return map;
}

export async function setSysConfig(key: string, value: unknown): Promise<void> {
  await sbFetch('/rest/v1/rymon_system_config?on_conflict=key', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ key, value, updated_at: new Date().toISOString() })
  });
}

export function mapAccountToActor(row: DbAccountRow, sessionToken = ''): SessionActor {
  const rawRole = String(row.role || 'reseller').toLowerCase();
  const role = normalizeRole(rawRole);
  const rawPerms = row.permissions && typeof row.permissions === 'object' ? row.permissions : {};
  return {
    id: row.id,
    username: row.username,
    email: row.email ?? '',
    role,
    rawRole,
    balance: roundMoney(Number(row.balance) || 0),
    uplink: row.uplink ?? 'debajoyti',
    status: String(row.status || 'ACTIVE').toUpperCase(),
    permissions: mapPermissionsFromDb(rawPerms, rawRole, row.username),
    rawPermissions: rawPerms,
    sessionToken
  };
}

export async function resolveSessionAccount(request: Request): Promise<SessionActor | null> {
  const token = extractBearerToken(request);
  if (!token) return null;

  const sessions = await sbFetch<{ account_id: string; expires_at: string }[]>(
    `/rest/v1/rymon_sessions?session_token=eq.${encodeURIComponent(token)}&select=account_id,expires_at&limit=1`
  );
  const session = Array.isArray(sessions) ? sessions[0] : null;
  if (!session) return null;

  if (session.expires_at && new Date(session.expires_at).getTime() <= Date.now()) {
    return null;
  }

  const accounts = await sbFetch<DbAccountRow[]>(
    `/rest/v1/rymon_accounts?id=eq.${encodeURIComponent(session.account_id)}&select=id,username,email,role,balance,uplink,status,permissions,expires_at,created_at&limit=1`
  );
  const acc = Array.isArray(accounts) ? accounts[0] : null;
  if (!acc || String(acc.status || '').toUpperCase() === 'BANNED') return null;

  if (
    acc.expires_at &&
    acc.username.toLowerCase() !== 'debajoyti' &&
    String(acc.role).toLowerCase() !== 'owner' &&
    new Date(acc.expires_at).getTime() <= Date.now()
  ) {
    return null;
  }

  return mapAccountToActor(acc, token);
}

export async function resolveApiKeyAccount(apiKey: string): Promise<SessionActor | null> {
  if (!apiKey || apiKey.length < 8) return null;
  const keyMap = await getSysConfig<Record<string, StoredApiKeyEntry>>('montage_api_keys', {});
  const incomingHash = hashToken(apiKey);

  let matchedUsername = '';
  for (const [uname, entry] of Object.entries(keyMap ?? {})) {
    if (entry && typeof entry.tokenHash === 'string' && timingSafeEqualHex(incomingHash, entry.tokenHash)) {
      matchedUsername = entry.username || uname;
      break;
    }
  }
  if (!matchedUsername) return null;

  const accounts = await sbFetch<DbAccountRow[]>(
    `/rest/v1/rymon_accounts?username=ilike.${encodeURIComponent(matchedUsername)}&select=id,username,email,role,balance,uplink,status,permissions,expires_at,created_at&limit=1`
  );
  const acc = Array.isArray(accounts) ? accounts[0] : null;
  if (!acc || String(acc.status || '').toUpperCase() === 'BANNED') return null;

  return mapAccountToActor(acc, '');
}

export async function getApiKeyForUser(username: string): Promise<string> {
  const keyMap = await getSysConfig<Record<string, StoredApiKeyEntry>>('montage_api_keys', {});
  const entry = keyMap?.[username.toLowerCase()];
  if (!entry?.encryptedToken) return '';
  return decryptApiToken(entry.encryptedToken);
}

export async function rotateApiKeyForUser(username: string): Promise<string> {
  const plain = `MC_LIVE_${crypto.randomBytes(16).toString('hex')}`;
  const keyMap = await getSysConfig<Record<string, StoredApiKeyEntry>>('montage_api_keys', {});
  const next: Record<string, StoredApiKeyEntry> = {
    ...(keyMap && typeof keyMap === 'object' ? keyMap : {}),
    [username.toLowerCase()]: {
      username,
      tokenHash: hashToken(plain),
      encryptedToken: encryptApiToken(plain),
      updatedAt: new Date().toISOString()
    }
  };
  await setSysConfig('montage_api_keys', next);
  return plain;
}

export async function loadPortalCatalogAndSettings(): Promise<{
  products: ProductItem[];
  registeredAppNames: Set<string>;
  system: SystemConfig;
}> {
  const [cfgMap, apkRows] = await Promise.all([
    getSysConfigMap([
      'registered_apps',
      'app_key_prices',
      'global_key_prices',
      'montage_catalog_meta',
      'montage_system_settings'
    ]),
    sbFetch<{ download_url?: string }[]>(
      '/rest/v1/rymon_apk_releases?is_latest=eq.true&select=download_url&limit=1'
    ).catch(() => [])
  ]);

  const registeredApps = Array.isArray(cfgMap.registered_apps)
    ? (cfgMap.registered_apps as Record<string, unknown>[])
    : [];
  const registeredAppNames = new Set(
    registeredApps
      .map((a) => (typeof a.name === 'string' ? a.name.trim().toLowerCase() : ''))
      .filter(Boolean)
  );

  const meta = cfgMap.montage_catalog_meta as { products?: ProductItem[] } | undefined;
  const customProducts = Array.isArray(meta?.products) ? meta.products : [];
  const latestApkUrl = Array.isArray(apkRows) && apkRows[0]?.download_url ? String(apkRows[0].download_url) : '';

  const products = mergeCatalogProducts({
    registeredApps,
    latestApkUrl,
    customProducts,
    globalKeyPrices:
      cfgMap.global_key_prices && typeof cfgMap.global_key_prices === 'object'
        ? (cfgMap.global_key_prices as Record<string, unknown>)
        : null,
    appKeyPrices:
      cfgMap.app_key_prices && typeof cfgMap.app_key_prices === 'object'
        ? (cfgMap.app_key_prices as Record<string, Record<string, unknown>>)
        : null
  });

  const savedSys =
    cfgMap.montage_system_settings && typeof cfgMap.montage_system_settings === 'object'
      ? (cfgMap.montage_system_settings as Partial<SystemConfig>)
      : {};

  const system: SystemConfig = {
    ...DEFAULT_SYSTEM_CONFIG,
    ...savedSys
  };

  return { products, registeredAppNames, system };
}

export async function getShopBotForUser(username: string): Promise<ShopBotConfig> {
  const map = await getSysConfig<Record<string, ShopBotConfig>>('montage_shop_bots', {});
  const saved = map?.[username.toLowerCase()];
  if (!saved) return { ...DEFAULT_SHOP_BOT };
  return {
    ...DEFAULT_SHOP_BOT,
    ...saved,
    botToken: saved.botToken ? '••••••••' + saved.botToken.slice(-4) : ''
  };
}

export async function getBuyerOrders(): Promise<BuyerOrderRecord[]> {
  const list = await getSysConfig<BuyerOrderRecord[]>('montage_buyer_orders', []);
  return Array.isArray(list) ? list : [];
}

export function isRootOwner(actor: Pick<SessionActor, 'username'>): boolean {
  return actor.username.trim().toLowerCase() === 'debajoyti';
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
  if (actor === 'debajoyti') return includeSelf || target !== 'debajoyti';
  if (includeSelf && actor === target) return true;
  if (target === 'debajoyti') return false;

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
  totalCost: number;
  remainingBalance: number;
  product: string;
  plan: string;
  idempotent: boolean;
}> {
  const { actor } = params;
  if (!isRootOwner(actor) && actor.role !== 'owner' && !actor.permissions.generateKeys) {
    throw new Error('Permission denied: Key generation is disabled for your account.');
  }

  const idemRaw = typeof params.idempotencyKey === 'string' ? params.idempotencyKey.trim() : '';
  const idemStorageKey = idemRaw ? `${actor.username.toLowerCase()}:${idemRaw}` : '';

  if (idemStorageKey) {
    const idemMap = await getSysConfig<Record<string, IdempotencyEntry>>('montage_idempotency', {});
    const existing = idemMap?.[idemStorageKey];
    if (existing && Date.now() - existing.createdAt < 86_400_000) {
      return {
        keys: existing.keys,
        totalCost: existing.totalCost,
        remainingBalance: existing.remainingBalance,
        product: existing.product,
        plan: existing.plan,
        idempotent: true
      };
    }
  }

  const { products, registeredAppNames } = await loadPortalCatalogAndSettings();
  const activeProducts = products.filter((p) => p.status === 'ACTIVE');
  if (activeProducts.length === 0) {
    throw new Error('No active products available in catalog.');
  }

  const reqProd = (params.productId || '').trim().toLowerCase();
  const selectedProduct = reqProd
    ? activeProducts.find((p) => p.id.toLowerCase() === reqProd || p.name.toLowerCase() === reqProd)
    : activeProducts[0];

  if (!selectedProduct) {
    throw new Error(`Product "${params.productId}" not found or inactive.`);
  }

  const variants = selectedProduct.variants.length > 0 ? selectedProduct.variants : buildDefaultVariants();
  let selectedVariant = variants[0];

  if (typeof params.durationId === 'number' && Number.isInteger(params.durationId)) {
    if (params.durationId < 0 || params.durationId >= variants.length) {
      throw new Error(`Invalid duration_id ${params.durationId}. Valid range: 0..${variants.length - 1}.`);
    }
    selectedVariant = variants[params.durationId];
  } else if (typeof params.planSlot === 'string' && params.planSlot.trim()) {
    const targetPlan = params.planSlot.trim().toLowerCase();
    const matched = variants.find((v) => v.slot.toLowerCase() === targetPlan);
    if (!matched) {
      throw new Error(`Invalid plan "${params.planSlot}" for ${selectedProduct.name}.`);
    }
    selectedVariant = matched;
  }

  const qty = Math.min(50, Math.max(1, Math.floor(Number(params.quantity) || 1)));
  const devicesMax = Math.min(300, Math.max(1, Math.floor(Number(params.devicesMax) || 1)));
  const prefix = sanitizePrefix(params.prefix || 'MONTAGE');
  const isOwner = actor.role === 'owner' || isRootOwner(actor);
  const totalCost = isOwner ? 0 : roundMoney(selectedVariant.priceInr * devicesMax * qty);

  let mintedKeys: string[] = [];
  let remainingBalance = actor.balance;

  const stdPrice = DEFAULT_KEY_PRICES[selectedVariant.slot];
  const matchesStdPrice = typeof stdPrice === 'number' && Math.abs(stdPrice - selectedVariant.priceInr) < 0.01;
  const canUseRpc =
    registeredAppNames.has(selectedProduct.name.toLowerCase()) &&
    ['2 Hours', '1 Day', '3 Days', '7 Days', '15 Days', '30 Days'].includes(selectedVariant.slot) &&
    matchesStdPrice &&
    totalCost >= 0;

  if (canUseRpc) {
    let tempSessionToken = actor.sessionToken;
    let createdTempSession = false;

    if (!tempSessionToken) {
      tempSessionToken = `srv_${crypto.randomBytes(24).toString('hex')}`;
      await sbFetch('/rest/v1/rymon_sessions', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          account_id: actor.id,
          session_token: tempSessionToken,
          ip_address: 'server-api',
          user_agent: 'montage-api-v1',
          expires_at: new Date(Date.now() + 60_000).toISOString()
        })
      });
      createdTempSession = true;
    }

    try {
      const rpcRes = await sbRpc<{
        success?: boolean;
        error?: string;
        keys?: string[];
        key?: string;
        total_cost?: number;
        remaining_balance?: number;
      }>('rpc_rymon_generate_key', {
        p_creator_username: actor.username,
        p_game: selectedProduct.name,
        p_plan: selectedVariant.slot,
        p_custom_prefix: prefix,
        p_devices_max: devicesMax,
        p_quantity: qty,
        p_session_token: tempSessionToken
      });

      if (!rpcRes?.success) {
        throw new Error(rpcRes?.error || 'Key generation rejected by database policy.');
      }

      mintedKeys = Array.isArray(rpcRes.keys)
        ? rpcRes.keys
        : typeof rpcRes.key === 'string' && rpcRes.key
          ? [rpcRes.key]
          : [];
      remainingBalance = roundMoney(Number(rpcRes.remaining_balance ?? actor.balance));
    } finally {
      if (createdTempSession) {
        await sbFetch(`/rest/v1/rymon_sessions?session_token=eq.${encodeURIComponent(tempSessionToken)}`, {
          method: 'DELETE'
        }).catch((err) => console.error('Failed to clean temp session:', err));
      }
    }
  } else {
    // Montage custom product/pricing transactional CAS deduction
    let currentBal = actor.balance;
    if (!isOwner && totalCost > 0) {
      let deducted = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (currentBal + 1e-9 < totalCost) {
          throw new Error(`Insufficient balance: need ₹${totalCost}, have ₹${currentBal}.`);
        }
        const nextBal = roundMoney(currentBal - totalCost);
        const updated = await sbFetch<{ balance: number }[]>(
          `/rest/v1/rymon_accounts?id=eq.${encodeURIComponent(actor.id)}&balance=eq.${encodeURIComponent(String(currentBal))}`,
          {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({ balance: nextBal, updated_at: new Date().toISOString() })
          }
        );
        if (Array.isArray(updated) && updated.length > 0) {
          remainingBalance = roundMoney(Number(updated[0].balance));
          deducted = true;
          break;
        }
        const refreshed = await sbFetch<DbAccountRow[]>(
          `/rest/v1/rymon_accounts?id=eq.${encodeURIComponent(actor.id)}&select=balance&limit=1`
        );
        currentBal = roundMoney(Number(refreshed?.[0]?.balance ?? 0));
      }
      if (!deducted) {
        throw new Error('Wallet balance changed concurrently; please retry.');
      }
    }

    const nowIso = new Date().toISOString();
    const newRows = Array.from({ length: qty }, () => ({
      license_key: formatLicenseKey(prefix),
      game: selectedProduct.name,
      plan_duration: selectedVariant.slot,
      creator_username: actor.username,
      devices_used: 0,
      devices_max: devicesMax,
      device_hwid: '',
      status: 'WAITING',
      is_paused: false,
      created_at: nowIso,
      updated_at: nowIso
    }));

    try {
      await sbFetch('/rest/v1/rymon_licenses', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify(newRows)
      });
    } catch (err) {
      if (!isOwner && totalCost > 0) {
        await sbFetch(
          `/rest/v1/rymon_accounts?id=eq.${encodeURIComponent(actor.id)}`,
          {
            method: 'PATCH',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ balance: currentBal, updated_at: new Date().toISOString() })
          }
        ).catch((refundErr) => console.error('Failed balance refund:', refundErr));
      }
      throw err;
    }

    mintedKeys = newRows.map((r) => r.license_key);
    await sbFetch('/rest/v1/rymon_activities', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        title: `Key Minted (${qty}x)`,
        event_type: 'KEY_GENERATION',
        game: selectedProduct.name,
        details: `${selectedProduct.name} · ${selectedVariant.slot} · ₹${totalCost}`,
        actor_username: actor.username,
        status: 'SUCCESS'
      })
    }).catch((err) => console.error('Activity log failed:', err));
  }

  const finalResult = {
    keys: mintedKeys,
    totalCost,
    remainingBalance,
    product: selectedProduct.name,
    plan: selectedVariant.slot,
    idempotent: false
  };

  if (idemStorageKey) {
    const idemMap = await getSysConfig<Record<string, IdempotencyEntry>>('montage_idempotency', {});
    const cutoff = Date.now() - 86_400_000;
    const prunedEntries = Object.entries(idemMap ?? {})
      .filter(([, entry]) => entry && entry.createdAt >= cutoff)
      .slice(-240);
    const nextMap = Object.fromEntries(prunedEntries);
    nextMap[idemStorageKey] = {
      keys: finalResult.keys,
      totalCost: finalResult.totalCost,
      remainingBalance: finalResult.remainingBalance,
      product: finalResult.product,
      plan: finalResult.plan,
      createdAt: Date.now()
    };
    await setSysConfig('montage_idempotency', nextMap).catch((err) =>
      console.error('Failed persisting idempotency entry:', err)
    );
  }

  return finalResult;
}
