import React from 'react';
import { useEscapeKey } from '../utils/motion.ts';
import type { AccountPermissions, NavPage, PortalRole } from '../types/portal.ts';
import {
  BoltIcon,
  CloseIcon,
  CodeIcon,
  GridIcon,
  HistoryIcon,
  KeyIcon,
  LogoutIcon,
  PlusIcon,
  ShieldIcon,
  TransferIcon,
  UsersIcon
} from './Icons.tsx';

interface DrawerMenuProps {
  open: boolean;
  isAuthenticated: boolean;
  actualRole: PortalRole;
  roleView: PortalRole;
  activePage: NavPage;
  permissions?: AccountPermissions;
  pendingDepositsCount: number;
  onSelectPage: (page: NavPage) => void;
  onSwitchRoleView: (role: PortalRole) => void;
  onRequireLogin: () => void;
  onClose: () => void;
  onLogout: () => void;
}

export const DrawerMenu: React.FC<DrawerMenuProps> = ({
  open,
  isAuthenticated,
  actualRole,
  roleView,
  activePage,
  permissions,
  pendingDepositsCount,
  onSelectPage,
  onSwitchRoleView,
  onRequireLogin,
  onClose,
  onLogout
}) => {
  useEscapeKey(open, onClose);

  if (!open) return null;

  const isOwner = isAuthenticated && actualRole === 'owner';
  const perms = permissions;

  type MenuItem = { id: NavPage; label: string; icon: React.ReactNode; show: boolean; section?: string };

  const sellerItems: MenuItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <GridIcon />, show: true },
    { id: 'key-generator', label: 'Generate Key', icon: <BoltIcon />, show: isOwner || (perms?.generateKeys ?? true) },
    { id: 'key-history', label: 'My Keys', icon: <HistoryIcon />, show: isOwner || (perms?.keyHistory ?? true) },
    { id: 'transactions', label: 'Transactions', icon: <TransferIcon />, show: isOwner || (perms?.transactions ?? true) },
    { id: 'add-balance', label: 'Wallet', icon: <PlusIcon />, show: isOwner || (perms?.addBalance ?? true) },
    { id: 'sub-sellers', label: 'Sub-Sellers', icon: <UsersIcon />, show: isOwner || (perms?.subResellers ?? false), section: 'Partner Tools' }
  ];

  const ownerItems: MenuItem[] = [
    { id: 'admin-overview', label: 'Dashboard', icon: <GridIcon />, show: true },
    { id: 'key-generator', label: 'Generate Key', icon: <BoltIcon />, show: true },
    { id: 'admin-accounts', label: 'Users & Wallets', icon: <UsersIcon />, show: true, section: 'Manage' },
    { id: 'admin-catalog', label: 'Products & Prices', icon: <KeyIcon />, show: true, section: 'Manage' },
    { id: 'admin-deposits', label: 'Orders & Deposits', icon: <PlusIcon />, show: true, section: 'Manage' },
    { id: 'admin-keys', label: 'All Licenses', icon: <HistoryIcon />, show: true, section: 'Manage' },
    { id: 'admin-settings', label: 'Settings & Supplier', icon: <CodeIcon />, show: true, section: 'Manage' }
  ];

  const buyerItems: MenuItem[] = [
    { id: 'buyer-store', label: 'Storefront', icon: <BoltIcon />, show: true },
    {
      id: 'buyer-wallet',
      label: 'Wallet',
      icon: <PlusIcon />,
      show: isAuthenticated && (isOwner || (perms?.addBalance ?? true) || (perms?.deposits ?? true))
    },
    {
      id: 'buyer-verify',
      label: 'Check Key & Download',
      icon: <KeyIcon />,
      show: true
    },
    {
      id: 'buyer-orders',
      label: isAuthenticated ? 'My Orders' : 'Track Order',
      icon: <HistoryIcon />,
      show: true
    }
  ];

  const activeList =
    roleView === 'owner'
      ? ownerItems
      : roleView === 'buyer'
        ? buyerItems.filter((i) => i.show)
        : sellerItems.filter((i) => i.show);

  const availableViews: { id: PortalRole; label: string }[] = isOwner
    ? [
        { id: 'owner', label: 'Admin' },
        { id: 'reseller', label: 'Reseller' },
        { id: 'buyer', label: 'Store' }
      ]
    : isAuthenticated && actualRole === 'reseller'
      ? [
          { id: 'reseller', label: 'Reseller' },
          { id: 'buyer', label: 'Store' }
        ]
      : [{ id: 'buyer', label: 'Store' }];

  const choose = (page: NavPage) => {
    onSelectPage(page);
    onClose();
  };

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="drawer-panel" role="dialog" aria-label="Menu">
        <div className="drawer-head">
          <div className="drawer-brand">
            <span className="brand-mark-dot" />
            <span>Montage</span>
          </div>
          <button type="button" className="icon-square-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        {availableViews.length > 1 && (
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${availableViews.length}, 1fr)`, gap: 6, marginBottom: 14 }}>
            {availableViews.map((v) => {
              const selected = roleView === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  className="btn-ghost"
                  style={{
                    height: 32,
                    padding: 0,
                    justifyContent: 'center',
                    fontSize: 12,
                    fontWeight: selected ? 600 : 500,
                    borderColor: selected ? 'var(--accent-rim)' : undefined,
                    background: selected ? 'var(--accent-soft)' : undefined,
                    color: selected ? 'var(--ink)' : 'var(--ink-muted)'
                  }}
                  onClick={() => onSwitchRoleView(v.id)}
                >
                  {v.label}
                </button>
              );
            })}
          </div>
        )}

        <nav className="drawer-nav">
          {activeList.map((item, idx) => {
            const prevSection = idx > 0 ? activeList[idx - 1].section : undefined;
            const showSectionHeader = Boolean(item.section && item.section !== prevSection);
            return (
              <React.Fragment key={item.id}>
                {showSectionHeader && (
                  <>
                    <div className="drawer-divider" />
                    <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--ink-dim)', padding: '2px 10px 4px' }}>
                      {item.section}
                    </div>
                  </>
                )}
                <button
                  type="button"
                  className={`drawer-item ${activePage === item.id ? 'is-active' : ''}`}
                  onClick={() => choose(item.id)}
                >
                  {item.icon}
                  <span style={{ flex: 1 }}>{item.label}</span>
                  {item.id === 'admin-deposits' && pendingDepositsCount > 0 && (
                    <span className="bonus-badge">{pendingDepositsCount}</span>
                  )}
                </button>
              </React.Fragment>
            );
          })}

          <div className="drawer-divider" />

          {isAuthenticated ? (
            <>
              <button
                type="button"
                className={`drawer-item ${activePage === 'profile' ? 'is-active' : ''}`}
                onClick={() => choose('profile')}
              >
                <ShieldIcon />
                <span>Profile &amp; Security</span>
              </button>

              <button
                type="button"
                className="drawer-logout"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
              >
                <LogoutIcon />
                <span>Logout</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              className="drawer-item"
              onClick={() => {
                onClose();
                onRequireLogin();
              }}
            >
              <ShieldIcon />
              <span>Sign In / Create Account</span>
            </button>
          )}
        </nav>
      </aside>
    </>
  );
};
