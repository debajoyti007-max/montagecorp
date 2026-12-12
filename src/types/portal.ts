export type PortalRole = 'owner' | 'reseller' | 'buyer';

export type NavPage =
  | 'dashboard'
  | 'key-generator'
  | 'key-history'
  | 'transactions'
  | 'add-balance'
  | 'sub-sellers'
  | 'profile'
  | 'admin-overview'
  | 'admin-accounts'
  | 'admin-catalog'
  | 'admin-deposits'
  | 'admin-keys'
  | 'admin-settings'
  | 'buyer-store'
  | 'buyer-wallet'
  | 'buyer-verify'
  | 'buyer-orders';

export type ThemeId =
  | 'steel-cyan'
  | 'emerald'
  | 'slate-indigo'
  | 'crimson'
  | 'silver'
  | 'gold'
  | 'cobalt'
  | 'violet';

export type QualityTier = 'high' | 'balanced' | 'eco';
export type QualityPreference = 'auto' | QualityTier;

export interface QualityPresetConfig {
  maxDpr: number;
  uQuality: number;
  particles: number;
  fallbackParticles: number;
}

export interface ThemePreset {
  id: ThemeId;
  label: string;
  accent: string;
  accentStrong: string;
  accentSecondary: string;
  gridColor: string;
  glowColor: string;
  softColor: string;
  rimColor: string;
  btnInk: string;
  rgbTuple: string;
  vec3: [number, number, number];
  secVec3: [number, number, number];
}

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

export interface DepositTier {
  id: string;
  payUsd: number;
  creditUsd: number;
  bonusBadge: string;
}

type KeyStatus = 'WAITING' | 'ACTIVE' | 'PAUSED' | 'EXPIRED' | 'BANNED';

export interface LicenseKeyRecord {
  id: string;
  key: string;
  productName: string;
  planDuration: string;
  creatorUsername: string;
  devicesUsed: number;
  devicesMax: number;
  deviceHwid: string;
  status: KeyStatus;
  expiresAt: string | null;
  createdAt: string;
  supplierCostUsd?: number;
  clientPriceUsd?: number;
  profitUsd?: number;
  upstreamRef?: string;
}

export interface ActivityRecord {
  id: string;
  title: string;
  eventType: string;
  productName: string;
  details: string;
  actorUsername: string;
  status: string;
  createdAt: string;
}

export interface DepositRecord {
  id: string;
  paymentId: string;
  username: string;
  payUsd: number;
  creditUsd: number;
  payableInr: number;
  method: string;
  utr: string;
  status: 'PENDING' | 'COMPLETED' | 'REJECTED';
  createdAt: string;
}

export interface AccountRecord {
  id: string;
  username: string;
  email: string;
  role: 'owner' | 'reseller' | 'buyer';
  balanceUsd: number;
  uplink: string;
  status: 'ACTIVE' | 'BANNED';
  permissions: AccountPermissions;
  discountPercent?: number;
  allowedProducts?: string[];
  createdAt?: string;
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

export interface PaymentGatewayStatus {
  configured: boolean;
  provider: 'none' | 'phonepe' | 'cashfree' | 'payu' | 'upi';
  label: string;
  currency: 'INR';
  depositEndpoint: string;
  checkoutEndpoint: string;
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

export interface FinanceSummary {
  totalRevenueUsd: number;
  totalSupplierCostUsd: number;
  netProfitUsd: number;
  mintedKeysCount: number;
}

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  role: PortalRole;
  balanceUsd: number;
  uplink: string;
  status: string;
  permissions: AccountPermissions;
  discountPercent?: number;
  allowedProducts?: string[];
  apiKey?: string;
}

export interface PortalBootstrapPayload {
  user: AuthUser | null;
  roleView: PortalRole;
  needsOwnerSetup?: boolean;
  products: ProductItem[];
  keys: LicenseKeyRecord[];
  activities: ActivityRecord[];
  deposits: DepositRecord[];
  accounts: AccountRecord[];
  buyerOrders: BuyerOrderRecord[];
  shopBot: ShopBotConfig;
  system: SystemConfig;
  paymentGateway?: PaymentGatewayStatus;
  supplier?: SupplierConfigPublic;
  supplierBalance?: SupplierBalanceSnapshot;
  financeSummary?: FinanceSummary;
  depositTiers: DepositTier[];
}

export interface PendingPurchaseIntent {
  productId: string;
  planSlot: string;
  summary: string;
}
