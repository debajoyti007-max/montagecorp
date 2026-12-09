import React, { useRef } from 'react';
import { useEscapeKey } from '../utils/motion.ts';
import type { AccountPermissions, NavPage, PortalRole } from '../types/portal.ts';
import {
  BoltIcon,
  BotIcon,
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
  const panelRef = useRef<HTMLElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  useEscapeKey(open, onClose);

  if (!open) return null;

  const isPrivileged = isAuthenticated && (actualRole === 'owner' || actualRole === 'admin');
  const perms = permissions;

  const sellerItems: { id: NavPage; label: string; icon: React.ReactNode; show: boolean }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <GridIcon />, show: true },
    { id: 'key-generator', label: 'Key Generator', icon: <BoltIcon />, show: isPrivileged || (perms?.generateKeys ?? true) },
    { id: 'key-history', label: 'Key History', icon: <HistoryIcon />, show: isPrivileged || (perms?.keyHistory ?? true) },
    { id: 'transactions', label: 'Transactions', icon: <TransferIcon />, show: isPrivileged || (perms?.transactions ?? true) },
    { id: 'add-balance', label: 'Add Balance', icon: <PlusIcon />, show: isPrivileged || (perms?.addBalance ?? true) },
    { id: 'api-access', label: 'API Access', icon: <CodeIcon />, show: isPrivileged || (perms?.apiAccess ?? true) },
    { id: 'shop-bot', label: 'My Shop Bot', icon: <BotIcon />, show: isPrivileged || (perms?.telegramBot ?? false) },
    { id: 'sub-sellers', label: 'Sub-Sellers', icon: <UsersIcon />, show: isPrivileged || (perms?.subResellers ?? false) }
  ];

  const adminItems: { id: NavPage; label: string; icon: React.ReactNode; show: boolean }[] = [
    { id: 'admin-overview', label: 'Overview', icon: <GridIcon />, show: true },
    { id: 'admin-accounts', label: 'Accounts & Wallets', icon: <UsersIcon />, show: true },
    { id: 'admin-catalog', label: 'Products & Pricing', icon: <KeyIcon />, show: true },
    { id: 'admin-deposits', label: 'Deposit Queue', icon: <PlusIcon />, show: true },
    { id: 'admin-keys', label: 'All License Keys', icon: <HistoryIcon />, show: true },
    { id: 'admin-settings', label: 'Gateway & Rates', icon: <CodeIcon />, show: true }
  ];

  const buyerItems: { id: NavPage; label: string; icon: React.ReactNode; show: boolean }[] = [
    { id: 'buyer-store', label: 'Storefront Showcase', icon: <BoltIcon />, show: true },
    {
      id: 'buyer-wallet',
      label: 'Wallet & Add Credits',
      icon: <PlusIcon />,
      show: isAuthenticated && (isPrivileged || (perms?.addBalance ?? true) || (perms?.deposits ?? true))
    },
    {
      id: 'buyer-verify',
      label: 'Verify & Reset Key',
      icon: <KeyIcon />,
      show: isPrivileged || !isAuthenticated || (perms?.deviceReset ?? true)
    },
    {
      id: 'buyer-orders',
      label: isAuthenticated ? 'My Orders & Keys' : 'Track Order (Login)',
      icon: <HistoryIcon />,
      show: isPrivileged || !isAuthenticated || (perms?.keyHistory ?? true)
    }
  ];

  const activeList =
    roleView === 'owner' || roleView === 'admin'
      ? adminItems
      : roleView === 'buyer'
        ? buyerItems.filter((i) => i.show)
        : sellerItems.filter((i) => i.show);

  const availableViews: { id: PortalRole; label: string }[] = isPrivileged
    ? [
        { id: 'admin', label: 'Admin' },
        { id: 'reseller', label: 'Seller' },
        { id: 'buyer', label: 'Buyer' }
      ]
    : isAuthenticated && actualRole === 'reseller'
      ? [
          { id: 'reseller', label: 'Seller' },
          { id: 'buyer', label: 'Buyer' }
        ]
      : [{ id: 'buyer', label: 'Buyer' }];

  const choose = (page: NavPage) => {
    if (!isAuthenticated && page === 'buyer-orders') {
      onClose();
      onRequireLogin();
      return;
    }
    onSelectPage(page);
    onClose();
  };

  return (
    <>
      <div className="drawer-backdrop" ref={backdropRef} onClick={onClose} aria-hidden="true" />
      <aside className="drawer-panel" ref={panelRef} role="dialog" aria-label="Menu">
        <div className="drawer-head">
          <div className="drawer-brand">
            <span style={{ color: 'var(--accent-strong)' }}>◈</span>
            <span>MONTAGE</span>
          </div>
          <button type="button" className="icon-square-btn" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        {availableViews.length > 1 && (
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${availableViews.length}, 1fr)`, gap: 6, marginBottom: 12 }}>
            {availableViews.map((v) => {
              const selected = (roleView === 'owner' ? 'admin' : roleView) === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  className="btn-ghost"
                  style={{
                    height: 30,
                    padding: 0,
                    justifyContent: 'center',
                    fontSize: 11,
                    textTransform: 'uppercase',
                    borderColor: selected ? 'var(--accent-strong)' : undefined,
                    background: selected ? 'var(--accent-soft)' : undefined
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
          {activeList.map((item) => (
            <button
              key={item.id}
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
          ))}

          {isPrivileged && (roleView === 'owner' || roleView === 'admin') && (
            <>
              <div className="drawer-divider" />
              <div style={{ fontSize: 10, fontFamily: 'var(--font-mono)', letterSpacing: '0.08em', color: 'var(--ink-dim)', padding: '2px 6px' }}>
                CREDITS &amp; SELLER TOOLS
              </div>
              {sellerItems
                .filter((i) => i.show)
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`drawer-item ${activePage === item.id ? 'is-active' : ''}`}
                    onClick={() => choose(item.id)}
                  >
                    {item.icon}
                    <span style={{ flex: 1 }}>{item.label}</span>
                  </button>
                ))}
            </>
          )}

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
