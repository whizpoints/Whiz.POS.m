import { useEffect, useMemo, useState } from 'react';
import { KeyRound, Copy, CheckCircle2, ChevronDown, ChevronUp, Sparkles, X } from 'lucide-react';
import { toast } from 'react-hot-toast';

/**
 * Shows license vouchers assigned to the signed-in user's email
 * (issued via checkout purchase or by an admin) so the buyer can copy the
 * code straight into the POS license screen.
 */
export default function MyLicenseVoucher() {
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const token = localStorage.getItem('whiz-token');
        const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || window.location.origin;
        const res = await fetch(`${API_BASE_URL}/api/license/my-vouchers`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const list = (data.vouchers || []).filter((v: any) => v.voucherCode);
        setVouchers(list);
        // Auto-collapse when every voucher is already redeemed
        const allRedeemed = list.length > 0 && list.every((v: any) => String(v.status || '').toUpperCase() === 'REDEEMED');
        if (allRedeemed) setCollapsed(true);
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const activeVouchers = useMemo(
    () => vouchers.filter((v: any) => String(v.status || '').toUpperCase() !== 'REDEEMED'),
    [vouchers],
  );
  const activeCount = activeVouchers.length;

  // Only surface the banner when there is an actionable (unused) voucher.
  if (!activeVouchers.length || hidden) return null;

  async function copyCode(code: string, id: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      toast.success('Voucher code copied. Paste it on your POS license screen to activate.');
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      toast.error('Could not copy code. Please copy it manually.');
    }
  }

  return (
    <div className="relative overflow-hidden rounded-3xl border border-emerald-200/80 bg-gradient-to-r from-emerald-50 via-white to-teal-50 p-5 sm:p-6 shadow-sm">
      <div className="absolute -top-16 -right-16 w-48 h-48 rounded-full bg-emerald-200/30 blur-3xl pointer-events-none" />
      <div className="absolute -bottom-10 -left-10 w-36 h-36 rounded-full bg-teal-200/30 blur-2xl pointer-events-none" />

      <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-lg shadow-emerald-600/20 shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">Your POS license voucher</h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold">
                <Sparkles className="w-3 h-3" />
                {activeCount > 0 ? `${activeCount} ready to activate` : 'On your account'}
              </span>
            </div>
            <p className="text-sm text-slate-600 mt-1 max-w-2xl">
              A license was assigned to this account. Copy the code and enter it on the POS license screen to activate.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-start shrink-0">
          <button
            onClick={() => setCollapsed((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white/80 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50 transition-colors"
          >
            {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            {collapsed ? 'Show code' : 'Hide'}
          </button>
          <button
            onClick={() => setHidden(true)}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-white/80 transition-colors"
            title="Dismiss"
            aria-label="Dismiss voucher banner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="relative z-10 mt-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
          {activeVouchers.map((v: any) => {
            const status = String(v.status || 'UNUSED').toUpperCase();
            const redeemed = status === 'REDEEMED';
            const copied = copiedId === v.id;
            return (
              <div
                key={v.id}
                className={`flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border px-4 py-3.5 ${
                  redeemed ? 'border-slate-200 bg-slate-50/80' : 'border-emerald-200 bg-white/90 shadow-sm'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <span className="font-mono text-sm sm:text-base font-black tracking-wider text-slate-900 break-all">
                      {v.voucherCode}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                        redeemed
                          ? 'bg-slate-200 text-slate-700'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      }`}
                    >
                      {status}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-medium">
                    {v.plan || 'License'} plan
                    {v.durationDays ? ` • ${v.durationDays} days` : ''}
                    {v.valueKes ? ` • KES ${Number(v.valueKes).toLocaleString()}` : ''}
                  </div>
                </div>
                <button
                  onClick={() => void copyCode(v.voucherCode, v.id)}
                  disabled={redeemed}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold transition-all active:scale-[0.98] shrink-0 ${
                    redeemed
                      ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                      : copied
                      ? 'bg-emerald-700 text-white'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20'
                  }`}
                >
                  {copied ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {redeemed ? 'Redeemed' : copied ? 'Copied' : 'Copy code'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
