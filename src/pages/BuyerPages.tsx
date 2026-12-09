import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useEscapeKey } from '../utils/motion.ts';
import type {
  BuyerOrderRecord,
  DepositRecord,
  DepositTier,
  PendingPurchaseIntent,
  ProductItem,
  SystemConfig,
  YoupiConfigPublic
} from '../types/portal.ts';
import { BoltIcon, CloseIcon, CopyIcon, HistoryIcon, KeyIcon, LockIcon } from '../components/Icons.tsx';
import { WalletDepositSection } from '../components/WalletDepositSection.tsx';

const UpiPaymentBox = lazy(() =>
  import('../components/UpiPaymentBox.tsx').then((m) => ({ default: m.UpiPaymentBox }))
);

export const BuyerStoreView: React.FC<{
  products: ProductItem[];
  system: SystemConfig;
  youpi?: YoupiConfigPublic;
  isAuthenticated: boolean;
  loading?: boolean;
  userEmail?: string;
  userBalanceUsd?: number;
  userDiscountPercent?: number;
  canBuyWithCredits?: boolean;
  initialSelection?: PendingPurchaseIntent | null;
  onConsumeInitialSelection?: () => void;
  onRequireLogin: (intent: PendingPurchaseIntent) => void;
  onPlaceOrder: (payload: {
    productId: string;
    planSlot: string;
    buyerEmail: string;
    method: string;
    paymentRef?: string;
  }) => Promise<{ order: BuyerOrderRecord; checkoutUrl?: string; remainingBalanceUsd?: number } | null>;
  onNavigateOrders?: () => void;
  onNavigateWallet?: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({
  products,
  system,
  youpi,
  isAuthenticated,
  loading = false,
  userEmail = '',
  userBalanceUsd = 0,
  userDiscountPercent = 0,
  canBuyWithCredits = true,
  initialSelection,
  onConsumeInitialSelection,
  onRequireLogin,
  onPlaceOrder,
  onNavigateOrders,
  onNavigateWallet,
  onNotify
}) => {
  const active = useMemo(() => products.filter((p) => p.status === 'ACTIVE'), [products]);
  const [search, setSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'ALL' | ProductItem['platform']>('ALL');
  const [popupProduct, setPopupProduct] = useState<ProductItem | null>(null);
  const [selected, setSelected] = useState<{ product: ProductItem; planSlot: string; priceUsd: number } | null>(null);
  const [email, setEmail] = useState(userEmail);
  const [refId, setRefId] = useState('');
  const [method, setMethod] = useState<'WALLET' | 'YOUPI_UPI' | 'UPI' | 'USDT (TRC20)'>(
    youpi?.enabled ? 'YOUPI_UPI' : 'UPI'
  );
  const [receipt, setReceipt] = useState<BuyerOrderRecord | null>(null);
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const discountFactor =
    isAuthenticated && userDiscountPercent > 0 ? (100 - Math.min(90, Math.max(0, userDiscountPercent))) / 100 : 1;
  const effPriceUsd = selected ? Math.round(selected.priceUsd * discountFactor * 100) / 100 : 0;
  const effPriceInr = Math.max(1, Math.round(effPriceUsd * Math.max(1, system.usdtToInrRate)));
  const hasEnoughCredits = isAuthenticated && canBuyWithCredits && userBalanceUsd >= effPriceUsd;

  const popupRef = useRef<HTMLDivElement | null>(null);
  useEscapeKey(Boolean(popupProduct), () => setPopupProduct(null));
  useEscapeKey(Boolean(selected), () => setSelected(null));

  useEffect(() => {
    if (userEmail && !email) setEmail(userEmail);
  }, [userEmail, email]);

  useEffect(() => {
    if (!youpi?.enabled && method === 'YOUPI_UPI') {
      setMethod('UPI');
    } else if (youpi?.enabled && !selected) {
      setMethod('YOUPI_UPI');
    }
  }, [youpi?.enabled, method, selected]);

  useEffect(() => {
    if (!isAuthenticated || !initialSelection || active.length === 0) return;
    const prod = active.find((p) => p.id === initialSelection.productId);
    const variant = prod?.variants.find((v) => v.slot === initialSelection.planSlot) ?? prod?.variants[0];
    if (prod && variant) {
      const initEffPrice = Math.round(variant.priceUsd * discountFactor * 100) / 100;
      setMethod(
        canBuyWithCredits && userBalanceUsd >= initEffPrice
          ? 'WALLET'
          : youpi?.enabled
            ? 'YOUPI_UPI'
            : 'UPI'
      );
      setSelected({ product: prod, planSlot: variant.slot, priceUsd: variant.priceUsd });
      setPopupProduct(null);
    }
    onConsumeInitialSelection?.();
  }, [isAuthenticated, initialSelection, active, onConsumeInitialSelection, canBuyWithCredits, userBalanceUsd, discountFactor, youpi?.enabled]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return active.filter((p) => {
      if (platformFilter !== 'ALL' && p.platform !== platformFilter) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.platform.toLowerCase().includes(q);
    });
  }, [active, search, platformFilter]);

  const handlePlanSelect = (prod: ProductItem, slot: string, priceUsd: number) => {
    if (!isAuthenticated) {
      setPopupProduct(null);
      onRequireLogin({
        productId: prod.id,
        planSlot: slot,
        summary: `${prod.name} · ${slot} ($${priceUsd.toFixed(2)})`
      });
      return;
    }
    const planEffPrice = Math.round(priceUsd * discountFactor * 100) / 100;
    setMethod(
      canBuyWithCredits && userBalanceUsd >= planEffPrice
        ? 'WALLET'
        : youpi?.enabled
          ? 'YOUPI_UPI'
          : 'UPI'
    );
    setPopupProduct(null);
    setSelected({ product: prod, planSlot: slot, priceUsd });
  };

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    if (!isAuthenticated) {
      onRequireLogin({
        productId: selected.product.id,
        planSlot: selected.planSlot,
        summary: `${selected.product.name} · ${selected.planSlot} ($${selected.priceUsd.toFixed(2)})`
      });
      return;
    }
    if (method === 'WALLET') {
      if (!canBuyWithCredits) {
        onNotify('error', 'Wallet credit purchases are disabled on your account.');
        return;
      }
      if (userBalanceUsd < effPriceUsd) {
        onNotify('error', `Insufficient wallet credits ($${userBalanceUsd.toFixed(2)} available, need $${effPriceUsd.toFixed(2)}).`);
        return;
      }
    }
    setBusy(true);
    try {
      const res = await onPlaceOrder({
        productId: selected.product.id,
        planSlot: selected.planSlot,
        buyerEmail: email,
        method,
        ...(method !== 'YOUPI_UPI' && method !== 'WALLET' ? { paymentRef: refId } : {})
      });
      if (res) {
        setReceipt(res.order);
        setSelected(null);
        setRefId('');
        if (res.checkoutUrl) {
          setCheckoutUrl(res.checkoutUrl);
          window.open(res.checkoutUrl, '_blank', 'noopener,noreferrer');
        } else {
          setCheckoutUrl('');
        }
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
          <span>PRODUCT SHOWCASE</span>
        </h1>
        <span className="rate-pill tabular">1 USDT = ₹{system.usdtToInrRate}</span>
      </div>

      {receipt && (
        <div className="cyber-frame glow-edge" style={{ marginBottom: 16 }}>
          <div className="page-split-head" style={{ marginBottom: 8 }}>
            <strong style={{ color: receipt.key === 'PENDING_REVIEW' ? 'var(--amber)' : '#49e6a8' }}>
              {receipt.key === 'PENDING_REVIEW'
                ? `Order Created · ${receipt.productName}`
                : `Key Issued · ${receipt.productName}`}
            </strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {checkoutUrl && (
                <a
                  href={checkoutUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-emerald"
                  style={{ width: 'auto', height: 30, padding: '0 12px', fontSize: 12, textDecoration: 'none' }}
                >
                  Open YouPI Payment Page
                </a>
              )}
              {onNavigateOrders && (
                <button type="button" className="btn-ghost" onClick={onNavigateOrders}>
                  View My Orders
                </button>
              )}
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
          </div>
          <div className="mono-code" style={{ fontSize: 13, fontWeight: 700, color: '#8ee0ff' }}>
            {receipt.key === 'PENDING_REVIEW'
              ? `Order ID: ${receipt.id} · ${checkoutUrl ? 'Complete UPI payment on YouPI Portal' : 'Pending Verification'}`
              : receipt.key}
          </div>
        </div>
      )}

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <div className="grid-2" style={{ alignItems: 'center' }}>
          <input
            type="text"
            className="text-input"
            placeholder="Search products..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(['ALL', 'iOS', 'Android', 'Cross-Platform', 'Desktop'] as const).map((plat) => (
              <button
                key={plat}
                type="button"
                className="btn-ghost"
                style={{
                  height: 36,
                  padding: '0 10px',
                  fontSize: 12,
                  borderColor: platformFilter === plat ? 'var(--accent-strong)' : undefined,
                  background: platformFilter === plat ? 'var(--accent-soft)' : undefined
                }}
                onClick={() => setPlatformFilter(plat)}
              >
                {plat === 'ALL' ? 'All' : plat}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && filtered.length === 0 ? (
        <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))' }}>
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div key={idx} className="cyber-frame skeleton-card" style={{ minHeight: 136 }}>
              <div className="skeleton-line w60" />
              <div className="skeleton-line w40" />
              <div className="skeleton-line w80" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="cyber-frame" style={{ textAlign: 'center', padding: 28, color: 'var(--ink-muted)' }}>
          No matching products available right now.
        </div>
      ) : (
        <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))' }}>
          {filtered.map((prod) => {
            const prices = prod.variants.map((v) => v.priceUsd);
            const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
            const totalStock = prod.variants.reduce((acc, v) => acc + (v.isCustom ? 99 : (v.stock ?? 0)), 0);
            const hasStock = prod.variants.some((v) => v.isCustom || v.stock === undefined || v.stock > 0);
            return (
              <button
                key={prod.id}
                type="button"
                className="cyber-frame"
                style={{
                  textAlign: 'left',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 12,
                  width: '100%'
                }}
                onClick={() => setPopupProduct(prod)}
              >
                <div>
                  <div className="page-split-head" style={{ marginBottom: 8 }}>
                    <strong style={{ fontSize: 15, color: 'var(--ink)' }}>{prod.name}</strong>
                    <span className="status-pill active">v{prod.version}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span className="rate-pill" style={{ fontSize: 11 }}>{prod.platform}</span>
                    <span className={`status-pill ${hasStock ? 'completed' : 'pending'}`} style={{ fontSize: 10 }}>
                      {hasStock ? `${totalStock} ready` : 'Restocking'}
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderTop: '1px solid var(--hairline)',
                    paddingTop: 10
                  }}
                >
                  <div>
                    <div style={{ fontSize: 10, color: 'var(--ink-muted)', textTransform: 'uppercase' }}>
                      {prod.variants.length} plans from
                    </div>
                    <div className="mono-code tabular" style={{ fontSize: 14, fontWeight: 700, color: 'var(--accent-strong)' }}>
                      ${minPrice.toFixed(2)} · ₹{(minPrice * system.usdtToInrRate).toFixed(0)}
                    </div>
                  </div>
                  <span
                    className="btn-ghost"
                    style={{ height: 32, padding: '0 10px', fontSize: 12, borderColor: 'var(--accent-border)' }}
                  >
                    View Plans
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Product Detail & Plans Pop-up Modal */}
      {popupProduct && (
        <div className="sheet-backdrop" onClick={() => setPopupProduct(null)} role="presentation">
          <div
            ref={popupRef}
            className="sheet-card"
            role="dialog"
            aria-label={popupProduct.name}
            style={{
              background: '#0b111b',
              border: '1px solid var(--accent-border)',
              maxWidth: 520,
              padding: 20,
              overflowY: 'auto'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <div>
                <strong style={{ fontSize: 16, fontFamily: 'var(--font-mono)', color: '#fff' }}>
                  {popupProduct.name}
                </strong>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                  {popupProduct.platform} · v{popupProduct.version}
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost"
                style={{ height: 30, padding: '0 10px' }}
                onClick={() => setPopupProduct(null)}
              >
                <CloseIcon size={14} />
              </button>
            </div>

            {!isAuthenticated && (
              <div
                style={{
                  fontSize: 12,
                  color: 'var(--accent-strong)',
                  background: 'var(--accent-soft)',
                  border: '1px solid var(--accent-border)',
                  borderRadius: 8,
                  padding: '8px 12px',
                  marginBottom: 12,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8
                }}
              >
                <LockIcon size={13} />
                <span>Select any plan below — sign in or create a buyer account to generate its custom UPI QR &amp; checkout.</span>
              </div>
            )}

            <div className="data-list">
              {popupProduct.variants.map((v) => {
                const inStock = v.isCustom || v.stock === undefined || v.stock > 0;
                return (
                  <div key={v.id} className="data-row" style={{ opacity: inStock ? 1 : 0.55 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{v.slot}</div>
                      <div style={{ fontSize: 11, color: inStock ? 'var(--ink-muted)' : 'var(--amber)' }}>
                        {v.isCustom
                          ? 'Instant Generation'
                          : v.stock !== undefined
                            ? v.stock > 0
                              ? `${v.stock} in stock`
                              : 'Out of stock'
                            : 'Available'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className="mono-code tabular" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>
                        ${(Math.round(v.priceUsd * discountFactor * 100) / 100).toFixed(2)} · ₹{Math.max(1, Math.round(v.priceUsd * discountFactor * system.usdtToInrRate))}
                      </span>
                      <button
                        type="button"
                        className={inStock ? 'btn-emerald' : 'btn-ghost'}
                        disabled={!inStock}
                        style={{ width: 'auto', height: 34, padding: '0 14px', fontSize: 12 }}
                        onClick={() => handlePlanSelect(popupProduct, v.slot, v.priceUsd)}
                      >
                        {inStock ? (isAuthenticated ? 'Purchase' : 'Sign In & Buy') : 'Sold Out'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Authenticated Purchase Checkout Modal */}
      {selected && isAuthenticated && (
        <div className="sheet-backdrop" onClick={() => setSelected(null)} role="presentation">
          <form
            className="sheet-card"
            style={{ background: '#0b111b', border: '1px solid var(--accent-border)', padding: 18 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={submitOrder}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>
                CHECKOUT · {selected.product.name}
              </strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setSelected(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="summary-box">
              <div className="summary-row">
                <span className="label">Plan:</span>
                <span className="val">{selected.planSlot}</span>
              </div>
              <div className="summary-row">
                <span className="label">Total:</span>
                <span className="val amber tabular">
                  {discountFactor < 1 && (
                    <span style={{ textDecoration: 'line-through', color: 'var(--ink-dim)', marginRight: 6 }}>
                      ${selected.priceUsd.toFixed(2)}
                    </span>
                  )}
                  ${effPriceUsd.toFixed(2)} USDT · ₹{effPriceInr}
                  {discountFactor < 1 ? ` (-${userDiscountPercent}%)` : ''}
                </span>
              </div>
              {method === 'WALLET' && (
                <>
                  <div className="summary-row">
                    <span className="label">Wallet Balance:</span>
                    <span className="val cyan tabular">${userBalanceUsd.toFixed(2)}</span>
                  </div>
                  <div className="summary-row">
                    <span className="label">After Purchase:</span>
                    <span className="val tabular" style={{ color: hasEnoughCredits ? '#49e6a8' : '#fda4af' }}>
                      {hasEnoughCredits
                        ? `$${(userBalanceUsd - effPriceUsd).toFixed(2)}`
                        : `Need +$${(effPriceUsd - userBalanceUsd).toFixed(2)}`}
                    </span>
                  </div>
                </>
              )}
              {method === 'USDT (TRC20)' && (
                <div className="summary-row">
                  <span className="label">Pay To:</span>
                  <span className="val mono-code" style={{ fontSize: 12 }}>
                    {system.trc20Address || 'Not Configured'}
                  </span>
                </div>
              )}
            </div>

            {method === 'UPI' && (
              <Suspense fallback={<div className="upi-qr-shell" style={{ textAlign: 'center', fontSize: 12, color: 'var(--ink-muted)' }}>Preparing QR...</div>}>
                <UpiPaymentBox
                  upiId={system.upiId}
                  payeeName={system.brandName || 'MONTAGE CORPORATION'}
                  amountInr={effPriceInr}
                  amountUsd={effPriceUsd}
                  itemTitle={`${selected.product.name} · ${selected.planSlot}`}
                  onNotify={onNotify}
                />
              </Suspense>
            )}

            <div className="field-group">
              <label className="field-label">DELIVERY EMAIL</label>
              <input type="email" className="text-input" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>

            <div className="field-group">
              <label className="field-label">PAYMENT METHOD</label>
              <select
                className="text-input"
                value={method}
                onChange={(e) => setMethod(e.target.value as 'WALLET' | 'YOUPI_UPI' | 'UPI' | 'USDT (TRC20)')}
              >
                {isAuthenticated && canBuyWithCredits && (
                  <option value="WALLET">
                    Wallet Credits (${userBalanceUsd.toFixed(2)}){hasEnoughCredits ? ' · Instant Key' : ' · Insufficient'}
                  </option>
                )}
                {youpi?.enabled && <option value="YOUPI_UPI">YouPI Automated UPI QR (Instant Gateway)</option>}
                <option value="UPI">PhonePe / UPI Dynamic QR (Custom per Item)</option>
                <option value="USDT (TRC20)">USDT (TRC20)</option>
              </select>
            </div>

            {method === 'WALLET' ? (
              hasEnoughCredits ? (
                <div style={{ fontSize: 12, color: '#49e6a8', marginBottom: 14 }}>
                  Instant checkout: deducts ${effPriceUsd.toFixed(2)} from your wallet credits and delivers your license key immediately.
                </div>
              ) : (
                <div
                  style={{
                    fontSize: 12,
                    color: '#fda4af',
                    marginBottom: 14,
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(244, 63, 94, 0.1)',
                    border: '1px solid rgba(244, 63, 94, 0.35)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap'
                  }}
                >
                  <span>Insufficient credits (${userBalanceUsd.toFixed(2)} / ${effPriceUsd.toFixed(2)}).</span>
                  {onNavigateWallet && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ height: 28, padding: '0 10px', fontSize: 11 }}
                      onClick={() => {
                        setSelected(null);
                        onNavigateWallet();
                      }}
                    >
                      Top Up Wallet
                    </button>
                  )}
                </div>
              )
            ) : method !== 'YOUPI_UPI' ? (
              <div className="field-group">
                <label className="field-label">
                  {method === 'UPI' ? '12-DIGIT UTR / UPI TRANSACTION REFERENCE' : 'TX HASH'}
                </label>
                <input
                  className="text-input mono-code"
                  placeholder={method === 'UPI' ? 'Paste UTR from PhonePe / GPay / Paytm' : 'Enter TRC20 transaction hash'}
                  value={refId}
                  onChange={(e) => setRefId(e.target.value)}
                  required
                  minLength={4}
                />
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 14 }}>
                You will be redirected to YouPI-PG Checkout to scan the live UPI QR for ₹{effPriceInr}.
              </div>
            )}

            <button
              type="submit"
              className="btn-emerald"
              disabled={busy || (method === 'WALLET' && !hasEnoughCredits)}
            >
              {busy
                ? method === 'WALLET'
                  ? 'Minting License Key...'
                  : 'Preparing Checkout...'
                : method === 'WALLET'
                  ? hasEnoughCredits
                    ? `Buy Instantly ($${effPriceUsd.toFixed(2)})`
                    : 'Insufficient Wallet Credits'
                  : method === 'YOUPI_UPI'
                    ? `Pay ₹${effPriceInr} via YouPI UPI`
                    : 'Submit Payment Reference'}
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
  onSyncYoupiOrder?: (orderId: string) => Promise<void>;
  onTrackOrder: (orderId: string, buyerEmail: string) => Promise<BuyerOrderRecord | null>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ orders, products, onSyncYoupiOrder, onTrackOrder, onNotify }) => {
  const [orderId, setOrderId] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [tracked, setTracked] = useState<BuyerOrderRecord | null>(null);
  const [syncingId, setSyncingId] = useState('');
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
          <span>MY ORDERS &amp; KEYS</span>
        </h1>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>My Purchases</strong>
        {orders.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 18, fontSize: 13, color: 'var(--ink-dim)' }}>
            No purchases on this account yet.
          </div>
        ) : (
          <div className="data-list">
            {orders.map((o) => (
              <div key={o.id} className="data-row">
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <strong className="mono-code">{o.id}</strong>
                    <span className={`status-pill ${o.status.toLowerCase()}`}>{o.status}</span>
                    {o.youpiStatus && (
                      <span className="rate-pill" style={{ fontSize: 10 }}>YouPI: {o.youpiStatus}</span>
                    )}
                  </div>
                  <div className="mono-code" style={{ fontWeight: 700, color: '#8ee0ff', marginTop: 4 }}>
                    {o.key}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                    {o.productName} · {o.planDuration} · {o.method} · ${o.amountUsd.toFixed(2)} (₹{o.amountInr.toFixed(0)})
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {o.status === 'PENDING' && o.checkoutUrl && (
                    <a
                      href={o.checkoutUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-emerald"
                      style={{ width: 'auto', height: 32, padding: '0 12px', fontSize: 12, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
                    >
                      Resume Payment
                    </a>
                  )}
                  {o.status === 'PENDING' && o.youpiPaymentId && onSyncYoupiOrder && (
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={syncingId === o.id}
                      onClick={async () => {
                        setSyncingId(o.id);
                        try {
                          await onSyncYoupiOrder(o.id);
                        } finally {
                          setSyncingId('');
                        }
                      }}
                    >
                      {syncingId === o.id ? 'Syncing...' : 'Sync Payment'}
                    </button>
                  )}
                  {o.status === 'COMPLETED' && (
                    <button
                      type="button"
                      className="btn-emerald"
                      style={{ width: 'auto', height: 32, padding: '0 12px', fontSize: 12 }}
                      onClick={() => {
                        navigator.clipboard.writeText(o.key).catch(() => {});
                        onNotify('success', 'Copied license key');
                      }}
                    >
                      Copy Key
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <form className="cyber-frame glow-edge" style={{ marginBottom: 14 }} onSubmit={handleTrack}>
        <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>Lookup Any Order ID</strong>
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

      <div className="cyber-frame">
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
                <span style={{ fontSize: 12, color: 'var(--ink-dim)' }}>Contact Support</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const BuyerWalletView: React.FC<{
  balanceUsd: number;
  tiers: DepositTier[];
  system: SystemConfig;
  youpi?: YoupiConfigPublic;
  deposits: DepositRecord[];
  canAddCredits?: boolean;
  onSubmitDeposit: (payload: { tier: DepositTier; method: string; utr?: string }) => Promise<{ checkoutUrl?: string } | boolean>;
  onNotify?: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ balanceUsd, tiers, system, youpi, deposits, canAddCredits = true, onSubmitDeposit, onNotify }) => {
  if (!canAddCredits) {
    return (
      <div className="narrow-shell">
        <div className="cyber-frame" style={{ borderColor: 'rgba(244, 63, 94, 0.35)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#fda4af', fontWeight: 700, fontSize: 14 }}>
            <LockIcon size={16} />
            <span>Wallet Top-Up Disabled</span>
          </div>
          <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--ink-muted)' }}>
            Your account permission does not allow self-service credit deposits. Contact your admin to add credits or enable top-ups.
          </p>
        </div>
      </div>
    );
  }
  return (
    <WalletDepositSection
      title="WALLET & CREDITS"
      balanceUsd={balanceUsd}
      tiers={tiers}
      system={system}
      youpi={youpi}
      deposits={deposits}
      onSubmitDeposit={onSubmitDeposit}
      onNotify={onNotify}
    />
  );
};
