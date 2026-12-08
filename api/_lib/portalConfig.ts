export type PortalRole = 'owner' | 'admin' | 'reseller' | 'buyer';

export interface AccountPermissions {
  generateKeys: boolean;
  keyHistory: boolean;
  transactions: boolean;
  telegramBot: boolean;
  addBalance: boolean;
  deposits: boolean;
  subResellers: boolean;
  deviceReset: boolean;
  resetKeys: boolean;
  apiAccess: boolean;
}

export interface ProductVariant {
  id: string;
  slot: string;
  label: string;
  days: number;
  priceInr: number;
}

export interface ProductItem {
  id: string;
  name: string;
  platform: 'Android' | 'iOS' | 'Cross-Platform' | 'Desktop';
  version: string;
  downloadUrl: string;
  status: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
  variants: ProductVariant[];
}

export interface DepositTier {
  id: string;
  payUsd: number;
  creditUsd: number;
  bonusBadge: string;
}

export interface ShopBotConfig {
  botUsername: string;
  botToken: string;
  enabled: boolean;
  notifyOnKeyMint: boolean;
  notifyOnDeposit: boolean;
  notifyOnLowBalance: boolean;
  lowBalanceThresholdInr: number;
  welcomeMessage: string;
}

export interface SystemConfig {
  brandName: string;
  apiBaseUrl: string;
  upiId: string;
  trc20Address: string;
  usdtToInrRate: number;
  allowBuyerSelfHwidReset: boolean;
  maintenanceMode: boolean;
}

export interface BuyerOrderRecord {
  id: string;
  buyerEmail: string;
  key: string;
  game: string;
  planDuration: string;
  amountInr: number;
  method: string;
  createdAt: string;
}

export const DEPOSIT_TIERS: DepositTier[] = [
  { id: 'tier-1', payUsd: 1, creditUsd: 3, bonusBadge: '+200%' },
  { id: 'tier-2', payUsd: 2, creditUsd: 6, bonusBadge: '+200%' },
  { id: 'tier-3', payUsd: 3, creditUsd: 9, bonusBadge: '+200%' },
  { id: 'tier-4', payUsd: 4, creditUsd: 12, bonusBadge: '+200%' },
  { id: 'tier-5', payUsd: 5, creditUsd: 15, bonusBadge: '+200%' },
  { id: 'tier-10', payUsd: 10, creditUsd: 30, bonusBadge: '+200%' },
  { id: 'tier-15', payUsd: 15, creditUsd: 45, bonusBadge: '+200%' },
  { id: 'tier-20', payUsd: 20, creditUsd: 60, bonusBadge: '+200%' },
  { id: 'tier-25', payUsd: 25, creditUsd: 77, bonusBadge: '+200%' }
];

export const DEFAULT_KEY_PRICES: Record<string, number> = {
  '2 Hours': 20,
  '1 Day': 35,
  '3 Days': 50,
  '7 Days': 100,
  '15 Days': 180,
  '30 Days': 350
};

export const SLOT_DAYS: Record<string, number> = {
  '2 Hours': 0.0833,
  '1 Day': 1,
  '3 Days': 3,
  '7 Days': 7,
  '15 Days': 15,
  '30 Days': 30,
  '31 Days': 31
};

export const DEFAULT_SYSTEM_CONFIG: SystemConfig = {
  brandName: 'MONTAGE CORPORATION',
  apiBaseUrl: '',
  upiId: 'montagecorp@ybl',
  trc20Address: 'TMontageCorpPendingAddressConfigureInAdmin',
  usdtToInrRate: 90,
  allowBuyerSelfHwidReset: true,
  maintenanceMode: false
};

export const DEFAULT_SHOP_BOT: ShopBotConfig = {
  botUsername: '@MontageShopBot',
  botToken: '',
  enabled: false,
  notifyOnKeyMint: true,
  notifyOnDeposit: true,
  notifyOnLowBalance: true,
  lowBalanceThresholdInr: 100,
  welcomeMessage: 'Welcome to Montage Corporation automated fulfillment bot.'
};

export const DEFAULT_SELLER_PERMISSIONS: AccountPermissions = {
  generateKeys: true,
  keyHistory: true,
  transactions: true,
  telegramBot: true,
  addBalance: true,
  deposits: true,
  subResellers: true,
  deviceReset: false,
  resetKeys: false,
  apiAccess: true
};

export const OWNER_PERMISSIONS: AccountPermissions = {
  generateKeys: true,
  keyHistory: true,
  transactions: true,
  telegramBot: true,
  addBalance: true,
  deposits: true,
  subResellers: true,
  deviceReset: true,
  resetKeys: true,
  apiAccess: true
};

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeRole(raw: unknown): PortalRole {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (val === 'owner') return 'owner';
  if (val === 'admin') return 'admin';
  if (val === 'reseller') return 'reseller';
  return 'buyer';
}

export function mapPermissionsFromDb(
  raw: Record<string, unknown> | null | undefined,
  role: string,
  username: string
): AccountPermissions {
  const lower = username.trim().toLowerCase();
  if (lower === 'debajoyti' || role.toLowerCase() === 'owner') {
    return { ...OWNER_PERMISSIONS };
  }
  const src = raw && typeof raw === 'object' ? raw : {};
  const bool = (keys: string[], fallback: boolean): boolean => {
    for (const key of keys) {
      if (typeof src[key] === 'boolean') return src[key] as boolean;
    }
    return fallback;
  };
  const isStaff = role.toLowerCase() === 'admin';
  return {
    generateKeys: bool(['generate_key', 'generateKeys'], true),
    keyHistory: bool(['license_keys', 'key_history', 'keyHistory'], true),
    transactions: bool(['transactions'], true),
    telegramBot: bool(['telegram_bot', 'telegramBot'], isStaff),
    addBalance: bool(['add_balance', 'addBalance'], true),
    deposits: bool(['deposits'], true),
    subResellers: bool(['sub_resellers', 'subResellers'], isStaff),
    deviceReset: bool(['device_reset', 'deviceReset'], isStaff),
    resetKeys: bool(['reset_keys', 'resetKeys'], isStaff),
    apiAccess: bool(['api_access', 'apiAccess'], true)
  };
}

