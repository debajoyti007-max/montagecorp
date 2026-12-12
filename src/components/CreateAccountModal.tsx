import React, { useEffect, useRef, useState } from 'react';
import { useEscapeKey } from '../utils/motion.ts';
import { DEFAULT_SELLER_PERMISSIONS } from '../data/constants.ts';
import type { AccountPermissions, ProductItem } from '../types/portal.ts';
import { CloseIcon } from './Icons.tsx';

interface CreateAccountModalProps {
  open: boolean;
  allowBuyerRole?: boolean;
  allowDiscount?: boolean;
  maxDiscountPercent?: number;
  actorPermissions?: AccountPermissions;
  products?: ProductItem[];
  onCreate: (payload: {
    username: string;
    email: string;
    password: string;
    role: 'reseller' | 'buyer';
    initialBalanceUsd: number;
    permissions: AccountPermissions;
    discountPercent?: number;
    allowedProducts?: string[];
  }) => Promise<boolean>;
  onClose: () => void;
}

const BUYER_PERM_KEYS = new Set<keyof AccountPermissions>([
  'generateKeys',
  'keyHistory',
  'addBalance',
  'deposits'
]);

const PERMISSION_GUIDE: {
  key: keyof AccountPermissions;
  label: string;
  desc: string;
  buyerLabel?: string;
  buyerDesc?: string;
}[] = [
  {
    key: 'generateKeys',
    label: 'Generate License Keys',
    desc: 'Mint keys from the catalog using their wallet credits.',
    buyerLabel: 'Buy with Wallet Credits',
    buyerDesc: 'Purchase licenses directly on Storefront using wallet balance.'
  },
  {
    key: 'keyHistory',
    label: 'View My Keys',
    desc: 'Open and copy keys they have previously generated.',
    buyerLabel: 'View Orders & Keys',
    buyerDesc: 'Access purchased orders and copy delivered keys.'
  },
  {
    key: 'transactions',
    label: 'Activity & Spend Log',
    desc: 'View credit usage and mint transaction history.'
  },
  {
    key: 'addBalance',
    label: 'Wallet Screen Access',
    desc: 'Open their Wallet tab to see balance, limits, and INR rate.',
    buyerLabel: 'Open Wallet Tab',
    buyerDesc: 'View wallet credit balance and top-up status.'
  },
  {
    key: 'deposits',
    label: 'Credit History',
    desc: 'View deposit & owner credit allocation history.',
    buyerLabel: 'Credit History',
    buyerDesc: 'View past wallet credit allocation records.'
  },
  {
    key: 'subResellers',
    label: 'Team / Sub-Sellers',
    desc: 'Create sub-reseller accounts under them (max = their own discount %).'
  }
];

function initialPermsForActor(actorPermissions?: AccountPermissions): AccountPermissions {
  if (!actorPermissions) {
    return {
      ...DEFAULT_SELLER_PERMISSIONS,
      telegramBot: false,
      deviceReset: false,
      resetKeys: false,
      apiAccess: false
    };
  }
  return {
    generateKeys: DEFAULT_SELLER_PERMISSIONS.generateKeys && actorPermissions.generateKeys,
    keyHistory: DEFAULT_SELLER_PERMISSIONS.keyHistory && actorPermissions.keyHistory,
    transactions: DEFAULT_SELLER_PERMISSIONS.transactions && actorPermissions.transactions,
    telegramBot: false,
    addBalance: DEFAULT_SELLER_PERMISSIONS.addBalance && actorPermissions.addBalance,
    deposits: DEFAULT_SELLER_PERMISSIONS.deposits && actorPermissions.deposits,
    subResellers: false,
    deviceReset: false,
    resetKeys: false,
    apiAccess: false
  };
}

