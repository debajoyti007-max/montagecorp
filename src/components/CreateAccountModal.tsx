import React, { useEffect, useRef, useState } from 'react';
import { gsap, prefersReducedMotion, useEscapeKey } from '../utils/motion.ts';
import { DEFAULT_SELLER_PERMISSIONS } from '../data/constants.ts';
import type { AccountPermissions } from '../types/portal.ts';
import { CloseIcon } from './Icons.tsx';

interface CreateAccountModalProps {
  open: boolean;
  allowAdminRole: boolean;
  onCreate: (payload: {
    username: string;
    email: string;
    password: string;
    role: 'reseller' | 'admin';
    initialBalanceUsd: number;
    permissions: AccountPermissions;
  }) => Promise<boolean>;
  onClose: () => void;
}

const PERMISSION_LABELS: { key: keyof AccountPermissions; label: string }[] = [
  { key: 'generateKeys', label: 'Generate Keys' },
  { key: 'keyHistory', label: 'Key History' },
  { key: 'transactions', label: 'Transactions' },
  { key: 'telegramBot', label: 'Telegram Bot' },
  { key: 'addBalance', label: 'Add Balance' },
  { key: 'deposits', label: 'Deposits' },
  { key: 'subResellers', label: 'Sub-Sellers' },
  { key: 'deviceReset', label: 'Device Reset' },
  { key: 'resetKeys', label: 'Reset Keys' },
  { key: 'apiAccess', label: 'API Access' }
];

export const CreateAccountModal: React.FC<CreateAccountModalProps> = ({
  open,
  allowAdminRole,
  onCreate,
  onClose
}) => {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'reseller' | 'admin'>('reseller');
  const [balance, setBalance] = useState('0');
  const [permissions, setPermissions] = useState<AccountPermissions>({ ...DEFAULT_SELLER_PERMISSIONS });
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLFormElement | null>(null);
  useEscapeKey(open, onClose);

  useEffect(() => {
    if (!open || !cardRef.current || prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        cardRef.current,
        { opacity: 0, y: 16, scale: 0.98 },
        { opacity: 1, y: 0, scale: 1, duration: 0.22, ease: 'power3.out' }
      );
    }, cardRef);
    return () => ctx.revert();
  }, [open]);

  if (!open) return null;

  const togglePerm = (key: keyof AccountPermissions) => {
    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const ok = await onCreate({
        username,
        email,
        password,
        role,
        initialBalanceUsd: Number(balance) || 0,
        permissions
      });
      if (ok) {
        setUsername('');
        setEmail('');
        setPassword('');
        setBalance('0');
        setPermissions({ ...DEFAULT_SELLER_PERMISSIONS });
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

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
            disabled={!allowAdminRole}
            onChange={(e) => setRole(e.target.value as 'reseller' | 'admin')}
          >
            <option value="reseller">Seller / Reseller</option>
            {allowAdminRole && <option value="admin">Admin</option>}
          </select>
        </div>

        <div style={{ marginBottom: 14 }}>
          <input
            type="number"
            min="0"
            step="0.01"
            className="text-input tabular"
            placeholder="Opening Balance ($ USD)"
            value={balance}
            onChange={(e) => setBalance(e.target.value)}
          />
        </div>

        <div className="field-label" style={{ color: 'var(--ink-muted)', marginBottom: 8 }}>
          <span>ACCOUNT PERMISSIONS</span>
        </div>

        <div className="perm-grid">
          {PERMISSION_LABELS.map((item) => {
            const checked = permissions[item.key];
            return (
              <label key={item.key} className={`perm-tile ${checked ? 'is-checked' : ''}`}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => togglePerm(item.key)}
                />
                <span>{item.label}</span>
              </label>
            );
          })}
        </div>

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
