import React, { useMemo, useState } from 'react';
import type {
  AccountPermissions,
  AccountRecord,
  ActivityRecord,
  BuyerOrderRecord,
  DepositRecord,
  LicenseKeyRecord,
  NavPage,
  ProductItem,
  SystemConfig
} from '../types/portal.ts';
import { CreateAccountModal } from '../components/CreateAccountModal.tsx';
import { CloseIcon, CodeIcon, GridIcon, HistoryIcon, KeyIcon, PlusIcon, UsersIcon } from '../components/Icons.tsx';

export const AdminOverviewView: React.FC<{
  accounts: AccountRecord[];
  keys: LicenseKeyRecord[];
  deposits: DepositRecord[];
  activities: ActivityRecord[];
  onNavigate: (page: NavPage) => void;
}> = ({ accounts, keys, deposits, activities, onNavigate }) => {
  const pendingCount = deposits.filter((d) => d.status === 'PENDING').length;
  const activeKeys = keys.filter((k) => k.status === 'ACTIVE' || k.status === 'WAITING').length;
  const totalWalletUsd = accounts.reduce((acc, a) => acc + (a.role !== 'owner' ? Number(a.balanceUsd || 0) : 0), 0);

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <GridIcon size={18} />
          <span>ADMIN OVERVIEW</span>
        </h1>
        {pendingCount > 0 && (
          <button type="button" className="btn-ghost" onClick={() => onNavigate('admin-deposits')}>
            Pending Deposits ({pendingCount})
          </button>
        )}
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="k-label">Accounts</div>
          <div className="k-value tabular">{accounts.length}</div>
        </div>
        <div className="kpi-card">
          <div className="k-label">Seller Liquidity</div>
          <div className="k-value tabular" style={{ color: 'var(--accent-strong)' }}>${totalWalletUsd.toFixed(2)}</div>
        </div>
        <div className="kpi-card">
          <div className="k-label">Active Keys</div>
          <div className="k-value tabular">{activeKeys}</div>
        </div>
        <div className="kpi-card">
          <div className="k-label">Pending Deposits</div>
          <div className="k-value tabular" style={{ color: pendingCount > 0 ? 'var(--amber)' : undefined }}>{pendingCount}</div>
        </div>
      </div>

      <div className="quick-actions">
        <button type="button" className="btn-primary" onClick={() => onNavigate('admin-accounts')}>
          <UsersIcon size={15} /><span>Manage Accounts</span>
        </button>
        <button type="button" className="btn-emerald" style={{ height: 46 }} onClick={() => onNavigate('admin-deposits')}>
          <PlusIcon size={15} /><span>Deposit Queue ({pendingCount})</span>
        </button>
        <button type="button" className="btn-ghost" style={{ height: 46, justifyContent: 'center' }} onClick={() => onNavigate('admin-catalog')}>
          <KeyIcon size={15} /><span>Products &amp; Pricing</span>
        </button>
      </div>

      <div className="cyber-frame">
        <div className="page-split-head" style={{ marginBottom: 10 }}>
          <strong style={{ fontSize: 13 }}>System Activity</strong>
        </div>
        <div className="data-list">
          {activities.slice(0, 8).map((a) => (
            <div key={a.id} className="data-row">
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{a.title}</div>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 2 }}>{a.details} · @{a.actorUsername}</div>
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
  isRootOwner: boolean;
  onCreateAccount: (payload: {
    username: string;
    email: string;
    password: string;
    role: 'reseller' | 'admin';
    initialBalanceUsd: number;
    permissions: AccountPermissions;
  }) => Promise<boolean>;
  onAdjustBalance: (username: string, amountUsd: number, mode: 'add' | 'set') => Promise<boolean>;
  onUpdatePermissions: (username: string, permissions: AccountPermissions) => Promise<void>;
  onBanToggle: (username: string, action: 'BAN' | 'UNBAN') => Promise<void>;
}> = ({ accounts, isRootOwner, onCreateAccount, onAdjustBalance, onUpdatePermissions, onBanToggle }) => {
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [balanceTarget, setBalanceTarget] = useState<AccountRecord | null>(null);
  const [balanceAmount, setBalanceAmount] = useState('10');
  const [balanceMode, setBalanceMode] = useState<'add' | 'set'>('add');
  const [permTarget, setPermTarget] = useState<AccountRecord | null>(null);
  const [permDraft, setPermDraft] = useState<AccountPermissions | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter((a) => a.username.toLowerCase().includes(q) || a.email.toLowerCase().includes(q));
  }, [accounts, search]);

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
    await onUpdatePermissions(permTarget.username, permDraft);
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
        <button type="button" className="btn-emerald" style={{ width: 'auto', height: 36, padding: '0 14px' }} onClick={() => setCreateOpen(true)}>
          <PlusIcon size={14} /><span>Create Account</span>
        </button>
      </div>

      <div className="cyber-frame" style={{ marginBottom: 14 }}>
        <input
          type="text"
          className="text-input"
          placeholder="Search username or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="cyber-frame">
        <div className="data-list">
          {filtered.map((acc) => (
            <div key={acc.id} className="data-row">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <strong className="mono-code">@{acc.username}</strong>
                  <span className="status-pill waiting">{acc.role}</span>
                  <span className={`status-pill ${acc.status.toLowerCase()}`}>{acc.status}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                  {acc.email || '—'} · Uplink: {acc.uplink || 'system'}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="mono-code tabular" style={{ fontWeight: 700, color: 'var(--accent-strong)', marginRight: 4 }}>
                  ${Number(acc.balanceUsd || 0).toFixed(2)}
                </span>
                <button type="button" className="btn-ghost" onClick={() => setBalanceTarget(acc)}>Balance</button>
                {isRootOwner && acc.role !== 'owner' && (
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => {
                      setPermTarget(acc);
                      setPermDraft({ ...acc.permissions });
                    }}
                  >
                    Permissions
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
      </div>

      <CreateAccountModal
        open={createOpen}
        allowAdminRole={isRootOwner}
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
                <option value="set">Set Exact Balance ($ USD)</option>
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
            style={{ background: '#0b111b', border: '1px solid var(--accent-border)', padding: 18, maxWidth: 500 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handlePermSubmit}
          >
            <div className="drawer-head" style={{ marginBottom: 12 }}>
              <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 14 }}>PERMISSIONS · @{permTarget.username}</strong>
              <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={() => setPermTarget(null)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="perm-grid">
              {(Object.keys(permDraft) as (keyof AccountPermissions)[]).map((k) => (
                <label key={k} className={`perm-tile ${permDraft[k] ? 'is-checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={permDraft[k]}
                    onChange={() => setPermDraft((p) => (p ? { ...p, [k]: !p[k] } : p))}
                  />
                  <span>{k}</span>
                </label>
              ))}
            </div>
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
  onSaveProduct: (product: ProductItem) => Promise<void>;
}> = ({ products, onSaveProduct }) => {
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<ProductItem['platform']>('Android');
  const [version, setVersion] = useState('1.0.0');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [p1, setP1] = useState('2');
  const [p7, setP7] = useState('4');
  const [p31, setP31] = useState('10');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const d1 = Number(p1) || 2;
    const d7 = Number(p7) || 4;
    const d31 = Number(p31) || 10;

    await onSaveProduct({
      id: name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      name: name.trim(),
      platform,
      version: version.trim() || '1.0.0',
      downloadUrl: downloadUrl.trim(),
      status: 'ACTIVE',
      variants: [
        { id: '1d', slot: '1 Day', label: `1 Day — $${d1.toFixed(2)}`, days: 1, priceUsd: d1 },
        { id: '7d', slot: '7 Days', label: `7 Days — $${d7.toFixed(2)}`, days: 7, priceUsd: d7 },
        { id: '31d', slot: '31 Days', label: `31 Days — $${d31.toFixed(2)}`, days: 31, priceUsd: d31 }
      ]
    });
    setName('');
    setDownloadUrl('');
  };

  return (
    <div>
      <div className="page-split-head">
        <h1 className="page-split-title">
          <KeyIcon size={18} />
          <span>PRODUCTS &amp; PRICING</span>
        </h1>
      </div>

      <form className="cyber-frame" style={{ marginBottom: 16 }} onSubmit={handleAdd}>
        <strong style={{ fontSize: 13, display: 'block', marginBottom: 12 }}>Add / Update Product</strong>
        <div className="grid-2" style={{ marginBottom: 10 }}>
          <input className="text-input" placeholder="Product Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <select className="text-input" value={platform} onChange={(e) => setPlatform(e.target.value as ProductItem['platform'])}>
            <option value="Android">Android</option>
            <option value="iOS">iOS</option>
            <option value="Cross-Platform">Cross-Platform</option>
            <option value="Desktop">Desktop</option>
          </select>
        </div>
        <div className="grid-2" style={{ marginBottom: 10 }}>
          <input className="text-input" placeholder="Version (e.g. 2.5.0)" value={version} onChange={(e) => setVersion(e.target.value)} />
          <input className="text-input" placeholder="Download URL" value={downloadUrl} onChange={(e) => setDownloadUrl(e.target.value)} />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 12 }}>
          <input type="number" step="0.01" className="text-input tabular" placeholder="1 Day ($)" value={p1} onChange={(e) => setP1(e.target.value)} />
          <input type="number" step="0.01" className="text-input tabular" placeholder="7 Days ($)" value={p7} onChange={(e) => setP7(e.target.value)} />
          <input type="number" step="0.01" className="text-input tabular" placeholder="31 Days ($)" value={p31} onChange={(e) => setP31(e.target.value)} />
        </div>
        <button type="submit" className="btn-primary">Save Product</button>
      </form>

      <div className="cyber-frame">
        <div className="data-list">
          {products.map((p) => (
            <div key={p.id} className="data-row">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong>{p.name}</strong>
                  <span className={`status-pill ${p.status === 'ACTIVE' ? 'active' : 'paused'}`}>{p.status}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                  {p.platform} · v{p.version} · {p.variants.map((v) => v.label).join(' | ')}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() =>
                    onSaveProduct({
                      ...p,
                      status: p.status === 'ACTIVE' ? 'MAINTENANCE' : 'ACTIVE'
                    })
                  }
                >
                  {p.status === 'ACTIVE' ? 'Set Maintenance' : 'Activate'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong className="mono-code">{o.id}</strong>
                  <span className={`status-pill ${o.status.toLowerCase()}`}>{o.status}</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 3 }}>
                  {o.productName} · {o.planDuration} · ${o.amountUsd.toFixed(2)} (₹{o.amountInr.toFixed(0)}) · {o.buyerEmail}
                </div>
              </div>
              {o.status === 'PENDING' && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" className="btn-emerald" style={{ width: 'auto', height: 32, padding: '0 12px', fontSize: 11 }} onClick={() => onReviewOrder(o.id, 'COMPLETED')}>
                    Issue Key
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="mono-code" style={{ fontWeight: 700, color: '#8ee0ff' }}>{k.key}</span>
                  <span className={`status-pill ${k.status.toLowerCase()}`}>{k.status}</span>
                </div>
                <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 3 }}>
                  @{k.creatorUsername} · {k.productName} · {k.planDuration} · HWID: {k.deviceHwid || 'Unbound'}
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
  onSaveSystem: (next: Partial<SystemConfig>) => Promise<void>;
}> = ({ system, onSaveSystem }) => {
  const [form, setForm] = useState(system);
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSystem(form);
  };
  return (
    <div className="narrow-shell">
      <div className="page-split-head">
        <h1 className="page-split-title">
          <CodeIcon size={18} />
          <span>GATEWAY &amp; RATES</span>
        </h1>
      </div>
      <form className="cyber-frame" onSubmit={handleSave}>
        <div className="field-group">
          <label className="field-label">USDT TO INR RATE (₹)</label>
          <input type="number" className="text-input tabular" value={form.usdtToInrRate} onChange={(e) => setForm((p) => ({ ...p, usdtToInrRate: Number(e.target.value) || 90 }))} />
        </div>
        <div className="field-group">
          <label className="field-label">UPI ID</label>
          <input className="text-input mono-code" value={form.upiId} onChange={(e) => setForm((p) => ({ ...p, upiId: e.target.value }))} />
        </div>
        <div className="field-group">
          <label className="field-label">USDT TRC20 ADDRESS</label>
          <input className="text-input mono-code" value={form.trc20Address} onChange={(e) => setForm((p) => ({ ...p, trc20Address: e.target.value }))} />
        </div>
        <div className="perm-grid" style={{ marginBottom: 14 }}>
          <label className={`perm-tile ${form.allowBuyerSelfHwidReset ? 'is-checked' : ''}`}>
            <input type="checkbox" checked={form.allowBuyerSelfHwidReset} onChange={(e) => setForm((p) => ({ ...p, allowBuyerSelfHwidReset: e.target.checked }))} />
            <span>Buyer HWID Self-Reset</span>
          </label>
          <label className={`perm-tile ${form.maintenanceMode ? 'is-checked' : ''}`}>
            <input type="checkbox" checked={form.maintenanceMode} onChange={(e) => setForm((p) => ({ ...p, maintenanceMode: e.target.checked }))} />
            <span>Maintenance Mode</span>
          </label>
        </div>
        <button type="submit" className="btn-primary">Save Settings</button>
      </form>
    </div>
  );
};
