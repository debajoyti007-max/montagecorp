import React, { useEffect, useRef, useState } from 'react';
import { useEscapeKey } from '../utils/motion.ts';
import { DEFAULT_SELLER_PERMISSIONS } from '../data/constants.ts';
import type { AccountPermissions, ProductItem } from '../types/portal.ts';
import { CloseIcon } from './Icons.tsx';

interface CreateAccountModalProps {
  open: boolean;
  allowAdminRole: boolean;
  allowBuyerRole?: boolean;
  allowDiscount?: boolean;
  maxDiscountPercent?: number;
  actorPermissions?: AccountPermissions;
  products?: ProductItem[];
  onCreate: (payload: {
    username: string;
    email: string;
    password: string;
    role: 'reseller' | 'admin' | 'buyer';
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
  'deposits',
  'deviceReset'
]);

const PERMISSION_LABELS: { key: keyof AccountPermissions; label: string; buyerLabel?: string }[] = [
  { key: 'generateKeys', label: 'Generate Keys', buyerLabel: 'Buy with Wallet Credits' },
  { key: 'keyHistory', label: 'Key History', buyerLabel: 'Orders & Keys History' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'telegramBot', label: 'Telegram Bot' },
  { key: 'addBalance', label: 'Add Balance', buyerLabel: 'Add Wallet Credits' },
  { key: 'deposits', label: 'Deposits', buyerLabel: 'View Deposit Ledger' },
  { key: 'subResellers', label: 'Sub-Sellers' },
  { key: 'deviceReset', label: 'Device Reset', buyerLabel: 'HWID Self-Reset' },
  { key: 'resetKeys', label: 'Reset Keys' },
  { key: 'apiAccess', label: 'API Access' }
];

function initialPermsForActor(actorPermissions?: AccountPermissions): AccountPermissions {
  if (!actorPermissions) return { ...DEFAULT_SELLER_PERMISSIONS };
  return {
    generateKeys: DEFAULT_SELLER_PERMISSIONS.generateKeys && actorPermissions.generateKeys,
    keyHistory: DEFAULT_SELLER_PERMISSIONS.keyHistory && actorPermissions.keyHistory,
    transactions: DEFAULT_SELLER_PERMISSIONS.transactions && actorPermissions.transactions,
    telegramBot: DEFAULT_SELLER_PERMISSIONS.telegramBot && actorPermissions.telegramBot,
    addBalance: DEFAULT_SELLER_PERMISSIONS.addBalance && actorPermissions.addBalance,
    deposits: DEFAULT_SELLER_PERMISSIONS.deposits && actorPermissions.deposits,
    subResellers: DEFAULT_SELLER_PERMISSIONS.subResellers && actorPermissions.subResellers,
    deviceReset: DEFAULT_SELLER_PERMISSIONS.deviceReset && actorPermissions.deviceReset,
    resetKeys: DEFAULT_SELLER_PERMISSIONS.resetKeys && actorPermissions.resetKeys,
    apiAccess: DEFAULT_SELLER_PERMISSIONS.apiAccess && actorPermissions.apiAccess
  };
}

export const CreateAccountModal: React.FC<CreateAccountModalProps> = ({
  open,
  allowAdminRole,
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
  const [role, setRole] = useState<'reseller' | 'admin' | 'buyer'>('reseller');
  const [balance, setBalance] = useState('0');
  const [discountPercent, setDiscountPercent] = useState('0');
  const [allowedProducts, setAllowedProducts] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<AccountPermissions>(() => initialPermsForActor(actorPermissions));
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLFormElement | null>(null);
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

  const toggleProduct = (id: string) => {
    setAllowedProducts((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setBusy(false);
    }
  };

  const visiblePermissions = (
    actorPermissions ? PERMISSION_LABELS.filter((item) => actorPermissions[item.key]) : PERMISSION_LABELS
  ).filter((item) => role !== 'buyer' || BUYER_PERM_KEYS.has(item.key));

  return (
    <div className="sheet-backdrop" onClick={onClose} role="presentation">
      <form
        ref={cardRef}
        className="sheet-card"
        style={{
          maxWidth: 560,
          background: '#0b111b',
          border: '1px solid rgba(16, 185, 129, 0.35)',
          padding: 20,
          overflowY: 'auto'
        }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="drawer-head" style={{ marginBottom: 14 }}>
          <strong style={{ fontSize: 15, color: '#34d399', fontFamily: 'var(--font-mono)' }}>
            Create Account
          </strong>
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
            disabled={!allowAdminRole && !allowBuyerRole}
            onChange={(e) => {
              const nextRole = e.target.value as 'reseller' | 'admin' | 'buyer';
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
                  deviceReset: true,
                  resetKeys: false,
                  apiAccess: false
                });
              } else {
                setPermissions(initialPermsForActor(actorPermissions));
              }
            }}
          >
            <option value="reseller">Seller / Reseller (Bonus &amp; Bulk Keys)</option>
            {allowBuyerRole && <option value="buyer">Buyer (1:1 Wallet Credits &amp; Store)</option>}
            {allowAdminRole && <option value="admin">Admin</option>}
          </select>
        </div>

        <div className={allowDiscount ? 'grid-2' : ''} style={{ marginBottom: 14 }}>
          <input
            type="number"
            min="0"
            step="0.01"
            className="text-input tabular"
            placeholder="Opening Balance ($ USD)"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
          />
          {allowDiscount && (
            <input
              type="number"
              min="0"
              max={maxDiscountPercent}
              step="0.5"
              className="text-input tabular"
              placeholder={`Reseller Discount % (0-${maxDiscountPercent})`}
              value={discountPercent}
              onChange={(e) => setDiscountPercent(e.target.value)}
            />
          )}
        </div>

        <div className="field-label" style={{ color: 'var(--ink-muted)', marginBottom: 8 }}>
          <span>ACCOUNT PERMISSIONS</span>
        </div>

        <div className="perm-grid" style={{ marginBottom: products.length > 0 && allowDiscount ? 14 : 0 }}>
          {visiblePermissions.map((item) => {
            const checked = permissions[item.key];
            const labelText = role === 'buyer' && item.buyerLabel ? item.buyerLabel : item.label;
            return (
              <label key={item.key} className={`perm-tile ${checked ? 'is-checked' : ''}`}>
                <input type="checkbox" checked={checked} onChange={() => togglePerm(item.key)} />
                <span>{labelText}</span>
              </label>
            );
          })}
        </div>

        {allowDiscount && products.length > 0 && (
          <>
            <div className="field-label" style={{ color: 'var(--ink-muted)', marginBottom: 6 }}>
              <span>ALLOWED PRODUCTS ({allowedProducts.length === 0 ? 'All Active' : `${allowedProducts.length} selected`})</span>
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
            {busy ? 'Creating...' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
};
