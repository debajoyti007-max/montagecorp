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
  priceUsd: number;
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
  lowBalanceThresholdUsd: number;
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
  productName: string;
  planDuration: string;
  amountUsd: number;
  amountInr: number;
  method: string;
  status: 'PENDING' | 'COMPLETED' | 'REJECTED';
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

export const DEFAULT_SYSTEM_CONFIG: SystemConfig = {
  brandName: 'MONTAGE CORPORATION',
  apiBaseUrl: '',
  upiId: 'montagecorp@ybl',
  trc20Address: '',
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
  lowBalanceThresholdUsd: 2,
  welcomeMessage: 'Welcome to Montage Corporation automated fulfillment.'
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
  role: string
): AccountPermissions {
  if (role.trim().toLowerCase() === 'owner') {
    return { ...OWNER_PERMISSIONS };
  }
  const src = raw && typeof raw === 'object' ? raw : {};
  const bool = (key: keyof AccountPermissions, fallback: boolean): boolean =>
    typeof src[key] === 'boolean' ? (src[key] as boolean) : fallback;
  const isAdmin = role.trim().toLowerCase() === 'admin';
  return {
    generateKeys: bool('generateKeys', true),
    keyHistory: bool('keyHistory', true),
    transactions: bool('transactions', true),
    telegramBot: bool('telegramBot', isAdmin),
    addBalance: bool('addBalance', true),
    deposits: bool('deposits', true),
    subResellers: bool('subResellers', isAdmin),
    deviceReset: bool('deviceReset', isAdmin),
    resetKeys: bool('resetKeys', isAdmin),
    apiAccess: bool('apiAccess', true)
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
  if (s.includes('ios')) return 'iOS';
  if (s.includes('desktop') || s.includes('pc') || s.includes('win')) return 'Desktop';
  return 'Android';
}

export function normalizeProductVariants(raw: unknown): ProductVariant[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return [
      { id: 'var-0-1d', slot: '1 Day', label: '1 Day — $2.00', days: 1, priceUsd: 2 },
      { id: 'var-1-7d', slot: '7 Days', label: '7 Days — $4.00', days: 7, priceUsd: 4 },
      { id: 'var-2-31d', slot: '31 Days', label: '31 Days — $10.00', days: 31, priceUsd: 10 }
    ];
  }

  return raw.map((entry, idx) => {
    const rec = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
    const slot = typeof rec.slot === 'string' && rec.slot.trim() ? rec.slot.trim() : `Slot ${idx + 1}`;
    const days = Math.max(0.01, Number(rec.days) || 1);
    const priceUsd = Math.max(0, roundMoney(Number(rec.priceUsd) || 0));
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `var-${idx}`;
    return {
      id,
      slot,
      label: `${slot} — $${priceUsd.toFixed(2)}`,
      days,
      priceUsd
    };
  });
}

export function resolveTierForDeposit(tierInput: unknown): DepositTier | null {
  if (!tierInput || typeof tierInput !== 'object') return null;
  const rec = tierInput as Record<string, unknown>;
  const id = typeof rec.id === 'string' ? rec.id : '';
  const payUsd = typeof rec.payUsd === 'number' ? rec.payUsd : Number(rec.payUsd);
  return DEPOSIT_TIERS.find((t) => (id && t.id === id) || t.payUsd === payUsd) ?? null;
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
