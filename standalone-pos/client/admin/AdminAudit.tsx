import { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  History,
  RefreshCw,
  SearchX,
  ShieldAlert,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { formatDate, formatMoney, formatQty } from '../lib/format';
import { useAuth } from '../store/auth';
import {
  downloadCsv,
  EmptyState,
  LoadingBlock,
  Modal,
  PageHeader,
  SearchInput,
  StatCard,
  Tabs,
  useApiData,
} from './ui';

type Range = 'today' | 'week' | 'month' | 'all';

const RANGE_DAYS: Record<Range, number> = { today: 0, week: 6, month: 29, all: 3650 };

const ACTION_LABELS: Record<string, string> = {
  REMOVE_ITEM: 'Line removed from cart',
  REDUCE_QUANTITY: 'Quantity reduced',
  CLEAR_CART: 'Cart cleared',
  VOID_SALE: 'Sale voided',
  STOCK_ADJUST: 'Stock adjusted',
  PRODUCT_DELETE: 'Product removed',
  PRICE_CHANGE: 'Price changed',
  MANAGER_OVERRIDE: 'Manager override',
};

function actionLabel(action: string) {
  const key = String(action || '').toUpperCase();
  return ACTION_LABELS[key] || key.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

function toneFor(action: string) {
  const key = String(action || '').toUpperCase();
  if (key.includes('VOID') || key.includes('REMOVE') || key.includes('DELETE')) return 'red';
  if (key.includes('REDUCE') || key.includes('CLEAR') || key.includes('ADJUST')) return 'amber';
  return 'blue';
}

export function AdminAudit() {
  const { business } = useAuth();
  const currency = business?.settings?.currency || 'KES';
  const [range, setRange] = useState<Range>('week');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('ALL');
  const [detail, setDetail] = useState<any>(null);

  const from = useMemo(() => {
    const date = new Date();
    date.setDate(date.getDate() - RANGE_DAYS[range]);
    date.setHours(0, 0, 0, 0);
    return date.toISOString();
  }, [range]);

  const actions = useApiData<any[]>('/api/audit/actions', []);
  const path = useMemo(() => {
    const params = new URLSearchParams({ from, action, limit: '300' });
    if (search.trim()) params.set('search', search.trim());
    return `/api/audit?${params.toString()}`;
  }, [from, action, search]);
  const { data, loading, refresh } = useApiData<any[]>(path, []);

  const rows = data || [];
  const summary = useMemo(() => {
    const byAction = new Map<string, number>();
    const managers = new Set<string>();
    const cashiers = new Set<string>();
    let value = 0;
    for (const row of rows) {
      const key = String(row.action || '').toUpperCase();
      byAction.set(key, (byAction.get(key) || 0) + 1);
      if (row.managerName) managers.add(String(row.managerName));
      if (row.cashierName) cashiers.add(String(row.cashierName));
      value += Number(row.amount || 0);
    }
    return { total: rows.length, managers: managers.size, cashiers: cashiers.size, value };
  }, [rows]);

  function exportCsv() {
    downloadCsv('audit-trail.csv', rows, [
      { key: 'createdAt', label: 'When' },
      { key: 'action', label: 'Action' },
      { key: 'productName', label: 'Product' },
      { key: 'quantity', label: 'Qty' },
      { key: 'amount', label: 'Amount' },
      { key: 'cashierName', label: 'Cashier' },
      { key: 'managerName', label: 'Authorized by' },
      { key: 'managerRole', label: 'Manager role' },
      { key: 'reason', label: 'Reason' },
    ]);
  }

  return (
    <>
      <PageHeader
        title="Audit trail"
        subtitle="Every protected action, who asked for it and which manager approved it."
        actions={
          <>
            <button className="btn" onClick={exportCsv} disabled={!rows.length}>
              <Download size={15} /> Export CSV
            </button>
            <button className="btn" onClick={() => refresh()} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'spin' : ''} /> Refresh
            </button>
          </>
        }
      />

      <div className="stat-grid">
        <StatCard label="Actions logged" value={summary.total} hint="In the selected range" icon={<ShieldCheck size={18} />} tone="blue" />
        <StatCard label="Managers involved" value={summary.managers} hint="Approved these actions" icon={<UserRound size={18} />} tone="green" />
        <StatCard label="Cashiers involved" value={summary.cashiers} hint="Requested the changes" icon={<History size={18} />} tone="purple" />
        <StatCard label="Value touched" value={formatMoney(summary.value, currency)} hint="Voids, removals and adjustments" icon={<ShieldAlert size={18} />} tone={summary.value ? 'amber' : 'blue'} />
      </div>

      <section className="panel">
        <div className="panel-body" style={{ paddingBottom: 0 }}>
          <div className="toolbar">
            <Tabs
              value={range}
              onChange={(value) => setRange(value as Range)}
              items={[
                { value: 'today', label: 'Today' },
                { value: 'week', label: '7 days' },
                { value: 'month', label: '30 days' },
                { value: 'all', label: 'All time' },
              ]}
            />
            <div style={{ width: 260 }}>
              <SearchInput value={search} onChange={setSearch} placeholder="Product, reason, cashier, manager…" />
            </div>
            <select className="select" style={{ width: 210 }} value={action} onChange={(event) => setAction(event.target.value)}>
              <option value="ALL">All actions</option>
              {(actions.data || []).map((row: any) => (
                <option key={row.action} value={row.action}>
                  {actionLabel(row.action)} ({row.count})
                </option>
              ))}
            </select>
            <div className="spacer" />
            <span className="muted small">{rows.length} entries</span>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Action</th>
                <th>Product</th>
                <th style={{ textAlign: 'right' }}>Qty</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
                <th>Cashier</th>
                <th>Authorized by</th>
                <th style={{ textAlign: 'right' }}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="small muted">{formatDate(row.createdAt)}</td>
                  <td>
                    <span className={`pill ${toneFor(row.action)}`}>{actionLabel(row.action)}</span>
                  </td>
                  <td style={{ fontWeight: 600 }}>
                    {row.productName || '—'}
                    {row.reason ? <div className="muted small">{row.reason}</div> : null}
                  </td>
                  <td style={{ textAlign: 'right' }}>{row.quantity === null ? '—' : formatQty(row.quantity)}</td>
                  <td style={{ textAlign: 'right' }}>{row.amount === null ? '—' : formatMoney(row.amount, currency)}</td>
                  <td className="small">{row.cashierName || '—'}</td>
                  <td className="small">
                    {row.managerName ? (
                      <>
                        <div style={{ fontWeight: 600 }}>{row.managerName}</div>
                        <div className="muted small">{row.managerRole || 'MANAGER'}</div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="icon-btn" title="View details" onClick={() => setDetail(row)}>
                      <Eye size={15} />
                    </button>
                  </td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={8}>
                    {loading ? (
                      <LoadingBlock label="Loading audit trail…" />
                    ) : (
                      <EmptyState
                        icon={<SearchX size={34} />}
                        title="No protected actions in this range"
                        description="Voids, line removals and stock adjustments show up here with the approving manager."
                      />
                    )}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span className="muted small">Audit entries are immutable. They travel with the backoffice sync.</span>
        </div>
      </section>

      {detail ? (
        <Modal
          title={actionLabel(detail.action)}
          subtitle={formatDate(detail.createdAt)}
          onClose={() => setDetail(null)}
          footer={
            <button className="btn" onClick={() => setDetail(null)}>
              Close
            </button>
          }
        >
          <dl className="kv">
            <dt>Action</dt>
            <dd>{actionLabel(detail.action)}</dd>
            <dt>Product</dt>
            <dd>{detail.productName || '—'}</dd>
            <dt>Quantity</dt>
            <dd>{detail.quantity === null ? '—' : formatQty(detail.quantity)}</dd>
            <dt>Amount</dt>
            <dd>{detail.amount === null ? '—' : formatMoney(detail.amount, currency)}</dd>
            <dt>Cashier</dt>
            <dd>{detail.cashierName || detail.cashierId || '—'}</dd>
            <dt>Authorized by</dt>
            <dd>
              {detail.managerName || '—'}
              {detail.managerRole ? ` · ${detail.managerRole}` : ''}
            </dd>
            <dt>Reason</dt>
            <dd>{detail.reason || '—'}</dd>
            <dt>Entity</dt>
            <dd className="mono small">
              {detail.entityType || '—'} {detail.entityId ? `· ${detail.entityId}` : ''}
            </dd>
          </dl>
          {detail.metadata ? (
            <pre className="json-block">{JSON.stringify(detail.metadata, null, 2)}</pre>
          ) : null}
        </Modal>
      ) : null}
    </>
  );
}
