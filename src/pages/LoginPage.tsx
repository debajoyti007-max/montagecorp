import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { BoltIcon, LockIcon } from '../components/Icons.tsx';

interface LoginPageProps {
  needsOwnerSetup?: boolean;
  pendingSummary?: string;
  onLogin: (username: string, password: string) => Promise<void>;
  onRegisterBuyer: (payload: { username: string; email: string; password: string }) => Promise<void>;
  onSetupOwner?: (payload: { setupKey: string; username: string; email: string; password: string }) => Promise<boolean>;
  onBackToShowcase: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  needsOwnerSetup,
  pendingSummary,
  onLogin,
  onRegisterBuyer,
  onSetupOwner,
  onBackToShowcase
}) => {
  const [mode, setMode] = useState<'login' | 'register' | 'setup'>('login');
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
        { opacity: 1, y: 0, duration: 0.28, ease: 'power3.out' }
      );
    }, cardRef);
    return () => ctx.revert();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    try {
      if (mode === 'setup' && onSetupOwner) {
        const ok = await onSetupOwner({
          setupKey: setupKey.trim(),
          username: username.trim(),
          email: email.trim(),
          password
        });
        if (ok) {
          setMode('login');
          setSetupKey('');
          await onLogin(username.trim(), password);
        }
      } else if (mode === 'register') {
        await onRegisterBuyer({
          username: username.trim(),
          email: email.trim(),
          password
        });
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
        <div className="section-hero-title" style={{ marginBottom: 18 }}>
          <h1>
            <span className="brand-mark-dot" />
            <span>MONTAGE CORPORATION</span>
          </h1>
          <p>
            {mode === 'setup'
              ? 'INITIALIZE ROOT OWNER'
              : mode === 'register'
                ? 'CREATE BUYER ACCOUNT'
                : 'BUYER, RESELLER & ADMIN SIGN IN'}
          </p>
        </div>

        {pendingSummary && (
          <div className="cyber-frame glow-edge" style={{ marginBottom: 12, padding: '10px 14px' }}>
            <div style={{ fontSize: 11, color: 'var(--ink-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Sign in required to complete selection
            </div>
            <div className="mono-code" style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent-strong)', marginTop: 3 }}>
              {pendingSummary}
            </div>
          </div>
        )}

        <form className="cyber-frame glow-edge" onSubmit={handleSubmit}>
          {mode !== 'setup' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 14 }}>
              <button
                type="button"
                className="btn-ghost"
                style={{
                  justifyContent: 'center',
                  height: 36,
                  borderColor: mode === 'login' ? 'var(--accent-strong)' : undefined,
                  background: mode === 'login' ? 'var(--accent-soft)' : undefined
                }}
                onClick={() => setMode('login')}
              >
                Sign In
              </button>
              <button
                type="button"
                className="btn-ghost"
                style={{
                  justifyContent: 'center',
                  height: 36,
                  borderColor: mode === 'register' ? 'var(--accent-strong)' : undefined,
                  background: mode === 'register' ? 'var(--accent-soft)' : undefined
                }}
                onClick={() => setMode('register')}
              >
                Create Buyer Account
              </button>
            </div>
          )}

          {mode === 'setup' && (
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

          {(mode === 'register' || mode === 'setup') && (
            <div className="field-group">
              <label className="field-label">EMAIL</label>
              <input
                type="email"
                className="text-input"
                placeholder="you@example.com"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
          )}

          <div className="field-group" style={{ marginBottom: 18 }}>
            <label className="field-label">
              {mode === 'register' ? 'PASSWORD (MIN 6 CHARS)' : 'PASSWORD'}
            </label>
            <input
              type="password"
              className="text-input"
              placeholder="Password"
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={mode === 'register' ? 6 : 1}
              required
            />
          </div>

          <button type="submit" className={mode === 'register' ? 'btn-emerald' : 'btn-primary'} disabled={busy}>
            <LockIcon size={14} />
            <span>
              {busy
                ? 'Working...'
                : mode === 'setup'
                  ? 'Create Root Owner'
                  : mode === 'register'
                    ? 'Register & Continue'
                    : 'Sign In'}
            </span>
          </button>

          {needsOwnerSetup && (
            <button
              type="button"
              className="btn-ghost"
              style={{ width: '100%', height: 38, justifyContent: 'center', marginTop: 10 }}
              onClick={() => setMode((m) => (m === 'setup' ? 'login' : 'setup'))}
            >
              <span>{mode === 'setup' ? 'Back to Sign In' : 'First-Time Root Owner Setup'}</span>
            </button>
          )}

          <div className="drawer-divider" style={{ margin: '16px 0' }} />

          <button
            type="button"
            className="btn-ghost"
            style={{ width: '100%', height: 42, justifyContent: 'center' }}
            onClick={onBackToShowcase}
          >
            <BoltIcon size={14} />
            <span>Back to Catalog Showcase</span>
          </button>
        </form>
      </div>
    </div>
  );
};
