import React, { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { BoltIcon, LockIcon } from '../components/Icons.tsx';

interface LoginPageProps {
  onLogin: (username: string, password: string) => Promise<void>;
  onEnterBuyer: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLogin, onEnterBuyer }) => {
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
      await onLogin(username.trim(), password);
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
          <p>SELLER &amp; ADMIN ACCESS</p>
        </div>

        <form className="cyber-frame glow-edge" onSubmit={handleSubmit}>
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
            <span>{busy ? 'Signing in...' : 'Sign In'}</span>
          </button>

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
