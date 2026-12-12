export type PortalRole = 'owner' | 'reseller' | 'buyer';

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
  priceUsd: number;
  supplierPriceUsd?: number;
  durationId?: number;
  stock?: number;
  inStock?: boolean;
  isCustom?: boolean;
}

export const UNLIMITED_STOCK_THRESHOLD = 999_000;

export function isUnlimitedStock(stock: number | undefined): boolean {
  return typeof stock === 'number' && Number.isFinite(stock) && stock >= UNLIMITED_STOCK_THRESHOLD;
}

export interface ProductItem {
  id: string;
  name: string;
  platform: 'Android' | 'iOS' | 'Cross-Platform' | 'Desktop';
  version: string;
  downloadUrl: string;
  status: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
  supplierProductId?: number | null;
  source?: 'supplier' | 'manual';
  variants: ProductVariant[];
}

export interface SupplierConfigPublic {
  apiUrl: string;
  hasToken: boolean;
  maskedToken: string;
  defaultMarkupPercent: number;
  lastSyncedAt: string;
}

export interface SupplierBalanceSnapshot {
  available: boolean;
  balanceUsd?: number;
  currency?: string;
  error?: string;
  syncedAt: string;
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
  lowBalanceThresholdUsd: number;
  welcomeMessage: string;
}

export interface SystemConfig {
  brandName: string;
  apiBaseUrl: string;
  usdtToInrRate: number;
  allowBuyerSelfHwidReset: boolean;
  maintenanceMode: boolean;
  minTopupUsd?: number;
  maxTopupUsd?: number;
}

export interface BuyerOrderRecord {
  id: string;
  buyerUsername?: string;
  buyerEmail: string;
  key: string;
  productName: string;
  planDuration: string;
  durationId?: number;
  amountUsd: number;
  supplierCostUsd?: number;
  amountInr: number;
  method: string;
  paymentRef?: string;
  status: 'PENDING' | 'COMPLETED' | 'REJECTED';
  createdAt: string;
}

export const DEPOSIT_TIERS: DepositTier[] = [
  { id: 'tier-1', payUsd: 1, creditUsd: 1, bonusBadge: '1:1 CREDIT' },
  { id: 'tier-2', payUsd: 2, creditUsd: 2, bonusBadge: '1:1 CREDIT' },
  { id: 'tier-3', payUsd: 3, creditUsd: 3, bonusBadge: '1:1 CREDIT' },
  { id: 'tier-4', payUsd: 4, creditUsd: 4, bonusBadge: '1:1 CREDIT' },
  { id: 'tier-5', payUsd: 5, creditUsd: 5, bonusBadge: '1:1 CREDIT' },
  { id: 'tier-10', payUsd: 10, creditUsd: 10, bonusBadge: '1:1 CREDIT' },
  { id: 'tier-15', payUsd: 15, creditUsd: 15, bonusBadge: '1:1 CREDIT' },
  { id: 'tier-20', payUsd: 20, creditUsd: 20, bonusBadge: '1:1 CREDIT' },
  { id: 'tier-25', payUsd: 25, creditUsd: 25, bonusBadge: '1:1 CREDIT' }
];

export const BUYER_DEPOSIT_TIERS: DepositTier[] = [
  { id: 'buyer-tier-1', payUsd: 1, creditUsd: 1, bonusBadge: '1:1 WALLET' },
  { id: 'buyer-tier-2', payUsd: 2, creditUsd: 2, bonusBadge: '1:1 WALLET' },
  { id: 'buyer-tier-5', payUsd: 5, creditUsd: 5, bonusBadge: '1:1 WALLET' },
  { id: 'buyer-tier-10', payUsd: 10, creditUsd: 10, bonusBadge: '1:1 WALLET' },
  { id: 'buyer-tier-20', payUsd: 20, creditUsd: 20, bonusBadge: '1:1 WALLET' },
  { id: 'buyer-tier-50', payUsd: 50, creditUsd: 50, bonusBadge: '1:1 WALLET' }
];

