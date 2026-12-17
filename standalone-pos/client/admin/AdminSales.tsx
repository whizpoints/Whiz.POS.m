import { useMemo, useState } from 'react';
import {
  Ban,
  Download,
  Eye,
  Printer,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';
import { useAuth } from '../store/auth';
import { daysAgoIso, formatDate, formatMoney, formatQty, todayIso } from '../lib/format';
import { printReceipt, saveReceiptPdf } from '../lib/print';
import { toast } from '../components/Toaster';
import { ManagerAuthModal, type ManagerAuthorization } from '../components/ManagerAuthModal';
import {
  downloadCsv,
  EmptyState,
  LoadingBlock,
  Modal,
  PageHeader,
  SearchInput,
  StatusPill,
  Tabs,
  useApiData,
} from './ui';

type Range = 'today' | 'week' | 'month' | 'all';

const RANGE_DAYS: Record<Range, number> = { today: 0, week: 6, month: 29, all: 3650 };

export function AdminSales() {
  const { business, outlet } = useAuth();
  const currency = business?.settings?.currency || 'KES';

  const [range, setRange] = useState<Range>('week');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [method, setMethod] = useState('ALL');
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [voidTarget, setVoidTarget] = useState<any>(null);

  const { from, to } = useMemo(() => {
    const days = RANGE_DAYS[range];
    return { from: daysAgoIso(days), to: todayIso() };
  }, [range]);

  const path = useMemo(() => {
    const params = new URLSearchParams({
      from: `${from}T00:00:00.000Z`,
      to: `${to}T23:59:59.999Z`,
      status,
      paymentMethod: method,
      limit: '300',
    });
    if (search.trim()) params.set('search', search.trim());
    return `/api/sales?${params.toString()}`;
  }, [from, to, status, method, search]);

  const { data, loading, refresh } = useApiData<any[]>(path, []);

  const rows = data || [];
  const totals = useMemo(() => {
    const valid = rows.filter((row) => String(row.status).toUpperCase() !== 'VOIDED');
    return {
      gross: valid.reduce((sum, row) => sum + Number(row.totalAmount || 0), 0),
      count: valid.length,
      voided: rows.filter((row) => String(row.status).toUpperCase() === 'VOIDED').length,
      items: valid.reduce((sum, row) => sum + Number(row.itemCount || 0), 0),
    };
  }, [rows]);

  async function openSale(row: any) {
    setDetailLoading(true);
    setDetail({ receipt: row, items: [] });
    try {
      const full = await apiGet(`/api/sales/${row.id}`);
      setDetail(full);
    } catch (error: any) {
      toast(error?.message || 'Could not load that receipt.', 'error');
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }

  async function printCurrent() {
    if (!detail?.receipt) return;
    try {
      const result = await printReceipt(
        { receipt: detail.receipt, items: detail.items || [], business, outlet },
        { silent: false, isReprint: true },
      );
      if (result && (result as any).success === false) {
        toast((result as any).reason || 'Printing was blocked.', 'error');
      }
    } catch (error: any) {
      toast(error?.message || 'Could not print that receipt.', 'error');
    }
  }

  async function downloadReceiptPdf() {
    if (!detail?.receipt) return;
    try {
      const result: any = await saveReceiptPdf(
        { receipt: detail.receipt, items: detail.items || [], business, outlet },
        { isReprint: String(detail.receipt.status).toUpperCase() !== 'COMPLETED' },
      );
      if (result?.success === false && result?.reason !== 'Canceled') {
        toast(result?.reason || 'Could not save the PDF.', 'error');
      } else if (result?.success) {
        toast('Receipt PDF ready.', 'success');
      }
    } catch (error: any) {
      toast(error?.message || 'Could not save the PDF.', 'error');
    }
  }

  async function voidSale(authorization: ManagerAuthorization) {
    const target = voidTarget;
    setVoidTarget(null);
    if (!target) return;
    try {
      await apiPost(`/api/sales/${target.id}/void`, {
        overrideToken: authorization.token,
        reason: `Voided from back office by ${authorization.manager.name}`,
      });
      toast(`Sale ${target.receiptNumber} voided. Stock restored.`, 'success');
      setDetail(null);
      await refresh();
    } catch (error: any) {
      toast(error?.message || 'Could not void that sale.', 'error');
    }
  }

  function exportCsv() {
    downloadCsv(`sales-${from}-to-${to}.csv`, rows, [
      { key: 'receiptNumber', label: 'Receipt' },
      { key: 'createdAt', label: 'Date' },
      { key: 'cashierName', label: 'Cashier' },
      { key: 'paymentMethod', label: 'Payment' },
      { key: 'itemCount', label: 'Items' },
      { key: 'totalAmount', label: 'Total' },
      { key: 'status', label: 'Status' },
    ]);
  }

  return (
    <>
      <PageHeader
        title="Sales & receipts"
        subtitle={`${totals.count} paid transactions · ${totals.voided} voided · ${formatMoney(totals.gross, currency)} collected`}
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
              <SearchInput value={search} onChange={setSearch} placeholder="Receipt, cashier, M-Pesa code…" />
            </div>
            <select className="select" style={{ width: 150 }} value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="ALL">All statuses</option>
              <option value="COMPLETED">Completed</option>
              <option value="VOIDED">Voided</option>
            </select>
            <select className="select" style={{ width: 150 }} value={method} onChange={(event) => setMethod(event.target.value)}>
              <option value="ALL">All payments</option>
              <option value="CASH">Cash</option>
              <option value="MPESA">M-Pesa</option>
              <option value="CARD">Card</option>
              <option value="OTHER">Other</option>
            </select>
            <div className="spacer" />
            <span className="muted small">
              {formatDate(`${from}T00:00:00`)} → {formatDate(`${to}T23:59:59`)}
            </span>
          </div>
        </div>

        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Receipt</th>
                <th>Date & time</th>
                <th>Cashier</th>
                <th>Payment</th>
                <th style={{ textAlign: 'right' }}>Items</th>
                <th style={{ textAlign: 'right' }}>Total</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td style={{ fontWeight: 700 }}>{row.receiptNumber}</td>
                  <td className="small muted">{formatDate(row.createdAt)}</td>
                  <td className="small">{row.cashierName || '—'}</td>
                  <td>
                    <span className="pill">{row.paymentMethod}</span>
                  </td>
                  <td style={{ textAlign: 'right' }}>{row.itemCount || 0}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(row.totalAmount, currency)}</td>
                  <td>
                    <StatusPill status={row.status} />
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="icon-btn" title="View receipt" onClick={() => openSale(row)} style={{ marginRight: 6 }}>
                      <Eye size={15} />
                    </button>
                    {String(row.status).toUpperCase() !== 'VOIDED' ? (
                      <button
                        className="icon-btn danger"
                        title="Void sale"
                        onClick={() => setVoidTarget(row)}
                      >
                        <Ban size={15} />
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={8}>
                    {loading ? (
                      <LoadingBlock label="Loading sales…" />
                    ) : (
                      <EmptyState
                        icon={<ReceiptText size={34} />}
                        title="No sales in this range"
                        description="Try a wider date range or clear the filters. New till sales appear here instantly."
                      />
                    )}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <div className="table-foot">
          <span className="muted small">
            Showing {rows.length} transactions · {formatQty(totals.items)} items
          </span>
          <span className="muted small">Gross {formatMoney(totals.gross, currency)}</span>
        </div>
      </section>

      {detail ? (
        <Modal
          title={`Receipt ${detail.receipt?.receiptNumber || ''}`}
          subtitle={
            detail.receipt
              ? `${formatDate(detail.receipt.createdAt)} · ${detail.receipt.cashierName || 'Cashier'}`
              : undefined
          }
          onClose={() => setDetail(null)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setDetail(null)}>
                Close
              </button>
              <button className="btn" onClick={downloadReceiptPdf} disabled={!detail.receipt}>
                <Download size={15} /> Download PDF
              </button>
              <button className="btn" onClick={printCurrent} disabled={!detail.receipt}>
                <Printer size={15} /> Print
              </button>
              {detail.receipt && String(detail.receipt.status).toUpperCase() !== 'VOIDED' ? (
                <button className="btn btn-danger" onClick={() => setVoidTarget(detail.receipt)}>
                  <Ban size={15} /> Void sale
                </button>
              ) : null}
            </>
          }
        >
          {detailLoading ? (
            <LoadingBlock label="Loading receipt…" />
          ) : (
            <>
              <div className="receipt-meta">
                <div>
                  <span>Payment</span>
                  <strong>{detail.receipt?.paymentMethod}</strong>
                </div>
                <div>
                  <span>Status</span>
                  <StatusPill status={detail.receipt?.status} />
                </div>
                <div>
                  <span>Net</span>
                  <strong>{formatMoney(detail.receipt?.subtotal, currency)}</strong>
                </div>
                <div>
                  <span>VAT</span>
                  <strong>{formatMoney(detail.receipt?.taxAmount, currency)}</strong>
                </div>
                <div>
                  <span>Total</span>
                  <strong className="accent-text">{formatMoney(detail.receipt?.totalAmount, currency)}</strong>
                </div>
                {detail.receipt?.mpesaCode ? (
                  <div>
                    <span>M-Pesa</span>
                    <strong>{detail.receipt.mpesaCode}</strong>
                  </div>
                ) : null}
              </div>

              {detail.receipt?.status === 'VOIDED' ? (
                <div className="alert warn" style={{ marginTop: 14 }}>
                  <ShieldAlert size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
                  Voided {detail.receipt.voidedAt ? formatDate(detail.receipt.voidedAt) : ''}
                  {detail.receipt.voidReason ? ` — ${detail.receipt.voidReason}` : ''}
                </div>
              ) : null}

              <div className="table-wrap" style={{ marginTop: 14 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th style={{ textAlign: 'right' }}>Qty</th>
                      <th style={{ textAlign: 'right' }}>Unit price</th>
                      <th style={{ textAlign: 'right' }}>Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(detail.items || []).map((item: any) => (
                      <tr key={item.id}>
                        <td style={{ fontWeight: 600 }}>{item.productName}</td>
                        <td style={{ textAlign: 'right' }}>
                          {formatQty(item.quantity)} {item.unitLabel}
                        </td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(item.unitPrice, currency)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(item.totalPrice, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Modal>
      ) : null}

      {voidTarget ? (
        <ManagerAuthModal
          action="VOID_SALE"
          title="Void this sale"
          description={`${voidTarget.receiptNumber} · ${formatMoney(voidTarget.totalAmount, currency)}. Stock will be returned.`}
          onClose={() => setVoidTarget(null)}
          onAuthorized={voidSale}
        />
      ) : null}
    </>
  );
}
