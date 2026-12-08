import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { THEME_PRESETS } from '../data/constants.ts';
import type { NavPage, PortalRole, ThemeId } from '../types/portal.ts';
import { BellIcon, MenuIcon, PaletteIcon, WalletIcon } from './Icons.tsx';

interface TopBarProps {
  roleView: PortalRole;
  actualRole?: PortalRole;
  balanceInr: number;
  usdtRate: number;
  activeTheme: ThemeId;
  alerts: { id: string; title: string; detail: string }[];
  onNavigate: (page: NavPage) => void;
  onSelectTheme: (theme: ThemeId) => void;
  onOpenMenu: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  roleView,
  actualRole,
  balanceInr,
  usdtRate,
  activeTheme,
  alerts,
  onNavigate,
  onSelectTheme,
  onOpenMenu
}) => {
  const [openPopover, setOpenPopover] = useState<'none' | 'notifications' | 'theme'>('none');
  const [displayBalance, setDisplayBalance] = useState<number>(balanceInr);
  const balanceObjRef = useRef<{ val: number }>({ val: balanceInr });
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const obj = balanceObjRef.current;
    const ctx = gsap.context(() => {
      gsap.to(obj, {
        val: balanceInr,
        duration: 0.4,
        ease: 'power2.out',
        onUpdate: () => setDisplayBalance(obj.val)
      });
    });
    return () => ctx.revert();
  }, [balanceInr]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenPopover('none');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const usdEq = usdtRate > 0 ? displayBalance / usdtRate : 0;

  return (
    <header className="topbar" ref={containerRef}>
      <div className="topbar-left">
        <button
          type="button"
          className="brand-mark"
          onClick={() =>
            onNavigate(
              roleView === 'owner' || roleView === 'admin'
                ? 'admin-overview'
                : roleView === 'buyer'
                  ? 'buyer-store'
                  : 'dashboard'
            )
          }
        >
          <span className="brand-mark-dot" />
          <span>MONTAGE</span>
        </button>

        {roleView === 'buyer' || !actualRole ? (
          <button type="button" className="wallet-pill" onClick={() => onNavigate('buyer-store')}>
            <span>BUYER</span>
          </button>
        ) : roleView === 'owner' || roleView === 'admin' ? (
          <button type="button" className="wallet-pill" onClick={() => onNavigate('admin-overview')}>
            <span>{roleView.toUpperCase()}</span>
          </button>
        ) : (
          <button type="button" className="wallet-pill tabular" onClick={() => onNavigate('add-balance')}>
            <WalletIcon size={15} />
            <span>₹{displayBalance.toFixed(0)}</span>
            <span style={{ color: 'var(--ink-dim)', fontSize: 11 }}>· ${usdEq.toFixed(2)}</span>
          </button>
        )}
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className={`icon-square-btn ${openPopover === 'notifications' ? 'is-active' : ''}`}
          aria-label="Alerts"
          onClick={() => setOpenPopover((p) => (p === 'notifications' ? 'none' : 'notifications'))}
        >
          <BellIcon />
        </button>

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
