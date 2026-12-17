import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  Boxes,
  Download,
  Edit3,
  History,
  PackagePlus,
  Plus,
  RefreshCw,
  Scale,
  SearchX,
  Trash2,
  Upload,
  Warehouse,
} from 'lucide-react';
import { apiDelete, apiGet, apiPost, apiPut } from '../lib/api';
import { useAuth } from '../store/auth';
import { formatDate, formatMoney, formatQty, UNIT_OPTIONS, unitTypeFor } from '../lib/format';
import { toast } from '../components/Toaster';
import {
  downloadCsv,
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  SearchInput,
  StatCard,
  StatusPill,
  Tabs,
  useApiData,
} from './ui';

type Tab = 'products' | 'movements' | 'low';

/** Headers match the bulk-import template exactly (round-trip safe). */
export const IMPORT_COLUMNS = [
  { key: 'barcode', label: 'Barcode' },
  { key: 'name', label: 'Product Name' },
  { key: 'category', label: 'Category' },
  { key: 'unitLabel', label: 'Unit' },
  { key: 'costPrice', label: 'Cost Price' },
  { key: 'price', label: 'Selling Price' },
  { key: 'stock', label: 'Initial Stock' },
  { key: 'sku', label: 'SKU' },
  { key: 'taxRate', label: 'Tax Rate' },
  { key: 'reorderLevel', label: 'Reorder Level' },
  { key: 'allowDecimal', label: 'Allow Decimal' },
];

const MOVEMENT_TYPES = [
  'ALL',
  'RECEIVE',
  'SALE',
  'INITIAL',
  'ADJUSTMENT_UP',
  'ADJUSTMENT_DOWN',
  'VOID_RETURN',
];

