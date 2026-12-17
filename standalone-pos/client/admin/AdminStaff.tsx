import { useMemo, useState } from 'react';
import {
  BadgeCheck,
  CreditCard,
  Edit3,
  KeyRound,
  Plus,
  Printer,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserRoundPlus,
  UsersRound,
} from 'lucide-react';
import { apiDelete, apiPost, apiPut } from '../lib/api';
import { useAuth } from '../store/auth';
import { roleLabel } from '../lib/format';
import { badgeHtml, barcodeDataUrl, printBadge } from '../lib/print';
import { toast } from '../components/Toaster';
import {
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  SearchInput,
  StatCard,
  StatusPill,
  useApiData,
} from './ui';

const ROLES = ['ADMIN', 'MANAGER', 'SUPERVISOR', 'CASHIER', 'STOCK'];

export function AdminStaff() {
  const { business, outlet, user: me } = useAuth();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [removing, setRemoving] = useState<any>(null);
  const [badge, setBadge] = useState<{ staff: any; token: string } | null>(null);
  const [cardBusy, setCardBusy] = useState<string | null>(null);

  const { data, loading, refresh } = useApiData<any[]>('/api/users', []);
  const rows = useMemo(() => {
    const users = data || [];
    if (!search.trim()) return users;
    const term = search.toLowerCase();
    return users.filter((user) =>
      [user.name, user.email, user.username, user.role].some((value) => String(value || '').toLowerCase().includes(term)),
    );
  }, [data, search]);

  const summary = useMemo(() => {
    const users = data || [];
    return {
      total: users.length,
      active: users.filter((user) => user.isActive).length,
      managers: users.filter((user) => ['ADMIN', 'MANAGER', 'SUPERVISOR'].includes(user.role)).length,
      cards: users.filter((user) => user.hasCard).length,
    };
  }, [data]);

  async function issueCard(user: any) {
    setCardBusy(user.id);
    try {
      const result = await apiPost(`/api/users/${user.id}/card`);
      setBadge({ staff: user, token: result.token });
      toast(`New ID card issued for ${user.name}. The previous card no longer works.`, 'success');
      refresh();
    } catch (error: any) {
      toast(error?.message || 'Could not issue the staff card.', 'error');
    } finally {
      setCardBusy(null);
    }
  }

  async function revokeCard(user: any) {
    setCardBusy(user.id);
    try {
      await apiDelete(`/api/users/${user.id}/card`);
      toast(`Card revoked for ${user.name}.`, 'success');
      refresh();
    } catch (error: any) {
      toast(error?.message || 'Could not revoke the card.', 'error');
    } finally {
      setCardBusy(null);
    }
  }

  async function deactivate() {
    if (!removing) return;
    try {
      await apiDelete(`/api/users/${removing.id}`);
      toast(`${removing.name} deactivated.`, 'success');
      setRemoving(null);
      refresh();
    } catch (error: any) {
      toast(error?.message || 'Could not deactivate that account.', 'error');
    }
  }

  async function printBadgeCard() {
    if (!badge) return;
    const dataUrl = barcodeDataUrl(badge.token);
    const html = badgeHtml({ staff: badge.staff, business, outlet, barcodeDataUrl: dataUrl });
    try {
      const result = await printBadge(html);
      if (result && (result as any).success === false) {
        toast((result as any).reason || 'Printing was blocked.', 'error');
      }
    } catch (error: any) {
      toast(error?.message || 'Could not print the badge.', 'error');
    }
  }

  return (
    <>
      <PageHeader
        title="Staff & ID cards"
        subtitle={`${summary.active} active staff · ${summary.managers} with override access · ${summary.cards} scannable badges issued`}
        actions={
          <>
            <button className="btn" onClick={() => refresh()} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
            </button>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <UserRoundPlus size={15} /> Add staff
            </button>
          </>
        }
      />

      <div className="stat-grid">
        <StatCard label="Team" value={summary.active} hint={`${summary.total} accounts in total`} icon={<UsersRound size={18} />} tone="blue" />
        <StatCard label="Override access" value={summary.managers} hint="Admin, manager and supervisor" icon={<ShieldCheck size={18} />} tone="green" />
        <StatCard label="ID cards issued" value={summary.cards} hint="Barcode sign-in ready" icon={<CreditCard size={18} />} tone="purple" />
        <StatCard label="Outlet" value={outlet?.name || 'Main Outlet'} hint="Single outlet deployment" icon={<BadgeCheck size={18} />} tone="amber" />
      </div>

      <section className="panel">
        <div className="panel-body" style={{ paddingBottom: 0 }}>
          <div className="toolbar">
            <div style={{ width: 300 }}>
              <SearchInput value={search} onChange={setSearch} placeholder="Search name, username, role…" />
            </div>
            <div className="spacer" />
            <span className="muted small">PINs are 4–6 digits and must be unique across the team.</span>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Staff member</th>
                <th>Role</th>
                <th>Username</th>
                <th>Last sign-in</th>
                <th>Card</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((user) => (
                <tr key={user.id}>
                  <td>
                    <div className="person-cell">
                      <span className="mini-avatar">
                        {String(user.name || '?')
                          .split(' ')
                          .filter(Boolean)
                          .map((part: string) => part[0])
                          .slice(0, 2)
                          .join('')
                          .toUpperCase()}
                      </span>
                      <div>
                        <div style={{ fontWeight: 700 }}>
                          {user.name}
                          {user.id === me?.id ? <span className="muted small"> (you)</span> : null}
                        </div>
                        <div className="muted small">{user.email}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className={`pill ${['ADMIN', 'MANAGER', 'SUPERVISOR'].includes(user.role) ? 'blue' : ''}`}>
                      {roleLabel(user.role)}
                    </span>
                  </td>
                  <td className="small mono">{user.username || '—'}</td>
                  <td className="small muted">
                    {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never'}
                  </td>
                  <td>
                    {user.hasCard ? (
                      <span className="pill green">
                        <CreditCard size={12} /> Issued
                      </span>
                    ) : (
                      <span className="pill">No card</span>
                    )}
                  </td>
                  <td>
                    <StatusPill status={user.isActive ? 'ACTIVE' : 'INACTIVE'} />
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button
                      className="btn btn-sm"
                      style={{ marginRight: 5 }}
                      onClick={() => issueCard(user)}
                      disabled={!user.isActive || cardBusy === user.id}
                      title={user.hasCard ? 'Reissue card (old card stops working)' : 'Generate ID card'}
                    >
                      <CreditCard size={14} /> {cardBusy === user.id ? 'Working…' : user.hasCard ? 'Reissue' : 'ID card'}
                    </button>
                    {user.hasCard ? (
                      <button
                        className="icon-btn"
                        style={{ marginRight: 5 }}
                        title="Revoke card"
                        onClick={() => revokeCard(user)}
                        disabled={cardBusy === user.id}
                      >
                        <KeyRound size={15} />
                      </button>
                    ) : null}
                    <button className="icon-btn" style={{ marginRight: 5 }} title="Edit staff" onClick={() => setEditing(user)}>
                      <Edit3 size={15} />
                    </button>
                    <button
                      className="icon-btn danger"
                      title="Deactivate"
                      onClick={() => setRemoving(user)}
                      disabled={user.id === me?.id}
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={7}>
                    {loading ? (
                      <LoadingBlock label="Loading staff…" />
                    ) : (
                      <EmptyState
                        icon={<UsersRound size={34} />}
                        title="No staff match"
                        description="Add a cashier, manager or supervisor to give them till access."
                        action={
                          <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
                            <Plus size={14} /> Add staff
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
        <div className="table-foot">
          <span className="muted small">Tip: print the badge at 85.6 × 54 mm (credit-card size). Fold or laminate it and scan at the till to sign in.</span>
        </div>
      </section>

      {creating ? (
        <StaffModal
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            refresh();
          }}
        />
      ) : null}

      {editing ? (
        <StaffModal
          staff={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}

      {removing ? (
        <Modal
          title="Deactivate staff member"
          subtitle={removing.name}
          onClose={() => setRemoving(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRemoving(null)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={deactivate}>
                <Trash2 size={15} /> Deactivate account
              </button>
            </>
          }
        >
          <div className="alert warn">
            Their PIN, password and staff card will stop working immediately. Sales history is kept. You can reactivate
            the account later by editing it.
          </div>
        </Modal>
      ) : null}

      {badge ? (
        <Modal
          title="Staff ID card"
          subtitle={`${badge.staff.name} · ${roleLabel(badge.staff.role)}`}
          onClose={() => setBadge(null)}
          footer={
            <>
              <button className="btn" onClick={() => setBadge(null)}>
                Close
              </button>
              <button className="btn btn-primary" onClick={printBadgeCard}>
                <Printer size={15} /> Print badge
              </button>
            </>
          }
        >
          <div className="badge-preview">
            <div className="badge-card">
              <div className="brand">WhizPoint POS</div>
              <div className="biz">{business?.name || 'WhizPoint Supermarket'}</div>
              <div className="name">{badge.staff.name}</div>
              <div className="role">{roleLabel(badge.staff.role)}</div>
              <div className="outlet">{outlet?.name || 'Main Outlet'}</div>
              <div className="barcode">
                <img src={barcodeDataUrl(badge.token)} alt="Staff barcode" />
                <span>{badge.staff.username || badge.staff.id.slice(0, 10)}</span>
              </div>
              <div className="foot">Scan at any till to sign in</div>
            </div>
          </div>
          <div className="alert" style={{ marginTop: 14 }}>
            <ShieldCheck size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
            This card contains a single-use-rotation login token. Reissuing replaces it instantly, so keep the printed
            badge safe.
          </div>
        </Modal>
      ) : null}
    </>
  );
}

function StaffModal({
  staff,
  onClose,
  onSaved,
}: {
  staff?: any;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = !!staff;
  const [form, setForm] = useState({
    name: staff?.name || '',
    email: staff?.email || '',
    username: staff?.username || '',
    password: '',
    pin: '',
    role: staff?.role || 'CASHIER',
    isActive: staff?.isActive !== false,
    mustChangePin: !!staff?.mustChangePin,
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
        email: form.email,
        username: form.username,
        role: form.role,
      };
      if (form.pin.trim()) payload.pin = form.pin.trim();
      if (form.password.trim()) payload.password = form.password.trim();
      if (isEdit) {
        payload.isActive = form.isActive;
        payload.mustChangePin = form.mustChangePin;
        await apiPut(`/api/users/${staff.id}`, payload);
        toast(`${form.name} updated.`, 'success');
      } else {
        await apiPost('/api/users', payload);
        toast(`${form.name} added. They can sign in with their PIN now.`, 'success');
      }
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'Could not save this staff account.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={isEdit ? 'Edit staff member' : 'Add staff member'}
      subtitle={isEdit ? staff.name : 'Create a till account with a PIN and optional password.'}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy || !form.name.trim()}>
            {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create account'}
          </button>
        </>
      }
    >
      {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}
      <div className="form-grid">
        <Field label="Full name">
          <input className="input" value={form.name} onChange={(event) => set('name', event.target.value)} placeholder="e.g. Jane Wanjiku" autoFocus />
        </Field>
        <Field label="Role">
          <select className="select" value={form.role} onChange={(event) => set('role', event.target.value)}>
            {ROLES.map((role) => (
              <option key={role} value={role}>
                {roleLabel(role)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Username" hint="Used for password sign-in.">
          <input className="input" value={form.username} onChange={(event) => set('username', event.target.value)} placeholder="jane" />
        </Field>
        <Field label="Email" hint="Optional contact email.">
          <input className="input" type="email" value={form.email} onChange={(event) => set('email', event.target.value)} placeholder="jane@store.co.ke" />
        </Field>
        <Field label={isEdit ? 'New PIN' : 'PIN'} hint="4–6 digits. Leave blank to keep the current PIN.">
          <input className="input mono" inputMode="numeric" maxLength={6} value={form.pin} onChange={(event) => set('pin', event.target.value.replace(/\D/g, ''))} placeholder="••••" />
        </Field>
        <Field label={isEdit ? 'New password' : 'Password'} hint="Optional; at least 8 characters with a number.">
          <input className="input" type="password" value={form.password} onChange={(event) => set('password', event.target.value)} placeholder="••••••••" />
        </Field>
      </div>

      {isEdit ? (
        <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
          <label className="check-row">
            <input type="checkbox" checked={form.isActive} onChange={(event) => set('isActive', event.target.checked)} />
            <span>
              <strong>Account active</strong>
              <small>Inactive staff cannot sign in or scan their card.</small>
            </span>
          </label>
          <label className="check-row">
            <input type="checkbox" checked={form.mustChangePin} onChange={(event) => set('mustChangePin', event.target.checked)} />
            <span>
              <strong>Require PIN change</strong>
              <small>Prompts the staff member to choose a new PIN at next sign-in.</small>
            </span>
          </label>
        </div>
      ) : (
        <div className="alert" style={{ marginTop: 14 }}>
          After creating the account, press <strong>ID card</strong> in the staff list to generate a printable,
          barcode-enabled badge.
        </div>
      )}
    </Modal>
  );
}
