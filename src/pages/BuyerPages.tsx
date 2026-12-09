import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createClientIdempotencyKey, toSafeHttpUrl, useDebouncedValue } from '../utils/async.ts';
import { useEscapeKey } from '../utils/motion.ts';
import type {
  BuyerOrderRecord,
  DepositRecord,
  DepositTier,
  PendingPurchaseIntent,
  ProductItem,
  RazorpayConfigPublic,
  SystemConfig
} from '../types/portal.ts';
import {
  isRazorpayReady,
  openRazorpayCheckout,
  RazorpayCancelledError,
  type RazorpayCheckoutSession,
  type RazorpaySuccessResponse
} from '../utils/razorpay.ts';
import { BoltIcon, CloseIcon, CopyIcon, HistoryIcon, KeyIcon, LockIcon } from '../components/Icons.tsx';
import { WalletDepositSection } from '../components/WalletDepositSection.tsx';

export const BuyerStoreView: React.FC<{
  products: ProductItem[];
  system: SystemConfig;
  razorpay?: RazorpayConfigPublic;
  isAuthenticated: boolean;
  loading?: boolean;
  userEmail?: string;
  userBalanceUsd?: number;
  userDiscountPercent?: number;
  canBuyWithCredits?: boolean;
  isOwner?: boolean;
  initialSelection?: PendingPurchaseIntent | null;
  onConsumeInitialSelection?: () => void;
  onRequireLogin: (intent: PendingPurchaseIntent) => void;
  onPlaceOrder: (payload: {
    productId: string;
    planSlot: string;
    buyerEmail: string;
    method: string;
    idempotencyKey?: string;
  }) => Promise<{ order: BuyerOrderRecord; razorpay?: RazorpayCheckoutSession; remainingBalanceUsd?: number } | null>;
  onVerifyRazorpay: (payload: RazorpaySuccessResponse) => Promise<BuyerOrderRecord | null>;
  onCancelRazorpay?: (params: { orderId?: string; razorpayOrderId?: string }) => Promise<void>;
  onNavigateOrders?: () => void;
  onNavigateWallet?: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({
  products,
  system,
  razorpay,
  isAuthenticated,
  loading = false,
  userEmail = '',
  userBalanceUsd = 0,
  userDiscountPercent = 0,
  canBuyWithCredits = true,
  isOwner = false,
  initialSelection,
  onConsumeInitialSelection,
  onRequireLogin,
  onPlaceOrder,
  onVerifyRazorpay,
  onCancelRazorpay,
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
  const [method, setMethod] = useState<'WALLET' | 'RAZORPAY'>('RAZORPAY');
  const [receipt, setReceipt] = useState<BuyerOrderRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const orderLockRef = useRef(false);
  const pendingOrderIdemKeysRef = useRef<Map<string, string>>(new Map());
  const debouncedSearch = useDebouncedValue(search, 200);

  const rzpReady = isRazorpayReady(razorpay);
  const discountFactor =
    isAuthenticated && userDiscountPercent > 0 ? (100 - Math.min(90, Math.max(0, userDiscountPercent))) / 100 : 1;
  const effPriceUsd = selected ? (isOwner ? 0 : Math.round(selected.priceUsd * discountFactor * 100) / 100) : 0;
  const effPriceInr = effPriceUsd > 0 ? Math.max(1, Math.round(effPriceUsd * Math.max(1, system.usdtToInrRate))) : 0;
  const hasEnoughCredits = isOwner || (isAuthenticated && canBuyWithCredits && userBalanceUsd >= effPriceUsd);
  const ownerFreeOrder = isOwner || effPriceUsd <= 0;

  useEscapeKey(Boolean(popupProduct), () => setPopupProduct(null));
  useEscapeKey(Boolean(selected), () => setSelected(null));

  useEffect(() => {
    if (userEmail && !email) setEmail(userEmail);
  }, [userEmail, email]);

  useEffect(() => {
    if (!isAuthenticated || !initialSelection || active.length === 0) return;
    const prod = active.find((p) => p.id === initialSelection.productId);
    const variant = prod?.variants.find((v) => v.slot === initialSelection.planSlot) ?? prod?.variants[0];
    if (prod && variant) {
      const initEffPrice = isOwner ? 0 : Math.round(variant.priceUsd * discountFactor * 100) / 100;
      setMethod(isOwner || initEffPrice <= 0 || (canBuyWithCredits && userBalanceUsd >= initEffPrice) ? 'WALLET' : 'RAZORPAY');
      setSelected({ product: prod, planSlot: variant.slot, priceUsd: variant.priceUsd });
      setPopupProduct(null);
    }
    onConsumeInitialSelection?.();
  }, [isAuthenticated, isOwner, initialSelection, active, onConsumeInitialSelection, canBuyWithCredits, userBalanceUsd, discountFactor]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return active.filter((p) => {
      if (platformFilter !== 'ALL' && p.platform !== platformFilter) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.platform.toLowerCase().includes(q);
    });
  }, [active, debouncedSearch, platformFilter]);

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
    const planEffPrice = isOwner ? 0 : Math.round(priceUsd * discountFactor * 100) / 100;
    setMethod(isOwner || planEffPrice <= 0 || (canBuyWithCredits && userBalanceUsd >= planEffPrice) ? 'WALLET' : 'RAZORPAY');
    setPopupProduct(null);
    setSelected({ product: prod, planSlot: slot, priceUsd });
  };

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (orderLockRef.current || !selected) return;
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
    } else if (!rzpReady) {
      onNotify('error', 'Razorpay payment gateway is not configured yet.');
      return;
    }

    orderLockRef.current = true;
    setBusy(true);
    let pendingOrderId = '';
    let pendingRzpOrderId = '';
    const orderSig = `${selected.product.id}|${selected.planSlot}|${email.trim().toLowerCase()}|${method}`;
    let idempotencyKey = pendingOrderIdemKeysRef.current.get(orderSig);
    if (!idempotencyKey) {
      idempotencyKey = createClientIdempotencyKey('ord');
      pendingOrderIdemKeysRef.current.set(orderSig, idempotencyKey);
    }
    try {
      const res = await onPlaceOrder({
        productId: selected.product.id,
        planSlot: selected.planSlot,
        buyerEmail: email,
        method,
        idempotencyKey
      });
      if (!res) return;
      pendingOrderIdemKeysRef.current.delete(orderSig);

      if (method === 'RAZORPAY' && res.razorpay) {
        pendingOrderId = res.order.id;
        pendingRzpOrderId = res.razorpay.orderId;
        setReceipt(res.order);
        setSelected(null);
        const paymentResult = await openRazorpayCheckout(res.razorpay);
        const verifiedOrder = await onVerifyRazorpay(paymentResult);
        if (verifiedOrder) {
          setReceipt(verifiedOrder);
        }
      } else {
        setReceipt(res.order);
        setSelected(null);
      }
    } catch (err) {
      if (err instanceof RazorpayCancelledError) {
        if (pendingOrderId || pendingRzpOrderId) {
          await onCancelRazorpay?.({ orderId: pendingOrderId, razorpayOrderId: pendingRzpOrderId });
        }
        setReceipt(null);
        onNotify('info', 'Razorpay checkout cancelled.');
      } else {
        onNotify('error', err instanceof Error ? err.message : 'Checkout cancelled or failed');
      }
    } finally {
      orderLockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <div>
          <h1 className="page-split-title">
            <BoltIcon size={19} />
            <span>Catalog</span>
          </h1>
          <p className="page-subtitle">Instant digital licenses delivered upon confirmation</p>
        </div>
        <span className="rate-pill tabular">1 USD = ₹{system.usdtToInrRate}</span>
      </div>

      {receipt && (
        <div className="cyber-frame" style={{ marginBottom: 16 }}>
          <div className="page-split-head" style={{ marginBottom: 8 }}>
            <strong style={{ color: receipt.key === 'PENDING_REVIEW' ? 'var(--amber)' : '#49e6a8' }}>
              {receipt.key === 'PENDING_REVIEW'
                ? `Order Pending · ${receipt.productName}`
                : `Key Issued · ${receipt.productName}`}
            </strong>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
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
              ? `Order ID: ${receipt.id} · Complete or verify Razorpay payment in My Orders`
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
        <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(265px, 1fr))' }}>
          {filtered.map((prod) => {
            const prices = prod.variants.map((v) => v.priceUsd);
            const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
            const knownStock = prod.variants.reduce(
              (acc, v) => acc + (!v.isCustom && typeof v.stock === 'number' && Number.isFinite(v.stock) ? Math.max(0, v.stock) : 0),
              0
            );
            const hasCustom = prod.variants.some((v) => v.isCustom);
            const hasStock = prod.variants.some((v) => v.isCustom || v.stock === undefined || v.stock > 0);
            const stockLabel = !hasStock
              ? 'Restocking'
              : knownStock > 0
                ? `${knownStock} in stock`
                : hasCustom
                  ? 'On demand'
                  : 'Available';
            return (
              <button
                key={prod.id}
                type="button"
                className="product-card"
                onClick={() => setPopupProduct(prod)}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
                    <strong style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)', lineHeight: 1.35 }}>
                      {prod.name}
                    </strong>
                    <span className="rate-pill" style={{ height: 24, padding: '0 8px', fontSize: 11, flexShrink: 0 }}>
                      {prod.platform}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: hasStock ? '#4ade80' : 'var(--ink-dim)' }}>
                    <span className="stock-dot" style={{ background: hasStock ? '#4ade80' : 'var(--ink-dim)' }} />
                    <span>{stockLabel}</span>
                    <span style={{ color: 'var(--ink-dim)' }}>·</span>
                    <span style={{ color: 'var(--ink-muted)' }}>{prod.variants.length} {prod.variants.length === 1 ? 'plan' : 'plans'}</span>
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderTop: '1px solid var(--hairline)',
                    paddingTop: 12
                  }}
                >
                  <div className="tabular" style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                    <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>
                      ${minPrice.toFixed(2)}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      ₹{(minPrice * system.usdtToInrRate).toFixed(0)}
                    </span>
                  </div>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--accent-strong)' }}>
                    Select plan →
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
            className="sheet-card"
            role="dialog"
            aria-label={popupProduct.name}
            style={{
              maxWidth: 520,
              padding: 22,
              overflowY: 'auto'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-head" style={{ marginBottom: 14 }}>
              <div>
                <strong style={{ fontSize: 17, fontWeight: 700, color: 'var(--ink)' }}>
                  {popupProduct.name}
                </strong>
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 3 }}>
                  {popupProduct.platform} · Instant license delivery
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
                  fontSize: 12.5,
                  color: 'var(--ink-muted)',
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid var(--hairline)',
                  borderRadius: 10,
                  padding: '10px 12px',
                  marginBottom: 14,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8
                }}
              >
                <LockIcon size={14} />
                <span>Choose any plan below — sign in on the next step to pay with Razorpay or Wallet.</span>
              </div>
            )}

            <div className="data-list">
              {popupProduct.variants.map((v) => {
                const inStock = v.isCustom || v.stock === undefined || v.stock > 0;
                return (
                  <div key={v.id} className="data-row" style={{ opacity: inStock ? 1 : 0.52 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{v.slot}</div>
                      <div style={{ fontSize: 12, color: inStock ? 'var(--ink-muted)' : 'var(--amber)', marginTop: 2 }}>
                        {v.isCustom
                          ? 'On-demand activation'
                          : v.stock !== undefined
                            ? v.stock > 0
                              ? `${v.stock} available`
                              : 'Out of stock'
                            : 'Available'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div className="tabular" style={{ textAlign: 'right' }}>
                        <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>
                          ${(Math.round(v.priceUsd * discountFactor * 100) / 100).toFixed(2)}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          ₹{Math.max(1, Math.round(v.priceUsd * discountFactor * system.usdtToInrRate))}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={inStock ? 'btn-emerald' : 'btn-ghost'}
                        disabled={!inStock}
                        style={{ width: 'auto', height: 34, padding: '0 14px', fontSize: 13 }}
                        onClick={() => handlePlanSelect(popupProduct, v.slot, v.priceUsd)}
                      >
                        {inStock ? (isAuthenticated ? 'Continue' : 'Sign in to buy') : 'Sold out'}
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
            style={{ background: 'var(--panel-solid)', border: '1px solid var(--hairline-strong)', padding: 20 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={submitOrder}
          >
            <div className="drawer-head" style={{ marginBottom: 14 }}>
              <strong style={{ fontSize: 16, fontWeight: 700 }}>
                Checkout · {selected.product.name}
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
                  {(isOwner || discountFactor < 1) && (
                    <span style={{ textDecoration: 'line-through', color: 'var(--ink-dim)', marginRight: 6 }}>
                      ${selected.priceUsd.toFixed(2)}
                    </span>
                  )}
                  ${effPriceUsd.toFixed(2)} USDT · ₹{effPriceInr}
                  {isOwner ? ' (Owner)' : discountFactor < 1 ? ` (-${userDiscountPercent}%)` : ''}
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
            </div>

            <div className="field-group">
              <label className="field-label">Delivery Email</label>
              <input type="email" className="text-input" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </div>

            <div className="field-group">
              <label className="field-label">Payment Method</label>
              <select
                className="text-input"
                value={method}
                onChange={(e) => setMethod(e.target.value as 'WALLET' | 'RAZORPAY')}
              >
                {isAuthenticated && canBuyWithCredits && (
                  <option value="WALLET">
                    Wallet Credits (${userBalanceUsd.toFixed(2)}){hasEnoughCredits ? ' · Instant Key' : ' · Insufficient'}
                  </option>
                )}
                {!ownerFreeOrder && (
                  <option value="RAZORPAY">
                    Razorpay (UPI · Cards · Wallets · NetBanking){rzpReady ? '' : ' · Offline'}
                  </option>
                )}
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
                      Top Up via Razorpay
                    </button>
                  )}
                </div>
              )
            ) : !rzpReady ? (
              <div style={{ fontSize: 12, color: '#fda4af', marginBottom: 14 }}>
                Razorpay payment gateway is not enabled yet. Contact the Owner or pay with Wallet Credits.
              </div>
            ) : (
              <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 14 }}>
                Opens Razorpay Secure Checkout to pay ₹{effPriceInr} via UPI, Cards, or NetBanking with instant license delivery.
              </div>
            )}

            <button
              type="submit"
              className="btn-emerald"
              disabled={busy || (method === 'WALLET' ? !hasEnoughCredits : !rzpReady)}
            >
              {busy
                ? method === 'WALLET'
                  ? 'Issuing license...'
                  : 'Opening Razorpay...'
                : method === 'WALLET'
                  ? hasEnoughCredits
                    ? `Complete Purchase ($${effPriceUsd.toFixed(2)})`
                    : 'Insufficient Wallet Credits'
                  : `Pay ₹${effPriceInr} with Razorpay`}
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
  const [resetting, setResetting] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof onVerify>>>(null);
  const verifyLockRef = useRef(false);
  const resetLockRef = useRef(false);

  const handleCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyLockRef.current || !keyInput.trim()) return;
    verifyLockRef.current = true;
    setBusy(true);
    try {
      setResult(await onVerify(keyInput.trim()));
    } finally {
      verifyLockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="narrow-shell">
      <div className="section-hero-title">
        <h1>
          <KeyIcon size={20} />
          <span>Verify License</span>
        </h1>
        <p>Check license validity, expiry, and bound device slots</p>
      </div>

      <form className="cyber-frame" onSubmit={handleCheck}>
        <div className="field-group">
          <label className="field-label">License Key</label>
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
            {toSafeHttpUrl(result.downloadUrl) && (
              <a href={toSafeHttpUrl(result.downloadUrl)} target="_blank" rel="noreferrer" className="btn-primary" style={{ textDecoration: 'none' }}>
                Download Client
              </a>
            )}
            {result.allowSelfReset && result.hwidBound && (
              <button
                type="button"
                className="btn-ghost"
                disabled={resetting}
                style={{ height: 46, padding: '0 14px' }}
                onClick={async () => {
                  if (resetLockRef.current) return;
                  resetLockRef.current = true;
                  setResetting(true);
                  try {
                    await onResetHwid(result.key);
                    setResult(await onVerify(result.key));
                  } finally {
                    resetLockRef.current = false;
                    setResetting(false);
                  }
                }}
              >
                {resetting ? 'Resetting...' : 'Reset HWID'}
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
  onSyncRazorpayOrder?: (orderId: string) => Promise<void>;
  onTrackOrder: (orderId: string, buyerEmail: string) => Promise<BuyerOrderRecord | null>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ orders, products, onSyncRazorpayOrder, onTrackOrder, onNotify }) => {
  const [orderId, setOrderId] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [tracked, setTracked] = useState<BuyerOrderRecord | null>(null);
  const [syncingId, setSyncingId] = useState('');
  const [busy, setBusy] = useState(false);
  const trackLockRef = useRef(false);

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (trackLockRef.current || !orderId.trim() || !buyerEmail.trim()) return;
    trackLockRef.current = true;
    setBusy(true);
    try {
      const found = await onTrackOrder(orderId.trim(), buyerEmail.trim());
      if (found) setTracked(found);
    } finally {
      trackLockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <div>
          <h1 className="page-split-title">
            <HistoryIcon size={19} />
            <span>My Orders</span>
          </h1>
          <p className="page-subtitle">View purchased licenses and verify pending payments</p>
        </div>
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
                  </div>
                  <div className="mono-code" style={{ fontWeight: 700, color: '#8ee0ff', marginTop: 4 }}>
                    {o.key}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                    {o.productName} · {o.planDuration} · {o.method} · ${o.amountUsd.toFixed(2)} (₹{o.amountInr.toFixed(0)})
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {o.status === 'PENDING' && o.razorpayOrderId && onSyncRazorpayOrder && (
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={syncingId === o.id}
                      onClick={async () => {
                        setSyncingId(o.id);
                        try {
                          await onSyncRazorpayOrder(o.id);
                        } finally {
                          setSyncingId('');
                        }
                      }}
                    >
                      {syncingId === o.id ? 'Checking...' : 'Verify Payment'}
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

      <form className="cyber-frame" style={{ marginBottom: 14 }} onSubmit={handleTrack}>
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
              {toSafeHttpUrl(p.downloadUrl) ? (
                <a href={toSafeHttpUrl(p.downloadUrl)} target="_blank" rel="noreferrer" className="btn-ghost" style={{ textDecoration: 'none' }}>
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
  razorpay?: RazorpayConfigPublic;
  deposits: DepositRecord[];
  canAddCredits?: boolean;
  onSubmitDeposit: (payload: { tier: DepositTier; method: string }) => Promise<{ razorpay?: RazorpayCheckoutSession } | boolean>;
  onVerifyDeposit: (payload: RazorpaySuccessResponse) => Promise<boolean>;
  onSyncDeposit?: (razorpayOrderId: string) => Promise<boolean>;
  onCancelDeposit?: (razorpayOrderId: string) => Promise<void>;
  onNotify?: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ balanceUsd, tiers, system, razorpay, deposits, canAddCredits = true, onSubmitDeposit, onVerifyDeposit, onSyncDeposit, onCancelDeposit, onNotify }) => {
  if (!canAddCredits) {
    return (
      <div className="narrow-shell">
        <div className="cyber-frame" style={{ borderColor: 'rgba(244, 63, 94, 0.35)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#fda4af', fontWeight: 700, fontSize: 14 }}>
            <LockIcon size={16} />
            <span>Wallet Top-Up Disabled</span>
          </div>
          <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--ink-muted)' }}>
            Your account permission does not allow self-service credit deposits. Contact the Owner to add credits or enable top-ups.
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
      razorpay={razorpay}
      deposits={deposits}
      onSubmitDeposit={onSubmitDeposit}
      onVerifyDeposit={onVerifyDeposit}
      onSyncDeposit={onSyncDeposit}
      onCancelDeposit={onCancelDeposit}
      onNotify={onNotify}
    />
  );
};
