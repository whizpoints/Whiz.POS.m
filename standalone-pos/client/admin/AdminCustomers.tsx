import { useMemo, useState } from 'react';
import {
  Contact,
  Download,
  Edit3,
  Phone,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Wallet,
} from 'lucide-react';
import { apiDelete, apiPost, apiPut } from '../lib/api';
import { useAuth } from '../store/auth';
import { formatDateOnly, formatMoney } from '../lib/format';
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

export function AdminCustomers() {
  const { business } = useAuth();
  const currency = business?.settings?.currency || 'KES';
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [removing, setRemoving] = useState<any>(null);

  const { data, loading, refresh } = useApiData<any[]>('/api/customers?limit=500', []);
  const rows = useMemo(() => {
    const customers = data || [];
    if (!search.trim()) return customers;
    const term = search.toLowerCase();
    return customers.filter((customer) =>
      [customer.name, customer.phone, customer.email].some((value) => String(value || '').toLowerCase().includes(term)),
    );
  }, [data, search]);

  const summary = useMemo(
    () => ({
      total: (data || []).length,
      spend: (data || []).reduce((sum, row) => sum + Number(row.totalSpent || 0), 0),
      points: (data || []).reduce((sum, row) => sum + Number(row.loyaltyPoints || 0), 0),
      withPhone: (data || []).filter((row) => row.phone).length,
    }),
    [data],
  );

  async function remove() {
    if (!removing) return;
    try {
      await apiDelete(`/api/customers/${removing.id}`);
      toast('Customer removed.', 'success');
      setRemoving(null);
      refresh();
    } catch (error: any) {
      toast(error?.message || 'Could not remove that customer.', 'error');
    }
  }

  function exportCsv() {
    downloadCsv('customers.csv', rows, [
      { key: 'name', label: 'Name' },
      { key: 'phone', label: 'Phone' },
      { key: 'email', label: 'Email' },
      { key: 'loyaltyPoints', label: 'Loyalty points' },
      { key: 'totalSpent', label: 'Total spent' },
      { key: 'createdAt', label: 'Added' },
    ]);
  }

  return (
    <>
      <PageHeader
        title="Customers"
        subtitle={`${summary.total} customers · ${formatMoney(summary.spend, currency)} lifetime spend`}
        actions={
          <>
            <button className="btn" onClick={exportCsv} disabled={!rows.length}>
              <Download size={15} /> Export
            </button>
            <button className="btn" onClick={() => refresh()} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
            </button>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Plus size={15} /> Add customer
            </button>
          </>
        }
      />

      <div className="stat-grid">
        <StatCard label="Customers" value={summary.total} hint={`${summary.withPhone} with phone numbers`} icon={<Contact size={18} />} tone="blue" />
        <StatCard label="Lifetime spend" value={formatMoney(summary.spend, currency)} hint="Across all recorded customers" icon={<Wallet size={18} />} tone="green" />
        <StatCard label="Loyalty points" value={summary.points} hint="Issued and available" icon={<Sparkles size={18} />} tone="purple" />
        <StatCard label="Phone reach" value={summary.withPhone} hint="Ready for M-Pesa and SMS" icon={<Phone size={18} />} tone="amber" />
      </div>

      <section className="panel">
        <div className="panel-body" style={{ paddingBottom: 0 }}>
          <div className="toolbar">
            <div style={{ width: 300 }}>
              <SearchInput value={search} onChange={setSearch} placeholder="Search name, phone or email…" />
            </div>
            <div className="spacer" />
            <span className="muted small">Walk-in sales stay anonymous unless a phone number is attached.</span>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Phone</th>
                <th>Email</th>
                <th style={{ textAlign: 'right' }}>Loyalty</th>
                <th style={{ textAlign: 'right' }}>Spent</th>
                <th>Added</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((customer) => (
                <tr key={customer.id}>
                  <td style={{ fontWeight: 700 }}>{customer.name}</td>
                  <td className="small mono">{customer.phone || '—'}</td>
                  <td className="small">{customer.email || '—'}</td>
                  <td style={{ textAlign: 'right' }}>{customer.loyaltyPoints || 0}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(customer.totalSpent, currency)}</td>
                  <td className="small muted">{formatDateOnly(customer.createdAt)}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="icon-btn" title="Edit" onClick={() => setEditing(customer)} style={{ marginRight: 5 }}>
                      <Edit3 size={15} />
                    </button>
                    <button className="icon-btn danger" title="Remove" onClick={() => setRemoving(customer)}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={7}>
                    {loading ? (
                      <LoadingBlock label="Loading customers…" />
                    ) : (
                      <EmptyState
                        icon={<Contact size={34} />}
                        title="No customers yet"
                        description="Add regular shoppers to track loyalty points and spending."
                        action={
                          <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
                            <Plus size={14} /> Add customer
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
        <CustomerModal
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            refresh();
          }}
        />
      ) : null}

      {editing ? (
        <CustomerModal
          customer={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}

      {removing ? (
        <Modal
          title="Remove customer"
          subtitle={removing.name}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={remove}>
                <Trash2 size={15} /> Remove customer
              </button>
            </>
          }
        >
          <div className="alert warn">This removes the customer record. Completed sales remain in the sales history.</div>
        </Modal>
      ) : null}
    </>
  );
}

function CustomerModal({
  customer,
  onClose,
  onSaved,
}: {
  customer?: any;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = !!customer;
  const [form, setForm] = useState({
    name: customer?.name || '',
    phone: customer?.phone || '',
    email: customer?.email || '',
    loyaltyPoints: customer?.loyaltyPoints !== undefined ? String(customer.loyaltyPoints) : '0',
    totalSpent: customer?.totalSpent !== undefined ? String(customer.totalSpent) : '0',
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
      const payload = {
        name: form.name,
        phone: form.phone,
        email: form.email,
        loyaltyPoints: Number(form.loyaltyPoints || 0),
        totalSpent: Number(form.totalSpent || 0),
      };
      if (isEdit) {
        await apiPut(`/api/customers/${customer.id}`, payload);
        toast(`${form.name} updated.`, 'success');
      } else {
        await apiPost('/api/customers', payload);
        toast(`${form.name} added.`, 'success');
      }
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Could not save this customer.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit customer' : 'Add customer'}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !form.name.trim()}>
            {busy ? 'Saving…' : 'Save customer'}
          </button>
        </>
      }
    >
      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}
      <div className="form-grid">
        <Field label="Full name">
          <input className="input" value={form.name} onChange={(event) => set('name', event.target.value)} autoFocus />
        </Field>
        <Field label="Phone">
          <input className="input mono" value={form.phone} onChange={(event) => set('phone', event.target.value)} placeholder="0712 345 678" />
        </Field>
        <Field label="Email">
          <input className="input" type="email" value={form.email} onChange={(event) => set('email', event.target.value)} />
        </Field>
        <Field label="Loyalty points">
          <input className="input" type="number" min="0" value={form.loyaltyPoints} onChange={(event) => set('loyaltyPoints', event.target.value)} />
        </Field>
        {isEdit ? (
          <Field label="Lifetime spend">
            <input className="input" type="number" min="0" step="0.01" value={form.totalSpent} onChange={(event) => set('totalSpent', event.target.value)} />
          </Field>
        ) : null}
      </div>
    </Modal>
  );
}