export const DEFAULT_SYSTEM_CONFIG: SystemConfig = {
  brandName: 'MONTAGE CORPORATION',
  apiBaseUrl: '',
  usdtToInrRate: 90,
  allowBuyerSelfHwidReset: true,
  maintenanceMode: false,
  minTopupUsd: 1,
  maxTopupUsd: 100
};

export const DEFAULT_SHOP_BOT: ShopBotConfig = {
  botUsername: '',
  botToken: '',
  enabled: false,
  notifyOnKeyMint: false,
  notifyOnDeposit: false,
  notifyOnLowBalance: false,
  lowBalanceThresholdUsd: 0,
  welcomeMessage: ''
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

export const DEFAULT_BUYER_PERMISSIONS: AccountPermissions = {
  generateKeys: true,
  keyHistory: true,
  transactions: false,
  telegramBot: false,
  addBalance: true,
  deposits: true,
  subResellers: false,
  deviceReset: true,
  resetKeys: false,
  apiAccess: false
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
  // Legacy 'admin' rows retire cleanly to permission-scoped 'reseller' rather than dropping to 'buyer'.
  if (val === 'reseller' || val === 'admin') return 'reseller';
  return 'buyer';
}

export function mapPermissionsFromDb(
  raw: Record<string, unknown> | null | undefined,
  role: string
): AccountPermissions {
  const normRole = normalizeRole(role);
  if (normRole === 'owner') {
    return { ...OWNER_PERMISSIONS };
  }
  if (normRole === 'buyer') {
    const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const configured = src._configured === true;
    const pick = (key: keyof AccountPermissions, fallback: boolean): boolean =>
      configured && typeof src[key] === 'boolean' ? (src[key] as boolean) : fallback;
    return {
      generateKeys: pick('generateKeys', DEFAULT_BUYER_PERMISSIONS.generateKeys),
      keyHistory: pick('keyHistory', DEFAULT_BUYER_PERMISSIONS.keyHistory),
      transactions: false,
      telegramBot: false,
      addBalance: pick('addBalance', DEFAULT_BUYER_PERMISSIONS.addBalance),
      deposits: pick('deposits', DEFAULT_BUYER_PERMISSIONS.deposits),
      subResellers: false,
      deviceReset: pick('deviceReset', DEFAULT_BUYER_PERMISSIONS.deviceReset),
      resetKeys: false,
      apiAccess: false
    };
  }
  const src = raw && typeof raw === 'object' ? raw : {};
  const bool = (key: keyof AccountPermissions, fallback: boolean): boolean =>
    typeof src[key] === 'boolean' ? (src[key] as boolean) : fallback;
  return {
    generateKeys: bool('generateKeys', true),
    keyHistory: bool('keyHistory', true),
    transactions: bool('transactions', true),
    telegramBot: bool('telegramBot', false),
    addBalance: bool('addBalance', true),
    deposits: bool('deposits', true),
    subResellers: bool('subResellers', false),
    deviceReset: bool('deviceReset', false),
    resetKeys: bool('resetKeys', false),
    apiAccess: bool('apiAccess', true)
  };
}

export function sanitizeBuyerPermissions(
  input: Partial<AccountPermissions> | null | undefined
): AccountPermissions & { _configured: boolean } {
  return {
    generateKeys: input?.generateKeys ?? DEFAULT_BUYER_PERMISSIONS.generateKeys,
    keyHistory: input?.keyHistory ?? DEFAULT_BUYER_PERMISSIONS.keyHistory,
    transactions: false,
    telegramBot: false,
    addBalance: input?.addBalance ?? DEFAULT_BUYER_PERMISSIONS.addBalance,
    deposits: input?.deposits ?? DEFAULT_BUYER_PERMISSIONS.deposits,
    subResellers: false,
    deviceReset: input?.deviceReset ?? DEFAULT_BUYER_PERMISSIONS.deviceReset,
    resetKeys: false,
    apiAccess: false,
    _configured: true
  };
}

export function sanitizePermissions(input: Partial<AccountPermissions> | null | undefined): AccountPermissions {
  return {
    generateKeys: input?.generateKeys ?? true,
    keyHistory: input?.keyHistory ?? true,
    transactions: input?.transactions ?? true,
    telegramBot: input?.telegramBot ?? false,
    addBalance: input?.addBalance ?? true,
    deposits: input?.deposits ?? true,
    subResellers: input?.subResellers ?? false,
    deviceReset: input?.deviceReset ?? false,
    resetKeys: input?.resetKeys ?? false,
    apiAccess: input?.apiAccess ?? true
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
  if (s.includes('ios') || s.includes('iphone') || s.includes('ipad')) return 'iOS';
  if (s.includes('desktop') || s.includes('pc') || s.includes('win') || s.includes('mac')) return 'Desktop';
  if (s.includes('android') || s.includes('apk')) return 'Android';
  return 'Cross-Platform';
}

export function parseDurationDays(durationLabel: string): number {
  const s = String(durationLabel || '').trim().toLowerCase();
  const numMatch = /(\d+(?:\.\d+)?)/.exec(s);
  const val = numMatch ? Number(numMatch[1]) : 1;
  if (!Number.isFinite(val) || val <= 0) return 1;
  if (s.includes('hour') || s.includes('hr')) return Math.max(0.04, roundMoney(val / 24));
  if (s.includes('week')) return roundMoney(val * 7);
  if (s.includes('month')) return roundMoney(val * 30);
  if (s.includes('year')) return roundMoney(val * 365);
  if (s.includes('life')) return 3650;
  return roundMoney(val);
}

export function normalizeProductVariants(raw: unknown): ProductVariant[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [];
  }

  return raw.map((entry, idx) => {
    const rec = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
    const slot = typeof rec.slot === 'string' && rec.slot.trim() ? rec.slot.trim() : `Slot ${idx + 1}`;
    const days = Math.max(0.01, Number(rec.days) || parseDurationDays(slot));
    const priceUsd = Math.max(0, roundMoney(Number(rec.priceUsd) || 0));
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `var-${idx}`;
    const supplierPriceUsd =
      rec.supplierPriceUsd !== undefined && Number.isFinite(Number(rec.supplierPriceUsd))
        ? Math.max(0, roundMoney(Number(rec.supplierPriceUsd)))
        : undefined;
    const durationId =
      rec.durationId !== undefined && Number.isInteger(Number(rec.durationId))
        ? Number(rec.durationId)
        : undefined;
    const stock =
      rec.stock !== undefined && Number.isFinite(Number(rec.stock))
        ? Math.max(0, Math.floor(Number(rec.stock)))
        : undefined;
    const isCustom = typeof rec.isCustom === 'boolean' ? rec.isCustom : undefined;

    return {
      id,
      slot,
      label: `${slot} — $${priceUsd.toFixed(2)}`,
      days,
      priceUsd,
      ...(supplierPriceUsd !== undefined ? { supplierPriceUsd } : {}),
      ...(durationId !== undefined ? { durationId } : {}),
      ...(stock !== undefined ? { stock } : {}),
      ...(isCustom !== undefined ? { isCustom } : {})
    };
  });
}

export function resolveTierForDeposit(tierInput: unknown, role: PortalRole = 'reseller'): DepositTier | null {
  if (!tierInput || typeof tierInput !== 'object') return null;
  const rec = tierInput as Record<string, unknown>;
  const id = typeof rec.id === 'string' ? rec.id : '';
  const payUsd = typeof rec.payUsd === 'number' ? rec.payUsd : Number(rec.payUsd);
  const pool = role === 'buyer' ? BUYER_DEPOSIT_TIERS : DEPOSIT_TIERS;
  if (id) {
    return pool.find((t) => t.id === id) ?? null;
  }
  return pool.find((t) => t.payUsd === payUsd) ?? null;
}

export function computeDepositAmounts(tier: DepositTier, usdtToInrRate: number): {
  payUsd: number;
  creditUsd: number;
  payableInr: number;
} {
  const rate = Math.max(1, Number.isFinite(usdtToInrRate) ? usdtToInrRate : 90);
  return {
    payUsd: roundMoney(tier.payUsd),
    creditUsd: roundMoney(tier.creditUsd),
    payableInr: roundMoney(tier.payUsd * rate)
  };
}
