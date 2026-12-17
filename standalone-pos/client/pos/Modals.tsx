import { useEffect, useState } from 'react';
import { CheckCircle2, Printer, Search, X } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import { formatMoney, formatQty, UNIT_OPTIONS, unitTypeFor } from '../lib/format';
import { printReceipt, receiptHtml, saveReceiptPdf } from '../lib/print';

export { CheckoutModal } from './checkout/CheckoutModal';

// ---------------------------------------------------------------------------
// Receipt
// ---------------------------------------------------------------------------
export function ReceiptModal({
  data,
  business,
  outlet,
  onClose,
  onNewSale,
}: {
  data: any;
  business: any;
  outlet: any;
  onClose: () => void;
  onNewSale?: () => void;
}) {
  const [printing, setPrinting] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);
  const receipt = data?.receipt;
  const items = data?.items || [];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'Enter') {
        event.preventDefault();
        (onNewSale || onClose)();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onNewSale]);

  if (!receipt) return null;

  async function handlePrint() {
    setPrinting(true);
    try {
      await printReceipt({ receipt, items, business, outlet }, { silent: false });
    } finally {
      setPrinting(false);
    }
  }

  async function handleSavePdf() {
    setSavingPdf(true);
    try {
      await saveReceiptPdf({ receipt, items, business, outlet });
    } finally {
      setSavingPdf(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide">
        <div className="modal-head">
          <div className="row" style={{ gap: 10 }}>
            <CheckCircle2 size={22} color="#34d399" />
            <h2>Sale completed</h2>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <div>
              <div className="muted small">Receipt number</div>
              <div style={{ fontWeight: 800, fontSize: 18 }}>{receipt.receiptNumber}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="muted small">Total</div>
              <div style={{ fontWeight: 900, fontSize: 24 }}>
                {formatMoney(receipt.totalAmount)}
              </div>
            </div>
          </div>
          <div className="table-wrap panel" style={{ maxHeight: 320, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th style={{ textAlign: 'right' }}>Unit price</th>
                  <th style={{ textAlign: 'right' }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item: any) => (
                  <tr key={item.id}>
                    <td>{item.productName}</td>
                    <td>
                      {formatQty(item.quantity)} {item.unitLabel}
                    </td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(item.unitPrice)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>
                      {formatMoney(item.totalPrice)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="receipt-preview">
            <div className="muted small" style={{ marginBottom: 8 }}>
              Thermal preview — prints exactly as shown (80&nbsp;mm / 58&nbsp;mm).
            </div>
            <iframe
              className="receipt-preview-frame"
              title="Receipt preview"
              sandbox=""
              srcDoc={receiptHtml({ receipt, items, business, outlet })}
            />
          </div>
          <div className="grid-3" style={{ marginTop: 12 }}>
            <div className="stat-card">
              <div className="label">Payment</div>
              <div style={{ fontWeight: 800 }}>{receipt.paymentMethod}</div>
            </div>
            <div className="stat-card">
              <div className="label">VAT included</div>
              <div style={{ fontWeight: 800 }}>{formatMoney(receipt.taxAmount)}</div>
            </div>
            <div className="stat-card">
              <div className="label">Cashier</div>
              <div style={{ fontWeight: 800 }}>{receipt.cashierName}</div>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          {onNewSale ? (
            <button className="btn" onClick={onNewSale}>
              New sale
            </button>
          ) : null}
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <button className="btn" onClick={handleSavePdf} disabled={savingPdf}>
            {savingPdf ? 'Saving…' : 'Save PDF'}
          </button>
          <button className="btn btn-primary" onClick={handlePrint} disabled={printing}>
            <Printer size={16} /> {printing ? 'Printing…' : 'Print receipt'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Receive stock
// ---------------------------------------------------------------------------
export function ReceiveModal({
  product,
  initialQuantity,
  defaultDestination,
  stores: storesProp,
  onDestinationChange,
  onClose,
  onSaved,
}: {
  product: any;
  initialQuantity?: string;
  defaultDestination?: string;
  stores?: any[];
  onDestinationChange?: (id: string) => void;
  onClose: () => void;
  onSaved: (result: any) => void;
}) {
  const [quantity, setQuantity] = useState(initialQuantity || '1');
  const [unitCost, setUnitCost] = useState(
    product?.costPrice !== null && product?.costPrice !== undefined ? String(product.costPrice) : '',
  );
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stores, setStores] = useState<any[]>(storesProp || []);
  const [destination, setDestination] = useState(defaultDestination || '__display__');

  useEffect(() => {
    if (storesProp && storesProp.length) { setStores(storesProp); return; }
    apiGet<any[]>('/api/stock/stores')
      .then((rows) => setStores(Array.isArray(rows) ? rows : []))
      .catch(() => setStores([{ id: '__display__', name: 'Display shelves (this till)' }]));
  }, [storesProp]);

  useEffect(() => {
    if (defaultDestination) setDestination(defaultDestination);
  }, [defaultDestination]);
  const resulting = Number(product?.stock || 0) + Number(quantity || 0);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const result = await apiPost('/api/stock/receive', {
        productId: product.id,
        quantity: Number(quantity || 0),
        unitCost: unitCost === '' ? undefined : Number(unitCost),
        reference: reference.trim() || undefined,
        storeLocationId: destination === '__display__' ? undefined : destination,
      });
      onSaved(result);
    } catch (err: any) {
      setError(err?.message || 'Could not receive stock.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head">
          <div>
            <h2>Receive stock</h2>
            <div className="muted small">{product?.name}</div>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'grid', gap: 12 }}>
          <div className="grid-3">
            <div className="stat-card">
              <div className="label">Barcode</div>
              <div className="small" style={{ fontWeight: 700 }}>
                {product?.barcode || '—'}
              </div>
            </div>
            <div className="stat-card">
              <div className="label">On hand</div>
              <div style={{ fontWeight: 800 }}>
                {formatQty(product?.stock)} {product?.unitLabel}
              </div>
            </div>
            <div className="stat-card">
              <div className="label">
                {destination === '__display__' ? 'After receiving' : 'On shelves (unchanged)'}
              </div>
              <div style={{ fontWeight: 800, color: '#86efac' }}>
                {formatQty(destination === '__display__' ? resulting : Number(product?.stock || 0))}{' '}
                {product?.unitLabel}
              </div>
            </div>
          </div>
          {error ? <div className="error-box">{error}</div> : null}
          <div className="grid-2">
            <div className="field">
              <label>Quantity received ({product?.unitLabel})</label>
              <input
                className="input input-lg"
                inputMode="decimal"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value.replace(/[^\d.]/g, ''))}
                autoFocus
              />
            </div>
            <div className="field">
              <label>Unit cost ({product?.unitLabel})</label>
              <input
                className="input input-lg"
                inputMode="decimal"
                value={unitCost}
                onChange={(event) => setUnitCost(event.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
          </div>
          <div className="field">
            <label>Supplier / delivery reference (optional)</label>
            <input
              className="input"
              placeholder="e.g. Delivery note 4451"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
          <div className="field">
            <label>Receive to</label>
            <select className="select" value={destination} onChange={(event) => { setDestination(event.target.value); onDestinationChange?.(event.target.value); }}>
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.id === '__display__' ? 'Shelves (sell now)' : `Store / Backroom: ${store.name}`}
                </option>
              ))}
            </select>
            <span className="field-hint">
              {destination === '__display__'
                ? 'Available for sale immediately on this till.'
                : 'Goes to store/backroom stock — move it to shelves when ready to sell.'}
            </span>
          </div>
          <div className="row wrap">
            {[1, 5, 10, 24, 50].map((value) => (
              <button key={value} className="btn btn-sm" onClick={() => setQuantity(String(value))}>
                +{value}
              </button>
            ))}
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-success"
            onClick={save}
            disabled={busy || !(Number(quantity) > 0)}
          >
            {busy ? 'Saving…' : 'Add to stock'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Quick create product from an unknown barcode
// ---------------------------------------------------------------------------
export function QuickCreateModal({
  barcode,
  mode = 'checkout',
  defaultQuantity = 1,
  onClose,
  onCreated,
}: {
  barcode: string;
  mode?: 'checkout' | 'receiving';
  defaultQuantity?: number;
  onClose: () => void;
  onCreated: (product: any) => void;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unitLabel, setUnitLabel] = useState('pcs');
  const [price, setPrice] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [initialStock, setInitialStock] = useState(String(defaultQuantity || 1));
  const [reorderLevel, setReorderLevel] = useState('5');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allowDecimal = unitLabel === 'kg' || unitLabel === 'g' || unitLabel === 'L' || unitLabel === 'ml';

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const product = await apiPost('/api/products', {
        name,
        barcode,
        category,
        unitLabel,
        unitType: unitTypeFor(unitLabel),
        allowDecimal,
        price: Number(price || 0),
        costPrice: costPrice === '' ? null : Number(costPrice),
        initialStock: Number(initialStock || 0),
        reorderLevel: Number(reorderLevel || 0),
      });
      onCreated(product);
    } catch (err: any) {
      setError(err?.message || 'Could not create the product.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide">
        <div className="modal-head">
          <div>
            <h2>{mode === 'receiving' ? 'New product & receive' : 'New product'}</h2>
            <div className="muted small">
              Barcode <strong>{barcode || '—'}</strong> is not in the catalogue yet.
            </div>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'grid', gap: 12 }}>
          {error ? <div className="error-box">{error}</div> : null}
          <div className="field">
            <label>Product name</label>
            <input
              className="input input-lg"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Blue Band 250g"
              autoFocus
            />
          </div>
          <div className="grid-3">
            <div className="field">
              <label>Selling unit</label>
              <select
                className="select"
                value={unitLabel}
                onChange={(event) => setUnitLabel(event.target.value)}
              >
                {UNIT_OPTIONS.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Category</label>
              <input
                className="input"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                placeholder="Groceries"
              />
            </div>
            <div className="field">
              <label>Reorder level</label>
              <input
                className="input"
                inputMode="decimal"
                value={reorderLevel}
                onChange={(event) => setReorderLevel(event.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
          </div>
          <div className="grid-3">
            <div className="field">
              <label>Selling price</label>
              <input
                className="input input-lg"
                inputMode="decimal"
                value={price}
                onChange={(event) => setPrice(event.target.value.replace(/[^\d.]/g, ''))}
                placeholder="0.00"
              />
            </div>
            <div className="field">
              <label>Cost price</label>
              <input
                className="input input-lg"
                inputMode="decimal"
                value={costPrice}
                onChange={(event) => setCostPrice(event.target.value.replace(/[^\d.]/g, ''))}
                placeholder="0.00"
              />
            </div>
            <div className="field">
              <label>{mode === 'receiving' ? 'Quantity received' : 'Opening stock'} ({unitLabel})</label>
              <input
                className="input input-lg"
                inputMode="decimal"
                value={initialStock}
                onChange={(event) => setInitialStock(event.target.value.replace(/[^\d.]/g, ''))}
              />
            </div>
          </div>
          <div className="alert">
            {mode === 'receiving'
              ? 'The product and the received quantity are created together, so it is ready to sell immediately.'
              : 'The item and its opening stock are created together, so it is ready to sell or receive immediately.'}
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-success"
            onClick={save}
            disabled={busy || !name.trim() || !(Number(price) >= 0) || price === ''}
          >
            {busy ? 'Creating…' : mode === 'receiving' ? 'Create & receive' : 'Create & stock item'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Product search
// ---------------------------------------------------------------------------
export function ProductSearchModal({
  mode,
  onClose,
  onPick,
}: {
  mode: 'checkout' | 'receiving';
  onClose: () => void;
  onPick: (product: any) => void;
}) {
  const [query, setQuery] = useState('');
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const rows = await apiGet(`/api/products?search=${encodeURIComponent(query)}&limit=60`);
        if (!cancelled) setProducts(rows);
      } catch {
        if (!cancelled) setProducts([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal xwide">
        <div className="modal-head">
          <h2>{mode === 'checkout' ? 'Add item to sale' : 'Find product to receive'}</h2>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="row" style={{ marginBottom: 12 }}>
            <div style={{ position: 'relative', flex: 1 }}>
              <Search
                size={16}
                style={{ position: 'absolute', left: 12, top: 12, color: '#7d97ba' }}
              />
              <input
                className="input"
                style={{ paddingLeft: 36 }}
                placeholder="Search by name, barcode or SKU"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                autoFocus
              />
            </div>
            {loading ? <span className="muted small">Searching…</span> : null}
          </div>
          <div style={{ maxHeight: 420, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Barcode</th>
                  <th>Unit</th>
                  <th style={{ textAlign: 'right' }}>Price</th>
                  <th style={{ textAlign: 'right' }}>Stock</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{product.name}</div>
                      <div className="muted small">{product.category || 'Uncategorised'}</div>
                    </td>
                    <td className="small">{product.barcode || '—'}</td>
                    <td>
                      <span className="pill">{product.unitLabel}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>{formatMoney(product.price)}</td>
                    <td style={{ textAlign: 'right' }}>{formatQty(product.stock)}</td>
                    <td>
                      <button className="btn btn-sm btn-primary" onClick={() => onPick(product)}>
                        {mode === 'checkout' ? 'Add' : 'Receive'}
                      </button>
                    </td>
                  </tr>
                ))}
                {!loading && products.length === 0 ? (
                  <tr>
                    <td colSpan={6}>
                      <div className="empty-state">No products match that search.</div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recent sales
// ---------------------------------------------------------------------------
export function RecentSalesModal({
  sales,
  loading,
  onClose,
  onRefresh,
  onView,
  onVoid,
}: {
  sales: any[];
  loading: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onView: (sale: any) => void;
  onVoid: (sale: any) => void;
}) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal xwide">
        <div className="modal-head">
          <h2>Recent sales</h2>
          <div className="row">
            <button className="btn btn-sm" onClick={onRefresh} disabled={loading}>
              Refresh
            </button>
            <button className="icon-btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>
        <div className="modal-body" style={{ maxHeight: 480, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Receipt</th>
                <th>Time</th>
                <th>Cashier</th>
                <th>Payment</th>
                <th style={{ textAlign: 'right' }}>Total</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {sales.map((sale) => (
                <tr key={sale.id}>
                  <td style={{ fontWeight: 700 }}>{sale.receiptNumber}</td>
                  <td className="small">{new Date(sale.createdAt).toLocaleTimeString('en-KE')}</td>
                  <td className="small">{sale.cashierName}</td>
                  <td>
                    <span className="pill">{sale.paymentMethod}</span>
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>
                    {formatMoney(sale.totalAmount)}
                  </td>
                  <td>
                    <span className={`pill ${sale.status === 'VOIDED' ? 'red' : 'green'}`}>
                      {sale.status}
                    </span>
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                      <button className="btn btn-sm" onClick={() => onView(sale)}>
                        View
                      </button>
                      {sale.status !== 'VOIDED' ? (
                        <button className="btn btn-sm btn-danger" onClick={() => onVoid(sale)}>
                          Void
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
              {sales.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="empty-state">
                      {loading ? 'Loading sales…' : 'No sales have been recorded yet.'}
                    </div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
