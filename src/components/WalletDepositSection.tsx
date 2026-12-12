import React from 'react';
import { computeDepositPayableInr } from '../data/constants.ts';
import type { DepositRecord, PaymentGatewayStatus, SystemConfig } from '../types/portal.ts';
import { WalletIcon } from './Icons.tsx';

interface WalletDepositSectionProps {
  title: string;
  balanceUsd?: number;
  username?: string;
  system: SystemConfig;
  paymentGateway?: PaymentGatewayStatus;
  deposits: DepositRecord[];
}

export const WalletDepositSection: React.FC<WalletDepositSectionProps> = ({
  title,
  balanceUsd = 0,
  username,
  system,
  paymentGateway,
  deposits
}) => {
  const balanceInr = computeDepositPayableInr(balanceUsd, system.usdtToInrRate);
  const minUsd = system.minTopupUsd ?? 1;
  const maxUsd = system.maxTopupUsd ?? 100;
  const minInr = computeDepositPayableInr(minUsd, system.usdtToInrRate);
  const maxInr = computeDepositPayableInr(maxUsd, system.usdtToInrRate);

  return (
    <div className="narrow-shell">
      <div className="page-split-head">
        <h1 className="page-split-title">
          <WalletIcon size={19} />
          <span>{title}</span>
        </h1>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div className="rate-pill tabular">
            <span>Balance:</span>
            <span className="inr">${balanceUsd.toFixed(2)}</span>
          </div>
          <div className="rate-pill tabular">
            <span className="dot" />
            <span>1 USD = </span>
            <span className="inr">₹{system.usdtToInrRate}</span>
          </div>
        </div>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 16 }}>
        <div className="summary-box" style={{ marginBottom: 12 }}>
          <div className="summary-row">
            <span className="label">Available Credits</span>
            <span className="val cyan tabular">${balanceUsd.toFixed(2)} USD</span>
          </div>
          <div className="summary-row">
            <span className="label">Reference Value (INR)</span>
            <span className="val amber tabular">₹{balanceInr.toFixed(2)}</span>
          </div>
          <div className="summary-row">
            <span className="label">Credit Limit per Top-Up</span>
            <span className="val tabular">
              ${minUsd.toFixed(0)} – ${maxUsd.toFixed(0)} (₹{minInr.toFixed(0)} – ₹{maxInr.toFixed(0)})
            </span>
          </div>
          <div className="summary-row">
            <span className="label">UPI / Online Gateway</span>
            <span className="val" style={{ color: paymentGateway?.configured ? '#49e6a8' : 'var(--amber)' }}>
              {paymentGateway?.configured ? paymentGateway.label : 'Awaiting Gateway Integration'}
            </span>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-muted)', lineHeight: 1.55 }}>
          Wallet credits are finite prepaid credits for{username ? ` @${username}` : ' this account'}. Right now credits are added directly by the Owner. Once your PhonePe / UPI merchant gateway is connected, instant INR-to-Wallet top-ups will unlock here automatically.
        </p>
      </div>

      <div className="cyber-frame">
        <div className="page-split-head" style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 14 }}>Credit History</strong>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{deposits.length} record{deposits.length === 1 ? '' : 's'}</span>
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
