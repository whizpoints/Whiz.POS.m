import { useEffect, useMemo, useState } from 'react';
import {
  Database,
  Download,
  CloudUpload,
  FileArchive,
  HardDrive,
  Printer,
  ReceiptText,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Store,
  Upload,
} from 'lucide-react';
import { apiGet, apiPost, apiPut } from '../lib/api';
import { useAuth } from '../store/auth';
import { formatDate, formatMoney } from '../lib/format';
import { toast } from '../components/Toaster';
import {
  EmptyState,
  Field,
  LoadingBlock,
  PageHeader,
  StatCard,
  Tabs,
  Toggle,
  useApiData,
} from './ui';

type Tab = 'store' | 'tax' | 'printing' | 'stock' | 'backups' | 'system';

const CURRENCIES = ['KES', 'USD', 'EUR', 'GBP', 'TZS', 'UGX', 'ZAR', 'NGN'];

function formatCodeInput(v: string): string {
  if (v.includes('.')) return v;
  const alnum = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 32);
  const groups: string[] = [];
  for (let i = 0; i < alnum.length; i += 4) groups.push(alnum.slice(i, i + 4));
  return groups.join('-');
}

export function AdminSettings() {
  const { business, outlet, location, refresh: refreshSession, user } = useAuth();
  const [tab, setTab] = useState<Tab>('store');
  const [form, setForm] = useState<any>(null);
  const [profile, setProfile] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const general = useApiData<any>('/api/settings/general', null);
  const businessData = useApiData<any>('/api/settings/business', null);
  const stats = useApiData<any>('/api/settings/stats', null);
  const backups = useApiData<any[]>('/api/settings/backups', []);
  const cloudBackups = useApiData<any>('/api/backup/list', null);
  const license = useApiData<any>('/api/license/status', null);
  const [licenseCode, setLicenseCode] = useState('');
  const [licenseBusy, setLicenseBusy] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<string | null>(null);

  useEffect(() => {
    if (general.data) setForm({ ...general.data });
  }, [general.data]);

  useEffect(() => {
    if (businessData.data) {
      setProfile({
        businessName: businessData.data.business?.name || '',
        kraPin: businessData.data.business?.kraPin || '',
        email: businessData.data.business?.email || '',
        outletName: businessData.data.outlet?.name || '',
        locationName: businessData.data.location?.name || '',
        address: businessData.data.location?.address || '',
      });
    }
  }, [businessData.data]);

  function set(key: string, value: any) {
    setForm((current: any) => ({ ...current, [key]: value }));
  }

  function setProf(key: string, value: any) {
    setProfile((current: any) => ({ ...current, [key]: value }));
  }

  async function saveProfile() {
    if (!profile) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiPut('/api/settings/business', {
        name: profile.businessName,
        email: profile.email,
        kraPin: profile.kraPin,
        outletName: profile.outletName,
        locationName: profile.locationName,
        address: profile.address,
      });
      setProfile((current: any) => ({
        ...current,
        businessName: result.business?.name || current.businessName,
        outletName: result.outlet?.name || current.outletName,
        locationName: result.location?.name || current.locationName,
      }));
      toast('Store profile saved.', 'success');
      await refreshSession();
    } catch (err: any) {
      setError(err?.message || 'Could not save the store profile.');
    } finally {
      setBusy(false);
    }
  }

  async function saveSettings() {
    if (!form) return;
    setBusy(true);
    setError(null);
    try {
      await apiPut('/api/settings/general', form);
      toast('Settings saved.', 'success');
      general.refresh();
      await refreshSession();
    } catch (err: any) {
      setError(err?.message || 'Could not save these settings.');
    } finally {
      setBusy(false);
    }
  }

  async function runCloudBackup() {
    setBackupBusy(true);
    try {
      const result = await apiPost<any>('/api/backup/run', {});
      if (result.uploaded) {
        toast(`Cloud backup saved · ${result.key}`, 'success');
      } else if (result.error) {
        toast(`Local backup saved, cloud upload failed: ${result.error}`, 'error');
      } else {
        toast(`Local backup saved · ${result.local?.name}`, 'success');
      }
      cloudBackups.refresh();
      backups.refresh();
    } catch (err: any) {
      toast(err?.message || 'Backup failed.', 'error');
    } finally {
      setBackupBusy(false);
    }
  }

  async function restoreFromCloud(key: string) {
    setRestoreBusy(true);
    try {
      await apiPost('/api/backup/restore', { key });
      toast('Restarting the POS to apply the restored backup…', 'success');
      setPendingRestore(null);
      window.setTimeout(() => window.location.reload(), 2500);
    } catch (err: any) {
      toast(err?.message || 'Restore failed.', 'error');
    } finally {
      setRestoreBusy(false);
    }
  }

  async function importBackupFile(file: File) {
    setRestoreBusy(true);
    try {
      const token = localStorage.getItem('whizpos.token') || '';
      const response = await fetch('/api/backup/restore-upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/zip' },
        body: await file.arrayBuffer(),
      });
      const data: any = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data?.error || 'Import failed.');
      toast('Backup staged — restarting the POS to apply it…', 'success');
      window.setTimeout(() => window.location.reload(), 2500);
    } catch (err: any) {
      toast(err?.message || 'Import failed.', 'error');
    } finally {
      setRestoreBusy(false);
    }
  }

  async function activateLicense() {
    setLicenseBusy(true);
    try {
      await apiPost('/api/license/activate', { code: licenseCode.trim() });
      toast('License activated.', 'success');
      setLicenseCode('');
      license.refresh();
      refreshSession();
    } catch (err: any) {
      toast(err?.message || 'Activation failed.', 'error');
    } finally {
      setLicenseBusy(false);
    }
  }

  async function createBackup() {
    setBusy(true);
    try {
      const result = await apiPost('/api/settings/backup');
      toast(`Backup created · ${result.file}`, 'success');
      backups.refresh();
      stats.refresh();
    } catch (err: any) {
      toast(err?.message || 'Could not create a backup.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const sizeLabel = useMemo(() => {
    const bytes = Number(stats.data?.databaseSize || 0);
    if (!bytes) return '—';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }, [stats.data]);

  const actions =
    tab === 'backups' ? (
      <button className="btn btn-primary" onClick={createBackup} disabled={busy}>
        <FileArchive size={15} /> Back up now
      </button>
    ) : (
      <button
        className="btn btn-primary"
        onClick={tab === 'store' ? saveProfile : saveSettings}
        disabled={busy || !form}
      >
        <Save size={15} /> {busy ? 'Saving…' : 'Save changes'}
      </button>
    );

  return (
    <>
      <PageHeader
        title="Settings"
        subtitle="Store identity, tax, receipt printing, stock rules and local backups."
        actions={
          <>
            <button className="btn" onClick={() => { general.refresh(); businessData.refresh(); stats.refresh(); backups.refresh(); }}>
              <RefreshCw size={15} /> Refresh
            </button>
            {actions}
          </>
        }
      />

      <div className="stat-grid">
        <StatCard label="Store" value={business?.name || profile?.businessName || 'WhizPoint'} hint={outlet?.name || 'Main Outlet'} icon={<Store size={18} />} tone="blue" />
        <StatCard label="Currency" value={form?.currency || 'KES'} hint={`VAT ${form?.vatRate ?? 16}% inclusive`} icon={<ReceiptText size={18} />} tone="green" />
        <StatCard label="Database" value={sizeLabel} hint={`${stats.data?.counts?.receipts ?? 0} receipts · ${stats.data?.counts?.products ?? 0} products`} icon={<Database size={18} />} tone="purple" />
        <StatCard label="Backups" value={(backups.data || []).length} hint="Local snapshots on this machine" icon={<HardDrive size={18} />} tone="amber" />
      </div>

      <Tabs
        value={tab}
        onChange={(value) => setTab(value as Tab)}
        items={[
          { value: 'store', label: 'Store profile' },
          { value: 'tax', label: 'Tax & currency' },
          { value: 'printing', label: 'Printing' },
          { value: 'stock', label: 'Stock rules' },
          { value: 'backups', label: 'Backups' },
          { value: 'system', label: 'System' },
        ]}
      />

      {error ? <div className="error-box" style={{ marginBottom: 16 }}>{error}</div> : null}

      {tab === 'store' ? (
        <section className="panel">
          <div className="panel-head">
            <h3>Store identity</h3>
            <span className="pill blue" style={{ marginLeft: 'auto' }}>
              <Store size={12} /> Single outlet
            </span>
          </div>
          <div className="panel-body">
            {!profile ? (
              <LoadingBlock label="Loading store profile…" />
            ) : (
              <>
                <div className="form-grid">
                  <Field label="Business name">
                    <input className="input" value={profile.businessName} onChange={(event) => setProf('businessName', event.target.value)} />
                  </Field>
                  <Field label="Outlet name" hint="Shown on receipts and staff badges.">
                    <input className="input" value={profile.outletName} onChange={(event) => setProf('outletName', event.target.value)} />
                  </Field>
                  <Field label="KRA PIN" hint="Printed on tax receipts.">
                    <input className="input mono" value={profile.kraPin} onChange={(event) => setProf('kraPin', event.target.value)} />
                  </Field>
                  <Field label="Contact email">
                    <input className="input" type="email" value={profile.email} onChange={(event) => setProf('email', event.target.value)} />
                  </Field>
                  <Field label="Location name">
                    <input className="input" value={profile.locationName} onChange={(event) => setProf('locationName', event.target.value)} />
                  </Field>
                  <Field label="Address" hint="Shown under the business name on receipts.">
                    <input className="input" value={profile.address} onChange={(event) => setProf('address', event.target.value)} />
                  </Field>
                </div>
                <div className="alert" style={{ marginTop: 16 }}>
                  This is a single-outlet build. The outlet is locked to one store, so there is no branch switcher.
                </div>
              </>
            )}
          </div>
        </section>
      ) : null}

      {tab === 'tax' ? (
        <section className="panel">
          <div className="panel-head">
            <h3>Tax & currency</h3>
          </div>
          <div className="panel-body">
            {!form ? (
              <LoadingBlock label="Loading tax settings…" />
            ) : (
              <>
                <div className="form-grid">
                  <Field label="Currency" hint="Used across the till, receipts and reports.">
                    <select className="select" value={form.currency} onChange={(event) => set('currency', event.target.value)}>
                      {CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="VAT rate (%)" hint="Prices are VAT-inclusive; tax is broken out on receipts.">
                    <input className="input" type="number" min="0" max="100" step="0.1" value={form.vatRate} onChange={(event) => set('vatRate', event.target.value)} />
                  </Field>
                  <Field label="Receipt prefix" hint="e.g. INV gives INV-000123.">
                    <input className="input mono" value={form.receiptPrefix} onChange={(event) => set('receiptPrefix', event.target.value.toUpperCase())} />
                  </Field>
                  <Field label="Receipt footer">
                    <input className="input" value={form.receiptFooter} onChange={(event) => set('receiptFooter', event.target.value)} />
                  </Field>
                </div>
                <div className="alert" style={{ marginTop: 16 }}>
                  Changing VAT applies to new sales only. Past receipts keep the rate they were issued with.
                </div>
              </>
            )}
          </div>
        </section>
      ) : null}

      {tab === 'printing' ? (
        <section className="panel">
          <div className="panel-head">
            <h3>Receipt printing</h3>
          </div>
          <div className="panel-body">
            {!form ? (
              <LoadingBlock label="Loading printing settings…" />
            ) : (
              <>
                <div className="form-grid">
                  <Field label="Printer name" hint="Leave blank to use the system default printer.">
                    <input className="input mono" value={form.printerName} onChange={(event) => set('printerName', event.target.value)} placeholder="EPSON TM-T20III" />
                  </Field>
                  <Field label="Paper width" hint="80mm is standard; use 58mm for narrow thermal printers.">
                    <select className="select" value={String(form.printerPaperWidth || 80)} onChange={(event) => set('printerPaperWidth', Number(event.target.value))}>
                      <option value="80">80mm thermal</option>
                      <option value="58">58mm thermal</option>
                    </select>
                  </Field>
                  <Field label="Store phone" hint="Printed on receipts, next to the outlet name.">
                    <input className="input mono" value={form.phone} onChange={(event) => set('phone', event.target.value)} placeholder="0700 000 000" />
                  </Field>
                  <Field label="Store address">
                    <input className="input" value={form.address} onChange={(event) => set('address', event.target.value)} />
                  </Field>
                  <Field label="Receipt header" hint="Optional line printed under the totals, e.g. a promotion.">
                    <input className="input" value={form.receiptHeader || ''} onChange={(event) => set('receiptHeader', event.target.value)} placeholder="Karibu sana!" />
                  </Field>
                  <Field label="M-Pesa till (optional)" hint="Printed on receipts when set.">
                    <input className="input mono" value={form.mpesaTill || ''} onChange={(event) => set('mpesaTill', event.target.value)} placeholder="123456" />
                  </Field>
                  <Field label="M-Pesa paybill (optional)">
                    <input className="input mono" value={form.mpesaPaybill || ''} onChange={(event) => set('mpesaPaybill', event.target.value)} placeholder="400200" />
                  </Field>
                  <Field label="Paybill account label">
                    <input className="input" value={form.mpesaAccountNumber || ''} onChange={(event) => set('mpesaAccountNumber', event.target.value)} placeholder="Business No" />
                  </Field>
                </div>
                <div className="toggle-stack" style={{ marginTop: 16 }}>
                  <Toggle
                    checked={form.autoPrintReceipt !== false}
                    onChange={(value) => set('autoPrintReceipt', value)}
                    label="Auto-Print Receipt"
                    description="Print the receipt straight after each sale. Cashiers can also flip this from the till top bar or the checkout screen."
                  />
                  <Toggle
                    checked={!!form.silentPrint}
                    onChange={(value) => set('silentPrint', value)}
                    label="Silent printing"
                    description="Print without the Windows print dialog. Recommended for thermal receipt printers."
                  />
                  <Toggle
                    checked={form.showDeveloperFooter !== false}
                    onChange={(value) => set('showDeveloperFooter', value)}
                    label="Developer footer on receipts"
                    description="Print the 'System Designed and serviced by Whizpoint Solutions' footer."
                  />
                </div>
                <div className="alert" style={{ marginTop: 16 }}>
                  <Printer size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
                  Receipts are 80 mm thermal. If nothing prints, check the printer is connected and is the default, or
                  install it via Windows and name it above.
                </div>
              </>
            )}
          </div>
        </section>
      ) : null}

      {tab === 'stock' ? (
        <section className="panel">
          <div className="panel-head">
            <h3>Stock & sync rules</h3>
          </div>
          <div className="panel-body">
            {!form ? (
              <LoadingBlock label="Loading stock settings…" />
            ) : (
              <>
                <div className="toggle-stack">
                  <Toggle
                    checked={!!form.allowNegativeStock}
                    onChange={(value) => set('allowNegativeStock', value)}
                    label="Allow negative stock"
                    description="Let the till sell an item below zero. Leave off to block overselling."
                  />
                  <Toggle
                    checked={!!form.lowStockAlerts}
                    onChange={(value) => set('lowStockAlerts', value)}
                    label="Low stock alerts"
                    description="Surface products at or below their reorder level on the dashboard."
                  />
                  <Toggle
                    checked={!!form.autoSync}
                    onChange={(value) => set('autoSync', value)}
                    label="Automatic backoffice sync"
                    description="Push receipts and pull catalog changes in the background when linked."
                  />
                </div>
                <div className="form-grid" style={{ marginTop: 16 }}>
                  <Field
                    label="Auto sign-out after inactivity (minutes)"
                    hint="Signs the cashier out automatically after this many idle minutes. 0 disables. The app also always launches signed out."
                  >
                    <input
                      className="input"
                      type="number"
                      min="0"
                      max="120"
                      step="1"
                      value={form.idleLogoutMinutes ?? 5}
                      onChange={(event) => set('idleLogoutMinutes', Number(event.target.value))}
                    />
                  </Field>
                </div>
                <div className="alert" style={{ marginTop: 16 }}>
                  <ShieldCheck size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
                  Protected actions — line removal, quantity reduction, cart clear and voids — always require a manager
                  override and are written to the audit trail.
                </div>
              </>
            )}
          </div>
        </section>
      ) : null}

      {tab === 'backups' ? (
        <>
        <section className="panel">
          <div className="panel-head">
            <h3>Local backups</h3>
            <span className="muted small" style={{ marginLeft: 'auto' }}>
              {formatMoney(stats.data?.revenue, form?.currency || 'KES')} lifetime revenue
            </span>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Backup file</th>
                  <th style={{ textAlign: 'right' }}>Size</th>
                  <th>Created</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {(backups.data || []).map((row) => (
                  <tr key={row.file}>
                    <td className="mono small">{row.file}</td>
                    <td style={{ textAlign: 'right' }}>{(row.size / 1024).toFixed(0)} KB</td>
                    <td className="small muted">{formatDate(row.createdAt)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <a className="btn btn-sm" href={`/api/settings/backups/${encodeURIComponent(row.file)}`} onClick={(event) => event.preventDefault()}>
                        <Download size={14} /> Keep safe
                      </a>
                    </td>
                  </tr>
                ))}
                {!(backups.data || []).length ? (
                  <tr>
                    <td colSpan={4}>
                      {backups.loading ? (
                        <LoadingBlock label="Loading backups…" />
                      ) : (
                        <EmptyState
                          icon={<FileArchive size={34} />}
                          title="No backups yet"
                          description="Create a snapshot before software updates or stock counts."
                          action={
                            <button className="btn btn-primary btn-sm" onClick={createBackup}>
                              <FileArchive size={14} /> Back up now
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
            <span className="muted small">
              Backups are saved beside the database. Copy them to a USB drive or cloud folder regularly.
            </span>
          </div>
        </section>

        <section className="panel" style={{ marginTop: 16 }}>
          <div className="panel-head">
            <h3>Cloud backups</h3>
            <span className="pill blue" style={{ marginLeft: 'auto' }}>
              <CloudUpload size={12} /> R2 · auto every 3 hours · kept 7 days
            </span>
          </div>
          <div className="panel-body">
            <p className="muted small" style={{ marginTop: 0 }}>
              When linked, this till automatically backs up to the backoffice cloud every 3 hours.
              Restoring replaces the current database (a safety backup is taken first) and restarts
              the POS.
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn btn-primary" onClick={() => void runCloudBackup()} disabled={backupBusy}>
                <CloudUpload size={15} /> {backupBusy ? 'Backing up…' : 'Back up now'}
              </button>
              <label className="btn">
                <Upload size={15} /> Import backup file
                <input
                  type="file"
                  accept=".zip"
                  style={{ display: 'none' }}
                  disabled={restoreBusy}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void importBackupFile(file);
                    event.target.value = '';
                  }}
                />
              </label>
            </div>

            {pendingRestore ? (
              <div className="alert warn" style={{ marginTop: 12 }}>
                Restore <strong>{pendingRestore}</strong>? Current data will be replaced (a safety
                backup is kept) and the POS will restart.
                <div className="row" style={{ gap: 8, marginTop: 8 }}>
                  <button
                    className="btn btn-danger btn-sm"
                    disabled={restoreBusy}
                    onClick={() => void restoreFromCloud(pendingRestore)}
                  >
                    {restoreBusy ? 'Restoring…' : 'Restore now'}
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={restoreBusy}
                    onClick={() => setPendingRestore(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}

            <div className="table-wrap" style={{ marginTop: 12 }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Cloud backup</th>
                    <th style={{ textAlign: 'right' }}>Size</th>
                    <th>Created</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(cloudBackups.data?.remote || []).map((row: any) => (
                    <tr key={row.key}>
                      <td className="mono small">{String(row.key).split('/').pop()}</td>
                      <td style={{ textAlign: 'right' }}>{(row.size / 1024).toFixed(0)} KB</td>
                      <td className="small muted">{formatDate(row.lastModified)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button className="btn btn-sm" onClick={() => setPendingRestore(row.key)}>
                          Restore
                        </button>
                      </td>
                    </tr>
                  ))}
                  {cloudBackups.data && !cloudBackups.data.linked ? (
                    <tr>
                      <td colSpan={4}>
                        <EmptyState
                          icon={<CloudUpload size={30} />}
                          title="Not linked"
                          description="Link this till to your backoffice (Sync) to enable automatic cloud backups."
                        />
                      </td>
                    </tr>
                  ) : null}
                  {cloudBackups.data?.remote && !cloudBackups.data.remote.length ? (
                    <tr>
                      <td colSpan={4}>
                        <EmptyState
                          icon={<CloudUpload size={30} />}
                          title="No cloud backups yet"
                          description="Back up now, or wait for the automatic 3-hourly backup."
                        />
                      </td>
                    </tr>
                  ) : null}
                  {cloudBackups.data?.remoteError ? (
                    <tr>
                      <td colSpan={4} className="small muted">
                        {cloudBackups.data.remoteError}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {cloudBackups.loading ? <LoadingBlock label="Loading cloud backups…" /> : null}
          </div>
        </section>
        </>
      ) : null}

      {tab === 'system' ? (
        <div className="split-cols">
          <section className="panel">
            <div className="panel-head">
              <h3>System</h3>
            </div>
            <div className="panel-body">
              {!stats.data ? (
                <LoadingBlock label="Reading system stats…" />
              ) : (
                <dl className="kv">
                  <dt>Signed in as</dt>
                  <dd>{user?.name} · {user?.role}</dd>
                  <dt>Business</dt>
                  <dd>{businessData.data?.business?.name || business?.name || '—'}</dd>
                  <dt>Outlet</dt>
                  <dd>{outlet?.name || 'Main Outlet'}</dd>
                  <dt>Location</dt>
                  <dd>{location?.name || '—'}</dd>
                  <dt>Products</dt>
                  <dd>{stats.data.counts?.products ?? 0}</dd>
                  <dt>Staff accounts</dt>
                  <dd>{stats.data.counts?.users ?? 0}</dd>
                  <dt>Receipts</dt>
                  <dd>{stats.data.counts?.receipts ?? 0}</dd>
                  <dt>Stock movements</dt>
                  <dd>{stats.data.counts?.movements ?? 0}</dd>
                  <dt>Database size</dt>
                  <dd>{sizeLabel}</dd>
                  <dt>Database path</dt>
                  <dd className="mono small" style={{ wordBreak: 'break-all' }}>{stats.data.dbPath}</dd>
                </dl>
              )}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>License</h3>
              <span
                className={`pill ${license.data?.locked ? 'red' : 'green'}`}
                style={{ marginLeft: 'auto' }}
              >
                {{
                  trial: 'Free trial',
                  active: 'Active',
                  grace: 'Grace period',
                  expired: 'Expired',
                  invalid: 'Invalid key',
                  'machine-mismatch': 'Wrong machine',
                  revoked: 'Revoked',
                }[String(license.data?.state || '')] || '—'}
              </span>
            </div>
            <div className="panel-body">
              <dl className="kv">
                <dt>Plan</dt>
                <dd>{license.data?.plan || (license.data?.state === 'trial' ? 'Free trial' : '—')}</dd>
                <dt>Expires</dt>
                <dd>
                  {license.data?.expiresAt
                    ? formatDate(license.data.expiresAt)
                    : license.data?.trialEndsAt
                      ? `Trial ends ${formatDate(license.data.trialEndsAt)}`
                      : '—'}
                </dd>
                <dt>Last online check</dt>
                <dd>{license.data?.lastValidatedAt ? formatDate(license.data.lastValidatedAt) : 'Never'}</dd>
                <dt>Machine ID</dt>
                <dd className="mono small">{license.data?.machineIdShort || '—'}</dd>
              </dl>
              <div className="field" style={{ marginTop: 14 }}>
                <label>Activate with license key or voucher code</label>
                <div className="row">
                  <input
                    className="input mono"
                    value={licenseCode}
                    onChange={(event) => setLicenseCode(formatCodeInput(event.target.value))}
                    placeholder="WZP-XXXX-XXXX-XXXX-XXXX"
                    disabled={licenseBusy}
                  />
                  <button
                    className="btn btn-primary"
                    onClick={() => void activateLicense()}
                    disabled={licenseBusy || !licenseCode.trim()}
                  >
                    {licenseBusy ? 'Activating…' : 'Activate'}
                  </button>
                </div>
                <span className="field-hint">
                  Buy at checkout.whizpoint.app — vouchers redeem online against your backoffice;
                  license keys verify offline.
                </span>
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>About this build</h3>
            </div>
            <div className="panel-body">
              <div className="about-badge">
                <img className="logo-img-lg" src="/logo.png" alt="WhizPoint" />
                <div>
                  <div style={{ fontWeight: 800, fontSize: 17 }}>WhizPoint POS</div>
                  <div className="muted small">Standalone single-outlet · v1.0.0</div>
                </div>
              </div>
              <ul className="ticks" style={{ marginTop: 16 }}>
                <li>Electron desktop app with a local SQLite database.</li>
                <li>Works fully offline; syncs to the backoffice when linked.</li>
                <li>VAT-inclusive pricing with receipt breakdown.</li>
                <li>Manager-approved voids, removals and stock adjustments.</li>
                <li>Staff card sign-in with printable Code128 badges.</li>
                <li>M-Pesa STK push with simulation for testing.</li>
              </ul>
              <div className="alert" style={{ marginTop: 16 }}>
                <Settings2 size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
                Settings are stored locally and travel with the sync payload where applicable.
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
