import { Banknote } from 'lucide-react';
import { formatMoney } from '../../lib/format';

type Props = {
  total: number;
  currency: string;
  tendered: string;
  change: number;
  busy: boolean;
  onTenderedChange: (value: string) => void;
  onQuickCash: (amount: number) => void;
};

const QUICK_ADDONS = [
  { label: 'Exact', add: 0 },
  { label: '+50', add: 50 },
  { label: '+100', add: 100 },
  { label: '+500', add: 500 },
  { label: '+1000', add: 1000 },
];

export function CashPanel({ total, currency, tendered, change, busy, onTenderedChange, onQuickCash }: Props) {
  return (
    <div className="pay-panel">
      <div className="field">
        <label>
          <Banknote size={14} style={{ verticalAlign: -2, marginRight: 4 }} />
          Cash tendered
        </label>
        <input
          className="input input-lg pay-total-input"
          inputMode="decimal"
          value={tendered}
          disabled={busy}
          onChange={(event) => onTenderedChange(event.target.value.replace(/[^\d.]/g, ''))}
          onFocus={(event) => event.currentTarget.select()}
          autoFocus
          aria-label="Cash tendered"
        />
      </div>

      <div className="quick-cash-row" role="group" aria-label="Quick tender amounts">
        {QUICK_ADDONS.map(({ label, add }) => {
          const amount = Math.round((total + add) * 100) / 100;
          return (
            <button
              key={label}
              type="button"
              className="quick-cash-btn"
              disabled={busy}
              title={`Tender ${formatMoney(amount, currency)}`}
              onClick={() => onQuickCash(amount)}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="pay-change-row">
        <span>Change due</span>
        <strong>{formatMoney(change, currency)}</strong>
      </div>
      <p className="muted small pay-hint">Press <kbd>Enter</kbd> to complete the sale.</p>
    </div>
  );
}
