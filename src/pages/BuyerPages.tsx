import React, { useState } from 'react';
import type { BuyerOrderRecord, ProductItem, SystemConfig } from '../types/portal.ts';
import { BoltIcon, CloseIcon, CopyIcon, HistoryIcon, KeyIcon } from '../components/Icons.tsx';

export const BuyerStoreView: React.FC<{
  products: ProductItem[];
  system: SystemConfig;
  onPlaceOrder: (payload: {
    productId: string;
    planSlot: string;
    buyerEmail: string;
    method: string;
    paymentRef: string;
  }) => Promise<BuyerOrderRecord | null>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ products, system, onPlaceOrder, onNotify }) => {
  const active = products.filter((p) => p.status === 'ACTIVE');
  const [selected, setSelected] = useState<{ product: ProductItem; planSlot: string; priceUsd: number } | null>(null);
  const [email, setEmail] = useState('');
  const [refId, setRefId] = useState('');
  const [method, setMethod] = useState<'UPI' | 'USDT (TRC20)'>('UPI');
  const [receipt, setReceipt] = useState<BuyerOrderRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      const order = await onPlaceOrder({
        productId: selected.product.id,
        planSlot: selected.planSlot,
        buyerEmail: email,
        method,
        paymentRef: refId
      });
      if (order) {
        setReceipt(order);
        setSelected(null);
        setRefId('');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <BoltIcon size={18} />
          <span>STOREFRONT</span>
        </h1>
        <span className="rate-pill tabular">1 USDT = ₹{system.usdtToInrRate}</span>
      </div>

      {receipt && (
        <div className="cyber-frame glow-edge" style={{ marginBottom: 16 }}>
          <div className="page-split-head" style={{ marginBottom: 8 }}>
            <strong style={{ color: receipt.key === 'PENDING_REVIEW' ? 'var(--amber)' : '#49e6a8' }}>
              {receipt.key === 'PENDING_REVIEW'
                ? `Order Queued · ${receipt.productName}`
                : `Key Issued · ${receipt.productName}`}
            </strong>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                const copyVal = receipt.key === 'PENDING_REVIEW' ? receipt.id : receipt.key;
                navigator.clipboard.writeText(copyVal).catch(() => {});
                onNotify('success', receipt.key === 'PENDING_REVIEW' ? 'Copied order ID' : 'Copied key');
              }}
            >
              <CopyIcon size={13} /><span>Copy</span>
            </button>
          </div>
          <div className="mono-code" style={{ fontSize: 14, fontWeight: 700, color: '#8ee0ff' }}>
            {receipt.key === 'PENDING_REVIEW'
              ? `Order ID: ${receipt.id} · Pending Verification (Save ID to track)`
              : receipt.key}
          </div>
        </div>
      )}

      {active.length === 0 ? (
        <div className="cyber-frame" style={{ textAlign: 'center', padding: 28, color: 'var(--ink-muted)' }}>
          Catalog sync pending. Check back shortly.
        </div>
      ) : (
        <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
          {active.map((prod) => (
            <div key={prod.id} className="cyber-frame">
              <div className="page-split-head" style={{ marginBottom: 10 }}>
                <strong style={{ fontSize: 15 }}>{prod.name}</strong>
                <span className="status-pill active">v{prod.version}</span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 12 }}>{prod.platform}</div>
              <div className="data-list">
                {prod.variants.map((v) => {
                  const inStock = v.isCustom || v.stock === undefined || v.stock > 0;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      className="data-row"
                      disabled={!inStock}
                      style={{
                        cursor: inStock ? 'pointer' : 'not-allowed',
                        opacity: inStock ? 1 : 0.45,
                        width: '100%',
                        textAlign: 'left'
                      }}
                      onClick={() => inStock && setSelected({ product: prod, planSlot: v.slot, priceUsd: v.priceUsd })}
                    >
                      <span>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>{v.slot}</span>
                        <span style={{ display: 'block', fontSize: 11, color: inStock ? 'var(--ink-muted)' : 'var(--amber)' }}>
                          {v.isCustom ? 'Instant' : v.stock !== undefined ? (v.stock > 0 ? `${v.stock} in stock` : 'Out of stock') : 'Available'}
                        </span>
                      </span>
                      <span className="mono-code tabular" style={{ color: 'var(--accent-strong)', fontWeight: 700 }}>
                        ${v.priceUsd.toFixed(2)} · ₹{(v.priceUsd * system.usdtToInrRate).toFixed(0)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div className="sheet-backdrop" onClick={() => setSelected(null)} role="presentation">
          <form
            className="sheet-card"
            style={{ background: '#0b111b', border: '1px solid var(--accent-border)', padding: 18 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={submitOrder}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>
                {selected.product.name} · {selected.planSlot}
              </strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setSelected(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="summary-box">
              <div className="summary-row">
                <span className="label">Pay To:</span>
                <span className="val mono-code" style={{ fontSize: 12 }}>
                  {method === 'UPI' ? system.upiId || 'Not Configured' : system.trc20Address || 'Not Configured'}
                </span>
              </div>
              <div className="summary-row">
                <span className="label">Total:</span>
                <span className="val amber tabular">
                  ${selected.priceUsd.toFixed(2)} USDT · ₹{(selected.priceUsd * system.usdtToInrRate).toFixed(0)}
                </span>
              </div>
            </div>
            <div className="field-group">
              <label className="field-label">EMAIL</label>
              <input type="email" className="text-input" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>
            <div className="field-group">
              <label className="field-label">METHOD</label>
              <select className="text-input" value={method} onChange={(e) => setMethod(e.target.value as 'UPI' | 'USDT (TRC20)')}>
                <option value="UPI">UPI</option>
                <option value="USDT (TRC20)">USDT (TRC20)</option>
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">PAYMENT REFERENCE / UTR</label>
              <input className="text-input mono-code" value={refId} onChange={(e) => setRefId(e.target.value)} required minLength={4} />
            </div>
            <button type="submit" className="btn-emerald" disabled={busy}>
              {busy ? 'Submitting Order...' : 'Submit Payment Reference'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

export const BuyerVerifyView: React.FC<{
  onVerify: (key: string) => Promise<{
    valid: boolean;
    key: string;
    productName: string;
    plan: string;
    status: string;
    expiresAt: string | null;
    devicesUsed: number;
    devicesMax: number;
    hwidBound: boolean;
    downloadUrl: string;
    allowSelfReset: boolean;
  } | null>;
  onResetHwid: (key: string) => Promise<void>;
}> = ({ onVerify, onResetHwid }) => {
  const [keyInput, setKeyInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof onVerify>>>(null);

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      setResult(await onVerify(keyInput.trim()));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="narrow-shell">
      <div className="section-hero-title">
        <h1>
          <KeyIcon size={18} />
          <span>VERIFY LICENSE</span>
        </h1>
        <p>CHECK STATUS &amp; DEVICE BINDING</p>
      </div>

      <form className="cyber-frame glow-edge" onSubmit={handleCheck}>
        <div className="field-group">
          <label className="field-label">LICENSE KEY</label>
          <input
            type="text"
            className="text-input mono-code"
            placeholder="Enter license key..."
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            required
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Checking...' : 'Check License'}
        </button>
      </form>

      {result && (
        <div className="cyber-frame" style={{ marginTop: 14 }}>
          <div className="page-split-head" style={{ marginBottom: 10 }}>
            <strong className="mono-code">{result.key}</strong>
            <span className={`status-pill ${result.status.toLowerCase()}`}>{result.status}</span>
          </div>
          <div className="summary-box">
            <div className="summary-row"><span className="label">Product</span><span className="val">{result.productName}</span></div>
            <div className="summary-row"><span className="label">Plan</span><span className="val">{result.plan}</span></div>
            <div className="summary-row"><span className="label">Devices</span><span className="val tabular">{result.devicesUsed}/{result.devicesMax}</span></div>
            <div className="summary-row"><span className="label">Expiry</span><span className="val">{result.expiresAt ? new Date(result.expiresAt).toLocaleDateString() : 'Unactivated'}</span></div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {result.downloadUrl && (
              <a href={result.downloadUrl} target="_blank" rel="noreferrer" className="btn-primary" style={{ textDecoration: 'none' }}>
                Download Client
              </a>
            )}
            {result.allowSelfReset && result.hwidBound && (
              <button
                type="button"
                className="btn-ghost"
                style={{ height: 46, padding: '0 14px' }}
                onClick={async () => {
                  await onResetHwid(result.key);
                  setResult(await onVerify(result.key));
                }}
              >
                Reset HWID
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const BuyerOrdersView: React.FC<{
  orders: BuyerOrderRecord[];
  products: ProductItem[];
  onTrackOrder: (orderId: string, buyerEmail: string) => Promise<BuyerOrderRecord | null>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ orders, products, onTrackOrder, onNotify }) => {
  const [orderId, setOrderId] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [tracked, setTracked] = useState<BuyerOrderRecord | null>(null);
  const [busy, setBusy] = useState(false);

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const found = await onTrackOrder(orderId.trim(), buyerEmail.trim());
      if (found) setTracked(found);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <HistoryIcon size={18} />
          <span>ORDERS &amp; DOWNLOADS</span>
        </h1>
      </div>

      <form className="cyber-frame glow-edge" style={{ marginBottom: 14 }} onSubmit={handleTrack}>
        <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>Track Order &amp; Claim License Key</strong>
        <div className="grid-2" style={{ marginBottom: 10 }}>
          <input
            type="text"
            className="text-input mono-code"
            placeholder="Order ID (e.g. MC_ORD_...)"
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            required
          />
          <input
            type="email"
            className="text-input"
            placeholder="Checkout Email"
            value={buyerEmail}
            onChange={(e) => setBuyerEmail(e.target.value)}
            required
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Checking Order...' : 'Lookup Order'}
        </button>

        {tracked && (
          <div className="summary-box" style={{ marginTop: 12, marginBottom: 0 }}>
            <div className="summary-row">
              <span className="label">Order ID</span>
              <span className="val mono-code">{tracked.id}</span>
            </div>
            <div className="summary-row">
              <span className="label">Product</span>
              <span className="val">{tracked.productName} · {tracked.planDuration}</span>
            </div>
            <div className="summary-row">
              <span className="label">Status</span>
              <span className={`status-pill ${tracked.status.toLowerCase()}`}>{tracked.status}</span>
            </div>
            <div className="summary-row">
              <span className="label">License Key</span>
              <span className="val mono-code" style={{ color: '#8ee0ff', display: 'flex', alignItems: 'center', gap: 8 }}>
                <span>{tracked.key}</span>
                {tracked.status === 'COMPLETED' && (
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                    onClick={() => {
                      navigator.clipboard.writeText(tracked.key).catch(() => {});
                      onNotify('success', 'Copied license key');
                    }}
                  >
                    Copy
                  </button>
                )}
              </span>
            </div>
          </div>
        )}
      </form>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>Client Downloads</strong>
        <div className="data-list">
          {products.filter((p) => p.status === 'ACTIVE').map((p) => (
            <div key={p.id} className="data-row">
              <div>
                <strong>{p.name}</strong>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{p.platform} · v{p.version}</div>
              </div>
              {p.downloadUrl ? (
                <a href={p.downloadUrl} target="_blank" rel="noreferrer" className="btn-ghost" style={{ textDecoration: 'none' }}>
                  Download
                </a>
              ) : (
                <span style={{ fontSize: 12, color: 'var(--ink-dim)' }}>Contact Seller</span>
              )}
            </div>
          ))}
        </div>
      </div>

      {orders.length > 0 && (
        <div className="cyber-frame">
          <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>Recent Orders</strong>
          <div className="data-list">
            {orders.map((o) => (
              <div key={o.id} className="data-row">
                <div>
                  <div className="mono-code" style={{ fontWeight: 700, color: '#8ee0ff' }}>{o.key}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    {o.id} · {o.productName} · {o.planDuration} · {o.status}
                  </div>
                </div>
                <span className="mono-code tabular">${o.amountUsd.toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
