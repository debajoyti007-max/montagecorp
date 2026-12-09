import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createClientIdempotencyKey, useDebouncedValue } from '../utils/async.ts';
import { scrambleRevealKeys } from '../utils/motion.ts';
import type {
  AccountPermissions,
  AccountRecord,
  ActivityRecord,
  AuthUser,
  DepositRecord,
  DepositTier,
  LicenseKeyRecord,
  NavPage,
  ProductItem,
  RazorpayConfigPublic,
  ShopBotConfig,
  SystemConfig
} from '../types/portal.ts';
import type { RazorpayCheckoutSession, RazorpaySuccessResponse } from '../utils/razorpay.ts';
import { CreateAccountModal } from '../components/CreateAccountModal.tsx';

import {
  BoltIcon,
  BotIcon,
  ChevronDownIcon,
  CloseIcon,
  CodeIcon,
  CopyIcon,
  GridIcon,
  HistoryIcon,
  KeyIcon,
  PlusIcon,
  TransferIcon,
  UsersIcon
} from '../components/Icons.tsx';
import { RadioSheetModal } from '../components/RadioSheetModal.tsx';
import { WalletDepositSection } from '../components/WalletDepositSection.tsx';

/* 1. Seller Dashboard */
export const DashboardView: React.FC<{
  user: AuthUser;
  keys: LicenseKeyRecord[];
  activities: ActivityRecord[];
  subSellers: AccountRecord[];
  onNavigate: (page: NavPage) => void;
}> = ({ user, keys, activities, subSellers, onNavigate }) => {
  const activeCount = keys.filter((k) => k.status === 'ACTIVE' || k.status === 'WAITING').length;

  return (
    <div>
      <div className="page-split-head dash-item">
        <h1 className="page-split-title">
          <GridIcon size={18} />
          <span>Overview</span>
        </h1>
        <span className="rate-pill tabular">@{user.username}</span>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card dash-item">
          <div className="k-label">Balance</div>
          <div className="k-value tabular" style={{ color: 'var(--accent-strong)' }}>${user.balanceUsd.toFixed(2)}</div>
        </div>
        <div className="kpi-card dash-item">
          <div className="k-label">Active Keys</div>
          <div className="k-value tabular">{activeCount}</div>
        </div>
        <div className="kpi-card dash-item">
          <div className="k-label">Total Keys</div>
          <div className="k-value tabular">{keys.length}</div>
        </div>
        <div className="kpi-card dash-item">
          <div className="k-label">Partner Accounts</div>
          <div className="k-value tabular">{subSellers.length}</div>
        </div>
      </div>

      <div className="quick-actions dash-item">
        <button type="button" className="btn-primary" onClick={() => onNavigate('key-generator')}>
          <BoltIcon size={15} />
          <span>Issue Licenses</span>
        </button>
        <button type="button" className="btn-emerald" style={{ height: 44 }} onClick={() => onNavigate('add-balance')}>
          <PlusIcon size={15} />
          <span>Add Funds</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 44, justifyContent: 'center' }} onClick={() => onNavigate('key-history')}>
          <HistoryIcon size={15} />
          <span>License History</span>
        </button>
      </div>

      <div className="cyber-frame dash-item">
        <div className="page-split-head" style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: 13 }}>Recent Activity</strong>
          <button type="button" className="btn-ghost" onClick={() => onNavigate('transactions')}>All</button>
        </div>
        <div className="data-list">
          {activities.slice(0, 6).map((a) => (
            <div key={a.id} className="data-row">
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{a.title}</div>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>{a.details}</div>
              </div>
              <span className={`status-pill ${a.status === 'SUCCESS' ? 'completed' : 'pending'}`}>{a.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* 2. Key Generator */
export const KeyGeneratorView: React.FC<{
  products: ProductItem[];
  user: AuthUser;
  onGenerate: (payload: {
    productId: string;
    planSlot: string;
    durationId?: number;
    quantity: number;
    devicesMax: number;
    prefix: string;
    idempotencyKey?: string;
  }) => Promise<string[] | null>;
  onNavigate: (page: NavPage) => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ products, user, onGenerate, onNavigate, onNotify }) => {
  const activeProducts = useMemo(() => products.filter((p) => p.status === 'ACTIVE'), [products]);
  const [selectedProductId, setSelectedProductId] = useState(activeProducts[0]?.id ?? '');
  const selectedProduct = useMemo(
    () => activeProducts.find((p) => p.id === selectedProductId) ?? activeProducts[0],
    [activeProducts, selectedProductId]
  );

  const [selectedVariantId, setSelectedVariantId] = useState(selectedProduct?.variants[0]?.id ?? '');
  const selectedVariant = useMemo(
    () => selectedProduct?.variants.find((v) => v.id === selectedVariantId) ?? selectedProduct?.variants[0],
    [selectedProduct, selectedVariantId]
  );

  const [quantity, setQuantity] = useState(1);
  const [devicesMax, setDevicesMax] = useState(1);
  const [prefix, setPrefix] = useState('MONTAGE');
  const [pickerOpen, setPickerOpen] = useState<'none' | 'product' | 'validity'>('none');
  const [busy, setBusy] = useState(false);
  const [mintedKeys, setMintedKeys] = useState<string[]>([]);
  const mintedRef = useRef<HTMLDivElement | null>(null);
  const submitLockRef = useRef(false);
  const pendingIdemKeysRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (!selectedProduct) return;
    if (!selectedProduct.variants.some((v) => v.id === selectedVariantId)) {
      setSelectedVariantId(selectedProduct.variants[0]?.id ?? '');
    }
  }, [selectedProduct, selectedVariantId]);

  useEffect(() => {
    return scrambleRevealKeys(mintedRef.current, mintedKeys);
  }, [mintedKeys]);

  const isOwner = user.role === 'owner';
  const discountPct = isOwner ? 0 : Math.min(90, Math.max(0, user.discountPercent ?? 0));
  const isSupplierBacked =
    selectedProduct?.source === 'supplier' || selectedVariant?.durationId !== undefined;
  const effDevicesMax = isSupplierBacked ? 1 : devicesMax;
  const listUnitPrice = selectedVariant?.priceUsd ?? 0;
  const effUnitPrice = isOwner ? 0 : Math.round(listUnitPrice * ((100 - discountPct) / 100) * 100) / 100;
  const totalCost = Math.round(effUnitPrice * effDevicesMax * quantity * 100) / 100;
  const insufficient = !isOwner && totalCost > user.balanceUsd + 1e-9;
  const outOfStock =
    isSupplierBacked &&
    !selectedVariant?.isCustom &&
    selectedVariant?.stock !== undefined &&
    selectedVariant.stock < quantity;

  const handleSubmit = async () => {
    if (submitLockRef.current || !selectedProduct || !selectedVariant || outOfStock) return;
    submitLockRef.current = true;
    setBusy(true);
    const payloadSig = `${selectedProduct.id}|${selectedVariant.id}|${quantity}|${effDevicesMax}|${prefix}`;
    let idempotencyKey = pendingIdemKeysRef.current.get(payloadSig);
    if (!idempotencyKey) {
      idempotencyKey = createClientIdempotencyKey('gen');
      pendingIdemKeysRef.current.set(payloadSig, idempotencyKey);
    }
    try {
      const keys = await onGenerate({
        productId: selectedProduct.id,
        planSlot: selectedVariant.slot,
        durationId: selectedVariant.durationId,
        quantity,
        devicesMax: effDevicesMax,
        prefix,
        idempotencyKey
      });
      if (keys) {
        setMintedKeys(keys);
        pendingIdemKeysRef.current.delete(payloadSig);
      }
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify('success', `Copied ${label}`);
    } catch {
      onNotify('info', text);
    }
  };

  return (
    <div className="narrow-shell">
      <div className="section-hero-title">
        <h1>
          <KeyIcon size={18} />
          <span>Issue Licenses</span>
        </h1>
        <p>Select a product, duration plan, and quantity</p>
      </div>

      <div className="cyber-frame">
        <div className="field-group">
          <div className="field-label"><span>Product</span></div>
          <button type="button" className="select-trigger" onClick={() => setPickerOpen('product')}>
            <span>{selectedProduct?.name ?? 'No Active Products'}</span>
            <ChevronDownIcon />
          </button>
        </div>

        <div className="field-group">
          <div className="field-label"><span>Duration &amp; Plan</span></div>
          <button type="button" className="select-trigger" onClick={() => setPickerOpen('validity')}>
            <span className="tabular">
              {selectedVariant
                ? `${selectedVariant.slot} — $${effUnitPrice.toFixed(2)}${
                    selectedVariant.isCustom
                      ? ' (On-Demand)'
                      : selectedVariant.stock !== undefined
                        ? ` (${selectedVariant.stock} stock)`
                        : ''
                  }`
                : 'Select Plan'}
            </span>
            <ChevronDownIcon />
          </button>
        </div>

        <div className="field-group">
          <div className="field-label"><span>Quantity</span></div>
          <div className="qty-stepper">
            <button type="button" className="qty-btn" onClick={() => setQuantity((q) => Math.max(1, q - 1))} disabled={quantity <= 1}>-</button>
            <input
              type="number"
              className="qty-input tabular"
              min={1}
              max={20}
              value={quantity}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v)) setQuantity(Math.min(20, Math.max(1, Math.floor(v))));
              }}
            />
            <button type="button" className="qty-btn" onClick={() => setQuantity((q) => Math.min(20, q + 1))} disabled={quantity >= 20}>+</button>
          </div>
        </div>

        {!isSupplierBacked && (
          <div className="grid-2" style={{ marginBottom: 14 }}>
            <div>
              <label className="field-label">Devices per Key</label>
              <input
                type="number"
                className="text-input tabular"
                min={1}
                max={50}
                value={devicesMax}
                onChange={(e) => setDevicesMax(Math.min(50, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
              />
            </div>
            <div>
              <label className="field-label">Custom Prefix</label>
              <input
                type="text"
                className="text-input mono-code"
                maxLength={10}
                value={prefix}
                onChange={(e) => setPrefix(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              />
            </div>
          </div>
        )}

        <div className="summary-box">
          {discountPct > 0 && !isOwner && (
            <div className="summary-row">
              <span className="label">Reseller Discount</span>
              <span className="val cyan tabular">{discountPct}% off (${listUnitPrice.toFixed(2)} -&gt; ${effUnitPrice.toFixed(2)})</span>
            </div>
          )}
          <div className="summary-row">
            <span className="label">Total ({quantity}x)</span>
            <span className="val cyan tabular">{isOwner ? '$0.00 (Owner)' : `$${totalCost.toFixed(2)}`}</span>
          </div>
          <div className="summary-row">
            <span className="label">Balance After</span>
            <span className={`val tabular ${insufficient ? 'amber' : ''}`}>
              {insufficient ? 'Insufficient' : `$${(user.balanceUsd - totalCost).toFixed(2)}`}
            </span>
          </div>
        </div>

        {insufficient ? (
          <button type="button" className="btn-emerald" onClick={() => onNavigate('add-balance')}>
            Add Funds (${totalCost.toFixed(2)})
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={handleSubmit} disabled={busy || !selectedProduct || outOfStock}>
            <KeyIcon size={15} />
            <span>
              {outOfStock
                ? 'Insufficient Supplier Stock'
                : busy
                  ? 'Issuing License...'
                  : `Issue ${quantity > 1 ? `${quantity} Licenses` : 'License'}`}
            </span>
          </button>
        )}
      </div>

      {mintedKeys.length > 0 && (
        <div className="cyber-frame" style={{ marginTop: 14 }}>
          <div className="page-split-head" style={{ marginBottom: 10 }}>
            <strong style={{ fontSize: 13, color: '#49e6a8' }}>Issued Licenses ({mintedKeys.length})</strong>
            <button type="button" className="btn-ghost" onClick={() => copyText(mintedKeys.join('\n'), 'all keys')}>
              <CopyIcon size={13} />
              <span>Copy All</span>
            </button>
          </div>
          <div className="data-list" ref={mintedRef}>
            {mintedKeys.map((k) => (
              <div key={k} className="data-row">
                <span className="mono-code" data-mint-key style={{ fontWeight: 700, color: '#8ee0ff' }}>{k}</span>
                <button type="button" className="btn-ghost" onClick={() => copyText(k, k)}>
                  <CopyIcon size={13} />
                  <span>Copy</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <RadioSheetModal
        open={pickerOpen === 'product'}
        title="Select Product"
        selectedId={selectedProduct?.id ?? ''}
        options={activeProducts.map((p) => ({
          id: p.id,
          label: p.name,
          meta: `${p.platform} · ${p.variants.length} plan(s)`
        }))}
        onSelect={setSelectedProductId}
        onClose={() => setPickerOpen('none')}
      />

      <RadioSheetModal
        open={pickerOpen === 'validity'}
        title="Select Plan"
        selectedId={selectedVariant?.id ?? ''}
        options={(selectedProduct?.variants ?? []).map((v) => {
          const eff = isOwner ? 0 : Math.round(v.priceUsd * ((100 - discountPct) / 100) * 100) / 100;
          const stockInfo = v.isCustom
            ? 'On-Demand'
            : v.stock !== undefined
              ? `${v.stock} in stock`
              : 'Available';
          return {
            id: v.id,
            label: `${v.slot} — $${eff.toFixed(2)}`,
            meta: `${stockInfo}${v.durationId !== undefined ? ` · duration_id: ${v.durationId}` : ''}`
          };
        })}
        onSelect={setSelectedVariantId}
        onClose={() => setPickerOpen('none')}
      />
    </div>
  );
};

/* 3. Add Balance */
export const AddBalanceView: React.FC<{
  tiers: DepositTier[];
  system: SystemConfig;
  razorpay?: RazorpayConfigPublic;
  deposits: DepositRecord[];
  onSubmitDeposit: (payload: { tier: DepositTier; method: string }) => Promise<{ razorpay?: RazorpayCheckoutSession } | boolean>;
  onVerifyDeposit: (payload: RazorpaySuccessResponse) => Promise<boolean>;
  onSyncDeposit?: (razorpayOrderId: string) => Promise<boolean>;
  onCancelDeposit?: (razorpayOrderId: string) => Promise<void>;
  onNotify?: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ tiers, system, razorpay, deposits, onSubmitDeposit, onVerifyDeposit, onSyncDeposit, onCancelDeposit, onNotify }) => (
  <WalletDepositSection
    title="Wallet & Credits"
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

/* 4. Key History */
export const KeyHistoryView: React.FC<{
  keys: LicenseKeyRecord[];
  canDeviceReset: boolean;
  canResetKeys: boolean;
  onKeyAction: (action: 'pause' | 'reset_hwid' | 'ban' | 'unban' | 'delete', key: string) => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ keys, canDeviceReset, canResetKeys, onKeyAction, onNotify }) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | LicenseKeyRecord['status']>('ALL');
  const [actingKeys, setActingKeys] = useState<Set<string>>(() => new Set());
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const debouncedQuery = useDebouncedValue(query, 200);

  const filtered = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    return keys.filter((k) => {
      if (statusFilter !== 'ALL' && k.status !== statusFilter) return false;
      if (!q) return true;
      return k.key.toLowerCase().includes(q) || k.productName.toLowerCase().includes(q);
    });
  }, [keys, debouncedQuery, statusFilter]);

  const runKeyModeration = async (action: 'pause' | 'reset_hwid' | 'ban' | 'unban' | 'delete', key: string) => {
    if (inFlightKeysRef.current.has(key)) return;
    inFlightKeysRef.current.add(key);
    setActingKeys(new Set(inFlightKeysRef.current));
    try {
      await onKeyAction(action, key);
    } finally {
      inFlightKeysRef.current.delete(key);
      setActingKeys(new Set(inFlightKeysRef.current));
    }
  };

  const copyKey = async (k: string) => {
    try {
      await navigator.clipboard.writeText(k);
      onNotify('success', `Copied ${k}`);
    } catch {
      onNotify('info', k);
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <HistoryIcon size={18} />
          <span>License History</span>
        </h1>
        <span className="rate-pill tabular">{filtered.length}</span>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <input
            type="text"
            className="text-input"
            style={{ flex: '1 1 220px' }}
            placeholder="Search key or product..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="pill-tabs">
            {(['ALL', 'WAITING', 'ACTIVE', 'PAUSED', 'BANNED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                className="btn-ghost"
                style={{
                  borderColor: statusFilter === st ? 'var(--accent-strong)' : undefined,
                  background: statusFilter === st ? 'var(--accent-soft)' : undefined
                }}
                onClick={() => setStatusFilter(st)}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="cyber-frame">
        {filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 24, color: 'var(--ink-dim)', fontSize: 13 }}>No keys found.</div>
        ) : (
          <div className="data-list">
            {filtered.map((item) => (
              <div key={item.id} className="data-row">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="mono-code" style={{ fontWeight: 700, color: '#8ee0ff' }}>{item.key}</span>
                    <span className={`status-pill ${item.status.toLowerCase()}`}>{item.status}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 4 }}>
                    {item.productName} · {item.planDuration} · Devices: {item.devicesUsed}/{item.devicesMax}
                    {item.deviceHwid ? ` · HWID ${item.deviceHwid.slice(0, 12)}` : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn-ghost" onClick={() => copyKey(item.key)}>
                    <CopyIcon size={13} /><span>Copy</span>
                  </button>
                  {canDeviceReset && item.deviceHwid && (
                    <button type="button" className="btn-ghost" disabled={actingKeys.has(item.key)} onClick={() => runKeyModeration('reset_hwid', item.key)}>
                      Reset HWID
                    </button>
                  )}
                  {canResetKeys && item.status !== 'BANNED' && (
                    <button type="button" className="btn-ghost" disabled={actingKeys.has(item.key)} onClick={() => runKeyModeration('pause', item.key)}>
                      {item.status === 'PAUSED' ? 'Resume' : 'Pause'}
                    </button>
                  )}
                  {canResetKeys && (
                    <button
                      type="button"
                      className={item.status === 'BANNED' ? 'btn-ghost' : 'btn-danger-outline'}
                      disabled={actingKeys.has(item.key)}
                      onClick={() => runKeyModeration(item.status === 'BANNED' ? 'unban' : 'ban', item.key)}
                    >
                      {item.status === 'BANNED' ? 'Unban' : 'Ban'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* 5. Transactions / Activities */
export const TransactionsView: React.FC<{
  activities: ActivityRecord[];
  deposits: DepositRecord[];
}> = ({ activities, deposits }) => {
  const [tab, setTab] = useState<'activities' | 'deposits'>('activities');

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <TransferIcon size={18} />
          <span>Activity Ledger</span>
        </h1>
        <div className="pill-tabs">
          <button
            type="button"
            className="btn-ghost"
            style={{ borderColor: tab === 'activities' ? 'var(--accent-strong)' : undefined }}
            onClick={() => setTab('activities')}
          >
            Activity Ledger ({activities.length})
          </button>
          <button
            type="button"
            className="btn-ghost"
            style={{ borderColor: tab === 'deposits' ? 'var(--accent-strong)' : undefined }}
            onClick={() => setTab('deposits')}
          >
            Deposits ({deposits.length})
          </button>
        </div>
      </div>

      <div className="cyber-frame">
        {tab === 'activities' ? (
          activities.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 24, fontSize: 13, color: 'var(--ink-dim)' }}>No activities recorded.</div>
          ) : (
            <div className="data-list">
              {activities.map((a) => (
                <div key={a.id} className="data-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{a.title}</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {a.details} · @{a.actorUsername}
                    </div>
                  </div>
                  <span className={`status-pill ${a.status === 'SUCCESS' ? 'completed' : 'pending'}`}>{a.status}</span>
                </div>
              ))}
            </div>
          )
        ) : deposits.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 24, fontSize: 13, color: 'var(--ink-dim)' }}>No deposits recorded.</div>
        ) : (
          <div className="data-list">
            {deposits.map((d) => (
              <div key={d.id} className="data-row">
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }} className="tabular">+${d.creditUsd.toFixed(2)} · {d.method}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>Paid ${d.payUsd.toFixed(2)} (₹{d.payableInr.toFixed(0)}) · Ref: {d.utr}</div>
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

/* 6. API Access */
export const ApiAccessView: React.FC<{
  apiKey: string;
  products: ProductItem[];
  discountPercent?: number;
  onRotateKey: () => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ apiKey, products, discountPercent = 0, onRotateKey, onNotify }) => {
  const [revealed, setRevealed] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [lang, setLang] = useState<'curl' | 'js' | 'py'>('curl');
  const rotateLockRef = useRef(false);

  const handleRotate = async () => {
    if (rotateLockRef.current) return;
    rotateLockRef.current = true;
    setRotating(true);
    try {
      await onRotateKey();
    } finally {
      rotateLockRef.current = false;
      setRotating(false);
    }
  };
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://montage-corporation.vercel.app';
  const endpoint = `${origin}/api/v1/generate_key`;
  const catalogEndpoint = `${origin}/api/v1/catalog`;
  const masked = apiKey ? `${apiKey.slice(0, 8)}••••••••${apiKey.slice(-4)}` : 'Not Generated';

  const activeCatalogRows = useMemo(() => {
    const rows: { durationId: number; productName: string; slot: string; priceUsd: number; stock: number; isCustom: boolean }[] = [];
    for (const p of products.filter((item) => item.status === 'ACTIVE')) {
      p.variants.forEach((v, idx) => {
        const eff = Math.round(v.priceUsd * ((100 - discountPercent) / 100) * 100) / 100;
        rows.push({
          durationId: v.durationId ?? idx,
          productName: p.name,
          slot: v.slot,
          priceUsd: eff,
          stock: v.stock ?? 0,
          isCustom: Boolean(v.isCustom)
        });
      });
    }
    return rows;
  }, [products, discountPercent]);

  const sampleDur = activeCatalogRows.find((r) => r.isCustom || r.stock > 0)?.durationId ?? activeCatalogRows[0]?.durationId ?? 0;

  const copyText = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      onNotify('success', `Copied ${label}`);
    } catch {
      onNotify('info', val);
    }
  };

  const snippets = {
    curl: `# 1. Fetch live catalog & duration_ids\ncurl -s "${catalogEndpoint}" \\\n  -H "Authorization: Bearer ${revealed ? apiKey : '<API_KEY>'}"\n\n# 2. Generate license key\ncurl -s -X POST "${endpoint}" \\\n  -H "Authorization: Bearer ${revealed ? apiKey : '<API_KEY>'}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"duration_id": ${sampleDur}, "quantity": 1, "idempotency_key": "order-123"}'`,
    js: `const res = await fetch('${endpoint}', {\n  method: 'POST',\n  headers: {\n    'Authorization': 'Bearer ${revealed ? apiKey : '<API_KEY>'}',\n    'Content-Type': 'application/json'\n  },\n  body: JSON.stringify({ duration_id: ${sampleDur}, quantity: 1, idempotency_key: 'order-123' })\n});\nconst data = await res.json();`,
    py: `import requests\nr = requests.post(\n    '${endpoint}',\n    headers={'Authorization': 'Bearer ${revealed ? apiKey : '<API_KEY>'}'},\n    json={'duration_id': ${sampleDur}, 'quantity': 1, 'idempotency_key': 'order-123'}\n)\nprint(r.json())`
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <CodeIcon size={18} />
          <span>Developer API</span>
        </h1>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <div className="field-group">
          <div className="field-label">Issue License Endpoint</div>
          <div className="data-row">
            <span className="mono-code">{endpoint}</span>
            <button type="button" className="btn-ghost" onClick={() => copyText(endpoint, 'Endpoint')}>
              <CopyIcon size={13} /><span>Copy</span>
            </button>
          </div>
        </div>
        <div className="field-group">
          <div className="field-label">Live Catalog Endpoint</div>
          <div className="data-row">
            <span className="mono-code">{catalogEndpoint}</span>
            <button type="button" className="btn-ghost" onClick={() => copyText(catalogEndpoint, 'Catalog URL')}>
              <CopyIcon size={13} /><span>Copy</span>
            </button>
          </div>
        </div>
        <div className="field-group" style={{ marginBottom: 0 }}>
          <div className="field-label">API Key</div>
          <div className="data-row">
            <span className="mono-code" style={{ color: '#8ee0ff', wordBreak: 'break-all' }}>{revealed ? apiKey : masked}</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn-ghost" onClick={() => setRevealed((r) => !r)}>
                {revealed ? 'Hide' : 'Reveal'}
              </button>
              {apiKey && (
                <button type="button" className="btn-ghost" onClick={() => copyText(apiKey, 'API Key')}>
                  <CopyIcon size={13} /><span>Copy</span>
                </button>
              )}
              <button type="button" className="btn-danger-outline" disabled={rotating} onClick={() => void handleRotate()}>
                {rotating ? 'Rotating...' : apiKey ? 'Rotate' : 'Generate'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <div className="page-split-head" style={{ marginBottom: 10 }}>
          <div className="pill-tabs">
            {(['curl', 'js', 'py'] as const).map((t) => (
              <button
                key={t}
                type="button"
                className="btn-ghost"
                style={{ textTransform: 'uppercase', borderColor: lang === t ? 'var(--accent-strong)' : undefined }}
                onClick={() => setLang(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <button type="button" className="btn-ghost" onClick={() => copyText(snippets[lang], 'snippet')}>
            <CopyIcon size={13} /><span>Copy</span>
          </button>
        </div>
        <pre className="code-block">{snippets[lang]}</pre>
      </div>

      {activeCatalogRows.length > 0 && (
        <div className="cyber-frame">
          <div className="page-split-head" style={{ marginBottom: 10 }}>
            <strong style={{ fontSize: 13 }}>Catalog Duration IDs</strong>
            {discountPercent > 0 && <span className="bonus-badge">{discountPercent}% off</span>}
          </div>
          <div className="data-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
            {activeCatalogRows.map((r) => (
              <div key={`${r.durationId}-${r.productName}-${r.slot}`} className="data-row">
                <div>
                  <strong className="mono-code" style={{ color: '#8ee0ff', marginRight: 8 }}>#{r.durationId}</strong>
                  <span style={{ fontSize: 13 }}>{r.productName} · {r.slot}</span>
                </div>
                <span className="mono-code tabular" style={{ fontSize: 12 }}>
                  ${r.priceUsd.toFixed(2)} · {r.isCustom ? 'On-Demand' : `${r.stock} stock`}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* 7. My Shop Bot */
export const ShopBotView: React.FC<{
  shopBot: ShopBotConfig;
  onSave: (next: ShopBotConfig) => Promise<void>;
}> = ({ shopBot, onSave }) => {
  const [form, setForm] = useState(shopBot);
  const [busy, setBusy] = useState(false);
  const submitLockRef = useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setBusy(true);
    try {
      await onSave(form);
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="narrow-shell">
      <div className="page-split-head">
        <h1 className="page-split-title">
          <BotIcon size={18} />
          <span>Telegram Alerts</span>
        </h1>
        <span className={`status-pill ${form.enabled ? 'active' : 'suspended'}`}>
          {form.enabled ? 'ACTIVE' : 'DISABLED'}
        </span>
      </div>

      <form className="cyber-frame" onSubmit={handleSubmit}>
        <div className="field-group">
          <label className="field-label">Bot Username</label>
          <input className="text-input mono-code" value={form.botUsername} onChange={(e) => setForm((p) => ({ ...p, botUsername: e.target.value }))} />
        </div>
        <div className="field-group">
          <label className="field-label">Bot Token</label>
          <input type="password" className="text-input mono-code" value={form.botToken} onChange={(e) => setForm((p) => ({ ...p, botToken: e.target.value }))} />
        </div>
        <div className="field-group">
          <label className="field-label">Low-Balance Alert ($ USD)</label>
          <input type="number" step="0.01" className="text-input tabular" value={form.lowBalanceThresholdUsd} onChange={(e) => setForm((p) => ({ ...p, lowBalanceThresholdUsd: Number(e.target.value) || 0 }))} />
        </div>
        <div className="field-group">
          <label className="field-label">Welcome Message</label>
          <textarea className="text-area" value={form.welcomeMessage} onChange={(e) => setForm((p) => ({ ...p, welcomeMessage: e.target.value }))} />
        </div>
        <div className="perm-grid" style={{ marginBottom: 14 }}>
          <label className={`perm-tile ${form.enabled ? 'is-checked' : ''}`}>
            <input type="checkbox" checked={form.enabled} onChange={(e) => setForm((p) => ({ ...p, enabled: e.target.checked }))} />
            <span>Enabled</span>
          </label>
          <label className={`perm-tile ${form.notifyOnKeyMint ? 'is-checked' : ''}`}>
            <input type="checkbox" checked={form.notifyOnKeyMint} onChange={(e) => setForm((p) => ({ ...p, notifyOnKeyMint: e.target.checked }))} />
            <span>Mint Alerts</span>
          </label>
          <label className={`perm-tile ${form.notifyOnDeposit ? 'is-checked' : ''}`}>
            <input type="checkbox" checked={form.notifyOnDeposit} onChange={(e) => setForm((p) => ({ ...p, notifyOnDeposit: e.target.checked }))} />
            <span>Deposit Alerts</span>
          </label>
          <label className={`perm-tile ${form.notifyOnLowBalance ? 'is-checked' : ''}`}>
            <input type="checkbox" checked={form.notifyOnLowBalance} onChange={(e) => setForm((p) => ({ ...p, notifyOnLowBalance: e.target.checked }))} />
            <span>Low Balance</span>
          </label>
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Saving...' : 'Save Settings'}
        </button>
      </form>
    </div>
  );
};

/* 8. Sub-Sellers */
export const SubSellersView: React.FC<{
  subSellers: AccountRecord[];
  parentBalance: number;
  parentPermissions: AccountPermissions;
  parentDiscountPercent: number;
  isRootOwner?: boolean;
  onCreateAccount: (payload: {
    username: string;
    email: string;
    password: string;
    role: 'reseller' | 'buyer';
    initialBalanceUsd: number;
    permissions: AccountPermissions;
    discountPercent?: number;
    allowedProducts?: string[];
  }) => Promise<boolean>;
  onTransferCredit: (targetUsername: string, amountUsd: number) => Promise<boolean>;
  onBanToggle: (targetUsername: string, action: 'BAN' | 'UNBAN') => Promise<void>;
}> = ({
  subSellers,
  parentBalance,
  parentPermissions,
  parentDiscountPercent,
  isRootOwner = false,
  onCreateAccount,
  onTransferCredit,
  onBanToggle
}) => {
  const [createOpen, setCreateOpen] = useState(false);
  const [transferTarget, setTransferTarget] = useState<AccountRecord | null>(null);
  const [amount, setAmount] = useState('5');
  const [transferBusy, setTransferBusy] = useState(false);
  const transferLockRef = useRef(false);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (transferLockRef.current || !transferTarget) return;
    transferLockRef.current = true;
    setTransferBusy(true);
    try {
      if (await onTransferCredit(transferTarget.username, Number(amount) || 0)) {
        setTransferTarget(null);
        setAmount('5');
      }
    } finally {
      transferLockRef.current = false;
      setTransferBusy(false);
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <UsersIcon size={18} />
          <span>Partner Network</span>
        </h1>
        <button type="button" className="btn-emerald" style={{ width: 'auto', height: 36, padding: '0 14px' }} onClick={() => setCreateOpen(true)}>
          <PlusIcon size={14} /><span>Create Account</span>
        </button>
      </div>

      <div className="cyber-frame">
        {subSellers.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 24, fontSize: 13, color: 'var(--ink-dim)' }}>No sub-sellers yet.</div>
        ) : (
          <div className="data-list">
            {subSellers.map((sub) => (
              <div key={sub.id} className="data-row">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong className="mono-code">@{sub.username}</strong>
                    <span className={`status-pill ${sub.status.toLowerCase()}`}>{sub.status}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                    {sub.email || 'No email'} · Uplink: {sub.uplink}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="mono-code tabular" style={{ fontWeight: 700, color: 'var(--accent-strong)' }}>${sub.balanceUsd.toFixed(2)}</span>
                  {isRootOwner && (
                    <button type="button" className="btn-ghost" onClick={() => setTransferTarget(sub)}>Transfer</button>
                  )}
                  <button
                    type="button"
                    className={sub.status === 'ACTIVE' ? 'btn-danger-outline' : 'btn-ghost'}
                    onClick={() => onBanToggle(sub.username, sub.status === 'ACTIVE' ? 'BAN' : 'UNBAN')}
                  >
                    {sub.status === 'ACTIVE' ? 'Ban' : 'Unban'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <CreateAccountModal
        open={createOpen}
        allowDiscount={parentDiscountPercent > 0}
        maxDiscountPercent={parentDiscountPercent}
        actorPermissions={parentPermissions}
        onCreate={onCreateAccount}
        onClose={() => setCreateOpen(false)}
      />

      {transferTarget && (
        <div className="sheet-backdrop" onClick={() => setTransferTarget(null)} role="presentation">
          <form
            className="sheet-card"
            style={{ background: 'var(--panel-solid)', border: '1px solid var(--hairline-strong)', padding: 20, maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleTransfer}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)' }}>Transfer · @{transferTarget.username}</strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setTransferTarget(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="field-group">
              <label className="field-label">Amount $ USD (Available: ${parentBalance.toFixed(2)})</label>
              <input type="number" min="0.01" step="0.01" className="text-input tabular" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </div>
            <button type="submit" className="btn-primary" disabled={transferBusy}>
              {transferBusy ? 'Sending...' : 'Send Balance'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
