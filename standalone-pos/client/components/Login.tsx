import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ScanLine, Camera, Delete, LogIn, ShieldCheck, UserRound, KeyRound } from 'lucide-react';
import { useAuth } from '../store/auth';
import { apiGet } from '../lib/api';
import { CameraScanner } from './CameraScanner';

type Tab = 'pin' | 'password';

export function Login() {
  const navigate = useNavigate();
  const { loginPin, loginPassword, loginCard, loading, error } = useAuth();
  const [tab, setTab] = useState<Tab>('pin');
  const [pin, setPin] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [showCamera, setShowCamera] = useState(false);
  const [bootstrap, setBootstrap] = useState<any>(null);
  const scanning = useRef<{ buffer: string; last: number }>({ buffer: '', last: 0 });
  const pinRef = useRef('');

  useEffect(() => {
    pinRef.current = pin;
  }, [pin]);

  useEffect(() => {
    apiGet('/api/auth/bootstrap')
      .then(setBootstrap)
      .catch(() => {});
  }, []);

  // Physical keyboard PIN entry (auto-submits at 4 digits) alongside the
  // global staff-card scan capture. Scanner bursts (keys <50ms apart once a
  // buffer is building) are left to the card path so a card scan on the PIN
  // tab still signs in by card instead of mistyping a PIN.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const now = Date.now();
      const gap = now - scanning.current.last;
      // A hardware scanner delivers every character quickly (typically
      // <50ms apart, some readers up to ~150ms); slower typing resets the
      // buffer, so only a genuine scan can present a card.
      if (gap > 150) scanning.current.buffer = '';
      scanning.current.last = now;

      if (tab === 'pin' && event.key === 'Backspace') {
        const next = pinRef.current.slice(0, -1);
        pinRef.current = next;
        setPin(next);
        return;
      }
      if (tab === 'pin' && /^\d$/.test(event.key)) {
        const isScannerBurst = gap < 50 && scanning.current.buffer.length >= 3;
        if (!isScannerBurst) {
          const next = (pinRef.current + event.key).slice(0, 8);
          pinRef.current = next;
          setPin(next);
          if (next.length === 4) {
            // Wait briefly: a scanner still sending the rest of a card code
            // within this window cancels the PIN auto-submit (the PIN value
            // will have moved on), so slow readers don't mistype a PIN.
            setTimeout(() => {
              if (pinRef.current === next && scanning.current.buffer.length < 6) {
                submitPin(next);
              }
            }, 180);
          }
        }
      }

      if (event.key === 'Enter') {
        const value = scanning.current.buffer.trim();
        scanning.current.buffer = '';
        // A genuine scanner burst. Staff cards are short numeric codes now;
        // older long-format cards still verify server-side.
        if (value.length >= 6) {
          signInWithCard(value);
        }
        return;
      }
      if (event.key.length === 1) {
        scanning.current.buffer += event.key;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function signInWithCard(token: string) {
    setLocalError(null);
    try {
      await loginCard(token.trim());
      navigate('/pos', { replace: true });
    } catch (err: any) {
      setLocalError(err?.message || 'This staff card could not be used.');
    }
  }

  async function submitPin(value = pin) {
    if (value.length < 4) {
      setLocalError('Enter your 4 to 6 digit PIN.');
      return;
    }
    setLocalError(null);
    try {
      await loginPin(value);
      navigate('/pos', { replace: true });
    } catch (err: any) {
      setLocalError(err?.message || 'Incorrect PIN.');
      setPin('');
    }
  }

  async function submitPassword(event: React.FormEvent) {
    event.preventDefault();
    setLocalError(null);
    try {
      await loginPassword(identifier.trim(), password);
      navigate('/pos', { replace: true });
    } catch (err: any) {
      setLocalError(err?.message || 'Could not sign in.');
    }
  }

  function pressKey(key: string) {
    if (key === 'clear') {
      setPin('');
      return;
    }
    if (key === 'back') {
      setPin((current) => current.slice(0, -1));
      return;
    }
    if (!/^\d$/.test(key)) return;
    setPin((current) => {
      const next = (current + key).slice(0, 8);
      if (next.length === 4) {
        setTimeout(() => submitPin(next), 40);
      }
      return next;
    });
  }

  const message = localError || error;

  return (
    <div className="login-page">
      <div className="login-hero">
        <div>
          <div className="login-brand">
            <img className="logo-img-lg" src="/logo.png" alt="WhizPoint" />
            <span>WhizPoint POS</span>
          </div>
        </div>
        <div>
          <h1>Fast checkout for your supermarket.</h1>
          <p>
            Scan, weigh and sell from one calm screen. Stock receiving, manager approvals and
            M-Pesa payments are all built in, and everything syncs to your backoffice.
          </p>
          <div className="login-features" style={{ marginTop: 24 }}>
            <div className="login-feature">
              <span className="dot" />
              Barcode-first checkout with quantity multipliers
            </div>
            <div className="login-feature">
              <span className="dot" />
              Weighed goods in kg, g and litres
            </div>
            <div className="login-feature">
              <span className="dot" />
              Staff ID card sign-in with manager overrides
            </div>
            <div className="login-feature">
              <span className="dot" />
              Offline-first local database, backoffice sync
            </div>
          </div>
        </div>
        <div className="small" style={{ color: '#7d97ba', zIndex: 1 }}>
          {bootstrap?.businessName || 'WhizPoint Supermarket'} · Single outlet terminal
        </div>
      </div>

      <div className="login-panel">
        <div className="login-box">
          <h2>Sign in</h2>
          <p className="muted" style={{ margin: 0 }}>
            Use your PIN, your staff ID card, or your account password.
          </p>

          <div className="login-tabs">
            <button className={tab === 'pin' ? 'active' : ''} onClick={() => setTab('pin')}>
              PIN
            </button>
            <button
              className={tab === 'password' ? 'active' : ''}
              onClick={() => setTab('password')}
            >
              Username & password
            </button>
          </div>

          {message ? <div className="login-error">{message}</div> : null}

          {tab === 'pin' ? (
            <div>
              <div className="pin-display">
                {Array.from({ length: Math.max(4, pin.length) }).map((_, index) => (
                  <span key={index} className={`pin-dot ${index < pin.length ? 'filled' : ''}`} />
                ))}
              </div>
              <div className="pin-pad">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((key) => (
                  <button key={key} className="pin-key" onClick={() => pressKey(key)}>
                    {key}
                  </button>
                ))}
                <button className="pin-key" onClick={() => pressKey('clear')} title="Clear">
                  <Delete size={20} style={{ margin: 'auto' }} />
                </button>
                <button className="pin-key" onClick={() => pressKey('0')}>
                  0
                </button>
                <button className="pin-key" onClick={() => pressKey('back')} title="Backspace">
                  ⌫
                </button>
              </div>
              <button
                className="btn btn-primary btn-block btn-lg"
                style={{ marginTop: 12 }}
                disabled={loading || pin.length < 4}
                onClick={() => submitPin()}
              >
                <LogIn size={18} /> {loading ? 'Signing in…' : 'Sign in with PIN'}
              </button>
            </div>
          ) : (
            <form onSubmit={submitPassword} style={{ display: 'grid', gap: 12 }}>
              <div className="field">
                <label>Username or email</label>
                <input
                  className="input input-lg"
                  value={identifier}
                  onChange={(event) => setIdentifier(event.target.value)}
                  placeholder="Your username or email"
                  autoFocus
                />
              </div>
              <div className="field">
                <label>Password</label>
                <input
                  className="input input-lg"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                />
              </div>
              <button className="btn btn-primary btn-lg btn-block" disabled={loading}>
                <LogIn size={18} /> {loading ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          )}

          <div className="panel" style={{ marginTop: 18 }}>
            <div className="panel-head" style={{ padding: '11px 14px' }}>
              <ScanLine size={16} color="#2563eb" />
              <h3>Staff ID card</h3>
              <span className="muted small" style={{ marginLeft: 'auto' }}>
                Scan anywhere on this screen
              </span>
            </div>
            <div className="panel-body" style={{ padding: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
              <span className="muted small" style={{ flex: 1 }}>
                Hold your card to the scanner to sign in — no typing or pasting needed.
              </span>
              <button
                className="icon-btn"
                title="Scan card with camera"
                onClick={() => setShowCamera(true)}
                type="button"
              >
                <Camera size={17} />
              </button>
            </div>
          </div>

          <p className="muted small" style={{ textAlign: 'center', marginTop: 16 }}>
            First sign-in? Your administrator issues a temporary PIN — you will set your own PIN and
            password straight away.
          </p>
        </div>
      </div>

      {showCamera ? (
        <CameraScanner
          title="Scan staff ID card"
          onClose={() => setShowCamera(false)}
          onScan={(value) => {
            setShowCamera(false);
            signInWithCard(value);
          }}
        />
      ) : null}
    </div>
  );
}