export const CreateAccountModal: React.FC<CreateAccountModalProps> = ({
  open,
  allowBuyerRole = false,
  allowDiscount = false,
  maxDiscountPercent = 90,
  actorPermissions,
  products = [],
  onCreate,
  onClose
}) => {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'reseller' | 'buyer'>('reseller');
  const [balance, setBalance] = useState('0');
  const [discountPercent, setDiscountPercent] = useState('0');
  const [allowedProducts, setAllowedProducts] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<AccountPermissions>(() => initialPermsForActor(actorPermissions));
  const [busy, setBusy] = useState(false);
  const submitLockRef = useRef(false);
  useEscapeKey(open, onClose);

  useEffect(() => {
    if (open) {
      setPermissions(initialPermsForActor(actorPermissions));
    }
  }, [open, actorPermissions]);

  if (!open) return null;

  const togglePerm = (key: keyof AccountPermissions) => {
    if (actorPermissions && !actorPermissions[key]) return;
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const applyPreset = (preset: 'standard' | 'master' | 'restricted') => {
    const canSub = !actorPermissions || actorPermissions.subResellers;
    if (preset === 'standard') {
      setPermissions({
        generateKeys: !actorPermissions || actorPermissions.generateKeys,
        keyHistory: !actorPermissions || actorPermissions.keyHistory,
        transactions: !actorPermissions || actorPermissions.transactions,
        addBalance: !actorPermissions || actorPermissions.addBalance,
        deposits: !actorPermissions || actorPermissions.deposits,
        subResellers: false,
        telegramBot: false,
        deviceReset: false,
        resetKeys: false,
        apiAccess: false
      });
    } else if (preset === 'master') {
      setPermissions({
        generateKeys: !actorPermissions || actorPermissions.generateKeys,
        keyHistory: !actorPermissions || actorPermissions.keyHistory,
        transactions: !actorPermissions || actorPermissions.transactions,
        addBalance: !actorPermissions || actorPermissions.addBalance,
        deposits: !actorPermissions || actorPermissions.deposits,
        subResellers: canSub,
        telegramBot: false,
        deviceReset: false,
        resetKeys: false,
        apiAccess: false
      });
    } else {
      setPermissions({
        generateKeys: false,
        keyHistory: !actorPermissions || actorPermissions.keyHistory,
        transactions: !actorPermissions || actorPermissions.transactions,
        addBalance: !actorPermissions || actorPermissions.addBalance,
        deposits: false,
        subResellers: false,
        telegramBot: false,
        deviceReset: false,
        resetKeys: false,
        apiAccess: false
      });
    }
  };

  const toggleProduct = (id: string) => {
    setAllowedProducts((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setBusy(true);
    try {
      const clampedDiscount = Math.min(maxDiscountPercent, Math.max(0, Number(discountPercent) || 0));
      const ok = await onCreate({
        username,
        email,
        password,
        role,
        initialBalanceUsd: Number(balance) || 0,
        permissions,
        ...(allowDiscount ? { discountPercent: clampedDiscount, allowedProducts } : {})
      });
      if (ok) {
        setUsername('');
        setEmail('');
        setPassword('');
        setBalance('0');
        setDiscountPercent('0');
        setAllowedProducts([]);
        setPermissions(initialPermsForActor(actorPermissions));
        onClose();
      }
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  };

  const visiblePermissions = (
    actorPermissions ? PERMISSION_GUIDE.filter((item) => actorPermissions[item.key]) : PERMISSION_GUIDE
  ).filter((item) => role !== 'buyer' || BUYER_PERM_KEYS.has(item.key));

  const parsedDisc = Math.min(maxDiscountPercent, Math.max(0, Number(discountPercent) || 0));
  const sampleNetUsd = Math.round(10 * ((100 - parsedDisc) / 100) * 100) / 100;

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <form
        className="sheet-card"
        style={{
          maxWidth: 600,
          background: 'var(--panel-solid)',
          border: '1px solid var(--hairline-strong)',
          padding: 20,
          overflowY: 'auto'
        }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="drawer-head" style={{ marginBottom: 14 }}>
          <div>
            <strong style={{ fontSize: 16, fontWeight: 600, color: 'var(--ink)' }}>
              Create Account
            </strong>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
              Choose Reseller or Buyer access, opening wallet balance, and allowed permissions
            </div>
          </div>
          <button type="button" className="btn-ghost" style={{ height: 28, padding: '0 8px' }} onClick={onClose}>
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="grid-2" style={{ marginBottom: 10 }}>
          <input
            type="text"
            className="text-input"
            placeholder="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
          <input
            type="email"
            className="text-input"
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>

        <div className="grid-2" style={{ marginBottom: 10 }}>
          <input
            type="password"
            className="text-input"
            placeholder="Password (min 4 chars)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={4}
          />
          <select
            className="text-input"
            value={role}
            disabled={!allowBuyerRole}
            onChange={(e) => {
              const nextRole = e.target.value as 'reseller' | 'buyer';
              setRole(nextRole);
              if (nextRole === 'buyer') {
                setPermissions({
                  generateKeys: true,
                  keyHistory: true,
                  transactions: false,
                  telegramBot: false,
                  addBalance: true,
                  deposits: true,
                  subResellers: false,
                  deviceReset: false,
                  resetKeys: false,
                  apiAccess: false
                });
              } else {
                setPermissions(initialPermsForActor(actorPermissions));
              }
            }}
          >
            <option value="reseller">Reseller — Mint Keys &amp; Manage Team</option>
            {allowBuyerRole && <option value="buyer">Buyer — Storefront Customer</option>}
          </select>
        </div>

        <div className={allowDiscount && role === 'reseller' ? 'grid-2' : ''} style={{ marginBottom: 10 }}>
          <div>
            <label className="field-label">Opening Wallet Balance ($ USD)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="text-input tabular"
              placeholder="0.00"
              value={balance}
              onChange={(e) => setBalance(e.target.value)}
            />
          </div>
          {allowDiscount && role === 'reseller' && (
            <div>
              <label className="field-label">Reseller Discount (0–{maxDiscountPercent}%)</label>
              <input
                type="number"
                min="0"
                max={maxDiscountPercent}
                step="0.5"
                className="text-input tabular"
                placeholder="0"
                value={discountPercent}
                onChange={(e) => setDiscountPercent(e.target.value)}
              />
            </div>
          )}
        </div>

        {allowDiscount && role === 'reseller' && (
          <div style={{ fontSize: 12, color: 'var(--accent-strong)', marginBottom: 12 }}>
            Pricing preview: At <strong>{parsedDisc}%</strong> discount, a $10.00 retail key costs this reseller{' '}
            <strong className="tabular">${sampleNetUsd.toFixed(2)}</strong> from their wallet.
          </div>
        )}

        <div className="page-split-head" style={{ marginBottom: 8 }}>
          <span className="field-label" style={{ marginBottom: 0 }}>
            {role === 'buyer' ? 'Customer Capabilities' : 'Reseller Access Controls'}
          </span>
          {role === 'reseller' && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button type="button" className="btn-ghost" style={{ height: 26, padding: '0 9px', fontSize: 11 }} onClick={() => applyPreset('standard')}>
                Standard Seller
              </button>
              {(!actorPermissions || actorPermissions.subResellers) && (
                <button type="button" className="btn-ghost" style={{ height: 26, padding: '0 9px', fontSize: 11 }} onClick={() => applyPreset('master')}>
                  Team Lead
                </button>
              )}
              <button type="button" className="btn-ghost" style={{ height: 26, padding: '0 9px', fontSize: 11 }} onClick={() => applyPreset('restricted')}>
                View Only
              </button>
            </div>
          )}
        </div>

        <div className="data-list" style={{ marginBottom: products.length > 0 && allowDiscount ? 14 : 0 }}>
          {visiblePermissions.map((item) => {
            const checked = permissions[item.key];
            const labelText = role === 'buyer' && item.buyerLabel ? item.buyerLabel : item.label;
            const descText = role === 'buyer' && item.buyerDesc ? item.buyerDesc : item.desc;
            return (
              <label
                key={item.key}
                className={`perm-tile ${checked ? 'is-checked' : ''}`}
                style={{ alignItems: 'flex-start', padding: '10px 12px', gap: 10 }}
              >
                <input type="checkbox" style={{ marginTop: 2 }} checked={checked} onChange={() => togglePerm(item.key)} />
                <span>
                  <strong style={{ display: 'block', fontSize: 13 }}>{labelText}</strong>
                  <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>{descText}</span>
                </span>
              </label>
            );
          })}
        </div>

        {allowDiscount && products.length > 0 && (
          <>
            <div className="field-label" style={{ color: 'var(--ink-muted)', marginBottom: 6 }}>
              <span>Allowed Products ({allowedProducts.length === 0 ? 'All Active Products' : `${allowedProducts.length} selected`})</span>
            </div>
            <div className="perm-grid">
              {products.map((p) => {
                const selected = allowedProducts.includes(p.id);
                return (
                  <label key={p.id} className={`perm-tile ${selected ? 'is-checked' : ''}`}>
                    <input type="checkbox" checked={selected} onChange={() => toggleProduct(p.id)} />
                    <span>{p.name}</span>
                  </label>
                );
              })}
            </div>
          </>
        )}

        <div className="modal-actions">
          <button type="button" className="btn-ghost" style={{ height: 38 }} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-emerald" style={{ width: 'auto', height: 38, padding: '0 18px' }} disabled={busy}>
            {busy ? 'Creating...' : 'Create Account'}
          </button>
        </div>
      </form>
    </div>
  );
};
