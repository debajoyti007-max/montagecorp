import React, { useEffect, useMemo, useState } from 'react';
import type {
  AccountPermissions,
  AccountRecord,
  ActivityRecord,
  BuyerOrderRecord,
  DepositRecord,
  FinanceSummary,
  LicenseKeyRecord,
  NavPage,
  ProductItem,
  SupplierConfigPublic,
  SystemConfig,
  YoupiConfigPublic
} from '../types/portal.ts';
import { CreateAccountModal } from '../components/CreateAccountModal.tsx';
import { CloseIcon, CodeIcon, GridIcon, HistoryIcon, KeyIcon, PlusIcon, UsersIcon } from '../components/Icons.tsx';
import { UpiPaymentBox } from '../components/UpiPaymentBox.tsx';

export const AdminOverviewView: React.FC<{
  accounts: AccountRecord[];
  keys: LicenseKeyRecord[];
  deposits: DepositRecord[];
  activities: ActivityRecord[];
  productsCount: number;
  financeSummary?: FinanceSummary;
  supplier?: SupplierConfigPublic;
  onSyncSupplier: () => Promise<void>;
  onNavigate: (page: NavPage) => void;
}> = ({
  accounts,
  keys,
  deposits,
  activities,
  productsCount,
  financeSummary,
  supplier,
  onSyncSupplier,
  onNavigate
}) => {
  const [syncing, setSyncing] = useState(false);
  const pendingCount = deposits.filter((d) => d.status === 'PENDING').length;
  const totalWalletUsd = accounts.reduce((acc, a) => acc + (a.role !== 'owner' ? Number(a.balanceUsd || 0) : 0), 0);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onSyncSupplier();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <GridIcon size={18} />
          <span>ADMIN OVERVIEW</span>
        </h1>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className={`status-pill ${supplier?.hasToken ? 'active' : 'suspended'}`}>
            {supplier?.hasToken ? 'Supplier Connected' : 'Supplier Unconfigured'}
          </span>
          {pendingCount > 0 && (
            <button type="button" className="btn-ghost" onClick={() => onNavigate('admin-deposits')}>
              Pending ({pendingCount})
            </button>
          )}
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="k-label">Net Profit</div>
          <div className="k-value tabular" style={{ color: '#49e6a8' }}>
            ${(financeSummary?.netProfitUsd ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="kpi-card">
          <div className="k-label">Gross Revenue</div>
          <div className="k-value tabular" style={{ color: 'var(--accent-strong)' }}>
            ${(financeSummary?.totalRevenueUsd ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="kpi-card">
          <div className="k-label">Supplier Spend</div>
          <div className="k-value tabular">
            ${(financeSummary?.totalSupplierCostUsd ?? 0).toFixed(2)}
          </div>
        </div>
        <div className="kpi-card">
          <div className="k-label">Seller Liquidity</div>
          <div className="k-value tabular" style={{ color: 'var(--amber)' }}>
            ${totalWalletUsd.toFixed(2)}
          </div>
        </div>
      </div>

      <div className="quick-actions">
        <button type="button" className="btn-primary" onClick={() => onNavigate('admin-accounts')}>
          <UsersIcon size={15} />
          <span>Wallets &amp; Credits ({accounts.length})</span>
        </button>
        <button type="button" className="btn-emerald" style={{ height: 46 }} onClick={() => onNavigate('dashboard')}>
          <PlusIcon size={15} />
          <span>Credit &amp; Key Portal</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 46, justifyContent: 'center' }} onClick={() => onNavigate('admin-deposits')}>
          <PlusIcon size={15} />
          <span>Deposit Queue{pendingCount > 0 ? ` (${pendingCount})` : ''}</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 46, justifyContent: 'center' }} onClick={() => onNavigate('admin-catalog')}>
          <KeyIcon size={15} />
          <span>Catalog ({productsCount})</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 46, justifyContent: 'center' }} onClick={handleSync} disabled={syncing}>
          <PlusIcon size={15} />
          <span>{syncing ? 'Syncing...' : 'Sync Supplier'}</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 46, justifyContent: 'center' }} onClick={() => onNavigate('admin-settings')}>
          <CodeIcon size={15} />
          <span>Gateway &amp; UPI</span>
        </button>
      </div>

      <div className="cyber-frame">
        <div className="page-split-head" style={{ marginBottom: 10 }}>
          <strong style={{ fontSize: 13 }}>System Activity</strong>
          <span className="rate-pill tabular">{keys.length} keys</span>
        </div>
        <div className="data-list">
          {activities.slice(0, 8).map((a) => (
            <div key={a.id} className="data-row">
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{a.title}</div>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
                  {a.details} · @{a.actorUsername}
                </div>
              </div>
              <span className={`status-pill ${a.status === 'SUCCESS' ? 'completed' : 'pending'}`}>{a.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const AdminAccountsView: React.FC<{
  accounts: AccountRecord[];
  products: ProductItem[];
  isRootOwner: boolean;
  onCreateAccount: (payload: {
    username: string;
    email: string;
    password: string;
    role: 'reseller' | 'admin' | 'buyer';
    initialBalanceUsd: number;
    permissions: AccountPermissions;
    discountPercent?: number;
    allowedProducts?: string[];
  }) => Promise<boolean>;
  onAdjustBalance: (username: string, amountUsd: number, mode: 'add' | 'set') => Promise<boolean>;
  onUpdateAccess: (
    username: string,
    permissions: AccountPermissions,
    discountPercent: number,
    allowedProducts: string[]
  ) => Promise<void>;
  onBanToggle: (username: string, action: 'BAN' | 'UNBAN') => Promise<void>;
}> = ({ accounts, products, isRootOwner, onCreateAccount, onAdjustBalance, onUpdateAccess, onBanToggle }) => {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'reseller' | 'buyer' | 'admin'>('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [balanceTarget, setBalanceTarget] = useState<AccountRecord | null>(null);
  const [balanceAmount, setBalanceAmount] = useState('10');
  const [balanceMode, setBalanceMode] = useState<'add' | 'set'>('add');
  const [permTarget, setPermTarget] = useState<AccountRecord | null>(null);
  const [permDraft, setPermDraft] = useState<AccountPermissions | null>(null);
  const [discountDraft, setDiscountDraft] = useState('0');
  const [allowedDraft, setAllowedDraft] = useState<string[]>([]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return accounts.filter((a) => {
      if (roleFilter !== 'ALL' && a.role.toLowerCase() !== roleFilter) return false;
      if (!q) return true;
      return a.username.toLowerCase().includes(q) || a.email.toLowerCase().includes(q);
    });
  }, [accounts, search, roleFilter]);

  const handleBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!balanceTarget) return;
    if (await onAdjustBalance(balanceTarget.username, Number(balanceAmount) || 0, balanceMode)) {
      setBalanceTarget(null);
    }
  };

  const handlePermSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permTarget || !permDraft) return;
    await onUpdateAccess(
      permTarget.username,
      permDraft,
      Math.min(90, Math.max(0, Number(discountDraft) || 0)),
      allowedDraft
    );
    setPermTarget(null);
    setPermDraft(null);
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <UsersIcon size={18} />
          <span>ACCOUNTS &amp; WALLETS</span>
        </h1>
        <button
          type="button"
          className="btn-emerald"
          style={{ width: 'auto', height: 36, padding: '0 14px' }}
          onClick={() => setCreateOpen(true)}
        >
          <PlusIcon size={14} /><span>Create Account</span>
        </button>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <div className="grid-2" style={{ alignItems: 'center' }}>
          <input
            type="text"
            className="text-input"
            placeholder="Search username or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(['ALL', 'reseller', 'buyer', 'admin'] as const).map((r) => (
              <button
                key={r}
                type="button"
                className="btn-ghost"
                style={{
                  height: 36,
                  padding: '0 10px',
                  fontSize: 12,
                  textTransform: 'capitalize',
                  borderColor: roleFilter === r ? 'var(--accent-strong)' : undefined,
                  background: roleFilter === r ? 'var(--accent-soft)' : undefined
                }}
                onClick={() => setRoleFilter(r)}
              >
                {r === 'ALL' ? 'All' : `${r}s`}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="cyber-frame">
        {filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '24px 12px', color: 'var(--ink-muted)', fontSize: 13 }}>
            No reseller, admin, or buyer accounts yet. Click <strong style={{ color: '#49e6a8' }}>+ Create Account</strong> above to add a Reseller with starting credits, discount %, and product permissions.
          </div>
        ) : (
        <div className="data-list">
          {filtered.map((acc) => (
            <div key={acc.id} className="data-row">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong className="mono-code">@{acc.username}</strong>
                  <span className="status-pill waiting">{acc.role}</span>
                  <span className={`status-pill ${acc.status.toLowerCase()}`}>{acc.status}</span>
                  {(acc.discountPercent ?? 0) > 0 && (
                    <span className="bonus-badge">{acc.discountPercent}% off</span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                  {acc.email || '—'} · Uplink: {acc.uplink || 'system'}
                  {acc.allowedProducts && acc.allowedProducts.length > 0
                    ? ` · ${acc.allowedProducts.length} product(s)`
                    : ' · All products'}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="mono-code tabular" style={{ fontWeight: 700, color: 'var(--accent-strong)', marginRight: 4 }}>
                  ${Number(acc.balanceUsd || 0).toFixed(2)}
                </span>
                <button type="button" className="btn-ghost" onClick={() => setBalanceTarget(acc)}>Edit Credits</button>
                {acc.role !== 'owner' && (isRootOwner || acc.role === 'reseller' || acc.role === 'buyer') && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => {
                      setPermTarget(acc);
                      setPermDraft({ ...acc.permissions });
                      setDiscountDraft(String(acc.discountPercent ?? 0));
                      setAllowedDraft(acc.allowedProducts ?? []);
                    }}
                  >
                    Access
                  </button>
                )}
                {acc.role !== 'owner' && (
                  <button
                    type="button"
                    className={acc.status === 'ACTIVE' ? 'btn-danger-outline' : 'btn-ghost'}
                    onClick={() => onBanToggle(acc.username, acc.status === 'ACTIVE' ? 'BAN' : 'UNBAN')}
                  >
                    {acc.status === 'ACTIVE' ? 'Ban' : 'Unban'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        )}
      </div>

      <CreateAccountModal
        open={createOpen}
        allowAdminRole={isRootOwner}
        allowBuyerRole
        allowDiscount
        products={products.filter((p) => p.status !== 'INACTIVE')}
        onCreate={onCreateAccount}
        onClose={() => setCreateOpen(false)}
      />

      {balanceTarget && (
        <div className="sheet-backdrop" onClick={() => setBalanceTarget(null)} role="presentation">
          <form
            className="sheet-card"
            style={{ background: '#0b111b', border: '1px solid var(--accent-border)', padding: 18, maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleBalanceSubmit}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>WALLET -&gt; @{balanceTarget.username}</strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setBalanceTarget(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="field-group">
              <label className="field-label">MODE</label>
              <select className="text-input" value={balanceMode} onChange={(e) => setBalanceMode(e.target.value as 'add' | 'set')}>
                <option value="add">Add Balance (+$ USD)</option>
                {isRootOwner && <option value="set">Set Exact Balance ($ USD)</option>}
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">AMOUNT ($ USD)</label>
              <input type="number" step="0.01" className="text-input tabular" value={balanceAmount} onChange={(e) => setBalanceAmount(e.target.value)} required />
            </div>
            <button type="submit" className="btn-primary">Apply</button>
          </form>
        </div>
      )}

      {permTarget && permDraft && (
        <div className="sheet-backdrop" onClick={() => setPermTarget(null)} role="presentation">
          <form
            className="sheet-card"
            style={{ background: '#0b111b', border: '1px solid var(--accent-border)', padding: 18, maxWidth: 540, overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handlePermSubmit}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>ACCESS · @{permTarget.username}</strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setPermTarget(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="field-group">
              <label className="field-label">RESELLER DISCOUNT (% OFF RETAIL, 0-90)</label>
              <input
                type="number"
                min="0"
                max="90"
                step="0.5"
                className="text-input tabular"
                value={discountDraft}
                onChange={(e) => setDiscountDraft(e.target.value)}
              />
            </div>
            <div className="field-label" style={{ marginBottom: 6 }}>
              <span>{permTarget.role === 'buyer' ? 'BUYER PERMISSIONS' : 'PERMISSIONS'}</span>
            </div>
            <div className="perm-grid" style={{ marginBottom: 14 }}>
              {(Object.keys(permDraft) as (keyof AccountPermissions)[])
                .filter((k) =>
                  permTarget.role !== 'buyer' ||
                  ['generateKeys', 'keyHistory', 'addBalance', 'deposits', 'deviceReset'].includes(k)
                )
                .map((k) => {
                  const buyerNames: Partial<Record<keyof AccountPermissions, string>> = {
                    generateKeys: 'Wallet Purchases',
                    keyHistory: 'Order History',
                    addBalance: 'Add Credits',
                    deposits: 'Deposit Ledger',
                    deviceReset: 'HWID Self-Reset'
                  };
                  return (
                    <label key={k} className={`perm-tile ${permDraft[k] ? 'is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={permDraft[k]}
                        onChange={() => setPermDraft((p) => (p ? { ...p, [k]: !p[k] } : p))}
                      />
                      <span>{permTarget.role === 'buyer' && buyerNames[k] ? buyerNames[k] : k}</span>
                    </label>
                  );
                })}
            </div>
            {products.length > 0 && (
              <>
                <div className="field-label" style={{ marginBottom: 6 }}>
                  <span>PRODUCT ALLOWLIST ({allowedDraft.length === 0 ? 'All Products' : `${allowedDraft.length} selected`})</span>
                </div>
                <div className="perm-grid">
                  {products.map((p) => {
                    const checked = allowedDraft.includes(p.id);
                    return (
                      <label key={p.id} className={`perm-tile ${checked ? 'is-checked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setAllowedDraft((prev) => (prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id]))
                          }
                        />
                        <span>{p.name}</span>
                      </label>
                    );
                  })}
                </div>
              </>
            )}
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setPermTarget(null)}>Cancel</button>
              <button type="submit" className="btn-emerald" style={{ width: 'auto', height: 36, padding: '0 16px' }}>Save</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const AdminCatalogView: React.FC<{
  products: ProductItem[];
  supplier?: SupplierConfigPublic;
  isRootOwner: boolean;
  onSyncSupplier: () => Promise<void>;
  onApplyMarkup: (markupPercent: number) => Promise<void>;
  onSaveProduct: (product: ProductItem) => Promise<void>;
}> = ({ products, supplier, isRootOwner, onSyncSupplier, onApplyMarkup, onSaveProduct }) => {
  const [search, setSearch] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [bulkMarkup, setBulkMarkup] = useState(String(supplier?.defaultMarkupPercent ?? 0));
  const [editing, setEditing] = useState<ProductItem | null>(null);
  const [savingId, setSavingId] = useState('');

  useEffect(() => {
    if (supplier?.defaultMarkupPercent !== undefined) {
      setBulkMarkup(String(supplier.defaultMarkupPercent));
    }
  }, [supplier?.defaultMarkupPercent]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q) || p.platform.toLowerCase().includes(q));
  }, [products, search]);

  const runSync = async () => {
    setSyncing(true);
    try {
      await onSyncSupplier();
    } finally {
      setSyncing(false);
    }
  };

  const runMarkup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSyncing(true);
    try {
      await onApplyMarkup(Math.max(0, Math.min(500, Number(bulkMarkup) || 0)));
    } finally {
      setSyncing(false);
    }
  };

  const saveEditProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingId(editing.id);
    try {
      await onSaveProduct(editing);
      setEditing(null);
    } finally {
      setSavingId('');
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <KeyIcon size={18} />
          <span>SUPPLIER CATALOG &amp; PRICING</span>
        </h1>
        <span className="rate-pill tabular">{products.length} products</span>
      </div>

      <div className="cyber-frame glow-edge" style={{ marginBottom: 14 }}>
        <div className="page-split-head" style={{ marginBottom: 10 }}>
          <div>
            <strong style={{ fontSize: 13 }}>Upstream Supplier Sync</strong>
            <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>
              {supplier?.lastSyncedAt
                ? `Last synced ${new Date(supplier.lastSyncedAt).toLocaleString()}`
                : 'Not yet synced in this environment'}
            </div>
          </div>
          <button
            type="button"
            className="btn-emerald"
            style={{ width: 'auto', height: 36, padding: '0 14px' }}
            onClick={runSync}
            disabled={syncing}
          >
            {syncing ? 'Syncing...' : 'Sync from Supplier'}
          </button>
        </div>

        {isRootOwner && (
          <form onSubmit={runMarkup} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="number"
              min="0"
              max="500"
              step="1"
              className="text-input tabular"
              style={{ maxWidth: 160 }}
              value={bulkMarkup}
              onChange={(e) => setBulkMarkup(e.target.value)}
              placeholder="Markup %"
            />
            <button type="submit" className="btn-ghost" disabled={syncing}>
              Apply +{bulkMarkup || 0}% Global Markup
            </button>
          </form>
        )}
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <input
          className="text-input"
          placeholder="Filter synced products by name or platform..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="cyber-frame">
        {filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: 24, fontSize: 13, color: 'var(--ink-dim)' }}>
            No synced products yet. Click Sync from Supplier above.
          </div>
        ) : (
          <div className="data-list">
            {filtered.map((p) => (
              <div key={p.id} className="data-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong>{p.name}</strong>
                    <span className={`status-pill ${p.status === 'ACTIVE' ? 'active' : 'paused'}`}>{p.status}</span>
                    {p.supplierProductId && (
                      <span className="rate-pill tabular" style={{ fontSize: 10 }}>ID #{p.supplierProductId}</span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 3, marginBottom: 6 }}>
                    {p.platform} · v{p.version} · {p.variants.length} duration(s)
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {p.variants.map((v) => {
                      const cost = v.supplierPriceUsd ?? v.priceUsd;
                      const profit = Math.round((v.priceUsd - cost) * 100) / 100;
                      return (
                        <span
                          key={v.id}
                          className="mono-code"
                          style={{
                            fontSize: 11,
                            padding: '3px 7px',
                            borderRadius: 6,
                            background: 'rgba(15, 23, 42, 0.85)',
                            border: '1px solid var(--line)'
                          }}
                        >
                          {v.slot}: Sell ${v.priceUsd.toFixed(2)} | Cost ${cost.toFixed(2)} (
                          <span style={{ color: profit >= 0 ? '#49e6a8' : '#f87171' }}>
                            {profit >= 0 ? `+$${profit.toFixed(2)}` : `-$${Math.abs(profit).toFixed(2)}`}
                          </span>
                          ) · Stock {v.isCustom ? '∞' : (v.stock ?? 0)}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="btn-ghost" onClick={() => setEditing(JSON.parse(JSON.stringify(p)) as ProductItem)}>
                    Edit Pricing
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={savingId === p.id}
                    onClick={async () => {
                      setSavingId(p.id);
                      try {
                        await onSaveProduct({ ...p, status: p.status === 'ACTIVE' ? 'MAINTENANCE' : 'ACTIVE' });
                      } finally {
                        setSavingId('');
                      }
                    }}
                  >
                    {p.status === 'ACTIVE' ? 'Pause' : 'Activate'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {editing && (
        <div className="sheet-backdrop" onClick={() => setEditing(null)} role="presentation">
          <form
            className="sheet-card"
            style={{ background: '#0b111b', border: '1px solid var(--accent-border)', padding: 18, maxWidth: 620, overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={saveEditProduct}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>{editing.name}</strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setEditing(null)}>
                <CloseIcon size={14} />
              </button>
            </div>

            <div className="grid-2" style={{ marginBottom: 10 }}>
              <div>
                <label className="field-label">PLATFORM</label>
                <select
                  className="text-input"
                  value={editing.platform}
                  onChange={(e) => setEditing({ ...editing, platform: e.target.value as ProductItem['platform'] })}
                >
                  <option value="iOS">iOS</option>
                  <option value="Android">Android</option>
                  <option value="Cross-Platform">Cross-Platform</option>
                  <option value="Desktop">Desktop</option>
                </select>
              </div>
              <div>
                <label className="field-label">STATUS</label>
                <select
                  className="text-input"
                  value={editing.status}
                  onChange={(e) => setEditing({ ...editing, status: e.target.value as ProductItem['status'] })}
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="MAINTENANCE">MAINTENANCE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
            </div>

            <div className="grid-2" style={{ marginBottom: 14 }}>
              <div>
                <label className="field-label">VERSION</label>
                <input
                  className="text-input"
                  value={editing.version}
                  onChange={(e) => setEditing({ ...editing, version: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">CLIENT DOWNLOAD URL</label>
                <input
                  className="text-input"
                  placeholder="https://..."
                  value={editing.downloadUrl}
                  onChange={(e) => setEditing({ ...editing, downloadUrl: e.target.value })}
                />
              </div>
            </div>

            <div className="field-label" style={{ marginBottom: 8 }}><span>VARIANT SELLING PRICES ($ USD)</span></div>
            <div className="data-list" style={{ marginBottom: 14 }}>
              {editing.variants.map((v, idx) => {
                const supCost = v.supplierPriceUsd ?? 0;
                const netMargin = Math.round((v.priceUsd - supCost) * 100) / 100;
                return (
                  <div key={v.id} className="data-row">
                    <div>
                      <strong style={{ fontSize: 13 }}>{v.slot}</strong>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        Supplier Cost: ${supCost.toFixed(2)} · Stock: {v.isCustom ? 'On-Demand' : (v.stock ?? 0)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span className="mono-code tabular" style={{ fontSize: 12, color: netMargin >= 0 ? '#49e6a8' : '#f87171' }}>
                        {netMargin >= 0 ? `+$${netMargin.toFixed(2)}` : `-$${Math.abs(netMargin).toFixed(2)}`}
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        className="text-input tabular"
                        style={{ width: 100 }}
                        value={v.priceUsd}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value) || 0);
                          const next = [...editing.variants];
                          next[idx] = { ...v, priceUsd: val, label: `${v.slot} — $${val.toFixed(2)}` };
                          setEditing({ ...editing, variants: next });
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="btn-emerald" style={{ width: 'auto', height: 36, padding: '0 16px' }} disabled={Boolean(savingId)}>
                {savingId ? 'Saving...' : 'Save Pricing'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const AdminDepositsView: React.FC<{
  deposits: DepositRecord[];
  buyerOrders: BuyerOrderRecord[];
  onReviewDeposit: (depositId: string, decision: 'COMPLETED' | 'REJECTED') => Promise<void>;
  onReviewOrder: (orderId: string, decision: 'COMPLETED' | 'REJECTED') => Promise<void>;
}> = ({ deposits, buyerOrders, onReviewDeposit, onReviewOrder }) => (
  <div>
    <div className="page-split-head">
      <h1 className="page-split-title">
        <PlusIcon size={18} />
        <span>DEPOSIT &amp; ORDER QUEUE</span>
      </h1>
    </div>
    <div className="cyber-frame" style={{ marginBottom: 16 }}>
      <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>Seller Wallet Deposits</strong>
      {deposits.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 20, fontSize: 13, color: 'var(--ink-dim)' }}>No deposits submitted.</div>
      ) : (
        <div className="data-list">
          {deposits.map((d) => (
            <div key={d.id} className="data-row">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong className="mono-code">@{d.username}</strong>
                  <span className={`status-pill ${d.status.toLowerCase()}`}>{d.status}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                  Paid ${d.payUsd.toFixed(2)} (₹{d.payableInr.toFixed(0)}) · Credit +${d.creditUsd.toFixed(2)} · {d.method} · Ref: {d.utr}
                </div>
              </div>
              {d.status === 'PENDING' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn-emerald" style={{ width: 'auto', height: 32, padding: '0 12px', fontSize: 11 }} onClick={() => onReviewDeposit(d.id, 'COMPLETED')}>
                    Approve
                  </button>
                  <button type="button" className="btn-danger-outline" onClick={() => onReviewDeposit(d.id, 'REJECTED')}>
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>

    <div className="cyber-frame">
      <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>Buyer Storefront Orders</strong>
      {buyerOrders.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 20, fontSize: 13, color: 'var(--ink-dim)' }}>No buyer orders yet.</div>
      ) : (
        <div className="data-list">
          {buyerOrders.map((o) => (
            <div key={o.id} className="data-row">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong className="mono-code">{o.id}</strong>
                  <span className={`status-pill ${o.status.toLowerCase()}`}>{o.status}</span>
                  {o.youpiStatus && (
                    <span className="rate-pill" style={{ fontSize: 10 }}>YouPI: {o.youpiStatus}</span>
                  )}
                  {o.status === 'COMPLETED' && (
                    <span className="mono-code" style={{ fontSize: 11, color: '#8ee0ff' }}>{o.key}</span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                  {o.productName} · {o.planDuration} · {o.method} · Sell ${o.amountUsd.toFixed(2)} (₹{o.amountInr.toFixed(0)})
                  {o.supplierCostUsd !== undefined ? ` · Cost $${o.supplierCostUsd.toFixed(2)}` : ''} · {o.buyerEmail}
                </div>
              </div>
              {o.status === 'PENDING' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn-emerald" style={{ width: 'auto', height: 32, padding: '0 12px', fontSize: 11 }} onClick={() => onReviewOrder(o.id, 'COMPLETED')}>
                    Approve &amp; Mint
                  </button>
                  <button type="button" className="btn-danger-outline" onClick={() => onReviewOrder(o.id, 'REJECTED')}>
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  </div>
);

export const AdminKeysView: React.FC<{
  keys: LicenseKeyRecord[];
  onKeyAction: (action: 'pause' | 'reset_hwid' | 'ban' | 'unban' | 'delete', key: string) => Promise<void>;
}> = ({ keys, onKeyAction }) => {
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return keys;
    return keys.filter((k) => k.key.toLowerCase().includes(q) || k.creatorUsername.toLowerCase().includes(q) || k.productName.toLowerCase().includes(q));
  }, [keys, search]);

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <HistoryIcon size={18} />
          <span>ALL LICENSE KEYS</span>
        </h1>
        <span className="rate-pill tabular">{filtered.length}</span>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <input className="text-input" placeholder="Search key, product, or creator..." value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      <div className="cyber-frame">
        <div className="data-list">
          {filtered.map((k) => (
            <div key={k.id} className="data-row">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="mono-code" style={{ fontWeight: 700, color: '#8ee0ff' }}>{k.key}</span>
                  <span className={`status-pill ${k.status.toLowerCase()}`}>{k.status}</span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 3 }}>
                  @{k.creatorUsername} · {k.productName} · {k.planDuration} · HWID: {k.deviceHwid || 'Unbound'}
                  {k.clientPriceUsd !== undefined
                    ? ` · Sold $${k.clientPriceUsd.toFixed(2)} | Cost $${(k.supplierCostUsd ?? 0).toFixed(2)} | Net $${(k.profitUsd ?? 0).toFixed(2)}`
                    : ''}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {k.deviceHwid && (
                  <button type="button" className="btn-ghost" onClick={() => onKeyAction('reset_hwid', k.key)}>Reset HWID</button>
                )}
                <button type="button" className="btn-ghost" onClick={() => onKeyAction('pause', k.key)}>
                  {k.status === 'PAUSED' ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  className={k.status === 'BANNED' ? 'btn-ghost' : 'btn-danger-outline'}
                  onClick={() => onKeyAction(k.status === 'BANNED' ? 'unban' : 'ban', k.key)}
                >
                  {k.status === 'BANNED' ? 'Unban' : 'Ban'}
                </button>
                <button type="button" className="btn-danger-outline" onClick={() => onKeyAction('delete', k.key)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const AdminSettingsView: React.FC<{
  system: SystemConfig;
  supplier?: SupplierConfigPublic;
  youpi?: YoupiConfigPublic;
  isRootOwner: boolean;
  onSaveSystem: (next: Partial<SystemConfig>) => Promise<void>;
  onSaveSupplier: (next: { apiUrl?: string; apiToken?: string; defaultMarkupPercent?: number }) => Promise<void>;
  onSaveYoupi: (next: {
    enabled?: boolean;
    apiUrl?: string;
    merchantId?: string;
    merchantKey?: string;
    webhookSecret?: string;
    paymentMethod?: 'UPI' | 'MANUAL_UPI';
    autoFulfillOnObserved?: boolean;
  }) => Promise<void>;
  onNotify?: (kind: 'success' | 'error' | 'info', msg: string) => void;
}> = ({ system, supplier, youpi, isRootOwner, onSaveSystem, onSaveSupplier, onSaveYoupi, onNotify }) => {
  const [form, setForm] = useState(system);
  const [supUrl, setSupUrl] = useState(supplier?.apiUrl || 'https://sellerdashboard.store/api/v1');
  const [supToken, setSupToken] = useState('');
  const [supMarkup, setSupMarkup] = useState(String(supplier?.defaultMarkupPercent ?? 0));

  const [youpiEnabled, setYoupiEnabled] = useState(youpi?.enabled ?? false);
  const [youpiUrl, setYoupiUrl] = useState(youpi?.apiUrl || 'http://localhost:6100');
  const [youpiMerchantId, setYoupiMerchantId] = useState(youpi?.merchantId || '');
  const [youpiKey, setYoupiKey] = useState('');
  const [youpiSecret, setYoupiSecret] = useState('');
  const [youpiMethod, setYoupiMethod] = useState<'UPI' | 'MANUAL_UPI'>(youpi?.paymentMethod || 'UPI');
  const [youpiAutoObserved, setYoupiAutoObserved] = useState(youpi?.autoFulfillOnObserved ?? false);

  const webhookEndpoint =
    typeof window !== 'undefined' && !window.location.hostname.includes('-montage-crp.vercel.app')
      ? `${window.location.origin}/api/payments/youpi-webhook`
      : 'https://montage-corporation.vercel.app/api/payments/youpi-webhook';

  useEffect(() => {
    setForm(system);
  }, [system]);

  useEffect(() => {
    if (!supplier) return;
    if (supplier.apiUrl) setSupUrl(supplier.apiUrl);
    setSupMarkup(String(supplier.defaultMarkupPercent ?? 0));
  }, [supplier]);

  useEffect(() => {
    if (!youpi) return;
    setYoupiEnabled(youpi.enabled);
    if (youpi.apiUrl) setYoupiUrl(youpi.apiUrl);
    if (youpi.merchantId) setYoupiMerchantId(youpi.merchantId);
    setYoupiMethod(youpi.paymentMethod);
    setYoupiAutoObserved(youpi.autoFulfillOnObserved);
  }, [youpi]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSystem(form);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSupplier({
      apiUrl: supUrl,
      ...(supToken.trim() ? { apiToken: supToken.trim() } : {}),
      defaultMarkupPercent: Math.max(0, Math.min(500, Number(supMarkup) || 0))
    });
    setSupToken('');
  };

  const handleSaveYoupi = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveYoupi({
      enabled: youpiEnabled,
      apiUrl: youpiUrl,
      merchantId: youpiMerchantId,
      ...(youpiKey.trim() ? { merchantKey: youpiKey.trim() } : {}),
      ...(youpiSecret.trim() ? { webhookSecret: youpiSecret.trim() } : {}),
      paymentMethod: youpiMethod,
      autoFulfillOnObserved: youpiAutoObserved
    });
    setYoupiKey('');
    setYoupiSecret('');
  };

  return (
    <div className="narrow-shell">
      <div className="page-split-head">
        <h1 className="page-split-title">
          <CodeIcon size={18} />
          <span>GATEWAY, SUPPLIER &amp; YOUPI-PG</span>
        </h1>
      </div>

      {!isRootOwner && (
        <div className="cyber-frame" style={{ marginBottom: 14, fontSize: 12, color: 'var(--ink-muted)' }}>
          Global gateway rates &amp; supplier credentials are Owner-restricted. Read-only view.
        </div>
      )}

      <form className="cyber-frame" style={{ marginBottom: 16 }} onSubmit={handleSave}>
        <strong style={{ fontSize: 13, display: 'block', marginBottom: 12 }}>Payment Gateway &amp; Portal Controls</strong>
        <div className="field-group">
          <label className="field-label">USDT TO INR RATE (₹)</label>
          <input
            type="number"
            className="text-input tabular"
            disabled={!isRootOwner}
            value={form.usdtToInrRate}
            onChange={(e) => setForm((p) => ({ ...p, usdtToInrRate: Number(e.target.value) || 90 }))}
          />
        </div>
        <div className="field-group">
          <label className="field-label">UPI ID</label>
          <input
            className="text-input mono-code"
            disabled={!isRootOwner}
            value={form.upiId}
            onChange={(e) => setForm((p) => ({ ...p, upiId: e.target.value }))}
          />
        </div>
        <UpiPaymentBox
          compact
          upiId={form.upiId}
          payeeName={form.brandName || 'MONTAGE CORPORATION'}
          amountInr={null}
          itemTitle="Active UPI Stand Preview (Dynamic per Item at Checkout)"
          onNotify={onNotify}
        />
        <div className="field-group">
          <label className="field-label">USDT TRC20 ADDRESS</label>
          <input
            className="text-input mono-code"
            disabled={!isRootOwner}
            value={form.trc20Address}
            onChange={(e) => setForm((p) => ({ ...p, trc20Address: e.target.value }))}
          />
        </div>
        <div className="perm-grid" style={{ marginBottom: 14 }}>
          <label className={`perm-tile ${form.allowBuyerSelfHwidReset ? 'is-checked' : ''}`}>
            <input
              type="checkbox"
              disabled={!isRootOwner}
              checked={form.allowBuyerSelfHwidReset}
              onChange={(e) => setForm((p) => ({ ...p, allowBuyerSelfHwidReset: e.target.checked }))}
            />
            <span>Buyer HWID Self-Reset</span>
          </label>
          <label className={`perm-tile ${form.maintenanceMode ? 'is-checked' : ''}`}>
            <input
              type="checkbox"
              disabled={!isRootOwner}
              checked={form.maintenanceMode}
              onChange={(e) => setForm((p) => ({ ...p, maintenanceMode: e.target.checked }))}
            />
            <span>Maintenance Mode</span>
          </label>
        </div>
        {isRootOwner && <button type="submit" className="btn-primary">Save Gateway Settings</button>}
      </form>

      {isRootOwner && (
        <>
          <form className="cyber-frame glow-edge" style={{ marginBottom: 16 }} onSubmit={handleSaveSupplier}>
            <div className="page-split-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 13 }}>Upstream Supplier API Credentials</strong>
              <span className={`status-pill ${supplier?.hasToken ? 'active' : 'suspended'}`}>
                {supplier?.hasToken ? supplier.maskedToken || 'Configured' : 'Missing Token'}
              </span>
            </div>
            <div className="field-group">
              <label className="field-label">SUPPLIER API BASE URL</label>
              <input
                type="url"
                className="text-input mono-code"
                value={supUrl}
                onChange={(e) => setSupUrl(e.target.value)}
                required
              />
            </div>
            <div className="field-group">
              <label className="field-label">ROTATE SUPPLIER API TOKEN (AES-256 ENCRYPTED)</label>
              <input
                type="password"
                className="text-input mono-code"
                placeholder={supplier?.hasToken ? `Configured (${supplier.maskedToken}) — enter to rotate` : 'Enter VSD_... API token'}
                value={supToken}
                onChange={(e) => setSupToken(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label">DEFAULT SYNC MARKUP % (FOR NEW ITEMS)</label>
              <input
                type="number"
                min="0"
                max="500"
                step="1"
                className="text-input tabular"
                value={supMarkup}
                onChange={(e) => setSupMarkup(e.target.value)}
              />
            </div>
            <button type="submit" className="btn-emerald">Save Supplier Config</button>
          </form>

          <form className="cyber-frame glow-edge" onSubmit={handleSaveYoupi}>
            <div className="page-split-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 13 }}>YouPI-PG Automated UPI Gateway</strong>
              <span className={`status-pill ${youpiEnabled && youpi?.hasMerchantKey ? 'active' : 'suspended'}`}>
                {youpiEnabled && youpi?.hasMerchantKey ? 'Enabled' : 'Standby'}
              </span>
            </div>
            <div className="summary-box" style={{ marginBottom: 12 }}>
              <div className="summary-row">
                <span className="label">Montage Webhook URL</span>
                <span className="val mono-code" style={{ fontSize: 11 }}>{webhookEndpoint}</span>
              </div>
            </div>
            <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginBottom: 12 }}>
              Built-in per-item UPI QR (`{form.upiId || 'UPI'}`) is active automatically. Enable YouPI-PG below only when pointing to a reachable HTTPS YouPI Payment API URL.
            </div>
            <div className="field-group">
              <label className="field-label">YOUPI-PG PAYMENT API URL</label>
              <input
                type="url"
                className="text-input mono-code"
                placeholder="https://pay.yourdomain.com or http://localhost:6100"
                value={youpiUrl}
                onChange={(e) => setYoupiUrl(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label">MERCHANT ID (X-Merchant-Id)</label>
              <input
                type="text"
                className="text-input mono-code"
                placeholder="Merchant UUID from YouPI Admin"
                value={youpiMerchantId}
                onChange={(e) => setYoupiMerchantId(e.target.value)}
              />
            </div>
            <div className="grid-2">
              <div className="field-group">
                <label className="field-label">MERCHANT API KEY (X-Merchant-Key)</label>
                <input
                  type="password"
                  className="text-input mono-code"
                  placeholder={youpi?.hasMerchantKey ? `Configured (${youpi.maskedMerchantKey})` : 'Enter YouPI Merchant Key'}
                  value={youpiKey}
                  onChange={(e) => setYoupiKey(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">WEBHOOK SECRET (HMAC-SHA256)</label>
                <input
                  type="password"
                  className="text-input mono-code"
                  placeholder={youpi?.hasWebhookSecret ? `Configured (${youpi.maskedWebhookSecret})` : 'Enter YouPI Webhook Secret'}
                  value={youpiSecret}
                  onChange={(e) => setYoupiSecret(e.target.value)}
                />
              </div>
            </div>
            <div className="field-group">
              <label className="field-label">CHECKOUT MODE</label>
              <select
                className="text-input"
                value={youpiMethod}
                onChange={(e) => setYoupiMethod(e.target.value as 'UPI' | 'MANUAL_UPI')}
              >
                <option value="UPI">UPI (Dynamic QR + Observer Pipeline)</option>
                <option value="MANUAL_UPI">MANUAL_UPI (QR + Customer UTR Claim)</option>
              </select>
            </div>
            <div className="perm-grid" style={{ marginBottom: 14 }}>
              <label className={`perm-tile ${youpiEnabled ? 'is-checked' : ''}`}>
                <input type="checkbox" checked={youpiEnabled} onChange={(e) => setYoupiEnabled(e.target.checked)} />
                <span>Enable YouPI Checkout</span>
              </label>
              <label className={`perm-tile ${youpiAutoObserved ? 'is-checked' : ''}`}>
                <input type="checkbox" checked={youpiAutoObserved} onChange={(e) => setYoupiAutoObserved(e.target.checked)} />
                <span>Auto-Fulfill on OBSERVED_SUCCESS</span>
              </label>
            </div>
            <button type="submit" className="btn-primary">Save YouPI-PG Config</button>
          </form>
        </>
      )}
    </div>
  );
};
