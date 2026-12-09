import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useActionCooldown, useDebouncedValue } from '../utils/async.ts';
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
  RazorpayConfigPublic,
  SupplierBalanceSnapshot,
  SupplierConfigPublic,
  SystemConfig
} from '../types/portal.ts';
import { CreateAccountModal } from '../components/CreateAccountModal.tsx';
import { CloseIcon, CodeIcon, GridIcon, HistoryIcon, KeyIcon, PlusIcon, UsersIcon } from '../components/Icons.tsx';

export const AdminOverviewView: React.FC<{
  accounts: AccountRecord[];
  keys: LicenseKeyRecord[];
  deposits: DepositRecord[];
  activities: ActivityRecord[];
  productsCount: number;
  financeSummary?: FinanceSummary;
  supplier?: SupplierConfigPublic;
  supplierBalance?: SupplierBalanceSnapshot;
  onSyncSupplier: () => Promise<void>;
  onRefreshBalance?: () => Promise<void>;
  onNavigate: (page: NavPage) => void;
}> = ({
  accounts,
  keys,
  deposits,
  activities,
  productsCount,
  financeSummary,
  supplier,
  supplierBalance,
  onSyncSupplier,
  onRefreshBalance,
  onNavigate
}) => {
  const [syncing, setSyncing] = useState(false);
  const [refreshingBal, setRefreshingBal] = useState(false);
  const syncLockRef = useRef(false);
  const refreshBalLockRef = useRef(false);
  const { coolingDown: balCoolingDown, startCooldown: startBalCooldown } = useActionCooldown(4000);
  const pendingCount = deposits.filter((d) => d.status === 'PENDING').length;
  const totalWalletUsd = accounts.reduce((acc, a) => acc + (a.role !== 'owner' ? Number(a.balanceUsd || 0) : 0), 0);

  const handleRefreshBal = async () => {
    if (!onRefreshBalance || refreshBalLockRef.current || balCoolingDown) return;
    refreshBalLockRef.current = true;
    setRefreshingBal(true);
    try {
      await onRefreshBalance();
      startBalCooldown();
    } finally {
      refreshBalLockRef.current = false;
      setRefreshingBal(false);
    }
  };

  const handleSync = async () => {
    if (syncLockRef.current) return;
    syncLockRef.current = true;
    setSyncing(true);
    try {
      await onSyncSupplier();
    } finally {
      syncLockRef.current = false;
      setSyncing(false);
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <GridIcon size={18} />
          <span>Overview</span>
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
        <div className="kpi-card" title={supplierBalance?.error || 'Upstream sellerdashboard.store account balance'}>
          <div className="k-label">Supplier Wallet</div>
          <div
            className="k-value tabular"
            style={{ color: supplierBalance?.available ? '#38bdf8' : 'var(--ink-dim)', fontSize: supplierBalance?.available ? undefined : 15 }}
          >
            {supplierBalance?.available && typeof supplierBalance.balanceUsd === 'number'
              ? `$${supplierBalance.balanceUsd.toFixed(2)}`
              : 'API Restricted'}
          </div>
          {onRefreshBalance && (
            <button
              type="button"
              className="btn-ghost"
              disabled={refreshingBal || balCoolingDown}
              style={{ marginTop: 6, height: 24, padding: '0 8px', fontSize: 10 }}
              onClick={handleRefreshBal}
            >
              {refreshingBal ? 'Checking...' : balCoolingDown ? 'Updated' : 'Refresh Balance'}
            </button>
          )}
        </div>
      </div>

      {supplierBalance && !supplierBalance.available && supplierBalance.error && (
        <div
          className="cyber-frame"
          style={{
            marginBottom: 14,
            fontSize: 12,
            borderColor: 'rgba(245, 158, 11, 0.4)',
            color: '#fcd34d'
          }}
        >
          <strong>Supplier Balance Check:</strong> {supplierBalance.error}. Enable <em>Check Balance</em> on your API key in{' '}
          <code>sellerdashboard.store</code> (or save an enabled token in <strong>Integrations &amp; Rates</strong>) to display your live dollars here.
        </div>
      )}

      <div className="quick-actions">
        <button type="button" className="btn-primary" onClick={() => onNavigate('admin-accounts')}>
          <UsersIcon size={15} />
          <span>Accounts &amp; Wallets ({accounts.length})</span>
        </button>
        <button type="button" className="btn-emerald" style={{ height: 44 }} onClick={() => onNavigate('dashboard')}>
          <PlusIcon size={15} />
          <span>Reseller Desk</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 44, justifyContent: 'center' }} onClick={() => onNavigate('admin-deposits')}>
          <PlusIcon size={15} />
          <span>Orders &amp; Payments{pendingCount > 0 ? ` (${pendingCount})` : ''}</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 44, justifyContent: 'center' }} onClick={() => onNavigate('admin-catalog')}>
          <KeyIcon size={15} />
          <span>Catalog ({productsCount})</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 44, justifyContent: 'center' }} onClick={handleSync} disabled={syncing}>
          <PlusIcon size={15} />
          <span>{syncing ? 'Syncing...' : 'Sync Supplier'}</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 44, justifyContent: 'center' }} onClick={() => onNavigate('admin-settings')}>
          <CodeIcon size={15} />
          <span>Integrations &amp; Rates</span>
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
    role: 'reseller' | 'buyer';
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
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'reseller' | 'buyer'>('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [balanceTarget, setBalanceTarget] = useState<AccountRecord | null>(null);
  const [balanceAmount, setBalanceAmount] = useState('10');
  const [balanceMode, setBalanceMode] = useState<'add' | 'set'>('add');
  const [permTarget, setPermTarget] = useState<AccountRecord | null>(null);
  const [permDraft, setPermDraft] = useState<AccountPermissions | null>(null);
  const [discountDraft, setDiscountDraft] = useState('0');
  const [allowedDraft, setAllowedDraft] = useState<string[]>([]);
  const [accountActionBusy, setAccountActionBusy] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return accounts.filter((a) => {
      if (roleFilter !== 'ALL' && a.role.toLowerCase() !== roleFilter) return false;
      if (!q) return true;
      return a.username.toLowerCase().includes(q) || a.email.toLowerCase().includes(q);
    });
  }, [accounts, debouncedSearch, roleFilter]);

  const handleBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!balanceTarget || accountActionBusy) return;
    setAccountActionBusy(`bal:${balanceTarget.username}`);
    try {
      if (await onAdjustBalance(balanceTarget.username, Number(balanceAmount) || 0, balanceMode)) {
        setBalanceTarget(null);
      }
    } finally {
      setAccountActionBusy('');
    }
  };

  const handlePermSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permTarget || !permDraft || accountActionBusy) return;
    setAccountActionBusy(`perm:${permTarget.username}`);
    try {
      await onUpdateAccess(
        permTarget.username,
        permDraft,
        Math.min(90, Math.max(0, Number(discountDraft) || 0)),
        allowedDraft
      );
      setPermTarget(null);
      setPermDraft(null);
    } finally {
      setAccountActionBusy('');
    }
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <UsersIcon size={18} />
          <span>Accounts &amp; Wallets</span>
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
            {(['ALL', 'reseller', 'buyer'] as const).map((r) => (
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
            No reseller or buyer accounts yet. Click <strong style={{ color: '#49e6a8' }}>+ Create Account</strong> above to add a Reseller with starting credits, discount %, and product permissions.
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
                {acc.role !== 'owner' && isRootOwner && (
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
            style={{ background: 'var(--panel-solid)', border: '1px solid var(--hairline-strong)', padding: 20, maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleBalanceSubmit}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)' }}>Wallet · @{balanceTarget.username}</strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setBalanceTarget(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="field-group">
              <label className="field-label">Mode</label>
              <select className="text-input" value={balanceMode} onChange={(e) => setBalanceMode(e.target.value as 'add' | 'set')}>
                <option value="add">Add Balance (+$ USD)</option>
                {isRootOwner && <option value="set">Set Exact Balance ($ USD)</option>}
              </select>
            </div>
            <div className="field-group">
              <label className="field-label">Amount ($ USD)</label>
              <input type="number" step="0.01" className="text-input tabular" value={balanceAmount} onChange={(e) => setBalanceAmount(e.target.value)} required />
            </div>
            <button type="submit" className="btn-primary" disabled={Boolean(accountActionBusy)}>
              {accountActionBusy ? 'Applying...' : 'Apply'}
            </button>
          </form>
        </div>
      )}

      {permTarget && permDraft && (
        <div className="sheet-backdrop" onClick={() => setPermTarget(null)} role="presentation">
          <form
            className="sheet-card"
            style={{ background: 'var(--panel-solid)', border: '1px solid var(--hairline-strong)', padding: 20, maxWidth: 540, overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handlePermSubmit}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 15, fontWeight: 600, color: 'var(--ink)' }}>Permissions · @{permTarget.username}</strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setPermTarget(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="field-group">
              <label className="field-label">Reseller Discount (% off retail, 0–90)</label>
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
              <span>{permTarget.role === 'buyer' ? 'Buyer Permissions' : 'Permissions'}</span>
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
              <button type="submit" className="btn-emerald" style={{ width: 'auto', height: 36, padding: '0 16px' }} disabled={Boolean(accountActionBusy)}>
                {accountActionBusy ? 'Saving...' : 'Save'}
              </button>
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
  const syncLockRef = useRef(false);
  const debouncedSearch = useDebouncedValue(search, 200);

  useEffect(() => {
    if (supplier?.defaultMarkupPercent !== undefined) {
      setBulkMarkup(String(supplier.defaultMarkupPercent));
    }
  }, [supplier?.defaultMarkupPercent]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q) || p.platform.toLowerCase().includes(q));
  }, [products, debouncedSearch]);

  const runSync = async () => {
    if (syncLockRef.current) return;
    syncLockRef.current = true;
    setSyncing(true);
    try {
      await onSyncSupplier();
    } finally {
      syncLockRef.current = false;
      setSyncing(false);
    }
  };

  const runMarkup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (syncLockRef.current) return;
    syncLockRef.current = true;
    setSyncing(true);
    try {
      await onApplyMarkup(Math.max(0, Math.min(500, Number(bulkMarkup) || 0)));
    } finally {
      syncLockRef.current = false;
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
          <span>Catalog &amp; Pricing</span>
        </h1>
        <span className="rate-pill tabular">{products.length} products</span>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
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
                            border: '1px solid var(--hairline)'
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
            style={{ background: 'var(--panel-solid)', border: '1px solid var(--hairline-strong)', padding: 20, maxWidth: 620, overflowY: 'auto' }}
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
                <label className="field-label">Platform</label>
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
                <label className="field-label">Status</label>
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
                <label className="field-label">Version</label>
                <input
                  className="text-input"
                  value={editing.version}
                  onChange={(e) => setEditing({ ...editing, version: e.target.value })}
                />
              </div>
              <div>
                <label className="field-label">Client Download URL</label>
                <input
                  className="text-input"
                  placeholder="https://..."
                  value={editing.downloadUrl}
                  onChange={(e) => setEditing({ ...editing, downloadUrl: e.target.value })}
                />
              </div>
            </div>

            <div className="field-label" style={{ marginBottom: 8 }}><span>Plan Pricing ($ USD)</span></div>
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
}> = ({ deposits, buyerOrders, onReviewDeposit, onReviewOrder }) => {
  const [reviewingIds, setReviewingIds] = useState<Set<string>>(() => new Set());
  const inFlightReviewRef = useRef<Set<string>>(new Set());

  const runDepositReview = async (id: string, decision: 'COMPLETED' | 'REJECTED') => {
    const tag = `dep:${id}`;
    if (inFlightReviewRef.current.has(tag)) return;
    inFlightReviewRef.current.add(tag);
    setReviewingIds(new Set(inFlightReviewRef.current));
    try {
      await onReviewDeposit(id, decision);
    } finally {
      inFlightReviewRef.current.delete(tag);
      setReviewingIds(new Set(inFlightReviewRef.current));
    }
  };

  const runOrderReview = async (id: string, decision: 'COMPLETED' | 'REJECTED') => {
    const tag = `ord:${id}`;
    if (inFlightReviewRef.current.has(tag)) return;
    inFlightReviewRef.current.add(tag);
    setReviewingIds(new Set(inFlightReviewRef.current));
    try {
      await onReviewOrder(id, decision);
    } finally {
      inFlightReviewRef.current.delete(tag);
      setReviewingIds(new Set(inFlightReviewRef.current));
    }
  };

  return (
  <div>
    <div className="page-split-head">
      <h1 className="page-split-title">
        <PlusIcon size={18} />
        <span>Orders &amp; Payments</span>
      </h1>
    </div>
    <div className="cyber-frame" style={{ marginBottom: 16 }}>
      <strong style={{ fontSize: 13, display: 'block', marginBottom: 10 }}>Wallet Credit Deposits</strong>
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
                  <button
                    type="button"
                    className="btn-emerald"
                    style={{ width: 'auto', height: 32, padding: '0 12px', fontSize: 11 }}
                    disabled={reviewingIds.has(`dep:${d.id}`)}
                    onClick={() => void runDepositReview(d.id, 'COMPLETED')}
                  >
                    {reviewingIds.has(`dep:${d.id}`) ? 'Working...' : d.method === 'Razorpay' ? 'Verify Razorpay' : 'Approve'}
                  </button>
                  <button
                    type="button"
                    className="btn-danger-outline"
                    disabled={reviewingIds.has(`dep:${d.id}`)}
                    onClick={() => void runDepositReview(d.id, 'REJECTED')}
                  >
                    {d.method === 'Razorpay' ? 'Cancel' : 'Reject'}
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
                  <button
                    type="button"
                    className="btn-emerald"
                    style={{ width: 'auto', height: 32, padding: '0 12px', fontSize: 11 }}
                    disabled={reviewingIds.has(`ord:${o.id}`)}
                    onClick={() => void runOrderReview(o.id, 'COMPLETED')}
                  >
                    {reviewingIds.has(`ord:${o.id}`) ? 'Working...' : o.method === 'Razorpay' ? 'Verify Razorpay' : 'Approve & Mint'}
                  </button>
                  <button
                    type="button"
                    className="btn-danger-outline"
                    disabled={reviewingIds.has(`ord:${o.id}`)}
                    onClick={() => void runOrderReview(o.id, 'REJECTED')}
                  >
                    {o.method === 'Razorpay' ? 'Cancel' : 'Reject'}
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
};

export const AdminKeysView: React.FC<{
  keys: LicenseKeyRecord[];
  onKeyAction: (action: 'pause' | 'reset_hwid' | 'ban' | 'unban' | 'delete', key: string) => Promise<void>;
}> = ({ keys, onKeyAction }) => {
  const [search, setSearch] = useState('');
  const [actingKeys, setActingKeys] = useState<Set<string>>(() => new Set());
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const debouncedSearch = useDebouncedValue(search, 200);
  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return keys;
    return keys.filter((k) => k.key.toLowerCase().includes(q) || k.creatorUsername.toLowerCase().includes(q) || k.productName.toLowerCase().includes(q));
  }, [keys, debouncedSearch]);

  const runAction = async (action: 'pause' | 'reset_hwid' | 'ban' | 'unban' | 'delete', key: string) => {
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

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <HistoryIcon size={18} />
          <span>Issued Licenses</span>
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
                  <button type="button" className="btn-ghost" disabled={actingKeys.has(k.key)} onClick={() => void runAction('reset_hwid', k.key)}>Reset HWID</button>
                )}
                <button type="button" className="btn-ghost" disabled={actingKeys.has(k.key)} onClick={() => void runAction('pause', k.key)}>
                  {k.status === 'PAUSED' ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  className={k.status === 'BANNED' ? 'btn-ghost' : 'btn-danger-outline'}
                  disabled={actingKeys.has(k.key)}
                  onClick={() => void runAction(k.status === 'BANNED' ? 'unban' : 'ban', k.key)}
                >
                  {k.status === 'BANNED' ? 'Unban' : 'Ban'}
                </button>
                <button type="button" className="btn-danger-outline" disabled={actingKeys.has(k.key)} onClick={() => void runAction('delete', k.key)}>Delete</button>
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
  razorpay?: RazorpayConfigPublic;
  isRootOwner: boolean;
  onSaveSystem: (next: Partial<SystemConfig>) => Promise<void>;
  onSaveSupplier: (next: { apiUrl?: string; apiToken?: string; defaultMarkupPercent?: number }) => Promise<void>;
  onSaveRazorpay: (next: {
    enabled?: boolean;
    keyId?: string;
    keySecret?: string;
    webhookSecret?: string;
  }) => Promise<void>;
}> = ({ system, supplier, razorpay, isRootOwner, onSaveSystem, onSaveSupplier, onSaveRazorpay }) => {
  const [form, setForm] = useState(system);
  const [supUrl, setSupUrl] = useState(supplier?.apiUrl || 'https://sellerdashboard.store/api/v1');
  const [supToken, setSupToken] = useState('');
  const [supMarkup, setSupMarkup] = useState(String(supplier?.defaultMarkupPercent ?? 0));

  const [rzpEnabled, setRzpEnabled] = useState(razorpay?.enabled ?? false);
  const [rzpKeyId, setRzpKeyId] = useState(razorpay?.keyId || '');
  const [rzpKeySecret, setRzpKeySecret] = useState('');
  const [rzpWebhookSecret, setRzpWebhookSecret] = useState('');
  const [savingSection, setSavingSection] = useState<'system' | 'supplier' | 'razorpay' | ''>('');
  const saveLockRef = useRef(false);

  const webhookEndpoint =
    typeof window !== 'undefined' && !window.location.hostname.includes('-montage-crp.vercel.app')
      ? `${window.location.origin}/api/payments/razorpay-webhook`
      : 'https://montage-corporation.vercel.app/api/payments/razorpay-webhook';

  useEffect(() => {
    setForm(system);
  }, [system]);

  useEffect(() => {
    if (!supplier) return;
    if (supplier.apiUrl) setSupUrl(supplier.apiUrl);
    setSupMarkup(String(supplier.defaultMarkupPercent ?? 0));
  }, [supplier]);

  useEffect(() => {
    if (!razorpay) return;
    setRzpEnabled(razorpay.enabled);
    if (razorpay.keyId) setRzpKeyId(razorpay.keyId);
  }, [razorpay]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSavingSection('system');
    try {
      await onSaveSystem(form);
    } finally {
      saveLockRef.current = false;
      setSavingSection('');
    }
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSavingSection('supplier');
    try {
      await onSaveSupplier({
        apiUrl: supUrl,
        ...(supToken.trim() ? { apiToken: supToken.trim() } : {}),
        defaultMarkupPercent: Math.max(0, Math.min(500, Number(supMarkup) || 0))
      });
      setSupToken('');
    } finally {
      saveLockRef.current = false;
      setSavingSection('');
    }
  };

  const handleSaveRazorpay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current) return;
    saveLockRef.current = true;
    setSavingSection('razorpay');
    try {
      await onSaveRazorpay({
        enabled: rzpEnabled,
        keyId: rzpKeyId.trim(),
        ...(rzpKeySecret.trim() ? { keySecret: rzpKeySecret.trim() } : {}),
        ...(rzpWebhookSecret.trim() ? { webhookSecret: rzpWebhookSecret.trim() } : {})
      });
      setRzpKeySecret('');
      setRzpWebhookSecret('');
    } finally {
      saveLockRef.current = false;
      setSavingSection('');
    }
  };

  return (
    <div className="narrow-shell">
      <div className="page-split-head">
        <h1 className="page-split-title">
          <CodeIcon size={18} />
          <span>Integrations &amp; Rates</span>
        </h1>
      </div>

      {!isRootOwner && (
        <div className="cyber-frame" style={{ marginBottom: 14, fontSize: 12, color: 'var(--ink-muted)' }}>
          Global gateway rates &amp; supplier credentials are Owner-restricted. Read-only view.
        </div>
      )}

      <form className="cyber-frame" style={{ marginBottom: 16 }} onSubmit={handleSave}>
        <strong style={{ fontSize: 13, display: 'block', marginBottom: 12 }}>Portal Conversion &amp; Access Controls</strong>
        <div className="field-group">
          <label className="field-label">USD / USDT to INR Rate (₹)</label>
          <input
            type="number"
            className="text-input tabular"
            disabled={!isRootOwner}
            value={form.usdtToInrRate}
            onChange={(e) => setForm((p) => ({ ...p, usdtToInrRate: Number(e.target.value) || 90 }))}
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
        {isRootOwner && (
          <button type="submit" className="btn-primary" disabled={Boolean(savingSection)}>
            {savingSection === 'system' ? 'Saving...' : 'Save Portal Settings'}
          </button>
        )}
      </form>

      {isRootOwner && (
        <>
          <form className="cyber-frame" style={{ marginBottom: 16 }} onSubmit={handleSaveSupplier}>
            <div className="page-split-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 13 }}>Upstream Supplier API Credentials</strong>
              <span className={`status-pill ${supplier?.hasToken ? 'active' : 'suspended'}`}>
                {supplier?.hasToken ? supplier.maskedToken || 'Configured' : 'Missing Token'}
              </span>
            </div>
            <div className="field-group">
              <label className="field-label">Supplier API Base URL</label>
              <input
                type="url"
                className="text-input mono-code"
                value={supUrl}
                onChange={(e) => setSupUrl(e.target.value)}
                required
              />
            </div>
            <div className="field-group">
              <label className="field-label">Rotate Supplier API Token (AES-256)</label>
              <input
                type="password"
                className="text-input mono-code"
                placeholder={supplier?.hasToken ? `Configured (${supplier.maskedToken}) — enter to rotate` : 'Enter VSD_... API token'}
                value={supToken}
                onChange={(e) => setSupToken(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label">Default Catalog Markup (%)</label>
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
            <button type="submit" className="btn-emerald" disabled={Boolean(savingSection)}>
              {savingSection === 'supplier' ? 'Saving...' : 'Save Supplier Config'}
            </button>
          </form>

          <form className="cyber-frame" onSubmit={handleSaveRazorpay}>
            <div className="page-split-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontSize: 13 }}>Razorpay Standard Checkout Gateway</strong>
              <span className={`status-pill ${rzpEnabled && razorpay?.hasKeySecret ? 'active' : 'suspended'}`}>
                {rzpEnabled && razorpay?.hasKeySecret ? 'Enabled' : 'Standby'}
              </span>
            </div>
            <div className="summary-box" style={{ marginBottom: 12 }}>
              <div className="summary-row">
                <span className="label">Razorpay Webhook URL</span>
                <span className="val mono-code" style={{ fontSize: 11 }}>{webhookEndpoint}</span>
              </div>
            </div>
            <div className="field-group">
              <label className="field-label">Razorpay Key ID</label>
              <input
                type="text"
                className="text-input mono-code"
                placeholder="rzp_test_... or rzp_live_..."
                value={rzpKeyId}
                onChange={(e) => setRzpKeyId(e.target.value)}
              />
            </div>
            <div className="grid-2">
              <div className="field-group">
                <label className="field-label">Key Secret (AES-256 encrypted)</label>
                <input
                  type="password"
                  className="text-input mono-code"
                  placeholder={razorpay?.hasKeySecret ? `Configured (${razorpay.maskedKeySecret}) — enter to rotate` : 'Enter Razorpay Key Secret'}
                  value={rzpKeySecret}
                  onChange={(e) => setRzpKeySecret(e.target.value)}
                />
              </div>
              <div className="field-group">
                <label className="field-label">Webhook Secret (HMAC-SHA256)</label>
                <input
                  type="password"
                  className="text-input mono-code"
                  placeholder={razorpay?.hasWebhookSecret ? `Configured (${razorpay.maskedWebhookSecret})` : 'Optional Razorpay Webhook Secret'}
                  value={rzpWebhookSecret}
                  onChange={(e) => setRzpWebhookSecret(e.target.value)}
                />
              </div>
            </div>
            <div className="perm-grid" style={{ marginBottom: 14 }}>
              <label className={`perm-tile ${rzpEnabled ? 'is-checked' : ''}`}>
                <input type="checkbox" checked={rzpEnabled} onChange={(e) => setRzpEnabled(e.target.checked)} />
                <span>Enable Razorpay Checkout</span>
              </label>
            </div>
            <button type="submit" className="btn-primary" disabled={Boolean(savingSection)}>
              {savingSection === 'razorpay' ? 'Saving...' : 'Save Razorpay Config'}
            </button>
          </form>
        </>
      )}
    </div>
  );
};
