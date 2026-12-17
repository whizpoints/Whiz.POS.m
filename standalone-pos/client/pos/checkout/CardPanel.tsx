type Props = {
  reference: string;
  busy: boolean;
  onChange: (value: string) => void;
};

export function CardPanel({ reference, busy, onChange }: Props) {
  return (
    <div className="pay-panel">
      <div className="field">
        <label>Card / bank reference</label>
        <input
          className="input input-lg"
          placeholder="Terminal slip or transfer reference"
          value={reference}
          disabled={busy}
          onChange={(event) => onChange(event.target.value)}
          autoFocus
          aria-label="Card or bank reference"
        />
      </div>
      <p className="muted small pay-hint">
        Use this for card machines and bank transfers settled outside the POS. Press <kbd>Enter</kbd> to
        complete the sale.
      </p>
    </div>
  );
}
