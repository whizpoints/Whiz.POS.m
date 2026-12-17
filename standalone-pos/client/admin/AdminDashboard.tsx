import {
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  CalendarDays,
  ReceiptText,
  RefreshCw,
  ShoppingBag,
  Store,
  UsersRound,
  Wallet,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { formatMoney, formatQty, todayIso } from '../lib/format';
import {
  EmptyState,
  LoadingBlock,
  Money,
  PageHeader,
  StatCard,
  StatusPill,
  useApiData,
} from './ui';
import { useState } from 'react';

const METHOD_COLORS: Record<string, string> = {
  CASH: '#22c55e',
  MPESA: '#38bdf8',
  CARD: '#a78bfa',
  OTHER: '#f59e0b',
};

export function AdminDashboard() {
  const navigate = useNavigate();
  const { business } = useAuth();
  const currency = business?.settings?.currency || 'KES';
  const [date, setDate] = useState(todayIso());
  const summary = useApiData<any>(`/api/dashboard/summary?date=${date}`);
  const sync = useApiData<any>('/api/sync/status');
  const data = summary.data;

  const maxTrend = Math.max(1, ...(data?.trend || []).map((row: any) => Number(row.gross || 0)));
  const paymentTotal = Math.max(
    1,
    (data?.paymentMix || []).reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0),
  );

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={`${data?.business?.name || business?.name || 'WhizPoint Supermarket'} · ${
          data?.outlet?.name || 'Main Outlet'
        }`}
        actions={
          <>
            <label className="date-field">
              <CalendarDays size={15} />
              <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </label>
            <button className="btn" onClick={() => summary.refresh()} disabled={summary.loading}>
              <RefreshCw size={15} className={summary.loading ? 'spin' : ''} /> Refresh
            </button>
            <button className="btn btn-primary" onClick={() => navigate('/pos')}>
              <Store size={16} /> New sale
            </button>
          </>
        }
      />

      {summary.loading && !data ? (
        <LoadingBlock label="Reading today’s numbers…" />
      ) : (
        <>
          <div className="stat-grid">
            <StatCard
              label="Gross sales"
              value={<Money value={data?.today?.gross || 0} currency={currency} />}
              hint={`${data?.today?.count || 0} paid transactions`}
              icon={<Wallet size={18} />}
              tone="green"
            />
            <StatCard
              label="Transactions"
              value={data?.today?.count || 0}
              hint={`Average basket ${formatMoney(data?.today?.averageBasket || 0, currency)}`}
              icon={<ReceiptText size={18} />}
              tone="blue"
            />
            <StatCard
              label="VAT collected"
              value={<Money value={data?.today?.vat || 0} currency={currency} />}
              hint={`Net sales ${formatMoney(data?.today?.net || 0, currency)}`}
              icon={<ShoppingBag size={18} />}
              tone="purple"
            />
            <StatCard
              label="Low stock"
              value={data?.counts?.lowStock || 0}
              hint={`${data?.counts?.products || 0} active products · ${data?.counts?.staff || 0} staff`}
              icon={<AlertTriangle size={18} />}
              tone={Number(data?.counts?.lowStock || 0) > 0 ? 'amber' : 'green'}
            />
          </div>

          <div className="stat-grid stat-grid-small">
            <StatCard
              label="Voided today"
              value={data?.today?.voids || 0}
              hint={`${formatMoney(data?.today?.voidedAmount || 0, currency)} reversed`}
              tone="red"
            />
            <StatCard
              label="Backoffice"
              value={sync.data?.config?.linked ? 'Linked' : 'Standalone'}
              hint={
                sync.data?.config?.linked
                  ? sync.data?.config?.cloudOutletName || 'Syncing with cloud'
                  : 'Link in Backoffice sync'
              }
              tone={sync.data?.config?.linked ? 'green' : 'amber'}
            />
            <StatCard
              label="M-Pesa"
              value={sync.data?.config?.linked ? 'Via backoffice' : 'Local Daraja'}
              hint={sync.data?.config?.linked ? 'Daraja runs in your backoffice' : 'Configure under M-Pesa'}
              tone={sync.data?.config?.linked ? 'green' : 'amber'}
            />
            <StatCard
              label="Last sync"
              value={
                sync.data?.lastLog?.createdAt
                  ? new Date(sync.data.lastLog.createdAt).toLocaleTimeString('en-KE', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : '—'
              }
              hint={sync.data?.lastLog?.status || 'No sync yet'}
              tone="blue"
            />
          </div>

          <div className="split-cols">
            <div style={{ display: 'grid', gap: 18 }}>
              <section className="panel">
                <div className="panel-head">
                  <h3>Sales — last 7 days</h3>
                  <span className="muted small" style={{ marginLeft: 'auto' }}>
                    Today {formatMoney(data?.today?.gross || 0, currency)}
                  </span>
                </div>
                <div className="panel-body">
                  <div className="chart-bars">
                    {(data?.trend || []).map((row: any) => (
                      <div className="chart-bar" key={row.date} title={`${row.date}: ${formatMoney(row.gross, currency)}`}>
                        <span className="bar-value">{row.gross ? formatMoney(row.gross, currency).replace(currency, '').trim() : ''}</span>
                        <div
                          className={`bar ${row.date === date ? 'current' : ''}`}
                          style={{ height: `${Math.max(4, (Number(row.gross || 0) / maxTrend) * 100)}%` }}
                        />
                        <span className="cap">{row.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h3>Recent transactions</h3>
                  <button className="btn btn-sm btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => navigate('/admin/sales')}>
                    All sales <ArrowUpRight size={14} />
                  </button>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Receipt</th>
                        <th>Time</th>
                        <th>Cashier</th>
                        <th>Payment</th>
                        <th style={{ textAlign: 'right' }}>Total</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data?.recentSales || []).map((sale: any) => (
                        <tr key={sale.id}>
                          <td style={{ fontWeight: 700 }}>{sale.receiptNumber}</td>
                          <td className="small muted">
                            {new Date(sale.createdAt).toLocaleTimeString('en-KE', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="small">{sale.cashierName}</td>
                          <td>
                            <span className="pill">{sale.paymentMethod}</span>
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700 }}>
                            {formatMoney(sale.totalAmount, currency)}
                          </td>
                          <td>
                            <StatusPill status={sale.status} />
                          </td>
                        </tr>
                      ))}
                      {!(data?.recentSales || []).length ? (
                        <tr>
                          <td colSpan={6}>
                            <EmptyState
                              title="No sales yet"
                              description="Ring up the first sale from the till and it will appear here instantly."
                              action={
                                <button className="btn btn-primary btn-sm" onClick={() => navigate('/pos')}>
                                  Open the till
                                </button>
                              }
                            />
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            <div style={{ display: 'grid', gap: 18 }}>
              <section className="panel">
                <div className="panel-head">
                  <h3>Payment mix</h3>
                </div>
                <div className="panel-body">
                  {!(data?.paymentMix || []).length ? (
                    <div className="muted small">No payments recorded for this day.</div>
                  ) : (
                    <div className="mix-list">
                      {(data?.paymentMix || []).map((row: any) => {
                        const percent = Math.round((Number(row.amount || 0) / paymentTotal) * 100);
                        return (
                          <div className="mix-row" key={row.paymentMethod}>
                            <div className="mix-top">
                              <span className="mix-dot" style={{ background: METHOD_COLORS[row.paymentMethod] || '#64748b' }} />
                              <strong>{row.paymentMethod}</strong>
                              <span className="muted small" style={{ marginLeft: 'auto' }}>
                                {row.count} · {formatMoney(row.amount, currency)}
                              </span>
                            </div>
                            <div className="mix-track">
                              <div
                                className="mix-fill"
                                style={{
                                  width: `${percent}%`,
                                  background: METHOD_COLORS[row.paymentMethod] || '#64748b',
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h3>Top products</h3>
                </div>
                <div className="panel-body" style={{ paddingTop: 8 }}>
                  {(data?.topProducts || []).map((row: any, index: number) => (
                    <div className="rank-row" key={`${row.productName}-${index}`}>
                      <span className="rank">{index + 1}</span>
                      <div style={{ minWidth: 0 }}>
                        <div className="rank-name">{row.productName}</div>
                        <div className="muted small">
                          {formatQty(row.quantity)} {row.unitLabel}
                        </div>
                      </div>
                      <strong style={{ marginLeft: 'auto' }}>{formatMoney(row.revenue, currency)}</strong>
                    </div>
                  ))}
                  {!(data?.topProducts || []).length ? (
                    <div className="muted small">Top sellers appear after the first sale.</div>
                  ) : null}
                </div>
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h3>Low stock</h3>
                  <button className="btn btn-sm btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => navigate('/admin/inventory')}>
                    <Boxes size={14} /> Inventory
                  </button>
                </div>
                <div className="panel-body" style={{ paddingTop: 8 }}>
                  {(data?.lowStock || []).map((row: any) => (
                    <div className="stock-row" key={row.id}>
                      <div>
                        <div className="rank-name">{row.name}</div>
                        <div className="muted small">
                          Reorder at {formatQty(row.reorderLevel)} {row.unitLabel}
                        </div>
                      </div>
                      <span className={`pill ${Number(row.stock) <= 0 ? 'red' : 'amber'}`}>
                        {formatQty(row.stock)} {row.unitLabel}
                      </span>
                    </div>
                  ))}
                  {!(data?.lowStock || []).length ? (
                    <div className="ok-inline">
                      <UsersRound size={16} /> Every product is above its reorder level.
                    </div>
                  ) : null}
                </div>
              </section>
            </div>
          </div>
        </>
      )}
    </>
  );
}
