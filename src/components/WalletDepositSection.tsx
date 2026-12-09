import React, { lazy, Suspense, useState } from 'react';
import { computeDepositPayableInr } from '../data/constants.ts';
import type { DepositRecord, DepositTier, SystemConfig, YoupiConfigPublic } from '../types/portal.ts';
import { CheckIcon, CloseIcon, LockIcon, WalletIcon } from './Icons.tsx';

const UpiPaymentBox = lazy(() =>
  import('./UpiPaymentBox.tsx').then((m) => ({ default: m.UpiPaymentBox }))
);

interface WalletDepositSectionProps {
  title: string;
  balanceUsd?: number;
  tiers: DepositTier[];
  system: SystemConfig;
  youpi?: YoupiConfigPublic;
  deposits: DepositRecord[];
  onSubmitDeposit: (payload: { tier: DepositTier; method: string; utr?: string }) => Promise<{ checkoutUrl?: string } | boolean>;
  onNotify?: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export const WalletDepositSection: React.FC<WalletDepositSectionProps> = ({
  title,
  balanceUsd,
  tiers,
  system,
  youpi,
  deposits,
  onSubmitDeposit,
  onNotify
}) => {
  const [selectedTierId, setSelectedTierId] = useState(tiers[0]?.id ?? '');
  const [paymentMethod, setPaymentMethod] = useState<'YOUPI_UPI' | 'UPI' | 'USDT (TRC20)'>(
    youpi?.enabled ? 'YOUPI_UPI' : 'UPI'
  );
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [utr, setUtr] = useState('');
  const [pendingYoupiUrl, setPendingYoupiUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedTier = tiers.find((t) => t.id === selectedTierId) ?? tiers[0];
  if (!selectedTier) return null;

  const payableInr = computeDepositPayableInr(selectedTier.payUsd, system.usdtToInrRate);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await onSubmitDeposit({
        tier: selectedTier,
        method: paymentMethod,
        ...(paymentMethod !== 'YOUPI_UPI' ? { utr } : {})
      });
      if (paymentMethod === 'YOUPI_UPI') {
        if (typeof res === 'object' && res && res.checkoutUrl) {
          setPendingYoupiUrl(res.checkoutUrl);
          setUtr('');
          setCheckoutOpen(false);
          window.open(res.checkoutUrl, '_blank', 'noopener,noreferrer');
        }
      } else if (res) {
        setUtr('');
        setCheckoutOpen(false);
      }
    } finally {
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

      <div className="cyber-frame glow-edge" style={{ marginBottom: 16 }}>
        <div className="field-label" style={{ color: 'var(--ink)', textTransform: 'none', fontSize: 13 }}>
          Select Credit Package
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
                  <span>PAY ${tier.payUsd}</span>
                  <span style={{ color: 'var(--ink-dim)' }}>-&gt;</span>
                  <span className="tier-get">GET ${tier.creditUsd}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="field-label" style={{ color: 'var(--ink)', textTransform: 'none', fontSize: 13 }}>
          Payment Method
        </div>

        <div className="method-grid">
          {youpi?.enabled && (
            <button type="button" className={`method-card ${paymentMethod === 'YOUPI_UPI' ? 'is-selected' : ''}`} onClick={() => setPaymentMethod('YOUPI_UPI')}>
              <div className="method-left">
                <div className="method-icon">⚡</div>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>YouPI Instant UPI</div>
                  <div style={{ fontSize: 12, color: 'var(--emerald-bright)' }} className="tabular">Auto QR (₹{system.usdtToInrRate}/$)</div>
                </div>
              </div>
              <span className={`radio-ring ${paymentMethod === 'YOUPI_UPI' ? 'is-checked' : ''}`} />
            </button>
          )}

          <button type="button" className={`method-card ${paymentMethod === 'UPI' ? 'is-selected' : ''}`} onClick={() => setPaymentMethod('UPI')}>
            <div className="method-left">
              <div className="method-icon">₹</div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>{youpi?.enabled ? 'UPI (Manual UTR)' : 'PhonePe / UPI QR'}</div>
                <div style={{ fontSize: 12, color: 'var(--emerald-bright)' }} className="tabular">India (₹{system.usdtToInrRate}/$)</div>
              </div>
            </div>
            <span className={`radio-ring ${paymentMethod === 'UPI' ? 'is-checked' : ''}`} />
          </button>

          <button type="button" className={`method-card ${paymentMethod === 'USDT (TRC20)' ? 'is-selected' : ''}`} onClick={() => setPaymentMethod('USDT (TRC20)')}>
            <div className="method-left">
              <div className="method-icon" style={{ color: 'var(--accent-strong)', background: 'var(--accent-soft)' }}>₮</div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 700 }}>USDT (TRC20)</div>
                <div style={{ fontSize: 12, color: 'var(--accent-strong)' }}>TRC20 Network</div>
              </div>
            </div>
            <span className={`radio-ring ${paymentMethod === 'USDT (TRC20)' ? 'is-checked' : ''}`} />
          </button>
        </div>

