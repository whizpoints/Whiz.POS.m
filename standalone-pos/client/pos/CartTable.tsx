import { Minus, Plus, Trash2, ShoppingBasket } from 'lucide-react';
import { formatMoney, formatQty } from '../lib/format';

export type CartLine = {
  key: string;
  productId: string;
  barcode?: string | null;
  name: string;
  unitLabel: string;
  allowDecimal: boolean;
  unitPrice: number;
  costPrice?: number;
  taxRate: number;
  quantity: number;
  stock: number;
};

export function CartTable({
  lines,
  selectedKey,
  currency,
  onSelect,
  onIncrease,
  onDecrease,
  onRemove,
}: {
  lines: CartLine[];
  selectedKey: string | null;
  currency: string;
  onSelect: (key: string) => void;
  onIncrease: (line: CartLine) => void;
  onDecrease: (line: CartLine) => void;
  onRemove: (line: CartLine) => void;
}) {
  if (lines.length === 0) {
    return (
      <div className="cart-empty">
        <ShoppingBasket size={54} className="big" />
        <div style={{ fontWeight: 700, color: '#c7d9f2' }}>Scan an item to start the sale</div>
        <div className="small">
          Point the barcode reader at any product, or use the Simulate Scan box below.
        </div>
        <div className="small" style={{ marginTop: 6 }}>
          Type a quantity and <strong>*</strong> before scanning to sell multiples, e.g.{' '}
          <strong>10*</strong>.
        </div>
      </div>
    );
  }

  let running = 0;
  return (
    <div className="cart-scroll">
      <table className="cart-table">
        <thead>
          <tr>
            <th style={{ width: '34%' }}>Item</th>
            <th>Unit</th>
            <th style={{ width: 168 }}>Qty</th>
            <th style={{ textAlign: 'right' }}>Unit price</th>
            <th style={{ textAlign: 'right' }}>Subtotal</th>
            <th style={{ textAlign: 'right' }}>Running total</th>
            <th style={{ width: 42 }} />
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            running += line.quantity * line.unitPrice;
            return (
              <tr
                key={line.key}
                className={selectedKey === line.key ? 'selected' : ''}
                onClick={() => onSelect(line.key)}
              >
                <td>
                  <div className="cart-item-name">{line.name}</div>
                  <div className="cart-item-meta">
                    {line.barcode || 'no barcode'} · stock {formatQty(line.stock)} {line.unitLabel}
                  </div>
                </td>
                <td>
                  <span className="pill">{line.unitLabel}</span>
                </td>
                <td>
                  <div className="cart-qty">
                    <button
                      className="qty-btn"
                      title="Reduce quantity (manager)"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDecrease(line);
                      }}
                    >
                      <Minus size={13} />
                    </button>
                    <span className="qty-value">{formatQty(line.quantity)}</span>
                    <button
                      className="qty-btn"
                      title="Add one"
                      onClick={(event) => {
                        event.stopPropagation();
                        onIncrease(line);
                      }}
                    >
                      <Plus size={13} />
                    </button>
                  </div>
                </td>
                <td style={{ textAlign: 'right' }}>{formatMoney(line.unitPrice, currency)}</td>
                <td style={{ textAlign: 'right', fontWeight: 700 }}>
                  {formatMoney(line.quantity * line.unitPrice, currency)}
                </td>
                <td style={{ textAlign: 'right', color: '#7dd3fc', fontWeight: 700 }}>
                  {formatMoney(running, currency)}
                </td>
                <td>
                  <button
                    className="icon-btn danger"
                    title="Remove line (manager)"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRemove(line);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
