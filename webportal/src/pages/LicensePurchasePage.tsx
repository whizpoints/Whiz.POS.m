import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, CreditCard, KeyRound, Loader2, ShieldCheck, Ticket } from 'lucide-react';
import { toast } from 'react-hot-toast';

type Plan = {
  id: string;
  name: string;
  priceKes: number;
  durationDays: number;
  features: string | null;
};

async function api(path: string, init: RequestInit = {}) {
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...((init.headers as any) || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error: any = new Error(data?.error || `Request failed (${res.status})`);
    error.data = data;
    throw error;
  }
  return data;
}

/**
 * Customer-facing license purchase page: pick a plan, optionally apply a
 * voucher (full coverage activates instantly; partial goes to hosted
 * checkout for the remainder), and receive the license by email + on screen.
 */
function formatCodeInput(v: string): string {
  if (v.includes('.')) return v;
  const alnum = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 32);
  const groups: string[] = [];
  for (let i = 0; i < alnum.length; i += 4) groups.push(alnum.slice(i, i + 4));
  return groups.join('-');
}

export default function LicensePurchasePage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [voucherInput, setVoucherInput] = useState('');
  const [voucher, setVoucher] = useState<any>(null);
  const [voucherBusy, setVoucherBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [mine, setMine] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const data = await api('/api/license/plans');
        const list: Plan[] = data.plans || [];
        setPlans(list);
        const preferred = list.find((p) => p.name === 'PRO') || list[0];
        if (preferred) setSelectedPlanId(preferred.id);
      } catch {
        setLoadError('Could not load license plans. Please refresh the page.');
      }
      try {
        const token = localStorage.getItem('whiz-token');
        if (token) {
          const API_BASE_URL = (import.meta as any).env?.VITE_API_BASE_URL || window.location.origin;
          const res = await fetch(`${API_BASE_URL}/api/license/my-vouchers`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) setMine(await res.json());
        }
      } catch {}
    })();
  }, []);

  const plan = plans.find((p) => p.id === selectedPlanId) || plans[0] || null;
  const credit = voucher?.valid ? Number(voucher.valueKes || 0) : 0;
  const due = plan ? Math.max(0, plan.priceKes - credit) : 0;

  async function applyVoucher() {
    void applyVoucherCode(voucherInput.trim());
  }

  async function applyVoucherCode(code: string) {
    if (!code) return;
    setVoucherBusy(true);
    try {
      const data = await api('/api/license/voucher/preview', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      if (!data.valid) {
        setVoucher(null);
        toast.error(data.error || 'That voucher is not valid.');
        return;
      }
      setVoucher({ ...data, code });
      toast.success(`Voucher applied — KES ${Number(data.valueKes || 0)} credit.`);
    } catch (err: any) {
      setVoucher(null);
      toast.error(err.message || 'Could not check that voucher.');
    } finally {
      setVoucherBusy(false);
    }
  }

  async function checkout() {
    if (!plan || busy) return;
    setBusy(true);
    try {
      if (voucher?.valid && credit >= plan.priceKes) {
        const data = await api('/api/license/purchase-with-voucher', {
          method: 'POST',
          body: JSON.stringify({
            planId: plan.id,
            voucherCode: voucher.code,
            customerEmail: email.trim() || undefined,
            customerName: name.trim() || undefined,
          }),
        });
        setIssuedToken(data.licenseToken);
        toast.success('License issued — check your email too.');
        return;
      }
      const data = await api('/api/license/checkout/session-public', {
        method: 'POST',
        body: JSON.stringify({
          planId: plan.id,
          voucherCode: voucher?.valid ? voucher.code : undefined,
          customerEmail: email.trim() || undefined,
          customerName: name.trim() || undefined,
          customerPhone: phone.trim() || undefined,
        }),
      });
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }
      throw new Error('Checkout did not return a payment link.');
    } catch (err: any) {
      toast.error(err.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {}
  }

  const inputCls =
    'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500';
  const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
      <div className="max-w-2xl">
        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-700 mb-4">
          <KeyRound className="w-3.5 h-3.5" /> WhizPoint POS Licensing
        </div>
        <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-slate-900">
          Buy your POS license
        </h1>
        <p className="text-slate-600 text-base mt-3 leading-relaxed">
          Pick a plan, apply a voucher if you have one, and pay securely by M‑Pesa or card. Your
          license key is issued instantly and emailed to you.
        </p>
      </div>

      {issuedToken ? (
        <div className="mt-8 max-w-2xl rounded-3xl border border-emerald-200 bg-emerald-50 p-6 sm:p-8 shadow-sm">
          <div className="flex items-center gap-2 text-emerald-800">
            <ShieldCheck className="w-6 h-6" />
            <h2 className="text-xl font-black">License issued — you&rsquo;re all set</h2>
          </div>
          <p className="text-sm text-emerald-900/80 mt-2 leading-relaxed">
            Paste this license key on your POS till&rsquo;s license screen to activate
            {email ? (
              <>
                . We&rsquo;ve also emailed it to <strong>{email}</strong>
              </>
            ) : (
              ''
            )}
            .
          </p>
          <div className="mt-4 rounded-2xl border border-emerald-300 bg-white px-4 py-4 font-mono text-[12px] leading-relaxed text-slate-800 break-all select-all">
            {issuedToken}
          </div>
          <button
            onClick={() => void copyText(issuedToken)}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 text-sm font-bold transition-all active:scale-[0.98]"
          >
            <Copy className="w-4 h-4" /> {copied ? 'Copied!' : 'Copy license key'}
          </button>
          <p className="text-xs text-emerald-900/60 mt-3">
            Keep it safe — the key is bound to the first machine that activates it.
          </p>
        </div>
      ) : (
        <>
          {loadError ? (
            <div className="mt-6 max-w-2xl rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {loadError}
            </div>
          ) : null}

          {/* Plans */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-8">
            {plans.map((p) => {
              const active = plan?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPlanId(p.id)}
                  className={`text-left rounded-3xl border p-5 shadow-sm transition-all hover:-translate-y-0.5 ${
                    active
                      ? 'border-emerald-500 bg-emerald-50 ring-2 ring-emerald-500/30'
                      : 'border-slate-200 bg-white hover:border-emerald-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-black text-slate-900">{p.name}</span>
                    {active ? <Check className="w-5 h-5 text-emerald-600" /> : null}
                  </div>
                  <div className="mt-2 text-2xl font-black text-slate-900">
                    KES {p.priceKes.toLocaleString()}
                    <span className="text-sm font-semibold text-slate-500"> / {p.durationDays} days</span>
                  </div>
                  {p.features ? <p className="text-xs text-slate-500 mt-2 leading-relaxed">{p.features}</p> : null}
                </button>
              );
            })}
            {!plans.length && !loadError ? (
              <div className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-500 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading plans…
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 mt-6">
            {/* Voucher + buyer details */}
            <div className="lg:col-span-3 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="font-black text-slate-900 flex items-center gap-2">
                <Ticket className="w-5 h-5 text-amber-500" /> Voucher (optional)
              </h2>
              {(mine?.vouchers || []).some((v: any) => v.status === 'UNUSED' && v.voucherCode) ? (
                <div className="mt-3">
                  <label className={labelCls}>Apply one of my vouchers</label>
                  <select
                    className={inputCls}
                    value=""
                    onChange={(e) => {
                      const code = e.target.value;
                      if (code) {
                        setVoucherInput(code);
                        void applyVoucherCode(code);
                      }
                    }}
                  >
                    <option value="">Choose a voucher…</option>
                    {(mine.vouchers || [])
                      .filter((v: any) => v.status === 'UNUSED' && v.voucherCode)
                      .map((v: any) => (
                        <option key={v.id} value={v.voucherCode}>
                          {v.voucherCode} — {v.plan} (KES {Number(v.valueKes || 0).toLocaleString()} credit)
                        </option>
                      ))}
                  </select>
                </div>
              ) : null}
              <div className="flex gap-2 mt-3">
                <input
                  className={`${inputCls} font-mono`}
                  value={voucherInput}
                  onChange={(e) => setVoucherInput(formatCodeInput(e.target.value))}
                  placeholder="WZP-XXXX-XXXX-XXXX-XXXX"
                  disabled={voucherBusy}
                />
                <button
                  className="rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2.5 text-sm font-bold whitespace-nowrap transition-all disabled:opacity-60"
                  onClick={() => void applyVoucher()}
                  disabled={voucherBusy || !voucherInput.trim()}
                >
                  {voucherBusy ? 'Checking…' : 'Apply'}
                </button>
              </div>
              {voucher?.valid ? (
                <p className="text-sm text-emerald-700 mt-2 font-semibold">
                  Voucher applied — KES {credit.toLocaleString()} credit
                  {voucher.plan ? ` for ${voucher.plan}` : ''}.
                </p>
              ) : null}

              <h2 className="font-black text-slate-900 mt-6 mb-3">Your details</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Email for your license *</label>
                  <input className={inputCls} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                </div>
                <div>
                  <label className={labelCls}>Name / Business</label>
                  <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Supershop Ltd" />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Phone (optional)</label>
                  <input className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="07XX XXX XXX" />
                </div>
              </div>
            </div>

            {/* Summary */}
            <div className="lg:col-span-2 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm h-fit">
              <h2 className="font-black text-slate-900">Order summary</h2>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Plan</dt>
                  <dd className="font-bold text-slate-900">{plan ? `${plan.name} (${plan.durationDays} days)` : '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Price</dt>
                  <dd className="font-bold text-slate-900">KES {plan ? plan.priceKes.toLocaleString() : '—'}</dd>
                </div>
                {credit > 0 ? (
                  <div className="flex justify-between text-emerald-700">
                    <dt>Voucher credit</dt>
                    <dd className="font-bold">− KES {credit.toLocaleString()}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-slate-100 pt-2 text-base">
                  <dt className="font-bold text-slate-900">Due today</dt>
                  <dd className="font-black text-slate-900">KES {due.toLocaleString()}</dd>
                </div>
              </dl>
              <button
                onClick={() => void checkout()}
                disabled={busy || !plan || !email.trim()}
                className="mt-5 w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white px-6 py-3.5 text-sm font-black transition-all active:scale-[0.99] disabled:opacity-60"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> Processing…
                  </>
                ) : due <= 0 && voucher?.valid ? (
                  <>
                    <KeyRound className="w-4 h-4" /> Activate with voucher
                  </>
                ) : (
                  <>
                    <CreditCard className="w-4 h-4" /> Proceed to secure checkout · KES {due.toLocaleString()}
                  </>
                )}
              </button>
              <p className="text-[11px] text-slate-400 mt-3 leading-relaxed">
                <ShieldCheck className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
                Payments are processed by Whizpoint Checkout (M‑Pesa, card). Your license is issued
                instantly on completion and emailed to you.
              </p>
            </div>
          </div>
        </>
      )}

      {/* Mine (when signed in) */}
      {mine && ((mine.vouchers || []).length || (mine.licenses || []).length) ? (
        <div className="mt-8 max-w-3xl rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="font-black text-slate-900">Your licenses &amp; vouchers</h2>
          <div className="mt-4 space-y-2">
            {(mine.licenses || []).map((l: any) => (
              <div key={l.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 px-4 py-3">
                <KeyRound className="w-4 h-4 text-emerald-600" />
                <span className="font-bold text-slate-900">{l.plan}</span>
                <span className="text-xs text-slate-500">
                  {l.status} · expires {l.expiresAt ? new Date(l.expiresAt).toLocaleDateString('en-KE') : '—'}
                </span>
                {l.licenseToken ? (
                  <button
                    className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-bold hover:bg-slate-700 transition-all"
                    onClick={() => void copyText(l.licenseToken)}
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy license key
                  </button>
                ) : null}
              </div>
            ))}
            {(mine.vouchers || []).map((v: any) => (
              <div key={v.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                <Ticket className="w-4 h-4 text-amber-600" />
                <span className="font-mono font-bold text-slate-900">{v.voucherCode}</span>
                <span className="text-xs text-slate-500">
                  {v.plan} · {v.durationDays}d · {v.status}
                </span>
                <button
                  className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-bold hover:bg-slate-700 transition-all"
                  onClick={() => void copyText(v.voucherCode)}
                >
                  <Copy className="w-3.5 h-3.5" /> Copy voucher
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <p className="text-xs text-slate-400 mt-8">
        Already have a code? Open your POS till → license screen → paste it. Need help?{' '}
        <Link to="/faq" className="font-semibold text-emerald-700 hover:text-emerald-600">
          See FAQ
        </Link>
        .
      </p>
    </div>
  );
}
