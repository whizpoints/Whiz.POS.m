import { useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  Mail,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
} from 'lucide-react';
import { apiDelete, apiPost, apiPut } from '../lib/api';
import { formatDateOnly } from '../lib/format';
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
  useApiData,
} from './ui';

export function AdminSuppliers() {
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [removing, setRemoving] = useState<any>(null);

  const { data, loading, refresh } = useApiData<any[]>('/api/suppliers?limit=500', []);
  const rows = useMemo(() => {
    const suppliers = data || [];
    if (!search.trim()) return suppliers;
    const term = search.toLowerCase();
    return suppliers.filter((supplier) =>
      [supplier.name, supplier.contact, supplier.phone, supplier.email, supplier.address].some((value) =>
        String(value || '').toLowerCase().includes(term),
      ),
    );
  }, [data, search]);

  const summary = useMemo(
    () => ({
      total: (data || []).length,
      withPhone: (data || []).filter((row) => row.phone).length,
      withEmail: (data || []).filter((row) => row.email).length,
      withAddress: (data || []).filter((row) => row.address).length,
    }),
    [data],
  );

  async function remove() {
    if (!removing) return;
    try {
      await apiDelete(`/api/suppliers/${removing.id}`);
      toast('Supplier removed.', 'success');
      setRemoving(null);
      refresh();
    } catch (error: any) {
      toast(error?.message || 'Could not remove that supplier.', 'error');
    }
  }

  function exportCsv() {
    downloadCsv('suppliers.csv', rows, [
      { key: 'name', label: 'Supplier' },
      { key: 'contact', label: 'Contact person' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email' },
      { key: 'address', label: 'Address' },
      { key: 'createdAt', label: 'Added' },
    ]);
  }

  return (
    <>
      <PageHeader
        title="Suppliers"
        subtitle={`${summary.total} delivery partners`}
        actions={
          <>
            <button className="btn" onClick={exportCsv} disabled={!rows.length}>
              <Download size={15} /> Export
            </button>
            <button className="btn" onClick={() => refresh()} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
            </button>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Plus size={15} /> Add supplier
            </button>
          </>
        }
      />

      <div className="stat-grid">
        <StatCard label="Suppliers" value={summary.total} hint="Active delivery partners" icon={<Truck size={18} />} tone="blue" />
        <StatCard label="Phoneable" value={summary.withPhone} hint="Ready to order by phone" icon={<Phone size={18} />} tone="green" />
        <StatCard label="Emailable" value={summary.withEmail} hint="Can receive purchase orders" icon={<Mail size={18} />} tone="purple" />
        <StatCard label="With address" value={summary.withAddress} hint="Delivery details on file" icon={<MapPin size={18} />} tone="amber" />
      </div>

      <section className="panel">
        <div className="panel-body" style={{ paddingBottom: 0 }}>
          <div className="toolbar">
            <div style={{ width: 300 }}>
              <SearchInput value={search} onChange={setSearch} placeholder="Search supplier, contact, phone…" />
            </div>
            <div className="spacer" />
            <span className="muted small">Use suppliers when receiving deliveries to keep reference trails tidy.</span>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Contact person</th>
                <th>Phone</th>
                <th>Email</th>
                <th>Address</th>
                <th>Added</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((supplier) => (
                <tr key={supplier.id}>
                  <td style={{ fontWeight: 700 }}>{supplier.name}</td>
                  <td className="small">{supplier.contact || '—'}</td>
                  <td className="small mono">{supplier.phone || '—'}</td>
                  <td className="small">{supplier.email || '—'}</td>
                  <td className="small">{supplier.address || '—'}</td>
                  <td className="small muted">{formatDateOnly(supplier.createdAt)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="icon-btn" title="Edit" onClick={() => setEditing(supplier)} style={{ marginRight: 5 }}>
                      <Edit3 size={15} />
                    </button>
                    <button className="icon-btn danger" title="Remove" onClick={() => setRemoving(supplier)}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={7}>
                    {loading ? (
                      <LoadingBlock label="Loading suppliers…" />
                    ) : (
                      <EmptyState
                        icon={<Truck size={34} />}
                        title="No suppliers yet"
                        description="Add the businesses that deliver stock to this outlet."
                        action={
                          <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
                            <Plus size={14} /> Add supplier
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
      </section>

      {creating ? (
        <SupplierModal
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            refresh();
          }}
        />
      ) : null}

      {editing ? (
        <SupplierModal
          supplier={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}

      {removing ? (
        <Modal
          title="Remove supplier"
          subtitle={removing.name}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={remove}>
                <Trash2 size={15} /> Remove supplier
              </button>
            </>
          }
        >
          <div className="alert warn">Past stock movements keep their reference. The supplier will no longer appear in this list.</div>
        </Modal>
      ) : null}
    </>
  );
}

function SupplierModal({
  supplier,
  onClose,
  onSaved,
}: {
  supplier?: any;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = !!supplier;
  const [form, setForm] = useState({
    name: supplier?.name || '',
    contact: supplier?.contact || '',
    phone: supplier?.phone || '',
    email: supplier?.email || '',
    address: supplier?.address || '',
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
      if (isEdit) {
        await apiPut(`/api/suppliers/${supplier.id}`, form);
        toast(`${form.name} updated.`, 'success');
      } else {
        await apiPost('/api/suppliers', form);
        toast(`${form.name} added.`, 'success');
      }
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Could not save this supplier.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit supplier' : 'Add supplier'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !form.name.trim()}>
            {busy ? 'Saving…' : 'Save supplier'}
          </button>
        </>
      }
    >
      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}
      <div className="form-grid">
        <Field label="Supplier name">
          <input className="input" value={form.name} onChange={(event) => set('name', event.target.value)} autoFocus />
        </Field>
        <Field label="Contact person">
          <input className="input" value={form.contact} onChange={(event) => set('contact', event.target.value)} />
        </Field>
        <Field label="Phone">
          <input className="input mono" value={form.phone} onChange={(event) => set('phone', event.target.value)} />
        </Field>
        <Field label="Email">
          <input className="input" type="email" value={form.email} onChange={(event) => set('email', event.target.value)} />
        </Field>
      </div>
      <div style={{ marginTop: 14 }}>
        <Field label="Address">
          <input className="input" value={form.address} onChange={(event) => set('address', event.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
