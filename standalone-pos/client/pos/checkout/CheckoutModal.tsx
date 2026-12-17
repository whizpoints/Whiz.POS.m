import { useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, CreditCard, Loader2, Printer, Smartphone, X } from 'lucide-react';
import { apiGet, apiPost, ApiError } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import type { CartLine } from '../CartTable';
import { CashPanel } from './CashPanel';
import { MpesaPanel, type MpesaProof } from './MpesaPanel';
import { CardPanel } from './CardPanel';

type Method = 'CASH' | 'MPESA' | 'CARD';

/** Fallback masking when the server didn't send a masked number. */
function maskPhoneLocal(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 9) return digits ? `•••${digits.slice(-3)}` : '';
  const local = digits.startsWith('254') && digits.length === 12 ? digits.slice(3) : digits.slice(-9);
  return `+254 ${local.slice(0, 2)}••• ${local.slice(-3)}`;
}

export function CheckoutModal({
  lines,
  currency,
  autoPrintReceipt,
  onToggleAutoPrint,
  onClose,
  onCompleted,
}: {
  lines: CartLine[];
  currency: string;
  autoPrintReceipt: boolean;
  onToggleAutoPrint: (value: boolean) => void;
  onClose: () => void;
  onCompleted: (data: any) => void;
}) {
  const total = useMemo(
    () => Math.round(lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0) * 100) / 100,
    [lines],
  );
  const clientRef = useRef<string>(
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `sale-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const [method, setMethod] = useState<Method>('CASH');
  const [tendered, setTendered] = useState<string>(total.toFixed(2));
  const [mpesaPhone, setMpesaPhone] = useState('');
  const [mpesaCode, setMpesaCode] = useState('');
  const [cardRef, setCardRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<string>('');
  const [checkoutRequestId, setCheckoutRequestId] = useState<string | null>(null);
  const [checkoutStatus, setCheckoutStatus] = useState<string>('');
  const [selectedPayments, setSelectedPayments] = useState<MpesaProof[]>([]);
  const [cashTendered, setCashTendered] = useState('');
  const completedRef = useRef(false);

  useEffect(() => {
    setTendered((current) => (Number(current) >= total ? current : total.toFixed(2)));
  }, [total]);

  useEffect(() => {
    if (!checkoutRequestId || completedRef.current) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const status = await apiGet(`/api/mpesa/status/${checkoutRequestId}`);
        if (cancelled) return;
        setCheckoutStatus(status.status);
        if (status.status === 'COMPLETED' && status.mpesaReceipt) {
          // Add the confirmed STK payment to the applied list — the cashier
          // still confirms payer name + masked number before completing.
          const proof: MpesaProof = {
            name: status.customerName || null,
            phoneMasked: status.phoneMasked || maskPhoneLocal(status.phone || mpesaPhone),
            amount: Number(status.amount || total),
            receipt: status.mpesaReceipt,
          };
          setSelectedPayments((current) =>
            current.some((payment) => payment.receipt === proof.receipt)
              ? current
              : [...current, proof],
          );
          setMpesaCode(status.mpesaReceipt);
          setStage('Payment received — confirm the payer details below.');
          setCheckoutRequestId(null);
        } else if (status.status === 'FAILED') {
          setError(status.resultDesc || 'The M-Pesa payment was not completed.');
          setStage('');
          setSelectedPayments([]);
          setCashTendered('');
          setCheckoutRequestId(null);
          setCheckoutStatus('');
        }
      } catch (err: any) {
        if (!cancelled) setStage(`Waiting for payment... ${err?.message || ''}`);
      }
    };
    const interval = window.setInterval(poll, 2200);
    poll();
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutRequestId]);

  const change = Math.max(0, Math.round(((Number(tendered || 0) || 0) - total) * 100) / 100);
  const units = lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);

  async function complete(
    paymentMethod: string,
    code?: string,
    reference?: string,
    split?: { payments: MpesaProof[]; cashTendered: number },
  ) {
    if (completedRef.current) return;
    setBusy(true);
    setError(null);
    try {
      const data = await apiPost('/api/sales', {
        clientRef: clientRef.current,
        items: lines.map((line) => ({ productId: line.productId, quantity: line.quantity })),
        paymentMethod,
        amountTendered: paymentMethod === 'CASH' ? Number(tendered || 0) : undefined,
        mpesaCode: paymentMethod === 'MPESA' ? code || mpesaCode : undefined,
        paymentReference: reference || code || cardRef || undefined,
        customerPhone: paymentMethod === 'MPESA' ? mpesaPhone.trim() || undefined : undefined,
        ...(split
          ? {
              mpesaPayments: split.payments.map((payment) => ({
                code: payment.receipt,
                amount: payment.amount,
              })),
              cashTendered: split.cashTendered,
              cashAmount: split.cashTendered,
            }
          : {}),
      });
      completedRef.current = true;
      // The sale is saved: hand straight back to the till. Printing (when
      // enabled) runs in the background inside POS.completeSale so the
      // cashier is scanning the next customer within milliseconds.
      onCompleted(data);
    } catch (err: any) {
      if (err instanceof ApiError && err.payload?.code === 'INSUFFICIENT_STOCK') {
        setError(err.message);
      } else {
        setError(err?.message || 'The sale could not be completed.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function sendStk() {
    if (busy || checkoutRequestId || mpesaPhone.trim().length < 9) return;
    setBusy(true);
    setError(null);
    setStage('');
    try {
      const response = await apiPost('/api/mpesa/stkpush', {
        phone: mpesaPhone,
        amount: total,
        receiptRef: clientRef.current,
      });
      setCheckoutRequestId(response.checkoutRequestId);
      setCheckoutStatus('PENDING');
      setStage('STK push sent. Ask the customer to enter their M-Pesa PIN.');
    } catch (err: any) {
      setError(err?.message || 'Could not send the M-Pesa request.');
    } finally {
      setBusy(false);
    }
  }

  function cashComplete() {
    if (busy) return;
    if (Number(tendered || 0) + 0.009 < total) {
      setError('Cash tendered is less than the total.');
      return;
    }
    void complete('CASH');
  }

  function cardComplete() {
    if (busy || !cardRef.trim()) return;
    void complete('CARD', undefined, cardRef.trim());
  }

  async function mpesaCodeComplete() {
    if (busy || !mpesaCode.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiPost<any>('/api/mpesa/validate', { code: mpesaCode.trim() });
      if (!result?.valid) {
        setError(result?.message || 'That code was not found. Check it and try again.');
        return;
      }
      const proof: MpesaProof = {
        name: result.customerName || null,
        phoneMasked: result.phoneMasked || maskPhoneLocal(result.phone || ''),
        amount: Number(result.amount || 0),
        receipt: result.transactionId || mpesaCode.trim(),
      };
      setSelectedPayments((current) =>
        current.some((payment) => payment.receipt === proof.receipt)
          ? current
          : [...current, proof],
      );
      setMpesaCode('');
      setStage('Payment added — confirm below when the amount is covered.');
    } catch (err: any) {
      setError(err?.message || 'Could not validate that code.');
    } finally {
      setBusy(false);
    }
  }

  const selectedMpesaSum = Math.round(
    selectedPayments.reduce((sum, payment) => sum + payment.amount, 0) * 100,
  ) / 100;
  const mpesaRemainder = Math.round((total - selectedMpesaSum) * 100) / 100;

  function togglePayment(proof: MpesaProof) {
    setSelectedPayments((current) =>
      current.some((payment) => payment.receipt === proof.receipt)
        ? current.filter((payment) => payment.receipt !== proof.receipt)
        : [...current, proof],
    );
    setError(null);
  }

  function confirmPayments() {
    if (busy || !selectedPayments.length) return;
    const cash = Number(cashTendered || 0) || 0;
    if (mpesaRemainder > 0.005 && cash + 0.005 < mpesaRemainder) {
      setError(
        `Enter cash of at least ${formatMoney(mpesaRemainder, currency)} for the remaining balance.`,
      );
      return;
    }
    void complete('MPESA', selectedPayments[0].receipt, undefined, {
      payments: selectedPayments,
      cashTendered: cash,
    });
  }

  function confirmFromKeyboard() {
    if (method === 'CASH') cashComplete();
    else if (method === 'CARD') cardComplete();
    else if (selectedPayments.length) confirmPayments();
    else if (mpesaCode.trim()) void mpesaCodeComplete();
    else void sendStk();
  }

  function onModalKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!busy) onClose();
      return;
    }
    // Fast payment-method switching: 1/2/3 or ←/→ anywhere outside a text
    // field (digits typed into phone/amount inputs keep working normally).
    const focusTarget = event.target as HTMLElement | null;
    const focusTag = focusTarget?.tagName?.toLowerCase();
    const inField = focusTag === 'input' || focusTag === 'textarea' || focusTag === 'select';
    if (!inField && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const order: Method[] = ['CASH', 'MPESA', 'CARD'];
      const hotkeys: Record<string, Method> = { '1': 'CASH', '2': 'MPESA', '3': 'CARD' };
      const switchTo = (value: Method) => {
        setMethod(value);
        setError(null);
        setSelectedPayments([]);
        setCashTendered('');
      };
      if (hotkeys[event.key]) {
        event.preventDefault();
        switchTo(hotkeys[event.key]);
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const index = order.indexOf(method);
        switchTo(order[event.key === 'ArrowRight' ? (index + 1) % 3 : (index + 2) % 3]);
        return;
      }
    }
    if (event.key === 'Enter') {
      const target = event.target as HTMLElement | null;
      const cls = typeof target?.className === 'string' ? target.className : '';
      const nativeButton =
        target?.tagName === 'BUTTON' &&
        !cls.includes('quick-cash-btn') &&
        !cls.includes('pay-method-btn');
      if (nativeButton) {
        // Let the toggle, close, foot and panel action buttons activate normally.
        return;
      }
      // Inputs, quick-cash and method buttons: Enter confirms the payment.
      event.preventDefault();
      confirmFromKeyboard();
    }
  }

  const methods: Array<{ value: Method; label: string; hotkey: string; icon: typeof Banknote }> = [
    { value: 'CASH', label: 'Cash', hotkey: '1', icon: Banknote },
    { value: 'MPESA', label: 'M-Pesa', hotkey: '2', icon: Smartphone },
    { value: 'CARD', label: 'Card / Other', hotkey: '3', icon: CreditCard },
  ];

  return (
    <div className="modal-backdrop checkout-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal checkout-modal" onKeyDown={onModalKeyDown} role="dialog" aria-label="Take payment">
        <div className="modal-head checkout-head">
          <h2>Take payment</h2>
          <div className="checkout-head-actions">
            <button
              type="button"
              className={`mini-toggle ${autoPrintReceipt ? 'on' : ''}`}
              role="switch"
              aria-checked={autoPrintReceipt}
              title={autoPrintReceipt ? 'Receipts print automatically after each sale' : 'Auto-print is off — use Print on the receipt'}
              onClick={() => onToggleAutoPrint(!autoPrintReceipt)}
            >
              <Printer size={15} />
              <span>Auto-Print Receipt</span>
              <span className={`toggle ${autoPrintReceipt ? 'on' : ''}`}>
                <span className="knob" />
              </span>
            </button>
            <button className="icon-btn" onClick={onClose} disabled={busy} title="Close (Esc)">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="checkout-body">
          <div className="checkout-summary">
            <div className="total-card checkout-total">
              <div className="label">Amount due</div>
              <div className="value">{formatMoney(total, currency)}</div>
              <div className="total-sub">
                <span>{units} units</span>
                <span>{lines.length} lines</span>
              </div>
            </div>
            <div className="pay-methods" role="tablist" aria-label="Payment method">
              {methods.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    aria-selected={method === item.value}
                    className={`pay-method-btn ${method === item.value ? 'active' : ''}`}
                    onClick={() => {
                      setMethod(item.value);
                      setError(null);
                      setSelectedPayments([]);
                      setCashTendered('');
                    }}
                  >
                    <Icon size={20} />
                    <span>{item.label}</span>
                    <kbd className="method-kbd">{item.hotkey}</kbd>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="checkout-panel">
            {error ? <div className="error-box checkout-error">{error}</div> : null}
            {method === 'CASH' ? (
              <CashPanel
                total={total}
                currency={currency}
                tendered={tendered}
                change={change}
                busy={busy}
                onTenderedChange={setTendered}
                onQuickCash={(amount) => setTendered(amount.toFixed(2))}
              />
            ) : null}
            {method === 'MPESA' ? (
              <MpesaPanel
                phone={mpesaPhone}
                code={mpesaCode}
                busy={busy}
                status={checkoutStatus}
                stage={stage}
                stkSent={!!checkoutRequestId}
                currency={currency}
                total={total}
                selected={selectedPayments}
                cashTendered={cashTendered}
                onCashTenderedChange={setCashTendered}
                onTogglePayment={togglePayment}
                onClearPayments={() => {
                  setSelectedPayments([]);
                  setCashTendered('');
                }}
                onPhoneChange={setMpesaPhone}
                onCodeChange={setMpesaCode}
                onSendStk={() => void sendStk()}
                onCompleteWithCode={() => void mpesaCodeComplete()}
                onConfirmPayments={confirmPayments}
              />
            ) : null}
            {method === 'CARD' ? (
              <CardPanel reference={cardRef} busy={busy} onChange={setCardRef} />
            ) : null}
          </div>
        </div>

        <div className="modal-foot checkout-foot">
          <span className="muted small checkout-keys-hint">
            <kbd>Enter</kbd> confirm · <kbd>Esc</kbd> close
          </span>
          <div className="checkout-foot-actions">
            <button type="button" className="btn checkout-btn" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            {method === 'CASH' ? (
              <button type="button" className="btn btn-success btn-lg checkout-btn" onClick={cashComplete} disabled={busy}>
                {busy ? <Loader2 size={18} className="spin" /> : null}
                {busy ? 'Saving…' : `Complete sale · ${formatMoney(total, currency)}`}
              </button>
            ) : null}
            {method === 'CARD' ? (
              <button
                type="button"
                className="btn btn-success btn-lg checkout-btn"
                onClick={cardComplete}
                disabled={busy || !cardRef.trim()}
              >
                {busy ? 'Saving…' : 'Complete sale'}
              </button>
            ) : null}
            {method === 'MPESA' ? (
              <span className="muted small">Complete from the M-Pesa panel above</span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