export function AdminInventory() {
  const { business } = useAuth();
  const currency = business?.settings?.currency || 'KES';

  const [tab, setTab] = useState<Tab>('products');
  const [search, setSearch] = useState('');
  const [movementType, setMovementType] = useState('ALL');
  const [editing, setEditing] = useState<any>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [receiving, setReceiving] = useState<any>(null);
  const [adjusting, setAdjusting] = useState<any>(null);
  const [transferring, setTransferring] = useState<any>(null);
  const [removing, setRemoving] = useState<any>(null);
  const [receiveDestination, setReceiveDestination] = useState<string>(() => {
    try { return localStorage.getItem('whiz-admin-receive-destination') || '__display__'; } catch { return '__display__'; }
  });
  const [stores, setStores] = useState<any[]>([{ id: '__display__', name: 'Display shelves (this till)', kind: 'display' }]);

  useEffect(() => {
    apiGet<any[]>('/api/stock/stores').then((rows) => { if (Array.isArray(rows)) setStores(rows); }).catch(() => {});
  }, []);

  const productsPath = useMemo(
    () => `/api/products?includeInactive=1&limit=1000${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`,
    [search],
  );
  const products = useApiData<any[]>(tab === 'products' ? productsPath : null, []);
  const movements = useApiData<any[]>(
    tab === 'movements'
      ? `/api/stock/movements?limit=250&type=${movementType}${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`
      : null,
    [],
  );
  const lowStock = useApiData<any[]>(tab === 'low' ? '/api/stock/low-stock' : null, []);

  const rows = products.data || [];
  const summary = useMemo(() => {
    const active = rows.filter((row) => row.isActive);
    return {
      skus: active.length,
      low: active.filter((row) => Number(row.stock || 0) <= Number(row.reorderLevel || 0)).length,
      out: active.filter((row) => Number(row.stock || 0) <= 0).length,
      stockValue: active.reduce((sum, row) => sum + Number(row.stock || 0) * Number(row.costPrice || 0), 0),
      retailValue: active.reduce((sum, row) => sum + Number(row.stock || 0) * Number(row.price || 0), 0),
    };
  }, [rows]);

  function refreshAll() {
    products.refresh();
    if (tab === 'movements') movements.refresh();
    if (tab === 'low') lowStock.refresh();
  }

  async function removeProduct() {
    if (!removing) return;
    try {
      await apiDelete(`/api/products/${removing.id}`);
      toast(`${removing.name} removed from the catalogue.`, 'success');
      setRemoving(null);
      refreshAll();
    } catch (error: any) {
      toast(error?.message || 'Could not remove that product.', 'error');
    }
  }

  function exportProducts() {
    downloadCsv('inventory-products.csv', rows, IMPORT_COLUMNS);
  }

  function downloadTemplate() {
    downloadCsv('product-import-template.csv', [
      {
        barcode: '6161100000028',
        name: 'Sugar (Loose)',
        category: 'Groceries',
        unitLabel: 'kg',
        costPrice: 120,
        price: 180,
        stock: 50,
        sku: '',
        taxRate: 16,
        reorderLevel: 5,
        allowDecimal: 'yes',
      },
      {
        barcode: '6161100000011',
        name: 'Maize Flour 2kg',
        category: 'Groceries',
        unitLabel: 'pcs',
        costPrice: 95,
        price: 140,
        stock: 24,
        sku: '',
        taxRate: 16,
        reorderLevel: 5,
        allowDecimal: 'no',
      },
    ], IMPORT_COLUMNS);
  }

  return (
    <>
      <PageHeader
        title="Inventory"
        subtitle={`${summary.skus} active products · ${formatMoney(summary.stockValue, currency)} at cost · ${formatMoney(summary.retailValue, currency)} retail`}
        actions={
          <>
            <label className="btn" style={{ gap: 8, cursor: 'pointer' }} title="Default destination when receiving goods (applies until you switch)">
              <span className="muted small">Receive to</span>
              <select
                className="select"
                style={{ height: 32, padding: '0 8px', minWidth: 170 }}
                value={receiveDestination}
                onChange={(e) => {
                  const v = e.target.value;
                  setReceiveDestination(v);
                  try { localStorage.setItem('whiz-admin-receive-destination', v); } catch {}
                }}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>{s.id === '__display__' ? 'Shelves (sell now)' : `Store: ${s.name}`}</option>
                ))}
              </select>
            </label>
            <button className="btn" onClick={exportProducts} disabled={!rows.length}>
              <Download size={15} /> Export
            </button>
            <button className="btn" onClick={refreshAll}>
              <RefreshCw size={15} /> Refresh
            </button>
            <button className="btn" onClick={() => setImporting(true)}>
              <Upload size={15} /> Import CSV/Excel
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                setTab('products');
                setCreating(true);
              }}
            >
              <Plus size={15} /> New product
            </button>
          </>
        }
      />

      <div className="stat-grid">
        <StatCard label="Products" value={summary.skus} hint="Active catalogue lines" icon={<Boxes size={18} />} tone="blue" />
        <StatCard
          label="Stock at cost"
          value={formatMoney(summary.stockValue, currency)}
          hint="What the shelves are worth"
          icon={<Warehouse size={18} />}
          tone="green"
        />
        <StatCard
          label="Low stock"
          value={summary.low}
          hint="At or below reorder level"
          icon={<AlertTriangle size={18} />}
          tone={summary.low ? 'amber' : 'green'}
        />
        <StatCard
          label="Out of stock"
          value={summary.out}
          hint={`Retail value ${formatMoney(summary.retailValue, currency)}`}
          icon={<PackagePlus size={18} />}
          tone={summary.out ? 'red' : 'blue'}
        />
      </div>

      <section className="panel">
        <div className="panel-body" style={{ paddingBottom: 0 }}>
          <div className="toolbar">
            <Tabs
              value={tab}
              onChange={(value) => setTab(value as Tab)}
              items={[
                { value: 'products', label: 'Products', count: rows.length },
                { value: 'low', label: 'Low stock', count: (lowStock.data || []).length },
                { value: 'movements', label: 'Movements' },
              ]}
            />
            <div style={{ width: 260 }}>
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder={tab === 'movements' ? 'Product, reference, reason…' : 'Name, barcode, SKU, category…'}
              />
            </div>
            {tab === 'movements' ? (
              <select
                className="select"
                style={{ width: 170 }}
                value={movementType}
                onChange={(event) => setMovementType(event.target.value)}
              >
                {MOVEMENT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type === 'ALL' ? 'All movements' : type.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            ) : null}
            <div className="spacer" />
            {tab === 'low' ? (
              <span className="pill amber">
                <AlertTriangle size={12} /> Needs replenishment
              </span>
            ) : null}
          </div>
        </div>

        {tab === 'products' ? (
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Category</th>
                  <th>Unit</th>
                  <th style={{ textAlign: 'right' }}>Cost</th>
                  <th style={{ textAlign: 'right' }}>Price</th>
                  <th style={{ textAlign: 'right' }}>Stock</th>
                  <th style={{ textAlign: 'right' }}>Reorder</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const low = Number(row.stock || 0) <= Number(row.reorderLevel || 0);
                  return (
                    <tr key={row.id} className={row.isActive ? '' : 'row-dim'}>
                      <td>
                        <div style={{ fontWeight: 700 }}>{row.name}</div>
                        <div className="muted small mono">
                          {row.barcode || 'no barcode'} · {row.sku || 'no SKU'}
                        </div>
                      </td>
                      <td className="small">{row.category || '—'}</td>
                      <td>
                        <span className="pill">{row.unitLabel}</span>
                        {row.allowDecimal ? (
                          <Scale size={12} style={{ marginLeft: 5, verticalAlign: -1 }} color="#7dd3fc" />
                        ) : null}
                      </td>
                      <td style={{ textAlign: 'right' }}>{row.costPrice === null ? '—' : formatMoney(row.costPrice, currency)}</td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(row.price, currency)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <span className={`pill ${Number(row.stock) <= 0 ? 'red' : low ? 'amber' : 'green'}`}>
                          {formatQty(row.stock)} {row.unitLabel}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }} className="small muted">
                        {formatQty(row.reorderLevel)}
                      </td>
                      <td>
                        <StatusPill status={row.isActive ? 'ACTIVE' : 'INACTIVE'} />
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="icon-btn" title="Receive stock" onClick={() => setReceiving(row)} style={{ marginRight: 5 }}>
                          <ArrowDownToLine size={15} />
                        </button>
                        <button className="icon-btn" title="Adjust count" onClick={() => setAdjusting(row)} style={{ marginRight: 5 }}>
                          <Scale size={15} />
                        </button>
                        <button className="icon-btn" title="Move stock (shelves ⇄ store)" onClick={() => setTransferring(row)} style={{ marginRight: 5 }}>
                          <ArrowLeftRight size={15} />
                        </button>
                        <button className="icon-btn" title="Edit product" onClick={() => setEditing(row)} style={{ marginRight: 5 }}>
                          <Edit3 size={15} />
                        </button>
                        <button className="icon-btn danger" title="Remove product" onClick={() => setRemoving(row)}>
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {!rows.length ? (
                  <tr>
                    <td colSpan={9}>
                      {products.loading ? (
                        <LoadingBlock label="Loading catalogue…" />
                      ) : (
                        <EmptyState
                          icon={<SearchX size={34} />}
                          title="No products match"
                          description="Clear the search or create a new product to get started."
                          action={
                            <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
                              <Plus size={14} /> New product
                            </button>
                          }
                        />
                      )}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'low' ? (
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th style={{ textAlign: 'right' }}>Stock</th>
                  <th style={{ textAlign: 'right' }}>Reorder at</th>
                  <th>Unit</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {(lowStock.data || []).map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{row.name}</div>
                      <div className="muted small mono">{row.barcode || row.sku}</div>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <span className={`pill ${Number(row.stock) <= 0 ? 'red' : 'amber'}`}>
                        {formatQty(row.stock)} {row.unitLabel}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>{formatQty(row.reorderLevel)}</td>
                    <td>{row.unitLabel}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-sm" onClick={() => setReceiving(row)}>
                        <ArrowDownToLine size={14} /> Receive
                      </button>
                    </td>
                  </tr>
                ))}
                {!(lowStock.data || []).length ? (
                  <tr>
                    <td colSpan={5}>
                      <EmptyState
                        icon={<Warehouse size={34} />}
                        title="Everything is above reorder level"
                        description="Low stock alerts will show here when shelves run down."
                      />
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : null}

        {tab === 'movements' ? (
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Product</th>
                  <th>Type</th>
                  <th style={{ textAlign: 'right' }}>Qty</th>
                  <th style={{ textAlign: 'right' }}>Unit cost</th>
                  <th>Reference</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {(movements.data || []).map((row) => {
                  const outbound = ['SALE', 'ADJUSTMENT_DOWN'].includes(String(row.type));
                  return (
                    <tr key={row.id}>
                      <td className="small muted">{formatDate(row.timestamp)}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{row.productName}</div>
                        <div className="muted small">{row.sku}</div>
                      </td>
                      <td>
                        <span className={`pill ${outbound ? 'red' : 'green'}`}>{row.type.replace(/_/g, ' ')}</span>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>
                        {outbound ? '−' : '+'}
                        {formatQty(row.quantity)} {row.unitLabel}
                      </td>
                      <td style={{ textAlign: 'right' }}>{row.unitCost === null ? '—' : formatMoney(row.unitCost, currency)}</td>
                      <td className="small mono">{row.reference || '—'}</td>
                      <td className="small">{row.reason || '—'}</td>
                    </tr>
                  );
                })}
                {!(movements.data || []).length ? (
                  <tr>
                    <td colSpan={7}>
                      {movements.loading ? (
                        <LoadingBlock label="Loading stock movements…" />
                      ) : (
                        <EmptyState icon={<History size={34} />} title="No movements found" description="Receive stock or make a sale to create movement history." />
                      )}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {importing ? (
        <ImportProductsModal
          onClose={() => setImporting(false)}
          onDownloadTemplate={downloadTemplate}
          onImported={() => {
            setImporting(false);
            refreshAll();
          }}
        />
      ) : null}

      {creating ? (
        <ProductModal
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            products.refresh();
          }}
        />
      ) : null}

      {editing ? (
        <ProductModal
          product={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refreshAll();
          }}
        />
      ) : null}

      {receiving ? (
        <ReceiveStockModal
          product={receiving}
          currency={currency}
          defaultDestination={receiveDestination}
          stores={stores}
          onDestinationChange={(id) => { setReceiveDestination(id); try { localStorage.setItem('whiz-admin-receive-destination', id); } catch {} }}
          onClose={() => setReceiving(null)}
          onSaved={() => {
            setReceiving(null);
            refreshAll();
          }}
        />
      ) : null}

      {adjusting ? (
        <AdjustStockModal
          product={adjusting}
          onClose={() => setAdjusting(null)}
          onSaved={() => {
            setAdjusting(null);
            refreshAll();
          }}
        />
      ) : null}

      {transferring ? (
        <TransferStockModal
          product={transferring}
          onClose={() => setTransferring(null)}
          onSaved={() => {
            setTransferring(null);
            refreshAll();
          }}
        />
      ) : null}

      {removing ? (
        <Modal
          title="Remove product"
          subtitle={removing.name}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={removeProduct}>
                <Trash2 size={15} /> Remove from catalogue
              </button>
            </>
          }
        >
          <div className="alert warn">
            The product will be hidden from the till and reports. Past sales and stock history stay intact. This can
            be reversed by an administrator in the database if needed.
          </div>
        </Modal>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Product create / edit
// ---------------------------------------------------------------------------
function ProductModal({
  product,
  onClose,
  onSaved,
}: {
  product?: any;
  onClose: () => void;
  onSaved: (product: any) => void;
}) {
  const isEdit = !!product;
  const [form, setForm] = useState({
    name: product?.name || '',
    barcode: product?.barcode || '',
    sku: product?.sku || '',
    category: product?.category || '',
    price: product?.price !== undefined ? String(product.price) : '',
    costPrice: product?.costPrice !== null && product?.costPrice !== undefined ? String(product.costPrice) : '',
    taxRate: product?.taxRate !== undefined ? String(product.taxRate) : '16',
    reorderLevel: product?.reorderLevel !== undefined ? String(product.reorderLevel) : '5',
    unitLabel: product?.unitLabel || 'pcs',
    allowDecimal: !!product?.allowDecimal,
    initialStock: '',
    isActive: product?.isActive !== false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const payload: any = {
        name: form.name,
        barcode: form.barcode || null,
        sku: form.sku || undefined,
        category: form.category,
        price: Number(form.price || 0),
        costPrice: form.costPrice === '' ? null : Number(form.costPrice),
        taxRate: Number(form.taxRate || 0),
        reorderLevel: Number(form.reorderLevel || 0),
        unitLabel: form.unitLabel,
        unitType: unitTypeFor(form.unitLabel),
        allowDecimal: form.allowDecimal,
      };
      if (isEdit) {
        payload.isActive = form.isActive;
        const saved = await apiPut(`/api/products/${product.id}`, payload);
        toast(`${saved.name} updated.`, 'success');
        onSaved(saved);
      } else {
        payload.initialStock = Number(form.initialStock || 0);
        const saved = await apiPost('/api/products', payload);
        toast(`${saved.name} added to the catalogue.`, 'success');
        onSaved(saved);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not save this product.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit product' : 'New product'}
      subtitle={isEdit ? product.name : 'Add a supermarket item to the catalogue.'}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !form.name.trim() || form.price === ''}>
            {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create product'}
          </button>
        </>
      }
    >
      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}
      <div className="form-grid">
        <Field label="Product name">
          <input className="input" value={form.name} onChange={(event) => set('name', event.target.value)} placeholder="e.g. Maize Flour 2kg" autoFocus />
        </Field>
        <Field label="Category">
          <input className="input" value={form.category} onChange={(event) => set('category', event.target.value)} placeholder="e.g. Groceries" />
        </Field>
        <Field label="Barcode" hint="Scan or type the barcode from the pack.">
          <input className="input mono" value={form.barcode} onChange={(event) => set('barcode', event.target.value)} placeholder="6161100000011" />
        </Field>
        <Field label="SKU" hint="Leave blank to auto-generate.">
          <input className="input mono" value={form.sku} onChange={(event) => set('sku', event.target.value)} placeholder="SKU-0001" />
        </Field>
        <Field label="Selling price">
          <input className="input" type="number" min="0" step="0.01" value={form.price} onChange={(event) => set('price', event.target.value)} placeholder="0.00" />
        </Field>
        <Field label="Cost price">
          <input className="input" type="number" min="0" step="0.01" value={form.costPrice} onChange={(event) => set('costPrice', event.target.value)} placeholder="0.00" />
        </Field>
        <Field label="Selling unit">
          <select className="select" value={form.unitLabel} onChange={(event) => set('unitLabel', event.target.value)}>
            {UNIT_OPTIONS.map((unit) => (
              <option key={unit} value={unit}>
                {unit}
              </option>
            ))}
          </select>
        </Field>
        <Field label="VAT rate (%)">
          <input className="input" type="number" min="0" step="0.1" value={form.taxRate} onChange={(event) => set('taxRate', event.target.value)} />
        </Field>
        <Field label="Reorder level">
          <input className="input" type="number" min="0" step="0.001" value={form.reorderLevel} onChange={(event) => set('reorderLevel', event.target.value)} />
        </Field>
        {!isEdit ? (
          <Field label="Opening stock">
            <input
              className="input"
              type="number"
              min="0"
              step={form.allowDecimal ? '0.001' : '1'}
              value={form.initialStock}
              onChange={(event) => set('initialStock', event.target.value)}
              placeholder="0"
            />
          </Field>
        ) : (
          <Field label="Status">
            <select className="select" value={form.isActive ? '1' : '0'} onChange={(event) => set('isActive', event.target.value === '1')}>
              <option value="1">Active — sellable</option>
              <option value="0">Inactive — hidden</option>
            </select>
          </Field>
        )}
      </div>

      <label className="check-row">
        <input type="checkbox" checked={form.allowDecimal} onChange={(event) => set('allowDecimal', event.target.checked)} />
        <span>
          <strong>Allow decimal quantities</strong>
          <small>Use for weighed goods sold in kg / g, or liquids sold in L / ml.</small>
        </span>
      </label>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Receive stock
// ---------------------------------------------------------------------------
function ReceiveStockModal({
  product,
  currency,
  defaultDestination,
  stores: storesProp,
  onDestinationChange,
  onClose,
  onSaved,
}: {
  product: any;
  currency: string;
  defaultDestination?: string;
  stores?: any[];
  onDestinationChange?: (id: string) => void;
  onClose: () => void;
  onSaved: (result: any) => void;
}) {
  const [quantity, setQuantity] = useState('1');
  const [unitCost, setUnitCost] = useState(product.costPrice !== null && product.costPrice !== undefined ? String(product.costPrice) : '');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('Stock received');
  const [destination, setDestination] = useState(defaultDestination || '__display__');
  const [stores, setStores] = useState<any[]>(storesProp || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (storesProp && storesProp.length) { setStores(storesProp); return; }
    apiGet<any[]>('/api/stock/stores')
      .then((rows) => setStores(Array.isArray(rows) ? rows : []))
      .catch(() => setStores([{ id: '__display__', name: 'Display shelves (this till)' }]));
  }, [storesProp]);
  useEffect(() => { if (defaultDestination) setDestination(defaultDestination); }, [defaultDestination]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await apiPost('/api/stock/receive', {
        productId: product.id,
        quantity: Number(quantity || 0),
        unitCost: unitCost === '' ? null : Number(unitCost),
        reference,
        reason,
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
    <Modal
      title="Receive stock"
      subtitle={`${product.name} · current ${formatQty(product.stock)} ${product.unitLabel}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-success" onClick={submit} disabled={busy || !(Number(quantity) > 0)}>
            <ArrowDownToLine size={15} /> {busy ? 'Receiving…' : 'Receive stock'}
          </button>
        </>
      }
    >
      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}
      <div className="form-grid">
        <Field label={`Quantity received (${product.unitLabel})`}>
          <input
            className="input input-lg"
            type="number"
            min="0"
            step={product.allowDecimal ? '0.001' : '1'}
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            autoFocus
          />
        </Field>
        <Field label={`Unit cost (${currency})`} hint="Updates the product cost price.">
          <input className="input input-lg" type="number" min="0" step="0.01" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} />
        </Field>
        <Field label="Delivery reference">
          <input className="input" value={reference} onChange={(event) => setReference(event.target.value)} placeholder="e.g. GRN-2091" />
        </Field>
        <Field label="Reason">
          <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        <Field label="Receive to" hint="Choose where this delivery goes. Shelves are sellable immediately; store/backroom stock must be transferred to shelves before selling.">
          <select className="select" value={destination} onChange={(event) => { const v = event.target.value; setDestination(v); onDestinationChange?.(v); }}>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.id === '__display__' ? 'Shelves (sell now)' : `Store / Backroom: ${store.name}`}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="alert" style={{ marginTop: 14 }}>
        {destination === '__display__' ? (
          <>
            New stock will be{' '}
            <strong>
              {formatQty(Number(product.stock || 0) + Number(quantity || 0))} {product.unitLabel}
            </strong>
            . Every receipt is logged in the stock movements tab.
          </>
        ) : (
          <>
            Stock goes into <strong>{stores.find((store) => store.id === destination)?.name}</strong>{' '}
            — it will not sell until moved to the shelves with Transfer. Every receipt is logged in
            the stock movements tab.
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Move stock (display shelves ⇄ stores)
// ---------------------------------------------------------------------------
function TransferStockModal({
  product,
  onClose,
  onSaved,
}: {
  product: any;
  onClose: () => void;
  onSaved: (result: any) => void;
}) {
  const [stores, setStores] = useState<any[]>([]);
  const [fromId, setFromId] = useState('__display__');
  const [toId, setToId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('Restock shelves from store');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiGet<any[]>('/api/stock/stores')
      .then((rows) => {
        const list = Array.isArray(rows) ? rows : [];
        setStores(list);
        const store = list.find((row) => row.kind === 'store');
        setToId(store?.id || '__display__');
      })
      .catch(() => setStores([{ id: '__display__', name: 'Display shelves (this till)' }]));
  }, []);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await apiPost('/api/stock/transfer', {
        productId: product.id,
        fromId,
        toId,
        quantity: Number(quantity || 0),
        reason: reason.trim() || undefined,
      });
      onSaved(result);
    } catch (err: any) {
      setError(err?.message || 'Transfer failed.');
    } finally {
      setBusy(false);
    }
  }

  const placeName = (id: string) =>
    stores.find((store) => store.id === id)?.name || 'Display shelves';

  return (
    <Modal
      title="Move stock"
      subtitle={`${product.name} · SKU ${product.sku || '—'}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !(Number(quantity) > 0)}>
            <ArrowLeftRight size={15} /> {busy ? 'Moving…' : 'Move stock'}
          </button>
        </>
      }
    >
      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}
      <div className="form-grid">
        <Field label="From">
          <select className="select" value={fromId} onChange={(event) => setFromId(event.target.value)}>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="To">
          <select className="select" value={toId} onChange={(event) => setToId(event.target.value)}>
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Quantity (${product.unitLabel})`}>
          <input
            className="input input-lg"
            type="number"
            min="0"
            step={product.allowDecimal ? '0.001' : '1'}
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            autoFocus
          />
        </Field>
        <Field label="Reason">
          <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </div>
      <div className="alert" style={{ marginTop: 14 }}>
        Moving <strong>
          {formatQty(Number(quantity || 0))} {product.unitLabel}
        </strong>{' '}
        from <strong>{placeName(fromId)}</strong> to <strong>{placeName(toId)}</strong>. The till
        only sells from display shelves — store stock must be moved here first.
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Adjust stock
// ---------------------------------------------------------------------------
function AdjustStockModal({
  product,
  onClose,
  onSaved,
}: {
  product: any;
  onClose: () => void;
  onSaved: (result: any) => void;
}) {
  const [newStock, setNewStock] = useState(String(product.stock ?? 0));
  const [reason, setReason] = useState('Stock count adjustment');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await apiPost('/api/stock/adjust', {
        productId: product.id,
        newStock: Number(newStock || 0),
        reason,
      });
      onSaved(result);
    } catch (err: any) {
      setError(err?.message || 'Could not adjust stock.');
    } finally {
      setBusy(false);
    }
  }

  const delta = Number(newStock || 0) - Number(product.stock || 0);

  return (
    <Modal
      title="Adjust stock count"
      subtitle={`${product.name} · system says ${formatQty(product.stock)} ${product.unitLabel}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? 'Saving…' : 'Save count'}
          </button>
        </>
      }
    >
      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}
      <Field label={`Counted stock (${product.unitLabel})`}>
        <input
          className="input input-lg"
          type="number"
          min="0"
          step={product.allowDecimal ? '0.001' : '1'}
          value={newStock}
          onChange={(event) => setNewStock(event.target.value)}
          autoFocus
        />
      </Field>
      <div className={`alert ${delta === 0 ? '' : delta > 0 ? 'ok' : 'warn'}`} style={{ marginTop: 14 }}>
        Adjustment: <strong>{delta > 0 ? '+' : ''}{formatQty(delta)} {product.unitLabel}</strong>. Use this after a physical
        stock count. The change is written to the audit trail and stock movements.
      </div>
      <div style={{ marginTop: 14 }}>
        <Field label="Reason">
          <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Bulk import (CSV / Excel)
// ---------------------------------------------------------------------------
function ImportProductsModal({
  onClose,
  onDownloadTemplate,
  onImported,
}: {
  onClose: () => void;
  onDownloadTemplate: () => void;
  onImported: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [parsing, setParsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const [dragging, setDragging] = useState(false);

  async function parseFile(file: File) {
    setError(null);
    setResult(null);
    setParsing(true);
    try {
      const XLSX: any = await import('xlsx');
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      let workbook: any;
      if (ext === 'csv' || ext === 'txt' || ext === 'tsv') {
        const text = await file.text();
        workbook = XLSX.read(text, { type: 'string', raw: false });
      } else {
        const buffer = await file.arrayBuffer();
        workbook = XLSX.read(new Uint8Array(buffer), { type: 'array', raw: false });
      }
      const sheetName = workbook.SheetNames?.[0];
      if (!sheetName) throw new Error('That workbook has no sheets.');
      const sheet = workbook.Sheets[sheetName];
      const parsed: Record<string, unknown>[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      const cleaned = parsed.filter((row) =>
        Object.values(row).some((value) => String(value ?? '').trim() !== ''),
      );
      if (!cleaned.length) {
        throw new Error('No data rows found. Make sure the first row contains the column headers.');
      }
      setRows(cleaned);
      setHeaders(Object.keys(cleaned[0] || {}));
      setFileName(file.name);
    } catch (err: any) {
      setRows([]);
      setHeaders([]);
      setError(err?.message || 'Could not read that file. Try a .csv, .xlsx or .xls file.');
    } finally {
      setParsing(false);
    }
  }

  async function runImport() {
    if (!rows.length) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await apiPost('/api/products/import', { rows });
      setResult(outcome);
      toast(
        `Import finished: ${outcome.created} created, ${outcome.updated} updated, ${outcome.skipped} skipped.`,
        outcome.skipped ? 'error' : 'success',
      );
    } catch (err: any) {
      setError(err?.message || 'The import could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  const preview = rows.slice(0, 8);

  return (
    <Modal
      title="Import products (CSV / Excel)"
      subtitle="Barcode, Product Name, Category, Unit, Cost Price, Selling Price, Initial Stock — existing barcodes are refreshed and topped up."
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onDownloadTemplate}>
            <Download size={15} /> Download template
          </button>
          <button className="btn" onClick={onClose}>
            Close
          </button>
          {result ? (
            <button className="btn btn-primary" onClick={onImported}>
              <RefreshCw size={15} /> Done — refresh catalogue
            </button>
          ) : (
            <button className="btn btn-primary" onClick={runImport} disabled={busy || !rows.length}>
              <Upload size={15} /> {busy ? 'Importing…' : `Import ${rows.length || ''} rows`.trim()}
            </button>
          )}
        </>
      }
    >
      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}

      <div
        className={`import-dropzone ${dragging ? 'dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files?.[0];
          if (file) void parseFile(file);
        }}
      >
        <Upload size={26} />
        <div>
          <strong>{parsing ? 'Reading file…' : fileName || 'Drop a .csv or Excel file here'}</strong>
          <div className="muted small">
            or{' '}
            <button type="button" className="linkish" onClick={() => fileRef.current?.click()}>
              browse your computer
            </button>{' '}
            — a master list of thousands of barcodes imports in seconds.
          </div>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.txt,.tsv,.xlsx,.xls"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void parseFile(file);
            event.target.value = '';
          }}
        />
      </div>

      {rows.length ? (
        <>
          <div className="alert" style={{ marginTop: 14 }}>
            <strong>{rows.length}</strong> rows detected in <strong>{fileName}</strong>. Headers found:{' '}
            <span className="mono small">{headers.join(', ')}</span>
          </div>
          <div className="table-wrap" style={{ marginTop: 12, maxHeight: 260, overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  {headers.slice(0, 7).map((header) => (
                    <th key={header}>{header}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.map((row, index) => (
                  <tr key={index}>
                    {headers.slice(0, 7).map((header) => (
                      <td key={header} className="small">
                        {String(row[header] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > preview.length ? (
            <div className="muted small" style={{ marginTop: 6 }}>
              Showing the first {preview.length} of {rows.length} rows.
            </div>
          ) : null}
        </>
      ) : null}

      {result ? (
        <div style={{ marginTop: 16 }}>
          <div className={`alert ${result.skipped ? 'warn' : 'ok'}`}>
            Import complete — <strong>{result.created}</strong> created, <strong>{result.updated}</strong>{' '}
            updated, <strong>{result.skipped}</strong> skipped from {result.total} rows.
          </div>
          {Array.isArray(result.errors) && result.errors.length ? (
            <div className="table-wrap" style={{ marginTop: 12, maxHeight: 220, overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Barcode</th>
                    <th>Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {result.errors.map((item: any, index: number) => (
                    <tr key={index}>
                      <td className="mono small">{item.row}</td>
                      <td className="mono small">{item.barcode || '—'}</td>
                      <td className="small">{item.error}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