        <div className="summary-box">
          <div className="summary-row">
            <span className="label">You Pay:</span>
            <span className="val tabular">${selectedTier.payUsd.toFixed(2)} USDT</span>
          </div>
          <div className="summary-row">
            <span className="label">Wallet Credit:</span>
            <span className="val cyan tabular">+${selectedTier.creditUsd.toFixed(2)}</span>
          </div>
          <div className="summary-row">
            <span className="label">Payable in INR (₹):</span>
            <span className="val amber tabular">₹{payableInr.toFixed(2)}</span>
          </div>
        </div>

        <button type="button" className="btn-emerald" onClick={() => setCheckoutOpen(true)}>
          <LockIcon size={14} />
          <span>PROCEED TO ADD CREDITS</span>
        </button>
      </div>

      {pendingYoupiUrl && (
        <div className="cyber-frame glow-edge" style={{ marginBottom: 16 }}>
          <div className="page-split-head" style={{ marginBottom: 6 }}>
            <strong style={{ fontSize: 13, color: '#49e6a8' }}>YouPI Checkout Session Ready</strong>
            <button type="button" className="btn-ghost" onClick={() => setPendingYoupiUrl('')}>
              Dismiss
            </button>
          </div>
          <a
            href={pendingYoupiUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-emerald"
            style={{ width: 'auto', height: 34, padding: '0 14px', fontSize: 12, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
          >
            Open YouPI Payment Link
          </a>
        </div>
      )}

      <div className="cyber-frame">
        <div className="page-split-head" style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 14 }}>Recent Credit Deposits</strong>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Ledger History</span>
        </div>

        {deposits.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '18px 8px', fontSize: 13, color: 'var(--ink-dim)' }}>
            No credit deposits yet. Completed top-ups credit your wallet automatically.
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
                  {d.status === 'PENDING' && d.checkoutUrl && (
                    <a
                      href={d.checkoutUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-ghost"
                      style={{ height: 28, padding: '0 10px', fontSize: 11, textDecoration: 'none' }}
                    >
                      Resume Pay
                    </a>
                  )}
                  <span className={`status-pill ${d.status.toLowerCase()}`}>{d.status}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {checkoutOpen && (
        <div className="sheet-backdrop" onClick={() => setCheckoutOpen(false)} role="presentation">
          <form
            className="sheet-card"
            style={{ background: '#0b111b', border: '1px solid var(--accent-border)', padding: 18 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleConfirm}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>{paymentMethod} CREDIT DEPOSIT</strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setCheckoutOpen(false)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="summary-box">
              {paymentMethod === 'USDT (TRC20)' && (
                <div className="summary-row">
                  <span className="label">TRC20 Address:</span>
                  <span className="val mono-code" style={{ fontSize: 12 }}>{system.trc20Address || 'Not Configured'}</span>
                </div>
              )}
              <div className="summary-row">
                <span className="label">Pay:</span>
                <span className="val amber tabular">{paymentMethod === 'USDT (TRC20)' ? `$${selectedTier.payUsd.toFixed(2)} USDT` : `₹${payableInr.toFixed(2)}`}</span>
              </div>
              <div className="summary-row">
                <span className="label">Wallet Credit:</span>
                <span className="val cyan tabular">+${selectedTier.creditUsd.toFixed(2)}</span>
              </div>
            </div>
            {paymentMethod === 'UPI' && (
              <Suspense fallback={<div className="upi-qr-shell" style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-muted)' }}>Preparing QR...</div>}>
                <UpiPaymentBox
                  upiId={system.upiId}
                  payeeName={system.brandName || 'MONTAGE CORPORATION'}
                  amountInr={payableInr}
                  amountUsd={selectedTier.payUsd}
                  itemTitle={`Wallet Credits · Pay $${selectedTier.payUsd} -> +$${selectedTier.creditUsd}`}
                  onNotify={onNotify}
                />
              </Suspense>
            )}
            {paymentMethod !== 'YOUPI_UPI' ? (
              <div className="field-group">
                <label className="field-label">{paymentMethod === 'UPI' ? '12-Digit UTR / Reference ID' : 'TX Hash'}</label>
                <input
                  type="text"
                  className="text-input mono-code"
                  placeholder={paymentMethod === 'UPI' ? 'Paste UTR from PhonePe / GPay / Paytm' : 'Enter TRC20 TX hash'}
                  value={utr}
                  onChange={(e) => setUtr(e.target.value)}
                  required
                  minLength={4}
                />
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 14 }}>
                Proceeding opens YouPI-PG Checkout to scan &amp; settle ₹{payableInr.toFixed(2)} directly.
              </div>
            )}
            <button type="submit" className="btn-emerald" disabled={busy}>
              {busy ? 'Submitting...' : paymentMethod === 'YOUPI_UPI' ? `Open YouPI Checkout (₹${payableInr.toFixed(0)})` : 'Submit Credit Deposit'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
