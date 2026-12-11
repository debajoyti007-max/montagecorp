import React, { useState } from 'react';
import { computeDepositPayableInr } from '../data/constants.ts';
import type { DepositRecord, DepositTier, SystemConfig } from '../types/portal.ts';
import { CheckIcon, LockIcon, WalletIcon } from './Icons.tsx';

interface WalletDepositSectionProps {
  title: string;
  balanceUsd?: number;
  tiers: DepositTier[];
  system: SystemConfig;
  deposits: DepositRecord[];
}

export const WalletDepositSection: React.FC<WalletDepositSectionProps> = ({
  title,
  balanceUsd,
  tiers,
  system,
  deposits
}) => {
  const [selectedTierId, setSelectedTierId] = useState(tiers[0]?.id ?? '');

  const selectedTier = tiers.find((t) => t.id === selectedTierId) ?? tiers[0];
  if (!selectedTier) return null;

  const payableInr = computeDepositPayableInr(selectedTier.payUsd, system.usdtToInrRate);

  return (
    <div className="narrow-shell">
      <div className="page-split-head">
        <h1 className="page-split-title">
          <WalletIcon size={19} />
          <span>{title}</span>
        </h1>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {balanceUsd !== undefined && (
            <div className="rate-pill tabular">
              <span>Balance:</span>
              <span className="inr">${balanceUsd.toFixed(2)}</span>
            </div>
          )}
          <div className="rate-pill tabular">
            <span className="dot" />
            <span>1 USDT = </span>
            <span className="inr">₹{system.usdtToInrRate}</span>
          </div>
        </div>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 16 }}>
        <div className="field-label" style={{ color: 'var(--ink)', textTransform: 'none', fontSize: 13, fontWeight: 600 }}>
          Credit Packages (1:1 Wallet Value)
        </div>

        <div className="tier-grid">
          {tiers.map((tier) => {
            const selected = tier.id === selectedTier.id;
            return (
              <button
                key={tier.id}
                type="button"
                className={`tier-card ${selected ? 'is-selected' : ''}`}
                onClick={() => setSelectedTierId(tier.id)}
              >
                <div className="tier-top">
                  <span className="bonus-badge">{tier.bonusBadge}</span>
                  {selected && (
                    <span className="check-circle"><CheckIcon size={10} /></span>
                  )}
                </div>
                <div className="tier-values tabular">
                  <span>Pay ${tier.payUsd}</span>
                  <span style={{ color: 'var(--ink-dim)' }}>→</span>
                  <span className="tier-get">Get ${tier.creditUsd}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="summary-box">
          <div className="summary-row">
            <span className="label">Gateway Status</span>
            <span className="val" style={{ color: 'var(--amber)' }}>Pending Payment Gateway Setup</span>
          </div>
          <div className="summary-row">
            <span className="label">Wallet Credit</span>
            <span className="val cyan tabular">+${selectedTier.creditUsd.toFixed(2)}</span>
          </div>
          <div className="summary-row">
            <span className="label">Reference Value (INR)</span>
            <span className="val amber tabular">₹{payableInr.toFixed(2)}</span>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 12px',
            borderRadius: 10,
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.3)',
            fontSize: 12.5,
            color: '#fcd34d'
          }}
        >
          <LockIcon size={14} />
          <span>
            Online top-ups are paused until your new payment gateway is connected. Contact the Owner to add wallet credits directly.
          </span>
        </div>
      </div>

      <div className="cyber-frame">
        <div className="page-split-head" style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 14 }}>Recent Credit Deposits</strong>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Ledger History</span>
        </div>

        {deposits.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '18px 8px', fontSize: 13, color: 'var(--ink-dim)' }}>
            No credit deposits recorded yet.
          </div>
        ) : (
          <div className="data-list">
            {deposits.map((d) => (
              <div key={d.id} className="data-row">
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }} className="tabular">
                    +${d.creditUsd.toFixed(2)} ({d.method})
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                    Paid ${d.payUsd.toFixed(2)} (₹{d.payableInr.toFixed(0)}) · Ref: {d.utr}
                  </div>
                </div>
                <span className={`status-pill ${d.status.toLowerCase()}`}>{d.status}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
