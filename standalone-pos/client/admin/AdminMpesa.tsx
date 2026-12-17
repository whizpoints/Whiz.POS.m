import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  CheckCircle2,
  Link2,
  RefreshCw,
  Save,
  Smartphone,
  Terminal,
  Wallet,
  Zap,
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
  SearchInput,
  StatCard,
  StatusPill,
  Tabs,
  Toggle,
  useApiData,
} from './ui';

export function AdminMpesa() {
  const { business } = useAuth();
  const navigate = useNavigate();
  const currency = business?.settings?.currency || 'KES';
  const config = useApiData<any>('/api/mpesa/config', null);
  const [tab, setTab] = useState<'settings' | 'transactions'>('settings');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const transactions = useApiData<any[]>(
    `/api/mpesa/transactions?limit=200&status=${statusFilter}${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`,
    [],
  );

  const [form, setForm] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<any>(null);
  const [diagBusy, setDiagBusy] = useState(false);

  const linked = !!config.data?.linked;

  useEffect(() => {
    if (!config.data) return;
    setForm({
      merchantType: config.data.merchantType || 'BUY_GOODS',
      tillNumber: config.data.tillNumber || '',
      paybillNumber: config.data.paybillNumber || '',
      accountReference: config.data.accountReference || '',
      environment: config.data.environment || 'sandbox',
      shortcode: config.data.shortcode || '',
      consumerKey: '',
      consumerSecret: '',
      passkey: '',
      stkEnabled: config.data.stkEnabled !== false,
      c2bEnabled: config.data.c2bEnabled !== false,
    });
  }, [config.data]);

  const txRows = useMemo(() => transactions.data || [], [transactions.data]);
  const summary = useMemo(
    () => ({
      linked: txRows.filter((row) => row.status === 'LINKED').length,
      unlinked: txRows.filter((row) => row.status !== 'LINKED').length,
      total: txRows.reduce((sum, row) => sum + Number(row.amount || 0), 0),
      configured: !!config.data?.configured,
    }),
    [txRows, config.data],
  );

  function set<K extends string>(key: K, value: any) {
    setForm((current: any) => ({ ...current, [key]: value }));
  }

  async function saveConfig() {
    if (!form || linked) return;
    setBusy(true);
    setError(null);
    try {
      const payload: any = { ...form };
      // Empty credential boxes mean "keep the stored value".
      if (!payload.consumerKey) delete payload.consumerKey;
      if (!payload.consumerSecret) delete payload.consumerSecret;
      if (!payload.passkey) delete payload.passkey;
      await apiPut('/api/mpesa/config', payload);
      toast('M-Pesa settings saved.', 'success');
      config.refresh();
    } catch (err: any) {
      setError(err?.message || 'Could not save the M-Pesa settings.');
    } finally {
      setBusy(false);
    }
  }

  async function runDiagnostics() {
    setDiagBusy(true);
    try {
      const result = await apiGet<any>('/api/mpesa/diagnose');
      setDiagnostics(result);
    } catch (err: any) {
      toast(err?.message || 'Diagnostics failed.', 'error');
    } finally {
      setDiagBusy(false);
    }
  }

  async function registerCallbacks() {
    setError(null);
    try {
      const result = await apiPost<any>('/api/mpesa/register-callbacks', {});
      const description =
        result?.daraja?.ResponseDescription || result?.daraja?.responseDescription;
      const urlNote = result?.daraja?.confirmationUrl
        ? ` Confirmation URL: ${result.daraja.confirmationUrl}`
        : '';
      toast(
        description
          ? `Callbacks registered with Safaricom: ${description}.${urlNote}`
          : 'M-Pesa callbacks registered with Safaricom.',
        'success',
      );
    } catch (err: any) {
      toast(err?.message || 'Could not register the callbacks.', 'error');
    }
  }

  async function consume(tx: any) {
    try {
      await apiPost(`/api/mpesa/transactions/${tx.id}/consume`, { receiptRef: '' });
      toast(`Transaction ${tx.transactionId} marked as reconciled.`, 'success');
      transactions.refresh();
    } catch (err: any) {
      toast(err?.message || 'Could not reconcile that transaction.', 'error');
    }
  }

  const subtitle = linked
    ? 'Payments are processed by your linked backoffice — Daraja runs there over HTTPS.'
    : summary.configured
      ? 'Local Daraja mode — STK pushes go straight to the customer phone.'
      : 'Not set up yet — link this till to your backoffice, or add Daraja credentials below.';

  return (
    <>
      <PageHeader
        title="M-Pesa"
        subtitle={subtitle}
        actions={
          <>
            <button className="btn" onClick={() => config.refresh()} disabled={config.loading}>
              <RefreshCw size={15} className={config.loading ? 'spin' : ''} /> Refresh
            </button>
            {tab === 'settings' && !linked ? (
              <button className="btn btn-primary" onClick={saveConfig} disabled={busy || !form}>
                <Save size={15} /> Save settings
              </button>
            ) : null}
          </>
        }
      />

      <div className="stat-grid">
        <StatCard
          label="Mode"
          value={linked ? 'Backoffice' : summary.configured ? 'Local Daraja' : 'Not set up'}
          hint={
            linked
              ? config.data?.backofficeUrl || 'Linked backoffice'
              : summary.configured
                ? `Shortcode ${config.data?.shortcode || '—'}`
                : 'Link Sync or add credentials'
          }
          icon={<Smartphone size={18} />}
          tone={linked || summary.configured ? 'green' : 'amber'}
        />
        <StatCard label="Reconciled" value={summary.linked} hint="Linked to sales" icon={<CheckCircle2 size={18} />} tone="green" />
        <StatCard label="Unmatched" value={summary.unlinked} hint="Awaiting reconciliation" icon={<Wallet size={18} />} tone={summary.unlinked ? 'amber' : 'blue'} />
        <StatCard label="Recent value" value={formatMoney(summary.total, currency)} hint={`${txRows.length} transactions shown`} icon={<Zap size={18} />} tone="purple" />
      </div>

      <Tabs
        value={tab}
        onChange={(value) => setTab(value as any)}
        items={[
          { value: 'settings', label: 'Settings' },
          { value: 'transactions', label: 'Transactions', count: txRows.length },
        ]}
      />

      {tab === 'settings' ? (
        <section className="panel">
          <div className="panel-head">
            <h3>{linked ? 'Backoffice M-Pesa' : 'Daraja configuration'}</h3>
            <span className="pill blue" style={{ marginLeft: 'auto' }}>
              <Terminal size={12} /> {config.data?.environment || 'sandbox'}
            </span>
          </div>
          <div className="panel-body">
            {config.loading && !config.data ? (
              <LoadingBlock label="Loading M-Pesa settings…" />
            ) : linked ? (
              <>
                {!config.data?.cloudBusinessId ? (
                  <div className="alert" style={{ marginBottom: 16 }}>
                    This till is linked but its backoffice business could not be resolved yet. Open
                    Sync settings and reconnect — M-Pesa details load once the business is known.
                  </div>
                ) : null}
                <div className="alert ok" style={{ marginBottom: 16 }}>
                  <Link2 size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
                  This till is linked to <span className="mono">{config.data?.backofficeUrl}</span>.
                  STK pushes and Daraja callbacks are handled by the backoffice, and transactions
                  sync back here automatically.
                </div>
                <dl className="kv">
                  <dt>Business</dt>
                  <dd className="mono small">{config.data?.cloudBusinessId || '—'}</dd>
                  <dt>Location</dt>
                  <dd>{config.data?.cloudLocationName || '—'}</dd>
                  <dt>Shortcode</dt>
                  <dd className="mono">{config.data?.shortcode || 'Not configured in backoffice'}</dd>
                  <dt>Callback address</dt>
                  <dd className="mono small">{config.data?.callbackBaseUrl || '—'}</dd>
                  <dt>Till / Paybill</dt>
                  <dd className="mono">
                    {[config.data?.tillNumber, config.data?.paybillNumber].filter(Boolean).join(' / ') || '—'}
                  </dd>
                  <dt>STK push</dt>
                  <dd>{config.data?.stkEnabled === false ? 'Disabled in backoffice' : 'Enabled'}</dd>
                </dl>
                <div className="alert" style={{ marginTop: 16 }}>
                  Daraja credentials live in the backoffice only — never on the till. Change them in
                  the web portal under M-Pesa settings for this business.
                </div>
                <div className="row" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
                  <button className="btn" onClick={() => navigate('/admin/sync')}>
                    <Link2 size={15} /> Open Sync settings
                  </button>
                  <button className="btn btn-primary" onClick={() => void registerCallbacks()}>
                    <Link2 size={15} /> Register M-Pesa callbacks
                  </button>
                  <button className="btn" onClick={() => void runDiagnostics()} disabled={diagBusy}>
                    <Activity size={15} /> {diagBusy ? 'Checking…' : 'Run diagnostics'}
                  </button>
                </div>
                {diagnostics ? (
                  <dl className="kv" style={{ marginTop: 12 }}>
                    <dt>Backoffice</dt>
                    <dd className="mono small">{diagnostics.backofficeUrl || '—'}</dd>
                    <dt>Cloud business</dt>
                    <dd className="mono small">{diagnostics.cloudBusinessId || '—'}</dd>
                    <dt>Callback address</dt>
                    <dd className="mono small">{diagnostics.callbackBaseUrl || '—'}</dd>
                    <dt>Shortcode</dt>
                    <dd className="mono">{diagnostics.shortcode || '—'}</dd>
                    <dt>Config probe</dt>
                    <dd>
                      {diagnostics.configProbe
                        ? diagnostics.configProbe.ok
                          ? `OK (HTTP ${diagnostics.configProbe.status})`
                          : `Failed (HTTP ${diagnostics.configProbe.status ?? 'network'})`
                        : '—'}
                    </dd>
                    <dt>Payment ledger probe</dt>
                    <dd>
                      {diagnostics.search
                        ? diagnostics.search.ok
                          ? `Reachable — ${diagnostics.search.count} recent payments visible`
                          : `Failed (HTTP ${diagnostics.search.status ?? 'network'})`
                        : '—'}
                    </dd>
                    <dt>Phone-search probe</dt>
                    <dd>
                      {diagnostics.searchWithPhoneQuery
                        ? diagnostics.searchWithPhoneQuery.ok
                          ? `OK — ${diagnostics.searchWithPhoneQuery.count} match(es) for a known payer number`
                          : `Failed (HTTP ${diagnostics.searchWithPhoneQuery.status ?? 'network'})`
                        : '—'}
                    </dd>
                    <dt>Realtime socket</dt>
                    <dd>
                      {diagnostics.socket
                        ? diagnostics.socket.connected
                          ? 'Connected'
                          : 'Not connected (payments still arrive via polling)'
                        : '—'}
                    </dd>
                    <dt>Local payment mirror (1h)</dt>
                    <dd>{diagnostics.localMirrorCount ?? '—'}</dd>
                    {diagnostics.error ? (
                      <>
                        <dt>Issue</dt>
                        <dd>{diagnostics.error}</dd>
                      </>
                    ) : null}
                  </dl>
                ) : null}
              </>
            ) : form ? (
              <>
                {error ? <div className="error-box" style={{ marginBottom: 14 }}>{error}</div> : null}
                <div className="form-grid">
                  <Field label="Merchant type">
                    <select className="select" value={form.merchantType} onChange={(event) => set('merchantType', event.target.value)}>
                      <option value="BUY_GOODS">Buy Goods — Till number</option>
                      <option value="PAYBILL">Paybill</option>
                    </select>
                  </Field>
                  <Field label="Environment">
                    <select className="select" value={form.environment} onChange={(event) => set('environment', event.target.value)}>
                      <option value="sandbox">Sandbox</option>
                      <option value="production">Production</option>
                    </select>
                  </Field>
                  <Field label="Till number">
                    <input className="input mono" value={form.tillNumber} onChange={(event) => set('tillNumber', event.target.value)} placeholder="e.g. 6012345" />
                  </Field>
                  <Field label="Paybill number">
                    <input className="input mono" value={form.paybillNumber} onChange={(event) => set('paybillNumber', event.target.value)} placeholder="e.g. 247247" />
                  </Field>
                  <Field label="Shortcode">
                    <input className="input mono" value={form.shortcode} onChange={(event) => set('shortcode', event.target.value)} />
                  </Field>
                  <Field label="Account reference">
                    <input className="input" value={form.accountReference} onChange={(event) => set('accountReference', event.target.value)} placeholder="e.g. WHIZPOINT" />
                  </Field>
                  <Field label="Consumer key" hint="Leave blank to keep the stored key.">
                    <input className="input mono" value={form.consumerKey} onChange={(event) => set('consumerKey', event.target.value)} placeholder={config.data?.hasConsumerKey ? '•••• stored ••••' : ''} />
                  </Field>
                  <Field label="Consumer secret" hint="Leave blank to keep the stored secret.">
                    <input className="input mono" type="password" value={form.consumerSecret} onChange={(event) => set('consumerSecret', event.target.value)} placeholder={config.data?.hasConsumerSecret ? '•••• stored ••••' : ''} />
                  </Field>
                  <Field label="Passkey" hint="Leave blank to keep the stored passkey.">
                    <input className="input mono" type="password" value={form.passkey} onChange={(event) => set('passkey', event.target.value)} placeholder={config.data?.hasPasskey ? '•••• stored ••••' : ''} />
                  </Field>
                </div>

                <div className="toggle-stack">
                  <Toggle checked={form.stkEnabled} onChange={(value) => set('stkEnabled', value)} label="STK push enabled" description="Allow the till to request payment on the customer's phone." />
                  <Toggle checked={form.c2bEnabled} onChange={(value) => set('c2bEnabled', value)} label="Customer-to-business enabled" description="Show M-Pesa Pay Bill / Till details on the receipt." />
                </div>

                <div className="alert" style={{ marginTop: 16 }}>
                  Recommended: link this till under <strong>Sync</strong> so your backoffice runs
                  Daraja for you over HTTPS and credentials never sit on the till. Local credentials
                  need a public HTTPS <span className="mono">/api/mpesa/callback/stk</span> callback
                  for production.
                </div>
              </>
            ) : (
              <EmptyState icon={<Smartphone size={34} />} title="Could not load M-Pesa settings" description="Try refreshing the page." />
            )}
          </div>
        </section>
      ) : null}

      {tab === 'transactions' ? (
        <section className="panel">
          <div className="panel-body" style={{ paddingBottom: 0 }}>
            <div className="toolbar">
              <div style={{ width: 280 }}>
                <SearchInput value={search} onChange={setSearch} placeholder="M-Pesa code, phone, name…" />
              </div>
              <select className="select" style={{ width: 160 }} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="ALL">All statuses</option>
                <option value="LINKED">Reconciled</option>
                <option value="UNLINKED">Unmatched</option>
              </select>
              <div className="spacer" />
              <button className="btn btn-sm" onClick={() => transactions.refresh()}>
                <RefreshCw size={14} className={transactions.loading ? 'spin' : ''} /> Refresh
              </button>
            </div>
          </div>
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>M-Pesa code</th>
                  <th>Phone</th>
                  <th>Customer</th>
                  <th>When</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {txRows.map((row) => (
                  <tr key={row.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{row.transactionId}</td>
                    <td className="mono small">{row.phoneNumber || '—'}</td>
                    <td className="small">{row.customerName || '—'}</td>
                    <td className="small muted">{formatDate(row.timestamp)}</td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(row.amount, currency)}</td>
                    <td>
                      <StatusPill status={row.status} />
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {row.status !== 'LINKED' ? (
                        <button className="btn btn-sm" onClick={() => consume(row)}>
                          Reconcile
                        </button>
                      ) : (
                        <span className="muted small">Linked</span>
                      )}
                    </td>
                  </tr>
                ))}
                {!txRows.length ? (
                  <tr>
                    <td colSpan={7}>
                      {transactions.loading ? (
                        <LoadingBlock label="Loading transactions…" />
                      ) : (
                        <EmptyState icon={<Wallet size={34} />} title="No M-Pesa transactions" description="Payments taken at the till will appear here." />
                      )}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  );
}
