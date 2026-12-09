import React, { useEffect, useRef, useState } from 'react';
import { THEME_PRESETS } from '../data/constants.ts';
import type { NavPage, PortalRole, SupplierBalanceSnapshot, ThemeId } from '../types/portal.ts';
import { BellIcon, MenuIcon, PaletteIcon, WalletIcon } from './Icons.tsx';

interface TopBarProps {
  roleView: PortalRole;
  actualRole?: PortalRole;
  username?: string;
  balanceUsd: number;
  supplierBalance?: SupplierBalanceSnapshot;
  activeTheme: ThemeId;
  alerts: { id: string; title: string; detail: string }[];
  onNavigate: (page: NavPage) => void;
  onRequireLogin: () => void;
  onSelectTheme: (theme: ThemeId) => void;
  onOpenMenu: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  roleView,
  actualRole,
  username,
  balanceUsd,
  supplierBalance,
  activeTheme,
  alerts,
  onNavigate,
  onRequireLogin,
  onSelectTheme,
  onOpenMenu
}) => {
  const [openPopover, setOpenPopover] = useState<'none' | 'notifications' | 'theme'>('none');
  const [displayBalance, setDisplayBalance] = useState<number>(balanceUsd);
  const balanceObjRef = useRef<{ val: number }>({ val: balanceUsd });
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const startVal = balanceObjRef.current.val;
    if (Math.abs(startVal - balanceUsd) < 0.005) {
      balanceObjRef.current.val = balanceUsd;
      setDisplayBalance(balanceUsd);
      return;
    }
    let rafId = 0;
    const t0 = performance.now();
    const duration = 320;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 2);
      const cur = startVal + (balanceUsd - startVal) * eased;
      balanceObjRef.current.val = cur;
      setDisplayBalance(cur);
      if (p < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [balanceUsd]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenPopover('none');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  return (
    <header className="topbar" ref={containerRef}>
      <div className="topbar-left">
        <button
          type="button"
          className="brand-mark"
          onClick={() =>
            onNavigate(
              roleView === 'owner'
                ? 'admin-overview'
                : roleView === 'buyer'
                  ? 'buyer-store'
                  : 'dashboard'
            )
          }
        >
          <span className="brand-mark-dot" />
          <span>Montage</span>
        </button>

        {!actualRole ? (
          <button type="button" className="wallet-pill" onClick={() => onNavigate('buyer-store')}>
            <span>Catalog</span>
          </button>
        ) : roleView === 'buyer' ? (
          <button
            type="button"
            className="wallet-pill tabular"
            title={username ? `@${username}` : undefined}
            onClick={() => onNavigate('buyer-wallet')}
          >
            <WalletIcon size={15} />
            <span>${displayBalance.toFixed(2)}</span>
          </button>
        ) : roleView === 'owner' ? (
          <button
            type="button"
            className="wallet-pill tabular"
            title={supplierBalance?.error || 'Live supplier wallet balance'}
            onClick={() => onNavigate('admin-overview')}
          >
            <WalletIcon size={15} />
            <span>
              {supplierBalance?.available && typeof supplierBalance.balanceUsd === 'number'
                ? `Owner · $${supplierBalance.balanceUsd.toFixed(2)}`
                : 'Owner'}
            </span>
          </button>
        ) : (
          <button type="button" className="wallet-pill tabular" onClick={() => onNavigate('add-balance')}>
            <WalletIcon size={15} />
            <span>{`$${displayBalance.toFixed(2)}`}</span>
          </button>
        )}
      </div>

      <div className="topbar-right">
        {!actualRole && (
          <button
            type="button"
            className="btn-emerald"
            style={{ width: 'auto', height: 34, padding: '0 14px', fontSize: 13 }}
            onClick={onRequireLogin}
          >
            Sign in
          </button>
        )}

        {actualRole && actualRole !== 'buyer' && (
          <button
            type="button"
            className={`icon-square-btn ${openPopover === 'notifications' ? 'is-active' : ''}`}
            aria-label="Alerts"
            onClick={() => setOpenPopover((p) => (p === 'notifications' ? 'none' : 'notifications'))}
          >
            <BellIcon />
          </button>
        )}

        <button
          type="button"
          className={`icon-square-btn ${openPopover === 'theme' ? 'is-active' : ''}`}
          aria-label="Theme"
          onClick={() => setOpenPopover((p) => (p === 'theme' ? 'none' : 'theme'))}
        >
          <PaletteIcon />
        </button>

        <button
          type="button"
          className="icon-square-btn"
          aria-label="Menu"
          onClick={() => {
            setOpenPopover('none');
            onOpenMenu();
          }}
        >
          <MenuIcon />
        </button>

        {openPopover === 'theme' && (
          <div className="popover-card" role="dialog" aria-label="Theme">
            <div className="popover-title">Theme</div>
            <div className="theme-grid">
              {THEME_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`theme-chip ${activeTheme === preset.id ? 'is-selected' : ''}`}
                  onClick={() => {
                    onSelectTheme(preset.id);
                    setOpenPopover('none');
                  }}
                >
                  <span className="theme-swatch" style={{ background: preset.accent }} />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {openPopover === 'notifications' && (
          <div className="popover-card" role="dialog" aria-label="Activity">
            <div className="popover-title">Recent ({alerts.length})</div>
            <div className="data-list" style={{ maxHeight: 240, overflowY: 'auto' }}>
              {alerts.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>No recent alerts.</div>
              ) : (
                alerts.slice(0, 6).map((a) => (
                  <div key={a.id} style={{ padding: 8, borderRadius: 8, background: 'var(--bg-input)', fontSize: 12 }}>
                    <strong style={{ display: 'block', marginBottom: 2 }}>{a.title}</strong>
                    <span style={{ color: 'var(--ink-muted)' }}>{a.detail}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
};
