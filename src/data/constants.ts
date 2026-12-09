import type { AccountPermissions, DepositTier, ThemePreset, PortalRole, NavPage } from '../types/portal.ts';

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'steel-cyan',
    label: 'Steel Cyan',
    accent: '#2ea8ff',
    accentStrong: '#00d2ff',
    gridColor: 'rgba(46, 168, 255, 0.055)',
    glowColor: 'rgba(46, 168, 255, 0.14)'
  },
  {
    id: 'emerald',
    label: 'Emerald',
    accent: '#10b981',
    accentStrong: '#34d399',
    gridColor: 'rgba(16, 185, 129, 0.055)',
    glowColor: 'rgba(16, 185, 129, 0.14)'
  },
  {
    id: 'slate-indigo',
    label: 'Slate Indigo',
    accent: '#6366f1',
    accentStrong: '#818cf8',
    gridColor: 'rgba(99, 102, 241, 0.055)',
    glowColor: 'rgba(99, 102, 241, 0.14)'
  },
  {
    id: 'crimson',
    label: 'Crimson',
    accent: '#ef4444',
    accentStrong: '#f87171',
    gridColor: 'rgba(239, 68, 68, 0.055)',
    glowColor: 'rgba(239, 68, 68, 0.14)'
  }
];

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
  if (role === 'owner' || role === 'admin') return 'admin-overview';
  if (role === 'buyer') return 'buyer-store';
  return 'key-generator';
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeDepositPayableInr(payUsd: number, usdtToInrRate: number): number {
  return roundMoney(Math.max(0, payUsd) * Math.max(1, usdtToInrRate));
}

export function computeDepositCreditInr(creditUsd: number, usdtToInrRate: number): number {
  return roundMoney(Math.max(0, creditUsd) * Math.max(1, usdtToInrRate));
}
