import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Cloud,
  CloudOff,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  Plug,
  RefreshCw,
  Send,
  ServerCog,
  Unplug,
  Wifi,
} from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import { useAuth } from '../store/auth';
import { formatDate, formatDateOnly } from '../lib/format';
import { toast } from '../components/Toaster';
import {
  EmptyState,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  StatCard,
  StatusPill,
  Tabs,
  useApiData,
} from './ui';

type Tab = 'connect' | 'pair' | 'logs';

export function AdminSync() {
  const { refresh: refreshSession } = useAuth();
  const status = useApiData<any>('/api/sync/status', null);
  const [tab, setTab] = useState<Tab>('connect');
  const [busy, setBusy] = useState<string | null>(null);
  const [logsStatus, setLogsStatus] = useState('ALL');
  const logs = useApiData<any[]>(
    tab === 'logs' ? `/api/sync/logs?limit=150&status=${logsStatus}` : null,
    [],
  );

  const [url, setUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [tested, setTested] = useState<any>(null);
  const [outletId, setOutletId] = useState('');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const [pairUrl, setPairUrl] = useState('');
  const [pair, setPair] = useState<{ requestId: string; expiresAt?: string; status?: string; message?: string } | null>(null);
  const [pairing, setPairing] = useState(false);
  const pairTimer = useRef<number | null>(null);

  useEffect(() => {
    const config = status.data?.config;
    if (config?.backofficeUrl) {
      setUrl((current) => current || config.backofficeUrl);
      setPairUrl((current) => current || config.backofficeUrl);
    }
  }, [status.data]);

  useEffect(() => {
    return () => {
      if (pairTimer.current) window.clearInterval(pairTimer.current);
    };
  }, []);

  const config = status.data?.config || {};
  const linked = !!config.backofficeUrl && !!config.hasApiKey && config.mode === 'linked';
  const pending = status.data?.pending || {};

  const logsRows = useMemo(() => logs.data || [], [logs.data]);

  async function testConnection() {
    if (!url.trim()) {
      toast('Enter the backoffice URL first.', 'error');
      return;
    }
    setBusy('test');
    setTested(null);
    try {
      const result = await apiPost('/api/setup/test', { backofficeUrl: url.trim(), apiKey: apiKey.trim() || undefined });
      setTested(result);
      if (result.outlets?.length === 1) setOutletId(String(result.outlets[0].id));
      toast(`Connected to ${result.businessName || 'the backoffice'}.`, 'success');
    } catch (error: any) {
      toast(error?.message || 'Could not reach that backoffice.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function connect(mode: 'connect' | 'pair') {
    setBusy(mode);
    try {
      if (mode === 'connect') {
        const outlet = (tested?.outlets || []).find((row: any) => String(row.id) === String(outletId));
        const result = await apiPost('/api/setup/connect', {
          backofficeUrl: url.trim(),
          apiKey: apiKey.trim(),
          outletId: outletId || undefined,
          outletName: outlet?.name,
          locationId: outlet?.locationId,
          locationName: outlet?.locationName,
        });
        toast(
          `Linked to ${result.discovered?.businessName || 'the backoffice'}. Pulled ${result.sync?.pulled?.products ?? 0} products.`,
          'success',
        );
        setTested(null);
        await Promise.all([status.refresh(), refreshSession()]);
      } else {
        if (!pairUrl.trim()) {
          toast('Enter the backoffice URL to start pairing.', 'error');
          return;
        }
        const result = await apiPost('/api/setup/pair/start', { backofficeUrl: pairUrl.trim() });
        setPair({ requestId: result.requestId, expiresAt: result.expiresAt, status: 'PENDING', message: result.message });
        toast('Pairing request sent. Approve this device in the backoffice.', 'info');
        startPairing(result.requestId, pairUrl.trim());
      }
    } catch (error: any) {
      toast(error?.message || 'Could not finish linking.', 'error');
    } finally {
      setBusy(null);
    }
  }

  function startPairing(requestId: string, backofficeUrl: string) {
    if (pairTimer.current) window.clearInterval(pairTimer.current);
    setPairing(true);
    pairTimer.current = window.setInterval(async () => {
      try {
        const result = await apiGet(
          `/api/setup/pair/status?requestId=${encodeURIComponent(requestId)}&backofficeUrl=${encodeURIComponent(backofficeUrl)}`,
        );
        setPair((current) => (current ? { ...current, status: result.status } : current));
        if (result.status === 'APPROVED') {
          if (pairTimer.current) window.clearInterval(pairTimer.current);
          pairTimer.current = null;
          setPairing(false);
          setPair(null);
          toast(`Paired with ${result.credentials?.businessName || 'the backoffice'}.`, 'success');
          await Promise.all([status.refresh(), refreshSession()]);
        }
      } catch {
        /* keep polling */
      }
    }, 3000);
  }

  async function runSync(direction: 'both' | 'pull' | 'push') {
    setBusy(direction);
    try {
      const result = await apiPost('/api/sync/now', { direction });
      const pulled = result.pulled || {};
      const pushed = result.pushed || {};
      const bits = [
        direction !== 'push' ? `${pulled.products ?? 0} products pulled` : null,
        direction !== 'pull' ? `${pushed.receipts ?? 0} receipts pushed` : null,
      ].filter(Boolean);
      toast(result.success === false ? result.error || 'Sync failed.' : `Sync complete — ${bits.join(', ')}.`, result.success === false ? 'error' : 'success');
      await status.refresh();
      if (tab === 'logs') logs.refresh();
    } catch (error: any) {
      toast(error?.message || 'Sync failed. Check the backoffice URL and API key.', 'error');
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    setBusy('disconnect');
    try {
      await apiPost('/api/setup/disconnect');
      toast('Disconnected. This till works standalone again.', 'success');
      setConfirmDisconnect(false);
      setTested(null);
      await status.refresh();
    } catch (error: any) {
      toast(error?.message || 'Could not disconnect.', 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Backoffice sync"
        subtitle="Pair this till with the WhizPoint backoffice and keep stock, sales and prices in step."
        actions={
          <>
            <button className="btn" onClick={() => status.refresh()} disabled={status.loading}>
              <RefreshCw size={15} className={status.loading ? 'spin' : ''} /> Refresh
            </button>
            <button className="btn btn-primary" onClick={() => runSync('both')} disabled={!linked || !!busy}>
              <RefreshCw size={15} className={busy === 'both' ? 'spin' : ''} /> Sync now
            </button>
          </>
        }
      />

      <div className="stat-grid">
        <StatCard
          label="Link status"
          value={linked ? 'Linked' : 'Standalone'}
          hint={linked ? config.backofficeUrl : 'No backoffice connected'}
          icon={linked ? <Wifi size={18} /> : <CloudOff size={18} />}
          tone={linked ? 'green' : 'amber'}
        />
        <StatCard
          label="Last sync"
          value={config.lastSyncAt ? formatDateOnly(config.lastSyncAt) : 'Never'}
          hint={config.lastSyncAt ? new Date(config.lastSyncAt).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }) : 'Run a sync to begin'}
          icon={<Cloud size={18} />}
          tone="blue"
        />
        <StatCard
          label="Receipts to push"
          value={pending.receipts ?? 0}
          hint="Changed since last push"
          icon={<ArrowUpFromLine size={18} />}
          tone={pending.receipts ? 'amber' : 'green'}
        />
        <StatCard
          label="Catalog to pull"
          value={pending.products ?? 0}
          hint="Products changed in the backoffice"
          icon={<ArrowDownToLine size={18} />}
          tone={pending.products ? 'amber' : 'green'}
        />
      </div>

      {config.lastError ? (
        <div className="alert warn" style={{ marginBottom: 16 }}>
          Last sync error: {config.lastError}
        </div>
      ) : null}

      <Tabs
        value={tab}
        onChange={(value) => setTab(value as Tab)}
        items={[
          { value: 'connect', label: 'API key link' },
          { value: 'pair', label: 'Pairing code' },
          { value: 'logs', label: 'Sync log', count: logsRows.length },
        ]}
      />

      {tab === 'connect' ? (
        <div className="split-cols">
          <section className="panel">
            <div className="panel-head">
              <h3>Connect with an API key</h3>
              <span className={`pill ${linked ? 'green' : 'amber'}`} style={{ marginLeft: 'auto' }}>
                {linked ? <CheckCircle2 size={12} /> : <Plug size={12} />}
                {linked ? 'Linked' : 'Not linked'}
              </span>
            </div>
            <div className="panel-body">
              {linked ? (
                <>
                  <dl className="kv">
                    <dt>Backoffice</dt>
                    <dd className="mono small" style={{ wordBreak: 'break-all' }}>
                      {config.backofficeUrl}
                    </dd>
                    <dt>Business</dt>
                    <dd>{config.cloudBusinessId || '—'}</dd>
                    <dt>Outlet</dt>
                    <dd>{config.cloudOutletName || config.cloudOutletId || 'Auto'}</dd>
                    <dt>Device</dt>
                    <dd className="mono small">{config.deviceId}</dd>
                    <dt>Last push</dt>
                    <dd>{config.lastPushAt && !config.lastPushAt.startsWith('1970') ? formatDate(config.lastPushAt) : 'Never'}</dd>
                    <dt>Last pull</dt>
                    <dd>{config.lastPullAt && !config.lastPullAt.startsWith('1970') ? formatDate(config.lastPullAt) : 'Never'}</dd>
                  </dl>

                  <div className="sync-actions">
                    <button className="btn" onClick={() => runSync('pull')} disabled={!!busy}>
                      <ArrowDownToLine size={15} /> Pull catalog
                    </button>
                    <button className="btn" onClick={() => runSync('push')} disabled={!!busy}>
                      <ArrowUpFromLine size={15} /> Push receipts
                    </button>
                    <button className="btn btn-primary" onClick={() => runSync('both')} disabled={!!busy}>
                      <RefreshCw size={15} className={busy === 'both' ? 'spin' : ''} /> Full sync
                    </button>
                  </div>

                  <button className="btn btn-danger" style={{ marginTop: 18 }} onClick={() => setConfirmDisconnect(true)}>
                    <Unplug size={15} /> Disconnect this till
                  </button>
                </>
              ) : (
                <>
                  <div className="alert" style={{ marginBottom: 16 }}>
                    Copy the backoffice base URL and an API key from <strong>Backoffice → Settings → Devices</strong>.
                    Use <span className="mono">https://</span> for a hosted backoffice.
                  </div>
                  <div className="form-grid">
                    <Field label="Backoffice URL" hint="The address where the WhizPoint backoffice is running.">
                      <input className="input mono" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://pos.example.co.ke" />
                    </Field>
                    <Field label="API key" hint="Issued by the backoffice for this device.">
                      <input className="input mono" type="password" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="wp_live_…" />
                    </Field>
                  </div>

                  {tested ? (
                    <div className="alert ok" style={{ marginTop: 14 }}>
                      <CheckCircle2 size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
                      Found <strong>{tested.businessName || 'the business'}</strong> · {tested.counts?.products || 0} products ·{' '}
                      {tested.counts?.users || 0} users.
                      {(tested.outlets || []).length > 1 ? (
                        <div style={{ marginTop: 10 }}>
                          <Field label="Bind this till to an outlet">
                            <select className="select" value={outletId} onChange={(event) => setOutletId(event.target.value)}>
                              <option value="">Choose an outlet…</option>
                              {(tested.outlets || []).map((outlet: any) => (
                                <option key={outlet.id} value={outlet.id}>
                                  {outlet.name}
                                </option>
                              ))}
                            </select>
                          </Field>
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="sync-actions" style={{ marginTop: 16 }}>
                    <button className="btn" onClick={testConnection} disabled={!!busy || !url.trim()}>
                      {busy === 'test' ? <Loader2 size={15} className="spin" /> : <ServerCog size={15} />} Test connection
                    </button>
                    <button
                      className="btn btn-primary"
                      onClick={() => connect('connect')}
                      disabled={!!busy || !url.trim() || !apiKey.trim() || ((tested?.outlets || []).length > 1 && !outletId)}
                    >
                      {busy === 'connect' ? <Loader2 size={15} className="spin" /> : <Link2 size={15} />} Link this till
                    </button>
                  </div>
                </>
              )}
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>How sync works</h3>
            </div>
            <div className="panel-body">
              <ol className="steps">
                <li>
                  <strong>Catalog in, receipts out.</strong> Products, prices and staff come down from the backoffice;
                  sales and stock movements go up.
                </li>
                <li>
                  <strong>Safe to work offline.</strong> The till keeps selling if the link drops. Changes queue and
                  flush on the next successful sync.
                </li>
                <li>
                  <strong>Single outlet.</strong> This build is locked to one outlet. Multi-branch switching is
                  deliberately removed.
                </li>
                <li>
                  <strong>Idempotent.</strong> Each receipt carries a client reference so a retry never double-books a
                  sale.
                </li>
              </ol>
              <div className="alert" style={{ marginTop: 16 }}>
                <KeyRound size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
                Keys are stored only on this machine in the app config. Rotate them in the backoffice if a device is
                lost.
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {tab === 'pair' ? (
        <div className="split-cols">
          <section className="panel">
            <div className="panel-head">
              <h3>Pair with an approval code</h3>
            </div>
            <div className="panel-body">
              <div className="form-grid">
                <Field label="Backoffice URL" hint="Approval happens in the backoffice device list.">
                  <input
                    className="input mono"
                    value={pairUrl}
                    onChange={(event) => setPairUrl(event.target.value)}
                    placeholder="https://pos.example.co.ke"
                  />
                </Field>
              </div>
              <button
                className="btn btn-primary btn-block"
                style={{ marginTop: 16 }}
                onClick={() => connect('pair')}
                disabled={pairing || !!busy}
              >
                {pairing ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
                {pairing ? 'Waiting for approval…' : 'Request pairing'}
              </button>

              {pair ? (
                <div className="pair-box">
                  <div className="pair-code mono">{pair.requestId.slice(0, 8).toUpperCase()}</div>
                  <div className="muted small" style={{ textAlign: 'center' }}>
                    {pair.message || 'Approve this device in the backoffice to finish pairing.'}
                  </div>
                  <div style={{ textAlign: 'center', marginTop: 8 }}>
                    <StatusPill status={pair.status || 'PENDING'} />
                  </div>
                  {pair.expiresAt ? (
                    <div className="muted small" style={{ textAlign: 'center', marginTop: 6 }}>
                      Expires {formatDate(pair.expiresAt)}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="alert" style={{ marginTop: 16 }}>
                Pairing is the easiest option when you do not have an API key yet. The backoffice issues credentials
                automatically once an admin approves the request.
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <h3>Before you pair</h3>
            </div>
            <div className="panel-body">
              <ul className="ticks">
                <li>This till can reach the backoffice URL over the network.</li>
                <li>You are signed in here as an administrator or manager.</li>
                <li>An admin is ready to approve the request in the backoffice.</li>
                <li>The backoffice has an outlet ready for this till.</li>
              </ul>
              <div className="alert warn" style={{ marginTop: 16 }}>
                <ExternalLink size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
                If the backoffice runs on the same machine, use its local network address rather than{' '}
                <span className="mono">localhost</span> so other devices can reach it.
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {tab === 'logs' ? (
        <section className="panel">
          <div className="panel-body" style={{ paddingBottom: 0 }}>
            <div className="toolbar">
              <select className="select" style={{ width: 170 }} value={logsStatus} onChange={(event) => setLogsStatus(event.target.value)}>
                <option value="ALL">All statuses</option>
                <option value="SUCCESS">Success</option>
                <option value="FAILED">Failed</option>
                <option value="PARTIAL">Partial</option>
              </select>
              <div className="spacer" />
              <button className="btn btn-sm" onClick={() => logs.refresh()}>
                <RefreshCw size={14} className={logs.loading ? 'spin' : ''} /> Refresh
              </button>
            </div>
          </div>
          <div className="table-wrap" style={{ marginTop: 12 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Records</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {logsRows.map((row) => (
                  <tr key={row.id}>
                    <td className="small muted">{formatDate(row.createdAt)}</td>
                    <td>
                      <span className="pill">{row.type}</span>
                    </td>
                    <td>
                      <StatusPill status={row.status} />
                    </td>
                    <td style={{ textAlign: 'right' }}>{row.recordCount ?? '—'}</td>
                    <td className="small">
                      {row.message || (row.details ? JSON.stringify(row.details).slice(0, 90) : '—')}
                    </td>
                  </tr>
                ))}
                {!logsRows.length ? (
                  <tr>
                    <td colSpan={5}>
                      {logs.loading ? (
                        <LoadingBlock label="Loading sync log…" />
                      ) : (
                        <EmptyState icon={<Cloud size={34} />} title="No sync activity yet" description="Run a sync to see the history here." />
                      )}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {confirmDisconnect ? (
        <Modal
          title="Disconnect this till"
          subtitle={config.backofficeUrl}
          onClose={() => setConfirmDisconnect(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmDisconnect(false)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={disconnect} disabled={busy === 'disconnect'}>
                <Unplug size={15} /> Disconnect
              </button>
            </>
          }
        >
          <div className="alert warn">
            The till will keep selling offline with the data it already has. Nothing is deleted. You can link it again
            at any time.
          </div>
        </Modal>
      ) : null}
    </>
  );
}
