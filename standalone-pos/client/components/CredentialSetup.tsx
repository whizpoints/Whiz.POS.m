import { useState } from 'react';
import { KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../store/auth';

/**
 * Forced credential setup shown immediately after a flagged account signs in.
 * The account was created or reset by an administrator with mustChangePin=1,
 * so the old PIN/password must not survive. Both a fresh PIN and a fresh
 * password are required before the till can be used.
 */
export function CredentialSetup() {
  const { user, setupCredentials, logout } = useAuth();
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (!/^\d{4,6}$/.test(pin)) {
      setError('Choose a PIN of 4 to 6 digits.');
      return;
    }
    if (pin !== confirmPin) {
      setError('The PIN entries do not match.');
      return;
    }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError('Use a password of 8+ characters with at least one letter and one number.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The password entries do not match.');
      return;
    }
    setBusy(true);
    try {
      await setupCredentials(pin, password, confirmPassword);
    } catch (err: any) {
      setError(err?.message || 'Could not save your new credentials.');
      setBusy(false);
    }
  }

  return (
    <div className="setup-page">
      <div className="setup-card">
        <div className="setup-brand">
          <img className="logo-img-lg" src="/logo.png" alt="WhizPoint" />
          <span>WhizPoint POS</span>
        </div>

        <div className="setup-heading">
          <span className="setup-icon">
            <ShieldCheck size={22} />
          </span>
          <div>
            <h1>Secure your account</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              {user?.name ? `${user.name}, your` : 'Your'} account was issued with a temporary
              PIN. Set your own PIN and password to continue.
            </p>
          </div>
        </div>

        {error ? <div className="error-box">{error}</div> : null}

        <form onSubmit={submit} className="setup-form">
          <div className="setup-section">
            <div className="setup-section-title">
              <KeyRound size={15} /> New till PIN
            </div>
            <div className="setup-grid">
              <div className="field">
                <label>New PIN</label>
                <input
                  className="input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={6}
                  value={pin}
                  onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
                  placeholder="4 to 6 digits"
                  autoFocus
                />
              </div>
              <div className="field">
                <label>Confirm PIN</label>
                <input
                  className="input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(event) => setConfirmPin(event.target.value.replace(/\D/g, ''))}
                  placeholder="Repeat PIN"
                />
              </div>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              This is the PIN you will type at the till to sign in.
            </p>
          </div>

          <div className="setup-section">
            <div className="setup-section-title">
              <ShieldCheck size={15} /> Account password
            </div>
            <div className="field">
              <label>New password</label>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters, letters and numbers"
              />
            </div>
            <div className="field">
              <label>Confirm password</label>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Repeat password"
              />
            </div>
          </div>

          <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
            {busy ? 'Saving…' : 'Save and continue'}
          </button>
        </form>

        <button className="setup-signout" type="button" onClick={logout} disabled={busy}>
          <LogOut size={15} /> Sign out instead
        </button>
      </div>
    </div>
  );
}