export function mapPermissionsToDb(
  perms: AccountPermissions,
  existingRaw?: Record<string, unknown> | null
): Record<string, unknown> {
  const base = existingRaw && typeof existingRaw === 'object' ? { ...existingRaw } : {};
  return {
    ...base,
    generate_key: Boolean(perms.generateKeys),
    license_keys: Boolean(perms.keyHistory),
    transactions: Boolean(perms.transactions),
    telegram_bot: Boolean(perms.telegramBot),
    add_balance: Boolean(perms.addBalance),
    deposits: Boolean(perms.deposits),
    sub_resellers: Boolean(perms.subResellers),
    device_reset: Boolean(perms.deviceReset),
    reset_keys: Boolean(perms.resetKeys),
    api_access: Boolean(perms.apiAccess)
  };
}

export function sanitizePrefix(raw: unknown): string {
  const cleaned = (typeof raw === 'string' ? raw : 'MONTAGE')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 10);
  if (!cleaned || cleaned.includes('MASTER') || cleaned.includes('OWNER')) {
    return 'MONTAGE';
  }
  return cleaned;
}

export function normalizePlatform(raw: unknown): ProductItem['platform'] {
  const s = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (s.includes('ios') && s.includes('android')) return 'Cross-Platform';
  if (s.includes('ios')) return 'iOS';
  if (s.includes('desktop') || s.includes('pc') || s.includes('win')) return 'Desktop';
  return 'Android';
}

export function buildDefaultVariants(pricesMap?: Record<string, unknown>): ProductVariant[] {
  const slots = ['1 Day', '7 Days', '30 Days', '3 Days', '15 Days', '2 Hours'];
  return slots.map((slot, index) => {
    const rawPrice = pricesMap && typeof pricesMap[slot] === 'number' ? Number(pricesMap[slot]) : DEFAULT_KEY_PRICES[slot] ?? 35;
    return {
      id: `var-${index}-${slot.toLowerCase().replace(/\s+/g, '-')}`,
      slot,
      label: `${slot} — ₹${Math.round(rawPrice)}`,
      days: SLOT_DAYS[slot] ?? 1,
      priceInr: Math.max(0, roundMoney(rawPrice))
    };
  });
}

export function mergeCatalogProducts(args: {
  registeredApps: Record<string, unknown>[];
  latestApkUrl: string;
  customProducts: ProductItem[];
  globalKeyPrices?: Record<string, unknown> | null;
  appKeyPrices?: Record<string, Record<string, unknown>> | null;
}): ProductItem[] {
  const { registeredApps, latestApkUrl, customProducts, globalKeyPrices, appKeyPrices } = args;
  const byKey = new Map<string, ProductItem>();

  for (const app of registeredApps) {
    const name = typeof app.name === 'string' ? app.name.trim() : '';
    if (!name) continue;
    const id = typeof app.id === 'string' && app.id.trim() ? app.id.trim() : name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const customPricesForApp =
      (appKeyPrices && (appKeyPrices[name] ?? appKeyPrices[id])) || globalKeyPrices || undefined;
    const statusRaw = typeof app.status === 'string' ? app.status.toUpperCase() : 'ACTIVE';
    const status: ProductItem['status'] =
      statusRaw === 'INACTIVE' || statusRaw === 'MAINTENANCE' ? statusRaw : 'ACTIVE';
    byKey.set(name.toLowerCase(), {
      id,
      name,
      platform: normalizePlatform(app.platform),
      version: typeof app.version === 'string' && app.version.trim() ? app.version.trim() : '1.0.0',
      downloadUrl:
        (typeof app.downloadUrl === 'string' && app.downloadUrl.trim()) ||
        (id === 'ff_max' ? latestApkUrl : ''),
      status,
      variants: buildDefaultVariants(customPricesForApp)
    });
  }

  for (const prod of customProducts) {
    const key = prod.name.trim().toLowerCase();
    if (!key) continue;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        ...existing,
        ...prod,
        variants: Array.isArray(prod.variants) && prod.variants.length > 0 ? prod.variants : existing.variants
      });
    } else {
      byKey.set(key, prod);
    }
  }

  return Array.from(byKey.values());
}

export function resolveTierForDeposit(tierInput: unknown): DepositTier | null {
  if (!tierInput || typeof tierInput !== 'object') return null;
  const rec = tierInput as Record<string, unknown>;
  const id = typeof rec.id === 'string' ? rec.id : '';
  const payUsd = typeof rec.payUsd === 'number' ? rec.payUsd : Number(rec.payUsd);
  return DEPOSIT_TIERS.find((t) => (id && t.id === id) || t.payUsd === payUsd) ?? null;
}

export function computeDepositAmounts(tier: DepositTier, usdtToInrRate: number): {
  payableInr: number;
  creditInr: number;
} {
  const rate = Math.max(1, Number.isFinite(usdtToInrRate) ? usdtToInrRate : 90);
  return {
    payableInr: roundMoney(tier.payUsd * rate),
    creditInr: roundMoney(tier.creditUsd * rate)
  };
}
