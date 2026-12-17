import { useEffect, useState } from 'react';
import { Building2, DollarSign, Receipt, RefreshCw, Users } from 'lucide-react';

type OverviewData = {
  businesses: number;
  users: number;
  receiptsTotal: number;
  gmvKes: number;
  todaySalesKes: number;
  todayReceipts: number;
  mpesaTransactions: number;
  monthly: Array<{ month: string; total: number; count: number }>;
  recentReceipts: Array<{
    id: string;
    receiptNumber: string;
    businessName: string;
    cashierName: string | null;
    paymentMethod: string;
    status: string;
    totalAmount: number;
    createdAt: string;
  }>;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function kes(value: number) {
  return `KES ${Math.round(value).toLocaleString('en-KE')}`;
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function initials(name: string) {
  return (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

export default function AdminOverview() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const token = localStorage.getItem('whiz-token');
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(payload.error || 'Could not load overview stats');
      setData(payload);
    } catch (err: any) {
      setError(err.message || 'Could not load overview stats');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const maxMonthly = Math.max(1, ...(data?.monthly || []).map((m) => m.total));
  const barColors = ['bg-emerald-400', 'bg-sky-400', 'bg-rose-300', 'bg-teal-400'];

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">Dashboard Overview</h1>
          <p className="text-slate-500 text-sm mt-1">Live platform activity across all businesses.</p>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2.5 text-sm font-bold transition-all disabled:opacity-60 self-start sm:self-center"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button onClick={() => void load()} className="font-bold underline shrink-0">
            Retry
          </button>
        </div>
      ) : null}

      {/* Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        <MetricCard
          title="Total Revenue (GMV)"
          value={data ? kes(data.gmvKes) : '—'}
          subtext={`${data?.receiptsTotal ?? 0} receipts all-time`}
          icon={<DollarSign className="w-5 h-5 text-emerald-600" />}
          iconBg="bg-emerald-50 border-emerald-100"
        />
        <MetricCard
          title="Sales Today"
          value={data ? kes(data.todaySalesKes) : '—'}
          subtext={`${data?.todayReceipts ?? 0} receipts today`}
          icon={<Receipt className="w-5 h-5 text-sky-600" />}
          iconBg="bg-sky-50 border-sky-100"
        />
        <MetricCard
          title="Businesses"
          value={data ? String(data.businesses) : '—'}
          subtext="Registered tenants"
          icon={<Building2 className="w-5 h-5 text-orange-500" />}
          iconBg="bg-orange-50 border-orange-100"
        />
        <MetricCard
          title="Users"
          value={data ? String(data.users) : '—'}
          subtext={`${data?.mpesaTransactions ?? 0} M-Pesa transactions recorded`}
          icon={<Users className="w-5 h-5 text-violet-600" />}
          iconBg="bg-violet-50 border-violet-100"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Revenue chart (real monthly receipts) */}
        <div className="lg:col-span-2 rounded-3xl border border-slate-200 bg-white shadow-sm p-6">
          <div className="mb-6">
            <h3 className="font-bold text-slate-900 text-lg">Revenue Analytics</h3>
            <p className="text-slate-500 text-sm mt-0.5">Receipt totals per month (KES)</p>
          </div>

          {loading && !data ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-400">Loading chart…</div>
          ) : !data?.monthly?.length ? (
            <div className="h-56 flex items-center justify-center text-sm text-slate-400">
              No sales recorded yet — monthly revenue will appear here.
            </div>
          ) : (
            <>
              <div className="h-56 flex items-end gap-3 justify-between">
                {data.monthly.map((m, i) => (
                  <div key={m.month} className="w-full relative group h-full flex items-end" title={`${m.month}: ${kes(m.total)}`}>
                    <div
                      className={`w-full rounded-md ${barColors[i % barColors.length]} opacity-80 group-hover:opacity-100 transition-opacity`}
                      style={{ height: `${Math.max(3, Math.round((m.total / maxMonthly) * 100))}%` }}
                    />
                  </div>
                ))}
              </div>
              <div className="flex justify-between text-[10px] text-slate-400 font-bold uppercase mt-3 px-1">
                {data.monthly.map((m) => {
                  const parts = m.month.split('-');
                  return <span key={m.month}>{MONTHS[Number(parts[1]) - 1] || parts[1]} {String(parts[0]).slice(2)}</span>;
                })}
              </div>
            </>
          )}
        </div>

        {/* Recent activity */}
        <div className="rounded-3xl border border-slate-200 bg-white shadow-sm p-6">
          <h3 className="font-bold text-slate-900 text-lg mb-1">Recent Activity</h3>
          <p className="text-slate-500 text-sm mb-5">Latest receipts across businesses</p>
          {loading && !data ? (
            <p className="text-sm text-slate-400">Loading…</p>
          ) : !data?.recentReceipts?.length ? (
            <p className="text-sm text-slate-400">No receipts yet.</p>
          ) : (
            <div className="space-y-4">
              {data.recentReceipts.slice(0, 5).map((r) => (
                <div key={r.id} className="flex gap-3 items-start">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500 text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-sm">
                    {initials(r.businessName)}
                  </div>
                  <div className="min-w-0">
                    <p className="text-slate-800 text-sm font-semibold leading-snug truncate">
                      {r.businessName} · {kes(r.totalAmount)}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Receipt {r.receiptNumber} · {r.paymentMethod} · {timeAgo(r.createdAt)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent transactions table */}
      <div className="rounded-3xl border border-slate-200 bg-white shadow-sm p-6">
        <div className="mb-5">
          <h3 className="font-bold text-slate-900 text-lg">Recent Transactions</h3>
          <p className="text-slate-500 text-sm mt-0.5">Latest receipts from all businesses</p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wider text-slate-400 font-bold">
              <tr>
                <th className="pb-3 pr-4 font-semibold">Business</th>
                <th className="pb-3 pr-4 font-semibold">Receipt</th>
                <th className="pb-3 pr-4 font-semibold">Method</th>
                <th className="pb-3 pr-4 font-semibold">Date</th>
                <th className="pb-3 pr-4 font-semibold">Status</th>
                <th className="pb-3 font-semibold text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="text-slate-600">
              {(data?.recentReceipts || []).map((r) => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50 transition-colors">
                  <td className="py-3 pr-4">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-bold text-xs shrink-0">
                        {initials(r.businessName)}
                      </div>
                      <div>
                        <div className="text-slate-900 font-semibold">{r.businessName}</div>
                        <div className="text-[11px] text-slate-400">{r.cashierName || '—'}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs">{r.receiptNumber}</td>
                  <td className="py-3 pr-4 uppercase text-xs font-bold">{r.paymentMethod}</td>
                  <td className="py-3 pr-4 whitespace-nowrap">
                    {new Date(r.createdAt).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </td>
                  <td className="py-3 pr-4">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                        r.status === 'COMPLETED' ? 'text-emerald-600' : 'text-amber-600'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${r.status === 'COMPLETED' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                      {r.status}
                    </span>
                  </td>
                  <td className="py-3 text-right text-slate-900 font-bold whitespace-nowrap">{kes(r.totalAmount)}</td>
                </tr>
              ))}
              {!loading && !(data?.recentReceipts || []).length ? (
                <tr className="border-t border-slate-100">
                  <td colSpan={6} className="py-10 text-center text-slate-400">
                    No receipts recorded yet.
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

function MetricCard({
  title,
  value,
  subtext,
  icon,
  iconBg,
}: {
  title: string;
  value: string;
  subtext: string;
  icon: React.ReactNode;
  iconBg: string;
}) {
  return (
    <div className="rounded-3xl border border-slate-200 bg-white shadow-sm p-5 sm:p-6 transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex justify-between items-start mb-3">
        <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">{title}</p>
        <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border ${iconBg}`}>{icon}</div>
      </div>
      <p className="text-slate-900 text-[26px] font-black tracking-tight leading-none">{value}</p>
      <p className="text-xs text-slate-400 mt-2">{subtext}</p>
    </div>
  );
}
