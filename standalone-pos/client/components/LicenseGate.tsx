import { useState } from 'react';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { apiPost } from '../lib/api';
import { toast } from './Toaster';

export type LicenseStatusView = {
  state: string;
  locked: boolean;
  plan: string | null;
  expiresAt: string | null;
  daysLeft: number | null;
  trialEndsAt: string | null;
  machineIdShort: string;
};

const HEADLINES: Record<string, { title: string; body: string }> = {
  expired: {
    title: 'Your WhizPoint POS license has expired',
    body: 'This till can no longer sell until a valid license is activated. Renew below with a voucher or license key from your receipt.',
  },
  invalid: {
    title: 'License key is not valid',
    body: 'The stored license failed its security check. Enter a valid license key or voucher code to continue.',
  },
  'machine-mismatch': {
    title: 'This license belongs to another machine',
    body: 'Licenses are bound to one till. If you replaced this PC, ask support to transfer the license, then activate again.',
  },
  revoked: {
    title: 'This license was revoked',
    body: 'This license is no longer active. Purchase or renew a license, then enter the new code below.',
  },
};

/**
 * Shown instead of the till whenever the license state is locked
 * (expired / invalid / machine-mismatch / revoked). Activation works with a
 * voucher code from checkout.whizpoint.app (online redemption, needs the
 * backoffice link) or a full license key (verifiable offline).
 */
function formatCodeInput(v: string): string {
  if (v.includes('.')) return v; // full license token paste — leave untouched
  const alnum = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 32);
  const groups: string[] = [];
  for (let i = 0; i < alnum.length; i += 4) groups.push(alnum.slice(i, i + 4));
  return groups.join('-');
}

export function LicenseGate({
  status,
  onActivated,
}: {
  status: LicenseStatusView;
  onActivated: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const copy = HEADLINES[status.state] || HEADLINES.expired;

  async function activate() {
    if (busy || !code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/license/activate', { code: code.trim() });
      toast('License activated. Welcome back!', 'success');
      onActivated();
    } catch (err: any) {
      setError(err?.message || 'Activation failed.');
    } finally {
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
            <ShieldAlert size={22} />
          </span>
          <div>
            <h1>{copy.title}</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              {copy.body}
            </p>
          </div>
        </div>

        {status.plan ? (
          <div className="alert warn">
            Current plan: <strong>{status.plan}</strong>
            {status.expiresAt ? <> · expired {new Date(status.expiresAt).toLocaleDateString('en-KE')}</> : null}
          </div>
        ) : null}

        {error ? <div className="error-box">{error}</div> : null}

        <form
          className="setup-form"
          onSubmit={(event) => {
            event.preventDefault();
            void activate();
          }}
        >
          <div className="setup-section">
            <div className="setup-section-title">
              <KeyRound size={15} /> License key or voucher code
            </div>
            <div className="field">
              <label>Code from your receipt / email</label>
              <input
                className="input mono"
                value={code}
                autoComplete="off"
                onChange={(event) => setCode(formatCodeInput(event.target.value))}
                placeholder="WZP-XXXX-XXXX-XXXX-XXXX"
                autoFocus
              />
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              Buy or renew at <strong>checkout.whizpoint.app</strong> — you&rsquo;ll receive a
              voucher code to enter here.
            </p>
          </div>

          <button className="btn btn-primary btn-lg btn-block" disabled={busy || !code.trim()}>
            {busy ? 'Activating…' : 'Activate license'}
          </button>
        </form>

        <p className="muted small" style={{ textAlign: 'center', margin: 0 }}>
          Machine ID: <span className="mono">{status.machineIdShort}</span> — quote this when asking
          for a license transfer.
        </p>
      </div>
    </div>
  );
}
