import React, { useRef, useState } from 'react';
import type { AuthUser } from '../types/portal.ts';
import { ShieldIcon } from '../components/Icons.tsx';

interface ProfilePageProps {
  user: AuthUser;
  onUpdatePassword: (newPassword: string) => Promise<void>;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({ user, onUpdatePassword }) => {
  const [newPass, setNewPass] = useState('');
  const [busy, setBusy] = useState(false);
  const submitLockRef = useRef(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || newPass.trim().length < 4) return;
    submitLockRef.current = true;
    setBusy(true);
    try {
      await onUpdatePassword(newPass.trim());
      setNewPass('');
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="narrow-shell">
      <div className="page-split-head">
        <div>
          <h1 className="page-split-title">
            <ShieldIcon size={19} />
            <span>Account Security</span>
          </h1>
          <p className="page-subtitle">Review your profile and update your password</p>
        </div>
        <span className="rate-pill" style={{ textTransform: 'capitalize' }}>{user.role}</span>
      </div>

      <form className="cyber-frame" onSubmit={handleSubmit}>
        <div className="field-group">
          <label className="field-label">Username</label>
          <input className="text-input mono-code" value={user.username} disabled />
        </div>
        <div className="field-group">
          <label className="field-label">Email</label>
          <input className="text-input" value={user.email || '—'} disabled />
        </div>
        <div className="field-group">
          <label className="field-label">New Password</label>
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
