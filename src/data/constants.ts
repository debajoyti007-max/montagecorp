import type {
  AccountPermissions,
  DepositTier,
  NavPage,
  PortalRole,
  QualityPresetConfig,
  QualityTier,
  ThemeId,
  ThemePreset
} from '../types/portal.ts';

function hexToUnitVec3(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return [0.23, 0.51, 0.96];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function makeThemePreset(
  id: ThemeId,
  label: string,
  accent: string,
  accentStrong: string,
  accentSecondary: string,
  rgbTuple: string,
  btnInk: string,
  glowAlpha = 0.54
): ThemePreset {
  return {
    id,
    label,
    accent,
    accentStrong,
    accentSecondary,
    gridColor: `rgba(${rgbTuple}, 0.06)`,
    glowColor: `rgba(${rgbTuple}, ${glowAlpha})`,
    softColor: `rgba(${rgbTuple}, 0.16)`,
    rimColor: `rgba(${rgbTuple}, 0.42)`,
    btnInk,
    rgbTuple,
    vec3: hexToUnitVec3(accent),
    secVec3: hexToUnitVec3(accentSecondary)
  };
}

export const THEME_PRESETS: ThemePreset[] = [
  makeThemePreset('steel-cyan', 'Steel Cyan', '#2ea8ff', '#a8e1ff', '#38bdf8', '46, 168, 255', '#041224', 0.52),
  makeThemePreset('crimson', 'Crimson', '#ff3b9a', '#ffd6eb', '#a855f7', '255, 59, 154', '#ffffff', 0.56),
  makeThemePreset('gold', 'Gold', '#e2c17d', '#fff3d6', '#8e55ff', '226, 193, 125', '#08070b', 0.58),
  makeThemePreset('cobalt', 'Cobalt', '#2b7fff', '#9fd0ff', '#38bdf8', '43, 127, 255', '#ffffff', 0.6),
  makeThemePreset('violet', 'Violet', '#8e55ff', '#dec4ff', '#ec4899', '142, 85, 255', '#ffffff', 0.6),
  makeThemePreset('emerald', 'Emerald', '#10b981', '#a7f3d0', '#06b6d4', '16, 185, 129', '#032015', 0.5),
  makeThemePreset('silver', 'Silver', '#e2e8f0', '#ffffff', '#94a3b8', '226, 232, 240', '#050508', 0.42),
  makeThemePreset('slate-indigo', 'Slate Indigo', '#6366f1', '#c7d2fe', '#a855f7', '99, 102, 241', '#ffffff', 0.55)
];

export const QUALITY_PRESETS: Record<QualityTier, QualityPresetConfig> = {
  high: { maxDpr: 2.0, uQuality: 2.0, particles: 72, fallbackParticles: 48 },
  balanced: { maxDpr: 1.5, uQuality: 1.0, particles: 36, fallbackParticles: 30 },
  eco: { maxDpr: 1.0, uQuality: 0.0, particles: 16, fallbackParticles: 18 }
};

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

export function defaultPageForRole(role: PortalRole): NavPage {
  if (role === 'owner') return 'admin-overview';
  if (role === 'buyer') return 'buyer-store';
  return 'key-generator';
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export const UNLIMITED_STOCK_THRESHOLD = 999_000;

export function isUnlimitedStock(stock: number | undefined): boolean {
  return typeof stock === 'number' && Number.isFinite(stock) && stock >= UNLIMITED_STOCK_THRESHOLD;
}

export function formatStockLabel(stock: number | undefined, isCustom?: boolean, compact = false): string {
  if (isCustom) return compact ? '∞' : 'On-Demand';
  if (isUnlimitedStock(stock)) return compact ? '∞' : 'Unlimited';
  if (typeof stock !== 'number' || !Number.isFinite(stock)) return compact ? '—' : 'Available';
  return String(Math.max(0, Math.floor(stock)));
}

export function computeDepositPayableInr(payUsd: number, usdtToInrRate: number): number {
  return roundMoney(Math.max(0, payUsd) * Math.max(1, usdtToInrRate));
}
