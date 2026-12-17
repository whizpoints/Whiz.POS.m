import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Copy, KeyRound, Loader2, XCircle } from 'lucide-react';

/**
 * Post-payment landing page for license purchases. Whizpoint Checkout
 * redirects here with ?reference=...&status=completed; the voucher is issued
 * asynchronously by webhook, so we poll until it appears, then show the code.
 */
export default function LicenseSuccessPage() {
  const [params] = useSearchParams();
  const reference = params.get('reference') || params.get('session_id') || '';
  const statusParam = (params.get('status') || '').toLowerCase();
  const [code, setCode] = useState<string | null>(null);
  const [plan, setPlan] = useState<string | null>(null);
  const [licenseToken, setLicenseToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const attemptsRef = useRef(0);

  useEffect(() => {
    if (statusParam === 'cancelled') return;
    if (!reference) {
      setError(
        'No payment reference was provided. If you just paid, your voucher code will also arrive by email — or contact support.',
      );
      return;
    }
    let cancelled = false;
    const poll = async () => {
      try {
        const resp = await fetch(
          `/api/license/voucher/by-reference?reference=${encodeURIComponent(reference)}`,
        );
        const data = await resp.json().catch(() => ({}));
        if (cancelled) return;
        if (resp.ok && data?.found && (data.voucherCode || data.licenseToken)) {
          setCode(data.voucherCode || null);
          setLicenseToken(data.licenseToken || null);
          setPlan(data.plan || null);
          return;
        }
        attemptsRef.current += 1;
        if (attemptsRef.current >= 20) {
          setError(
            'Your payment completed but the license voucher has not appeared yet. Refresh in a minute, or contact support with your payment reference.',
          );
          return;
        }
      } catch {
        if (cancelled) return;
        attemptsRef.current += 1;
        if (attemptsRef.current >= 20) {
          setError('Could not reach the license server. Please refresh in a moment.');
          return;
        }
      }
      if (!cancelled) window.setTimeout(() => void poll(), 4000);
    };
    void poll();
    return () => {
      cancelled = true;
    };
  }, [reference, statusParam]);

  async function copyCode(text: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {}
  }

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-16">
      <div className="w-full max-w-xl rounded-3xl border border-white/10 bg-slate-950/70 backdrop-blur-2xl p-8 sm:p-10 text-center shadow-2xl">
        {statusParam === 'cancelled' ? (
          <>
            <XCircle className="w-14 h-14 text-rose-400 mx-auto mb-4" />
            <h1 className="text-2xl font-black text-white tracking-tight">Checkout cancelled</h1>
            <p className="text-slate-300 text-sm leading-relaxed mt-3">
              No payment was taken. You can try again whenever you are ready.
            </p>
          </>
        ) : code || licenseToken ? (
          <>
            <CheckCircle2 className="w-14 h-14 text-emerald-400 mx-auto mb-4" />
            <h1 className="text-2xl font-black text-white tracking-tight">Payment confirmed — your license voucher</h1>
            <p className="text-slate-300 text-sm leading-relaxed mt-3">
              {plan ? <>Plan <strong className="text-white">{plan}</strong>. </> : null}
              Enter this code on your POS till to activate instantly:
            </p>
            {code ? (
              <>
                <p className="text-slate-300 text-sm mt-4">Your voucher code:</p>
                <div className="mt-2 rounded-2xl border border-emerald-500/30 bg-emerald-950/40 px-4 py-4 flex items-center justify-center gap-3">
                  <KeyRound className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span className="font-mono text-lg sm:text-xl font-bold text-emerald-300 tracking-wider break-all">
                    {code}
                  </span>
                </div>
              </>
            ) : null}
            {licenseToken ? (
              <>
                <p className="text-slate-300 text-sm mt-5">
                  Your license key — paste this on the POS license screen:
                </p>
                <div className="mt-2 rounded-2xl border border-cyan-500/30 bg-cyan-950/30 px-4 py-3 font-mono text-[11px] leading-relaxed text-cyan-200 break-all select-all text-left">
                  {licenseToken}
                </div>
              </>
            ) : null}
            <div className="flex flex-wrap justify-center gap-2 mt-4">
              {licenseToken ? (
                <button
                  onClick={() => void copyCode(licenseToken)}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 text-sm font-bold transition-all active:scale-[0.98]"
                >
                  <Copy className="w-4 h-4" /> {copied ? 'Copied!' : 'Copy license key'}
                </button>
              ) : null}
              {code ? (
                <button
                  onClick={() => void copyCode(code)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 text-slate-200 px-5 py-2.5 text-sm font-bold transition-all hover:bg-white/5 active:scale-[0.98]"
                >
                  <Copy className="w-4 h-4" /> Copy voucher code
                </button>
              ) : null}
            </div>
            <p className="text-xs text-slate-400 mt-4">
              Keep this code safe — it can only be redeemed once, on one machine.
            </p>
          </>
        ) : error ? (
          <>
            <XCircle className="w-14 h-14 text-amber-400 mx-auto mb-4" />
            <h1 className="text-2xl font-black text-white tracking-tight">Hang tight</h1>
            <p className="text-slate-300 text-sm leading-relaxed mt-3">{error}</p>
            {reference ? (
              <p className="text-xs text-slate-400 mt-3">
                Payment reference: <span className="font-mono text-slate-200">{reference}</span>
              </p>
            ) : null}
          </>
        ) : (
          <>
            <Loader2 className="w-12 h-12 text-cyan-400 mx-auto mb-4 animate-spin" />
            <h1 className="text-2xl font-black text-white tracking-tight">Confirming your payment…</h1>
            <p className="text-slate-300 text-sm leading-relaxed mt-3">
              We&rsquo;re issuing your license voucher — this usually takes a few seconds.
            </p>
          </>
        )}

        <div className="mt-8 pt-6 border-t border-white/10">
          <Link to="/" className="text-sm font-semibold text-cyan-300 hover:text-cyan-200 transition-colors">
            Back to WhizPoint home
          </Link>
        </div>
      </div>
    </div>
  );
}
