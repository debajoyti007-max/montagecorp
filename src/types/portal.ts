export type PortalRole = 'owner' | 'admin' | 'reseller' | 'buyer';

export type NavPage =
  | 'dashboard'
  | 'key-generator'
  | 'key-history'
  | 'transactions'
  | 'add-balance'
  | 'api-access'
  | 'shop-bot'
  | 'sub-sellers'
  | 'profile'
  | 'admin-overview'
  | 'admin-accounts'
  | 'admin-catalog'
  | 'admin-deposits'
  | 'admin-keys'
  | 'admin-settings'
  | 'buyer-store'
  | 'buyer-verify'
  | 'buyer-orders';

export type ThemeId = 'steel-cyan' | 'emerald' | 'slate-indigo' | 'crimson';

export interface ThemePreset {
  id: ThemeId;
  label: string;
  accent: string;
  accentStrong: string;
  gridColor: string;
  glowColor: string;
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

export type KeyStatus = 'WAITING' | 'ACTIVE' | 'PAUSED' | 'EXPIRED' | 'BANNED';

export interface LicenseKeyRecord {
  id: string;
  key: string;
  game: string;
  planDuration: string;
  creatorUsername: string;
  devicesUsed: number;
  devicesMax: number;
  deviceHwid: string;
  status: KeyStatus;
  expiresAt: string | null;
  createdAt: string;
}

export interface ActivityRecord {
  id: string;
  title: string;
  eventType: string;
  game: string;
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
  creditInr: number;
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
  role: 'owner' | 'admin' | 'reseller' | 'streamer';
  balance: number;
  uplink: string;
  status: 'ACTIVE' | 'BANNED';
  permissions: AccountPermissions;
  createdAt?: string;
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

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  role: PortalRole;
  balance: number;
  uplink: string;
  status: string;
  permissions: AccountPermissions;
  apiKey: string;
}

export interface PortalBootstrapPayload {
  user: AuthUser | null;
  roleView: PortalRole;
  products: ProductItem[];
  keys: LicenseKeyRecord[];
  activities: ActivityRecord[];
  deposits: DepositRecord[];
  accounts: AccountRecord[];
  buyerOrders: BuyerOrderRecord[];
  shopBot: ShopBotConfig;
  system: SystemConfig;
  depositTiers: DepositTier[];
}
