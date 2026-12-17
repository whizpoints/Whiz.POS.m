import { useEffect, useState } from 'react';
import { Loader2, ScanLine, ShieldCheck, Smartphone } from 'lucide-react';
import { formatMoney } from '../../lib/format';
import { apiGet } from '../../lib/api';

export type MpesaProof = {
  name: string | null;
  phoneMasked: string;
  amount: number;
  receipt: string;
};

type Props = {
  phone: string;
  code: string;
  busy: boolean;
  status: string;
  stage: string;
  stkSent: boolean;
  currency: string;
  total: number;
  selected: MpesaProof[];
  cashTendered: string;
  onCashTenderedChange: (value: string) => void;
  onTogglePayment: (proof: MpesaProof) => void;
  onClearPayments: () => void;
  onPhoneChange: (value: string) => void;
  onCodeChange: (value: string) => void;
  onSendStk: () => void;
  onCompleteWithCode: () => void;
  onConfirmPayments: () => void;
};

/** Display grouping: 0712 345 678 or +254 712 345 678. Stored value stays digits/+254. */
function formatPhoneDisplay(raw: string) {
  const hasPlus = raw.trim().startsWith('+');
  const digits = raw.replace(/\D/g, '');
  if (hasPlus || digits.startsWith('254')) {
    const local = digits.startsWith('254') ? digits.slice(3) : digits;
    const groups = [local.slice(0, 3), local.slice(3, 6), local.slice(6, 9)].filter(Boolean);
    return `+254${groups.length ? ` ${groups.join(' ')}` : ''}`;
  }
  const groups = [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7, 10)].filter(Boolean);
  return groups.join(' ');
}

function isValidKePhone(raw: string) {
  const digits = raw.replace(/\D/g, '');
  return /^(0[17]\d{8}|254[17]\d{8})$/.test(digits);
}

