import { useCallback, useEffect, useState } from 'react';
import { KeyRound, ExternalLink, Copy, Ban, Unplug, CreditCard, Ticket, Layers } from 'lucide-react';
import { toast } from 'react-hot-toast';

async function api(path: string, init: RequestInit = {}) {
  const token = localStorage.getItem('whiz-token');
  const res = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...((init.headers as any) || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const inputCls =
  'w-full rounded-xl border border-white/10 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500';
const labelCls = 'block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5';
const cardCls = 'rounded-2xl border border-white/10 bg-white/[0.03] backdrop-blur-xl p-5 sm:p-6';

function UserPicker({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (email: string, name: string) => void;
  placeholder?: string;
}) {
  const [users, setUsers] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const token = localStorage.getItem('whiz-token');
        const res = await fetch('/api/admin/businesses', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        const flat = new Map<string, any>();
        for (const b of data.businesses || []) {
          for (const u of b.users || []) {
            const key = String(u.email || '').toLowerCase();
            if (key && !flat.has(key)) flat.set(key, { ...u, businessName: b.name });
          }
        }
        setUsers([...flat.values()]);
      } catch {}
    })();
  }, []);

  const filtered = users
    .filter(
      (u) =>
        !query ||
        u.name?.toLowerCase().includes(query.toLowerCase()) ||
        u.email?.toLowerCase().includes(query.toLowerCase()),
    )
    .slice(0, 8);

  return (
    <div className="relative">
      <input
        className={inputCls}
        value={query || value}
        placeholder={placeholder || 'Search users by name or email…'}
        onChange={(e) => {
          setQuery(e.target.value);
          onChange(e.target.value, '');
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 180)}
        autoComplete="off"
      />
      {open && filtered.length ? (
        <div className="absolute z-20 mt-1 w-full max-h-52 overflow-auto rounded-xl border border-slate-200 bg-white shadow-lg">
          {filtered.map((u) => (
            <button
              key={u.id}
              type="button"
              className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-emerald-50 transition-colors"
              onClick={() => {
                onChange(u.email, u.name || '');
                setQuery(u.email);
                setOpen(false);
              }}
            >
              <span className="font-bold text-slate-900 text-sm">{u.name || u.email}</span>
              <span className="text-xs text-slate-500 truncate">
                {u.email}
                {u.businessName ? ` · ${u.businessName}` : ''}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function AdminLicenses() {
  // Checkout settings
  const [cfg, setCfg] = useState<any>(null);
  const [apiKey, setApiKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [checkoutBase, setCheckoutBase] = useState('');
  const [savingCfg, setSavingCfg] = useState(false);

  // Sell a license via hosted checkout
  const [sellAmount, setSellAmount] = useState('2500');
  const [sellPlan, setSellPlan] = useState('PRO');
  const [sellDays, setSellDays] = useState('365');
  const [sellEmail, setSellEmail] = useState('');
  const [sellName, setSellName] = useState('');
  const [sellBusy, setSellBusy] = useState(false);

  // Vouchers
  const [vPlan, setVPlan] = useState('PRO');
  const [vDays, setVDays] = useState('365');
  const [vCount, setVCount] = useState('1');
  const [vEmail, setVEmail] = useState('');
  const [vNotes, setVNotes] = useState('');
  const [vBusy, setVBusy] = useState(false);
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [freshCodes, setFreshCodes] = useState<string[]>([]);
  const [licenses, setLicenses] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planName, setPlanName] = useState('');
  const [planPrice, setPlanPrice] = useState('');
  const [planDays, setPlanDays] = useState('365');
  const [planFeatures, setPlanFeatures] = useState('');
  const [planBusy, setPlanBusy] = useState(false);
  const [vSendEmail, setVSendEmail] = useState(true);
  const [vValue, setVValue] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [config, vRes, lRes, pRes] = await Promise.all([
        api('/api/license/admin/checkout-config'),
        api('/api/license/admin/vouchers'),
        api('/api/license/admin/licenses'),
        api('/api/license/admin/plans'),
      ]);
      setCfg(config);
      setCheckoutBase(config.checkoutBase || '');
      setVouchers(vRes.vouchers || []);
      setLicenses(lRes.licenses || []);
      setPlans(pRes.plans || []);
    } catch (err: any) {
      toast.error(err.message || 'Could not load licensing data');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function saveConfig() {
    setSavingCfg(true);
    try {
      const body: any = {};
      if (apiKey.trim()) body.apiKey = apiKey.trim();
      if (webhookSecret.trim()) body.webhookSecret = webhookSecret.trim();
      if (checkoutBase.trim()) body.checkoutBase = checkoutBase.trim();
      await api('/api/license/admin/checkout-config', { method: 'PUT', body: JSON.stringify(body) });
      toast.success('Checkout settings saved.');
      setApiKey('');
      setWebhookSecret('');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'Could not save checkout settings');
    } finally {
      setSavingCfg(false);
    }
  }

  async function sellLicense() {
    setSellBusy(true);
    try {
      const data = await api('/api/license/checkout/session', {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(sellAmount),
          plan: sellPlan,
          durationDays: Number(sellDays),
          customerEmail: sellEmail.trim() || undefined,
          customerName: sellName.trim() || undefined,
        }),
      });
      if (data.checkoutUrl) {
        window.open(data.checkoutUrl, '_blank');
        toast.success('Checkout session created — complete the payment in the new tab.');
      }
    } catch (err: any) {
      toast.error(err.message || 'Could not create checkout session');
    } finally {
      setSellBusy(false);
    }
  }

  async function savePlan() {
    setPlanBusy(true);
    try {
      const body = {
        name: planName.trim(),
        priceKes: Number(planPrice) || 0,
        durationDays: Number(planDays) || 365,
        features: planFeatures.trim() || undefined,
      };
      if (editingPlanId) {
        await api(`/api/license/admin/plans/${editingPlanId}`, { method: 'PUT', body: JSON.stringify(body) });
        toast.success('Plan updated.');
      } else {
        await api('/api/license/admin/plans', { method: 'POST', body: JSON.stringify(body) });
        toast.success('Plan created.');
      }
      setEditingPlanId(null);
      setPlanName('');
      setPlanPrice('');
      setPlanDays('365');
      setPlanFeatures('');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'Could not save plan');
    } finally {
      setPlanBusy(false);
    }
  }

  function startEditPlan(plan: any) {
    setEditingPlanId(plan.id);
    setPlanName(plan.name);
    setPlanPrice(String(plan.priceKes));
    setPlanDays(String(plan.durationDays));
    setPlanFeatures(plan.features || '');
  }

  async function deletePlan(id: string) {
    try {
      await api(`/api/license/admin/plans/${id}`, { method: 'DELETE' });
      toast.success('Plan deactivated.');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'Could not deactivate plan');
    }
  }

  async function createVouchers() {
    setVBusy(true);
    try {
      const data = await api('/api/license/admin/vouchers', {
        method: 'POST',
        body: JSON.stringify({
          plan: vPlan,
          durationDays: Number(vDays),
          count: Number(vCount),
          customerEmail: vEmail.trim() || undefined,
          notes: vNotes.trim() || undefined,
          sendEmail: vSendEmail,
          valueKes: Number(vValue) || 0,
        }),
      });
      setFreshCodes((data.vouchers || []).map((v: any) => v.code));
      toast.success('Voucher created — copy the code before leaving this page.');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'Could not create vouchers');
    } finally {
      setVBusy(false);
    }
  }

  async function revokeVoucher(id: string) {
    try {
      await api(`/api/license/admin/vouchers/${id}/revoke`, { method: 'POST' });
      toast.success('Voucher revoked.');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'Could not revoke voucher');
    }
  }

  async function revokeLicense(id: string) {
    try {
      await api(`/api/license/admin/licenses/${id}/revoke`, { method: 'POST', body: JSON.stringify({}) });
      toast.success('License revoked.');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'Could not revoke license');
    }
  }

  async function unbindLicense(id: string) {
    try {
      await api(`/api/license/admin/licenses/${id}/unbind`, { method: 'POST' });
      toast.success('Machine unbound — the license can activate on a new machine.');
      await loadAll();
    } catch (err: any) {
      toast.error(err.message || 'Could not unbind license');
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied.');
    } catch {}
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-white tracking-tight flex items-center gap-2">
          <KeyRound className="w-6 h-6 text-emerald-400" /> Licenses &amp; Checkout
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Sell POS licenses through Whizpoint Checkout, issue voucher codes, and manage activations.
        </p>
      </div>

      {/* Checkout settings */}
      <section className={cardCls}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-emerald-400" /> Checkout connection
          </h2>
          <span className="text-[11px] font-mono text-slate-400">
            Source: {cfg?.source || '…'} · Key: {cfg?.apiKeyMasked || 'not set'} · Secret:{' '}
            {cfg?.webhookSecretSet ? 'set' : 'not set'}
          </span>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div>
            <label className={labelCls}>Whizpoint API key</label>
            <input
              className={inputCls}
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Leave blank to keep current"
              autoComplete="off"
            />
          </div>
          <div>
            <label className={labelCls}>Webhook secret</label>
            <input
              className={inputCls}
              type="password"
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
              placeholder="Leave blank to keep current"
              autoComplete="off"
            />
          </div>
          <div>
            <label className={labelCls}>Checkout base URL</label>
            <input
              className={inputCls}
              value={checkoutBase}
              onChange={(e) => setCheckoutBase(e.target.value)}
              placeholder="https://checkout.whizpoint.app"
            />
          </div>
        </div>
        <button
          onClick={() => void saveConfig()}
          disabled={savingCfg}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 text-sm font-bold transition-all disabled:opacity-60"
        >
          {savingCfg ? 'Saving…' : 'Save checkout settings'}
        </button>
        <p className="text-[11px] text-slate-500 mt-3">
          Webhook URL to configure at checkout.whizpoint.app:{' '}
          <span className="font-mono text-slate-300">https://pos.whizpoint.app/api/license/checkout-webhook</span>
        </p>
      </section>

      {/* Sell a license */}
      <section className={cardCls}>
        <h2 className="text-lg font-bold text-white flex items-center gap-2 mb-4">
          <ExternalLink className="w-5 h-5 text-cyan-400" /> Sell a license (hosted checkout)
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className={labelCls}>Amount (KES)</label>
            <input className={inputCls} type="number" min="1" value={sellAmount} onChange={(e) => setSellAmount(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Plan</label>
            <select
              className={inputCls}
              value={sellPlan}
              onChange={(e) => {
                const name = e.target.value;
                setSellPlan(name);
                const p = plans.find((x: any) => x.name === name);
                if (p) {
                  setSellAmount(String(p.priceKes));
                  setSellDays(String(p.durationDays));
                }
              }}
            >
              {plans.map((p: any) => (
                <option key={p.id} value={p.name}>
                  {p.name} — KES {p.priceKes} / {p.durationDays}d
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Duration (days)</label>
            <input className={inputCls} type="number" min="1" value={sellDays} onChange={(e) => setSellDays(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Customer</label>
            <UserPicker
              value={sellEmail}
              onChange={(email, name) => {
                setSellEmail(email);
                if (name) setSellName(name);
              }}
              placeholder="Search users or type email…"
            />
          </div>
          <div>
            <label className={labelCls}>Customer name</label>
            <input className={inputCls} value={sellName} onChange={(e) => setSellName(e.target.value)} placeholder="Jane Doe" />
          </div>
        </div>
        <button
          onClick={() => void sellLicense()}
          disabled={sellBusy}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white px-5 py-2.5 text-sm font-bold transition-all disabled:opacity-60"
        >
          <ExternalLink className="w-4 h-4" /> {sellBusy ? 'Creating session…' : 'Create checkout session'}
        </button>
        <p className="text-[11px] text-slate-500 mt-3">
          Opens the hosted checkout in a new tab. On payment completion the webhook auto-issues the
          voucher and emails it to the buyer.
        </p>
      </section>

      {/* Plans */}
      <section className={cardCls}>
        <h2 className="text-lg font-bold text-white flex items-center gap-2 mb-1">
          <Layers className="w-5 h-5 text-violet-400" /> License plans
        </h2>
        <p className="text-[11px] text-slate-500 mb-4">
          Prices and durations used when selling and issuing vouchers. Existing vouchers and
          licenses keep the terms they were issued with.
        </p>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className={labelCls}>Plan name</label>
            <input className={inputCls} value={planName} onChange={(e) => setPlanName(e.target.value)} placeholder="PRO" />
          </div>
          <div>
            <label className={labelCls}>Price (KES)</label>
            <input className={inputCls} type="number" min="0" value={planPrice} onChange={(e) => setPlanPrice(e.target.value)} placeholder="9500" />
          </div>
          <div>
            <label className={labelCls}>Duration (days)</label>
            <input className={inputCls} type="number" min="1" value={planDays} onChange={(e) => setPlanDays(e.target.value)} />
          </div>
          <div className="lg:col-span-2">
            <label className={labelCls}>Features (shown to buyers)</label>
            <input className={inputCls} value={planFeatures} onChange={(e) => setPlanFeatures(e.target.value)} placeholder="Multi-outlet sync, stores, cloud backups" />
          </div>
        </div>
        <div className="flex gap-2 mt-4">
          <button
            onClick={() => void savePlan()}
            disabled={planBusy || !planName.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white px-5 py-2.5 text-sm font-bold transition-all disabled:opacity-60"
          >
            {planBusy ? 'Saving…' : editingPlanId ? 'Save changes' : 'Create plan'}
          </button>
          {editingPlanId ? (
            <button
              onClick={() => {
                setEditingPlanId(null);
                setPlanName('');
                setPlanPrice('');
                setPlanDays('365');
                setPlanFeatures('');
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 text-slate-300 px-5 py-2.5 text-sm font-bold hover:bg-white/5 transition-all"
            >
              Cancel edit
            </button>
          ) : null}
        </div>

        <div className="overflow-x-auto mt-5">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-white/10">
                <th className="py-2 pr-3">Plan</th>
                <th className="py-2 pr-3">Price</th>
                <th className="py-2 pr-3">Duration</th>
                <th className="py-2 pr-3">Features</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((p: any) => (
                <tr key={p.id} className="border-b border-white/5 text-slate-300">
                  <td className="py-2 pr-3 font-bold text-white">{p.name}</td>
                  <td className="py-2 pr-3">KES {p.priceKes}</td>
                  <td className="py-2 pr-3">{p.durationDays} days</td>
                  <td className="py-2 pr-3 text-slate-400">{p.features || '—'}</td>
                  <td className="py-2 pr-3">{p.active ? 'Active' : 'Inactive'}</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    <button
                      className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-white/5 transition-all"
                      style={{ marginRight: 6 }}
                      onClick={() => startEditPlan(p)}
                    >
                      Edit
                    </button>
                    {p.active ? (
                      <button
                        className="rounded-lg border border-white/15 px-3 py-1.5 text-xs font-bold text-slate-400 hover:text-rose-300 transition-all"
                        onClick={() => void deletePlan(p.id)}
                      >
                        Deactivate
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {!plans.length ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-slate-500">
                    No plans yet — create your first plan above.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {/* Vouchers */}
      <section className={cardCls}>
        <h2 className="text-lg font-bold text-white flex items-center gap-2 mb-4">
          <Ticket className="w-5 h-5 text-amber-400" /> Vouchers
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className={labelCls}>Plan</label>
            <select
              className={inputCls}
              value={vPlan}
              onChange={(e) => {
                const name = e.target.value;
                setVPlan(name);
                const p = plans.find((x: any) => x.name === name);
                if (p) setVDays(String(p.durationDays));
              }}
            >
              {plans.map((p: any) => (
                <option key={p.id} value={p.name}>
                  {p.name} — KES {p.priceKes} / {p.durationDays}d
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Duration (days)</label>
            <input className={inputCls} type="number" min="1" value={vDays} onChange={(e) => setVDays(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Value / credit (KES)</label>
            <input className={inputCls} type="number" min="0" value={vValue} onChange={(e) => setVValue(e.target.value)} placeholder="0 = no cash credit" />
          </div>
          <div>
            <label className={labelCls}>Count</label>
            <input className={inputCls} type="number" min="1" max="100" value={vCount} onChange={(e) => setVCount(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Customer (assigns voucher)</label>
            <UserPicker value={vEmail} onChange={(email) => setVEmail(email)} placeholder="Search users or type email…" />
          </div>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={vSendEmail}
                onChange={(e) => setVSendEmail(e.target.checked)}
                className="w-4 h-4 accent-emerald-500"
              />
              Email code to customer
            </label>
          </div>
          <div>
            <label className={labelCls}>Notes (optional)</label>
            <input className={inputCls} value={vNotes} onChange={(e) => setVNotes(e.target.value)} placeholder="e.g. Supershop Ltd" />
          </div>
        </div>
        <button
          onClick={() => void createVouchers()}
          disabled={vBusy}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white px-5 py-2.5 text-sm font-bold transition-all disabled:opacity-60"
        >
          <Ticket className="w-4 h-4" /> {vBusy ? 'Creating…' : 'Create voucher(s)'}
        </button>

        {freshCodes.length ? (
          <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-950/40 p-4">
            <p className="text-xs font-bold text-emerald-300 mb-2">New voucher code(s) — copy them now:</p>
            <div className="space-y-1.5">
              {freshCodes.map((code) => (
                <div key={code} className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-emerald-200">{code}</span>
                  <button className="btn btn-sm" onClick={() => void copyText(code)}>
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="overflow-x-auto mt-5">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-white/10">
                <th className="py-2 pr-3">Code</th>
                <th className="py-2 pr-3">Plan</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Created</th>
                <th className="py-2 pr-3">Redeemed</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {vouchers.map((v: any) => (
                <tr key={v.id} className="border-b border-white/5 text-slate-300">
                  <td className="py-2 pr-3 font-mono">{v.codePrefix}••••</td>
                  <td className="py-2 pr-3">{v.plan} · {v.durationDays}d</td>
                  <td className="py-2 pr-3">{v.status}</td>
                  <td className="py-2 pr-3">{v.createdAt ? new Date(v.createdAt).toLocaleDateString() : '—'}</td>
                  <td className="py-2 pr-3">{v.redeemedAt ? new Date(v.redeemedAt).toLocaleDateString() : '—'}</td>
                  <td className="py-2 text-right">
                    {v.status === 'UNUSED' ? (
                      <button className="btn btn-sm" onClick={() => void revokeVoucher(v.id)}>
                        <Ban className="w-3.5 h-3.5" /> Revoke
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {!vouchers.length ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-slate-500">No vouchers yet.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      {/* Licenses */}
      <section className={cardCls}>
        <h2 className="text-lg font-bold text-white flex items-center gap-2 mb-4">
          <KeyRound className="w-5 h-5 text-emerald-400" /> Activated licenses
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500 border-b border-white/10">
                <th className="py-2 pr-3">Plan</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Expires</th>
                <th className="py-2 pr-3">Machine</th>
                <th className="py-2 pr-3">Last validated</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {licenses.map((l: any) => (
                <tr key={l.id} className="border-b border-white/5 text-slate-300">
                  <td className="py-2 pr-3 font-bold text-white">{l.plan}</td>
                  <td className="py-2 pr-3">{l.status}</td>
                  <td className="py-2 pr-3">{l.expiresAt ? new Date(l.expiresAt).toLocaleDateString() : '—'}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{l.machineIdHash ? `${l.machineIdHash.slice(0, 8)}…` : 'unbound'}</td>
                  <td className="py-2 pr-3">{l.lastValidatedAt ? new Date(l.lastValidatedAt).toLocaleString() : 'Never'}</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    <button className="btn btn-sm" style={{ marginRight: 6 }} onClick={() => void unbindLicense(l.id)}>
                      <Unplug className="w-3.5 h-3.5" /> Unbind machine
                    </button>
                    {l.status === 'ACTIVE' ? (
                      <button className="btn btn-sm" onClick={() => void revokeLicense(l.id)}>
                        <Ban className="w-3.5 h-3.5" /> Revoke
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {!licenses.length ? (
                <tr>
                  <td colSpan={6} className="py-4 text-center text-slate-500">No licenses redeemed yet.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
