import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { BoltIcon, LockIcon } from '../components/Icons.tsx';

interface LoginPageProps {
  needsOwnerSetup?: boolean;
  onLogin: (username: string, password: string) => Promise<void>;
  onSetupOwner?: (payload: { setupKey: string; username: string; email: string; password: string }) => Promise<boolean>;
  onEnterBuyer: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ needsOwnerSetup, onLogin, onSetupOwner, onEnterBuyer }) => {
  const [setupMode, setSetupMode] = useState(false);
  const [setupKey, setSetupKey] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!cardRef.current) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        cardRef.current,
        { opacity: 0, y: 16 },
        { opacity: 1, y: 0, duration: 0.3, ease: 'power3.out' }
      );
    }, cardRef);
    return () => ctx.revert();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    try {
      if (setupMode && onSetupOwner) {
        const ok = await onSetupOwner({ setupKey: setupKey.trim(), username: username.trim(), email: email.trim(), password });
        if (ok) {
          setSetupMode(false);
          setSetupKey('');
          await onLogin(username.trim(), password);
        }
      } else {
        await onLogin(username.trim(), password);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <div className="narrow-shell" style={{ width: '100%' }} ref={cardRef}>
        <div className="section-hero-title" style={{ marginBottom: 20 }}>
          <h1>
            <span className="brand-mark-dot" />
            <span>MONTAGE CORPORATION</span>
          </h1>
          <p>{setupMode ? 'INITIALIZE ROOT OWNER' : 'SELLER & ADMIN ACCESS'}</p>
        </div>

        <form className="cyber-frame glow-edge" onSubmit={handleSubmit}>
          {setupMode && (
            <>
              <div className="field-group">
                <label className="field-label">SETUP KEY</label>
                <input
                  type="password"
                  className="text-input mono-code"
                  placeholder="Configured setup key"
                  value={setupKey}
                  onChange={(e) => setSetupKey(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label">OWNER EMAIL</label>
                <input
                  type="email"
                  className="text-input"
                  placeholder="admin@montagecorp.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </>
          )}

          <div className="field-group">
            <label className="field-label">USERNAME</label>
            <input
              type="text"
              className="text-input"
              placeholder="Username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>

          <div className="field-group" style={{ marginBottom: 18 }}>
            <label className="field-label">PASSWORD</label>
            <input
              type="password"
              className="text-input"
              placeholder="Password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          <button type="submit" className="btn-primary" disabled={busy}>
            <LockIcon size={14} />
            <span>{busy ? 'Working...' : setupMode ? 'Create Root Owner' : 'Sign In'}</span>
          </button>

          {needsOwnerSetup && (
            <button
              type="button"
              className="btn-ghost"
              style={{ width: '100%', height: 38, justifyContent: 'center', marginTop: 10 }}
              onClick={() => setSetupMode((m) => !m)}
            >
              <span>{setupMode ? 'Back to Sign In' : 'First-Time Root Owner Setup'}</span>
            </button>
          )}

          <div className="drawer-divider" style={{ margin: '16px 0' }} />

          <button type="button" className="btn-ghost" style={{ width: '100%', height: 42, justifyContent: 'center' }} onClick={onEnterBuyer}>
            <BoltIcon size={14} />
            <span>Buyer Portal — Store &amp; Key Verification</span>
          </button>
        </form>
      </div>
    </div>
  );
};