export function MpesaPanel({
  phone,
  code,
  busy,
  status,
  stage,
  stkSent,
  currency,
  total,
  selected,
  cashTendered,
  onCashTenderedChange,
  onTogglePayment,
  onClearPayments,
  onPhoneChange,
  onCodeChange,
  onSendStk,
  onCompleteWithCode,
  onConfirmPayments,
}: Props) {
  const digitsLength = phone.replace(/\D/g, '').length;
  const phoneValid = isValidKePhone(phone);

  // Auto-detected incoming payments (STK confirmations + C2B sent straight
  // to the till/paybill). Polled while the M-Pesa tab is open.
  const [incoming, setIncoming] = useState<any[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const rows = await apiGet<any[]>('/api/mpesa/incoming?minutes=120');
        if (!cancelled) setIncoming(Array.isArray(rows) ? rows : []);
      } catch {}
    };
    void load();
    const timer = window.setInterval(load, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const selectedSum = Math.round(selected.reduce((sum, payment) => sum + payment.amount, 0) * 100) / 100;
  const remainder = Math.round((total - selectedSum) * 100) / 100;
  const cashNum = Number(cashTendered || 0) || 0;
  const cashChange = Math.max(0, Math.round((cashNum - remainder) * 100) / 100);
  const canConfirm =
    selected.length > 0 && (remainder <= 0.005 || cashNum + 0.005 >= remainder);
  return (
    <div className="pay-panel">
      <div className="pay-incoming">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="pay-incoming-title">
            <span className="scan-pulse" /> Incoming payments
          </span>
          <span className="muted small">Auto-detected · tap to apply</span>
        </div>
        {incoming.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            No new payments yet. Money sent directly to your till/paybill appears here automatically.
          </p>
        ) : (
          <div className="pay-incoming-list">
            {incoming.map((txn: any) => {
              const proof: MpesaProof = {
                name: txn.customerName || null,
                phoneMasked: txn.phoneMasked || '',
                amount: Number(txn.amount || 0),
                receipt: txn.transactionId,
              };
              const isSelected = selected.some((payment) => payment.receipt === txn.transactionId);
              const matchesTotal = Math.abs(proof.amount - total) < 0.005;
              const time = txn.timestamp
                ? new Date(txn.timestamp).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })
                : '';
              return (
                <button
                  key={txn.transactionId}
                  type="button"
                  className={`pay-incoming-row${isSelected ? ' selected' : ''}`}
                  onClick={() => onTogglePayment(proof)}
                >
                  <span className="pay-incoming-main">
                    <strong>{txn.customerName || 'M-Pesa customer'}</strong>
                    <span className="mono small muted">
                      {txn.phoneMasked} · #{txn.transactionId}
                      {time ? ` · ${time}` : ''}
                    </span>
                  </span>
                  {matchesTotal ? <span className="pill green">Matches total</span> : null}
                  <span className="pay-incoming-amount">{formatMoney(proof.amount, currency)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="field">
        <label>Customer phone number</label>
        <input
          className="input input-lg"
          inputMode="tel"
          autoComplete="tel"
          placeholder="07XX XXX XXX"
          value={formatPhoneDisplay(phone)}
          disabled={busy || stkSent}
          onChange={(event) => onPhoneChange(event.target.value.replace(/[^\d+]/g, ''))}
          onFocus={(event) => event.currentTarget.select()}
          autoFocus
          aria-label="M-Pesa phone number"
        />
        {digitsLength > 0 ? (
          <span className={`field-hint ${phoneValid ? 'hint-ok' : 'hint-warn'}`}>
            {phoneValid ? 'Valid Kenyan mobile number — press Enter to send.' : 'Enter a 10-digit number starting 07 or 01.'}
          </span>
        ) : null}
      </div>
      <div className="row pay-actions">
        <button
          type="button"
          className="btn btn-primary btn-lg pay-main-btn"
          onClick={onSendStk}
          disabled={busy || stkSent || !phoneValid}
        >
          {busy && !stkSent ? <Loader2 size={18} className="spin" /> : <Smartphone size={18} />}
          Send STK push
        </button>
        {status ? <span className="pill blue">{status}</span> : null}
      </div>
      {selected.length > 0 ? (
        <div className="alert ok pay-proof">
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <ShieldCheck size={18} />
            <strong>Payments applied</strong>
            <span className="muted small">confirm the payer(s) match your customer</span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ marginLeft: 'auto' }}
              disabled={busy}
              onClick={onClearPayments}
            >
              Clear
            </button>
          </div>
          <div style={{ display: 'grid', gap: 4, marginTop: 8 }}>
            {selected.map((payment) => (
              <div key={payment.receipt} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <span className="small">
                  <strong>{payment.name || 'M-Pesa customer'}</strong>{' '}
                  <span className="mono muted">{payment.phoneMasked}</span>{' '}
                  <span className="mono muted">#{payment.receipt}</span>
                </span>
                <span style={{ fontWeight: 800 }}>{formatMoney(payment.amount, currency)}</span>
              </div>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
            <span className="small muted">M-Pesa subtotal</span>
            <strong>{formatMoney(selectedSum, currency)}</strong>
          </div>

          {remainder > 0.005 ? (
            <div className="field" style={{ marginTop: 10 }}>
              <label>Cash for remaining {formatMoney(remainder, currency)}</label>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input input-lg mono pay-total-input"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={cashTendered}
                  disabled={busy}
                  onChange={(event) => onCashTenderedChange(event.target.value.replace(/[^\d.]/g, ''))}
                  aria-label="Cash tendered for the remaining balance"
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => onCashTenderedChange(remainder.toFixed(2))}
                >
                  Exact
                </button>
              </div>
              {cashNum > remainder ? (
                <span className="field-hint hint-ok">
                  Change to give: {formatMoney(cashChange, currency)}
                </span>
              ) : null}
            </div>
          ) : remainder < -0.005 ? (
            <p className="small" style={{ margin: '8px 0 0' }}>
              Customer overpaid by {formatMoney(Math.abs(remainder), currency)} — return it from
              the till.
            </p>
          ) : null}

          <button
            type="button"
            className="btn btn-success btn-lg btn-block"
            style={{ marginTop: 10 }}
            disabled={busy || !canConfirm}
            onClick={onConfirmPayments}
          >
            {remainder > 0.005 ? 'Complete sale (M-Pesa + cash)' : 'Confirm payment'}
          </button>
          <span className="muted small">
            Press <kbd>Enter</kbd> to confirm.
          </span>
        </div>
      ) : null}
      {stage ? <div className="alert pay-stage">{stage}</div> : null}
      <div className="field">
        <label>Or enter the M-Pesa confirmation code</label>
        <div className="row pay-code-row">
          <input
            className="input input-lg"
            placeholder="e.g. SFJ8XK2L9Q"
            value={code}
            disabled={busy}
            onChange={(event) => onCodeChange(event.target.value.toUpperCase())}
            aria-label="M-Pesa confirmation code"
          />
          <button
            type="button"
            className="btn btn-success btn-lg pay-main-btn"
            disabled={!code.trim() || busy}
            onClick={onCompleteWithCode}
          >
            Add payment
          </button>
        </div>
      </div>
      <p className="muted small pay-hint">
        <kbd>Enter</kbd> confirms · <kbd>1</kbd> Cash <kbd>2</kbd> M-Pesa <kbd>3</kbd> Card ·{' '}
        <kbd>←</kbd>
        <kbd>→</kbd> switch method
      </p>
    </div>
  );
}
