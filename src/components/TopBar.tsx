import React, { useEffect, useRef, useState } from 'react';
import { THEME_PRESETS } from '../data/constants.ts';
import type { NavPage, PortalRole, QualityPreference, QualityTier, SupplierBalanceSnapshot, ThemeId } from '../types/portal.ts';
import { BellIcon, MenuIcon, PaletteIcon, WalletIcon } from './Icons.tsx';

interface TopBarProps {
  roleView: PortalRole;
  actualRole?: PortalRole;
  username?: string;
  balanceUsd: number;
  supplierBalance?: SupplierBalanceSnapshot;
  activeTheme: ThemeId;
  qualityPref: QualityPreference;
  activeQuality: QualityTier;
  backend: 'webgl' | 'canvas2d';
  alerts: { id: string; title: string; detail: string }[];
  onNavigate: (page: NavPage) => void;
  onRequireLogin: () => void;
  onSelectTheme: (theme: ThemeId) => void;
  onSelectQuality: (pref: QualityPreference) => void;
  onOpenMenu: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  roleView,
  actualRole,
  username,
  balanceUsd,
  supplierBalance,
  activeTheme,
  qualityPref,
  activeQuality,
  backend,
  alerts,
  onNavigate,
  onRequireLogin,
  onSelectTheme,
  onSelectQuality,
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
            className="btn-emerald topbar-signin-btn"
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
          <div className="popover-card" role="dialog" aria-label="Theme and Quality">
            <div className="popover-title">Palette</div>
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
                  <span className="theme-swatch" style={{ background: preset.accent, color: preset.accent }} />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>

            <div className="drawer-divider" style={{ margin: '12px 0 10px' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span className="popover-title" style={{ marginBottom: 0 }}>Stage Render</span>
              <span className="mono-code" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                {activeQuality.toUpperCase()} · {backend === 'webgl' ? 'WebGL' : '2D'}
              </span>
            </div>
            <div className="quality-row">
              {(['auto', 'high', 'balanced', 'eco'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  className={`quality-chip ${qualityPref === tier ? 'is-selected' : ''}`}
                  onClick={() => onSelectQuality(tier)}
                >
                  {tier === 'auto' ? 'Auto' : tier === 'high' ? 'High' : tier === 'balanced' ? 'Mid' : 'Eco'}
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
