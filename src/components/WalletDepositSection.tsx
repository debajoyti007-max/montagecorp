import React, { useRef, useState } from 'react';
import { computeDepositPayableInr } from '../data/constants.ts';
import type { DepositRecord, DepositTier, RazorpayConfigPublic, SystemConfig } from '../types/portal.ts';
import {
  isRazorpayReady,
  openRazorpayCheckout,
  RazorpayCancelledError,
  type RazorpayCheckoutSession,
  type RazorpaySuccessResponse
} from '../utils/razorpay.ts';
import { CheckIcon, LockIcon, WalletIcon } from './Icons.tsx';

interface WalletDepositSectionProps {
  title: string;
  balanceUsd?: number;
  tiers: DepositTier[];
  system: SystemConfig;
  razorpay?: RazorpayConfigPublic;
  deposits: DepositRecord[];
  onSubmitDeposit: (payload: {
    tier: DepositTier;
    method: string;
  }) => Promise<{ razorpay?: RazorpayCheckoutSession } | boolean>;
  onVerifyDeposit: (payload: RazorpaySuccessResponse) => Promise<boolean>;
  onSyncDeposit?: (razorpayOrderId: string) => Promise<boolean>;
  onCancelDeposit?: (razorpayOrderId: string) => Promise<void>;
  onNotify?: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export const WalletDepositSection: React.FC<WalletDepositSectionProps> = ({
  title,
  balanceUsd,
  tiers,
  system,
  razorpay,
  deposits,
  onSubmitDeposit,
  onVerifyDeposit,
  onSyncDeposit,
  onCancelDeposit,
  onNotify
}) => {
  const [selectedTierId, setSelectedTierId] = useState(tiers[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [syncingId, setSyncingId] = useState('');
  const payLockRef = useRef(false);

  const selectedTier = tiers.find((t) => t.id === selectedTierId) ?? tiers[0];
  if (!selectedTier) return null;

  const payableInr = computeDepositPayableInr(selectedTier.payUsd, system.usdtToInrRate);
  const rzpReady = isRazorpayReady(razorpay);

  const handlePayWithRazorpay = async () => {
    if (payLockRef.current) return;
    if (!rzpReady) {
      onNotify?.('error', 'Razorpay payment gateway is not configured yet.');
      return;
    }
    payLockRef.current = true;
    setBusy(true);
    let activeOrderId = '';
    try {
      const created = await onSubmitDeposit({
        tier: selectedTier,
        method: 'RAZORPAY'
      });
      if (typeof created !== 'object' || !created || !created.razorpay) {
        return;
      }
      activeOrderId = created.razorpay.orderId;
      const paymentResult = await openRazorpayCheckout(created.razorpay);
      await onVerifyDeposit(paymentResult);
    } catch (err) {
      if (err instanceof RazorpayCancelledError) {
        if (activeOrderId) {
          await onCancelDeposit?.(activeOrderId);
        }
        onNotify?.('info', 'Razorpay checkout cancelled.');
      } else {
        onNotify?.('error', err instanceof Error ? err.message : 'Razorpay payment did not complete');
      }
    } finally {
      payLockRef.current = false;
      setBusy(false);
    }
  };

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
          Select a Credit Package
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
            <span className="label">Checkout</span>
            <span className="val" style={{ color: '#8ee0ff' }}>Razorpay (UPI, Cards, Wallets &amp; NetBanking)</span>
          </div>
          <div className="summary-row">
            <span className="label">Wallet Credit</span>
            <span className="val cyan tabular">+${selectedTier.creditUsd.toFixed(2)}</span>
          </div>
          <div className="summary-row">
            <span className="label">Amount Due (INR)</span>
            <span className="val amber tabular">₹{payableInr.toFixed(2)}</span>
          </div>
        </div>

        {!rzpReady && (
          <div style={{ fontSize: 12, color: '#fda4af', marginBottom: 12 }}>
            Razorpay checkout is currently paused. Ask the workspace owner to configure credentials in Integrations &amp; Rates.
          </div>
        )}

        <button
          type="button"
          className="btn-emerald"
          disabled={busy || !rzpReady}
          onClick={() => void handlePayWithRazorpay()}
        >
          <LockIcon size={14} />
          <span>{busy ? 'Opening Checkout...' : `Pay ₹${payableInr.toFixed(0)} with Razorpay`}</span>
        </button>
      </div>

      <div className="cyber-frame">
        <div className="page-split-head" style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 14 }}>Recent Credit Deposits</strong>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Ledger History</span>
        </div>

        {deposits.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '18px 8px', fontSize: 13, color: 'var(--ink-dim)' }}>
            No credit deposits yet. Completed Razorpay payments credit your wallet automatically.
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
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {d.status === 'PENDING' && d.razorpayOrderId && onSyncDeposit && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ height: 28, padding: '0 10px', fontSize: 11 }}
                      disabled={syncingId === d.id}
                      onClick={async () => {
                        setSyncingId(d.id);
                        try {
                          await onSyncDeposit(d.razorpayOrderId!);
                        } finally {
                          setSyncingId('');
                        }
                      }}
                    >
                      {syncingId === d.id ? 'Checking...' : 'Verify Status'}
                    </button>
                  )}
                  <span className={`status-pill ${d.status.toLowerCase()}`}>{d.status}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
