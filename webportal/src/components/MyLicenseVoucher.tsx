import { useEffect, useState } from 'react';
import { KeyRound, Copy } from 'lucide-react';
import { toast } from 'react-hot-toast';

/**
 * Shows license vouchers assigned to the signed-in user's email
 * (issued via checkout purchase or by an admin) so the buyer can copy the
 * code straight into the POS license screen.
 */
export default function MyLicenseVoucher() {
  const [vouchers, setVouchers] = useState<any[]>([]);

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
        setVouchers((data.vouchers || []).filter((v: any) => v.voucherCode));
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!vouchers.length) return null;

  async function copyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      toast.success('Voucher code copied — paste it on your POS license screen.');
    } catch {}
  }

  return (
    <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5 sm:p-6 shadow-sm">
      <div className="flex items-center gap-2 mb-1">
        <KeyRound className="w-5 h-5 text-emerald-600" />
        <h2 className="text-lg font-black text-emerald-950 tracking-tight">Your POS license voucher</h2>
      </div>
      <p className="text-sm text-emerald-900/70 mb-4">
        A WhizPoint POS license was assigned to this account. Enter the code on the till&rsquo;s
        license screen to activate.
      </p>
      <div className="space-y-2">
        {vouchers.map((v: any) => (
          <div
            key={v.id}
            className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-200 bg-white px-4 py-3"
          >
            <span className="font-mono font-bold text-emerald-800">{v.voucherCode}</span>
            <span className="text-xs font-bold uppercase tracking-wide text-emerald-700">
              {v.plan} · {v.durationDays}d · {v.status}
            </span>
            <button
              onClick={() => void copyCode(v.voucherCode)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 text-xs font-bold transition-all active:scale-[0.98]"
            >
              <Copy className="w-3.5 h-3.5" /> Copy code
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
