import React, { useState } from 'react';
import type { AuthUser } from '../types/portal.ts';
import { ShieldIcon } from '../components/Icons.tsx';

interface ProfilePageProps {
  user: AuthUser;
  onUpdatePassword: (newPassword: string) => Promise<void>;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({ user, onUpdatePassword }) => {
  const [newPass, setNewPass] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPass.trim().length < 4) return;
    setBusy(true);
    try {
      await onUpdatePassword(newPass.trim());
      setNewPass('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="narrow-shell">
      <div className="page-split-head">
        <h1 className="page-split-title">
          <ShieldIcon size={18} />
          <span>PROFILE &amp; SECURITY</span>
        </h1>
        <span className="rate-pill" style={{ textTransform: 'uppercase' }}>{user.role}</span>
      </div>

      <form className="cyber-frame" onSubmit={handleSubmit}>
        <div className="field-group">
          <label className="field-label">USERNAME</label>
          <input className="text-input mono-code" value={user.username} disabled />
        </div>
        <div className="field-group">
          <label className="field-label">EMAIL</label>
          <input className="text-input" value={user.email || '—'} disabled />
        </div>
        <div className="field-group">
          <label className="field-label">NEW PASSWORD</label>
          <input
            type="password"
            className="text-input"
            placeholder="Minimum 4 characters"
            minLength={4}
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            required
          />
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? 'Updating...' : 'Update Password'}
        </button>
      </form>
    </div>
  );
};
