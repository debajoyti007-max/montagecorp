import React, { useEffect, useMemo, useRef, useState } from 'react';
import { isUnlimitedStock } from '../data/constants.ts';
import { createClientIdempotencyKey, useDebouncedValue } from '../utils/async.ts';
import { scrambleRevealKeys } from '../utils/motion.ts';
import type {
  AccountPermissions,
  AccountRecord,
  ActivityRecord,
  AuthUser,
  DepositRecord,
  LicenseKeyRecord,
  NavPage,
  PaymentGatewayStatus,
  ProductItem,
  SystemConfig
} from '../types/portal.ts';
import { CreateAccountModal } from '../components/CreateAccountModal.tsx';

import {
  BoltIcon,
  ChevronDownIcon,
  CloseIcon,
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
          <span>Dashboard</span>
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
          <span>Generate Key</span>
        </button>
        <button type="button" className="btn-emerald" style={{ height: 42 }} onClick={() => onNavigate('add-balance')}>
          <PlusIcon size={15} />
          <span>Wallet (${user.balanceUsd.toFixed(2)})</span>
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
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ products, user, onGenerate, onNotify }) => {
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
    !isUnlimitedStock(selectedVariant?.stock) &&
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
          <span>Generate Key</span>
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
                      : isUnlimitedStock(selectedVariant.stock)
                        ? ' (Unlimited)'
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
          <button type="button" className="btn-ghost" disabled style={{ width: '100%', height: 44, justifyContent: 'center', opacity: 0.72 }}>
            Insufficient Balance (${totalCost.toFixed(2)} needed — Contact Owner)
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
            : isUnlimitedStock(v.stock)
              ? 'Unlimited'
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
  balanceUsd?: number;
  username?: string;
  system: SystemConfig;
  paymentGateway?: PaymentGatewayStatus;
  deposits: DepositRecord[];
}> = ({ balanceUsd, username, system, paymentGateway, deposits }) => (
  <WalletDepositSection
    title="Wallet"
    balanceUsd={balanceUsd}
    username={username}
    system={system}
    paymentGateway={paymentGateway}
    deposits={deposits}
  />
);

/* 4. Key History */
export const KeyHistoryView: React.FC<{
  keys: LicenseKeyRecord[];
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ keys, onNotify }) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | LicenseKeyRecord['status']>('ALL');
  const debouncedQuery = useDebouncedValue(query, 200);

  const filtered = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    return keys.filter((k) => {
      if (statusFilter !== 'ALL' && k.status !== statusFilter) return false;
      if (!q) return true;
      return k.key.toLowerCase().includes(q) || k.productName.toLowerCase().includes(q);
    });
  }, [keys, debouncedQuery, statusFilter]);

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
          <span>My Keys</span>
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
                    {item.productName} · {item.planDuration}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn-ghost" onClick={() => copyKey(item.key)}>
                    <CopyIcon size={13} /><span>Copy</span>
                  </button>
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
          <span>Transactions</span>
        </h1>
        <div className="pill-tabs">
          <button
            type="button"
            className="btn-ghost"
            style={{ borderColor: tab === 'activities' ? 'var(--accent-strong)' : undefined }}
            onClick={() => setTab('activities')}
          >
            Activity ({activities.length})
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

/* 6. Sub-Sellers */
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
          <span>Sub-Sellers</span>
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
