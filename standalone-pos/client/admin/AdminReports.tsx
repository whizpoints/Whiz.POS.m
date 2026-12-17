import { useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  Download,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  ReceiptText,
  TrendingUp,
  Warehouse,
} from 'lucide-react';
import { useAuth } from '../store/auth';
import { daysAgoIso, formatDateOnly, formatMoney, formatQty, todayIso } from '../lib/format';
import { toast } from '../components/Toaster';
import {
  downloadCsv,
  EmptyState,
  LoadingBlock,
  PageHeader,
  StatCard,
  Tabs,
  useApiData,
} from './ui';

type Tab = 'sales' | 'stock' | 'z';

export function AdminReports() {
  const { business, outlet, user } = useAuth();
  const currency = business?.settings?.currency || 'KES';
  const [tab, setTab] = useState<Tab>('sales');
  const [from, setFrom] = useState(daysAgoIso(6));
  const [to, setTo] = useState(todayIso());

  const sales = useApiData<any>(`/api/reports/sales?from=${from}&to=${to}`, null);
  const stock = useApiData<any>(tab === 'stock' ? '/api/reports/stock' : null, null);
  const zReport = useApiData<any>(tab === 'z' ? `/api/reports/z-report?from=${from}&to=${to}` : null, null);

  const data = sales.data;
  const maxDaily = Math.max(1, ...((data?.daily || []).map((row: any) => Number(row.gross || 0)) as number[]));
  const payTotal = Math.max(
    1,
    ((data?.paymentMix || []) as any[]).reduce((sum, row) => sum + Number(row.amount || 0), 0),
  );

  function refresh() {
    if (tab === 'sales') sales.refresh();
    if (tab === 'stock') stock.refresh();
    if (tab === 'z') zReport.refresh();
  }

  function exportSales() {
    if (!data) return;
    downloadCsv(`sales-report-${from}-to-${to}.csv`, data.daily || [], [
      { key: 'date', label: 'Date' },
      { key: 'count', label: 'Transactions' },
      { key: 'gross', label: 'Gross' },
      { key: 'vat', label: 'VAT' },
    ]);
  }

  function exportStock() {
    if (!stock.data) return;
    downloadCsv('stock-valuation.csv', stock.data.rows || [], [
      { key: 'name', label: 'Product' },
      { key: 'unitLabel', label: 'Unit' },
      { key: 'stock', label: 'Stock' },
      { key: 'costPrice', label: 'Cost' },
      { key: 'stockValue', label: 'Stock value' },
      { key: 'retailValue', label: 'Retail value' },
    ]);
  }

  function downloadSalesPdf() {
    if (!data) return;
    const dailyRows = (data.daily || []).map((row: any) =>
      `<tr><td>${row.date}</td><td class="right">${row.count}</td><td class="right">${formatMoney(row.gross, currency)}</td><td class="right">${formatMoney(row.vat, currency)}</td></tr>`
    ).join('') || '<tr><td colspan="4" class="muted">No sales in this period.</td></tr>';
    const topRows = (data.topProducts || []).slice(0, 10).map((row: any) =>
      `<tr><td>${row.productName}</td><td class="right">${formatQty(row.quantity)} ${row.unitLabel || ''}</td><td class="right">${formatMoney(row.revenue, currency)}</td></tr>`
    ).join('') || '<tr><td colspan="3" class="muted">No product sales.</td></tr>';
    const payRows = (data.paymentMix || []).map((row: any) =>
      `<tr><td>${row.paymentMethod}</td><td class="right">${row.count}</td><td class="right">${formatMoney(row.amount, currency)}</td></tr>`
    ).join('') || '<tr><td colspan="3" class="muted">No payments.</td></tr>';
    openReportWindow(`Sales-Report-${from}-to-${to}`, `
      <div class="page">
        <div class="hero">
          <div class="brand">WhizPoint POS</div>
          <h1>Sales Report</h1>
          <div class="sub">${business?.name || 'WhizPoint Supermarket'} · ${outlet?.name || 'Main Outlet'} · ${data.from} to ${data.to}</div>
        </div>
        <div class="content">
          <div class="cards">
            <div class="card"><div class="label">Gross sales</div><div class="value">${formatMoney(data.totals?.gross, currency)}</div><div class="hint">${data.totals?.count || 0} transactions</div></div>
            <div class="card"><div class="label">Net sales</div><div class="value">${formatMoney(data.totals?.net, currency)}</div><div class="hint">Excluding VAT</div></div>
            <div class="card"><div class="label">VAT</div><div class="value">${formatMoney(data.totals?.vat, currency)}</div><div class="hint">Collected</div></div>
            <div class="card"><div class="label">Average basket</div><div class="value">${formatMoney(data.totals?.average, currency)}</div><div class="hint">Per transaction</div></div>
          </div>
          <div class="section-title">Daily sales</div>
          <table><thead><tr><th>Date</th><th class="right">Transactions</th><th class="right">Gross</th><th class="right">VAT</th></tr></thead><tbody>${dailyRows}</tbody></table>
          <div class="section-title">Payment mix</div>
          <table><thead><tr><th>Method</th><th class="right">Count</th><th class="right">Amount</th></tr></thead><tbody>${payRows}</tbody></table>
          <div class="section-title">Top products</div>
          <table><thead><tr><th>Product</th><th class="right">Qty sold</th><th class="right">Revenue</th></tr></thead><tbody>${topRows}</tbody></table>
        </div>
        <div class="footer"><div class="muted">Powered by WhizPoint POS</div><div class="muted">Generated ${new Date().toLocaleString('en-KE')}</div></div>
      </div>`);
  }

  function downloadStockPdf() {
    if (!stock.data) return;
    const rows = (stock.data.rows || []).map((row: any) =>
      `<tr><td><strong>${row.name}</strong><div class="muted">${row.barcode || row.sku || ''}</div></td><td>${row.category || '—'}</td><td class="right">${formatQty(row.stock)} ${row.unitLabel || ''}</td><td class="right">${formatMoney(row.costPrice, currency)}</td><td class="right">${formatMoney(row.stockValue, currency)}</td><td class="right">${formatMoney(row.retailValue, currency)}</td></tr>`
    ).join('') || '<tr><td colspan="6" class="muted">No products.</td></tr>';
    const t = stock.data.totals || {};
    openReportWindow(`Stock-Valuation-${todayIso()}`, `
      <div class="page">
        <div class="hero">
          <div class="brand">WhizPoint POS</div>
          <h1>Stock Valuation Report</h1>
          <div class="sub">${business?.name || 'WhizPoint Supermarket'} · ${outlet?.name || 'Main Outlet'} · ${formatDateOnly(new Date().toISOString())}</div>
        </div>
        <div class="content">
          <div class="cards">
            <div class="card"><div class="label">SKUs</div><div class="value">${t.skus || 0}</div><div class="hint">Active products</div></div>
            <div class="card"><div class="label">Units on hand</div><div class="value">${formatQty(t.units)}</div><div class="hint">All lines</div></div>
            <div class="card"><div class="label">Stock at cost</div><div class="value">${formatMoney(t.costValue, currency)}</div><div class="hint">Cost value</div></div>
            <div class="card"><div class="label">Retail value</div><div class="value">${formatMoney(t.retailValue, currency)}</div><div class="hint">${t.lowStock || 0} low stock lines</div></div>
          </div>
          <div class="section-title">Inventory valuation</div>
          <table><thead><tr><th>Product</th><th>Category</th><th class="right">Stock</th><th class="right">Cost</th><th class="right">Stock value</th><th class="right">Retail value</th></tr></thead><tbody>${rows}</tbody></table>
        </div>
        <div class="footer"><div class="muted">Powered by WhizPoint POS</div><div class="muted">Generated ${new Date().toLocaleString('en-KE')}</div></div>
      </div>`);
  }

  function openReportWindow(title: string, body: string) {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
      <style>
        :root{--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--brand:#0f766e;--bg:#f8fafc}
        *{box-sizing:border-box} body{font-family:'Segoe UI',Arial,sans-serif;margin:0;background:var(--bg);color:var(--ink)}
        .page{max-width:980px;margin:24px auto;background:#fff;border:1px solid var(--line);border-radius:16px;overflow:hidden;box-shadow:0 10px 30px rgba(15,23,42,.06)}
        .hero{padding:28px 32px;background:linear-gradient(135deg,#0f172a,#134e4a);color:#fff}
        .brand{font-size:12px;letter-spacing:1.4px;text-transform:uppercase;opacity:.85;font-weight:700}
        h1{margin:6px 0 4px;font-size:28px} .sub{color:#cbd5e1;font-size:13px}
        .content{padding:24px 32px}
        .cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:18px}
        .card{border:1px solid var(--line);border-radius:12px;padding:14px;background:#fff}
        .card .label{font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--muted);font-weight:700}
        .card .value{font-size:22px;font-weight:800;margin-top:6px}
        .card .hint{font-size:12px;color:var(--muted);margin-top:4px}
        table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}
        th,td{padding:10px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
        th{font-size:11px;text-transform:uppercase;letter-spacing:.5px;color:var(--muted);background:#f8fafc}
        .right{text-align:right} .total-row td{font-weight:800;background:#f8fafc}
        .section-title{font-size:15px;font-weight:800;margin:18px 0 8px}
        .muted{color:var(--muted);font-size:12px} .rule{height:1px;background:var(--line);margin:16px 0}
        .footer{padding:16px 32px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
        .pill{display:inline-block;padding:4px 10px;border-radius:999px;background:#ecfeff;color:#155e75;font-size:11px;font-weight:700}
        @media print{body{background:#fff}.page{margin:0;max-width:none;border:none;border-radius:0;box-shadow:none}.hero{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
      </style></head><body>${body}<script>window.onload=()=>setTimeout(()=>window.print(),250)</script></body></html>`;
    const win = window.open('', '_blank', 'width=1100,height=900');
    if (!win) {
      toast('Pop-up blocked. Allow pop-ups to download/print the report.', 'error');
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
  }

  function downloadZReportPdf() {
    const report = zReport.data;
    if (!report) return;
    const methods = Object.entries(report.byMethod || {})
      .map(([method, value]: any) => `<tr><td>${method}</td><td class="right">${value.count}</td><td class="right">${formatMoney(value.amount, currency)}</td></tr>`)
      .join('') || '<tr><td colspan="3" class="muted">No payments recorded.</td></tr>';
    openReportWindow(`Z-Report-${report.date}`, `
      <div class="page">
        <div class="hero">
          <div class="brand">WhizPoint POS</div>
          <h1>Z-Report</h1>
          <div class="sub">${business?.name || 'WhizPoint Supermarket'} · ${outlet?.name || 'Main Outlet'} · ${formatDateOnly(report.date)}</div>
        </div>
        <div class="content">
          <div class="cards">
            <div class="card"><div class="label">Gross takings</div><div class="value">${formatMoney(report.gross, currency)}</div><div class="hint">Completed sales</div></div>
            <div class="card"><div class="label">Transactions</div><div class="value">${report.transactions}</div><div class="hint">Completed receipts</div></div>
            <div class="card"><div class="label">VAT</div><div class="value">${formatMoney(report.vat, currency)}</div><div class="hint">Included in sales</div></div>
            <div class="card"><div class="label">Voids</div><div class="value">${report.voids}</div><div class="hint">${formatMoney(report.voidedAmount, currency)}</div></div>
          </div>
          <div class="section-title">Payment breakdown</div>
          <table><thead><tr><th>Payment method</th><th class="right">Count</th><th class="right">Amount</th></tr></thead><tbody>${methods}</tbody></table>
          <div class="rule"></div>
          <div class="muted"><span class="pill">End of day</span> &nbsp; Generated ${new Date(report.generatedAt).toLocaleString('en-KE')} by ${user?.name || report.cashier || 'Staff'} · KRA PIN ${business?.kraPin || '—'}</div>
        </div>
        <div class="footer"><div class="muted">Powered by WhizPoint POS</div><div class="muted">${formatDateOnly(report.date)}</div></div>
      </div>`);
  }

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Sales performance, stock valuation and end-of-day Z-reports."
        actions={
          <>
            <label className="date-field">
              <CalendarDays size={15} />
              <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <span className="muted small">to</span>
            <label className="date-field">
              <CalendarDays size={15} />
              <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
            </label>
            <button className="btn" onClick={refresh}>
              <RefreshCw size={15} /> Refresh
            </button>
            {tab === 'sales' ? (
              <>
                <button className="btn" onClick={exportSales} disabled={!data}>
                  <FileSpreadsheet size={15} /> Export CSV
                </button>
                <button className="btn btn-primary" onClick={downloadSalesPdf} disabled={!data}>
                  <Download size={15} /> Download PDF
                </button>
              </>
            ) : null}
            {tab === 'stock' ? (
              <>
                <button className="btn" onClick={exportStock} disabled={!stock.data}>
                  <FileSpreadsheet size={15} /> Export CSV
                </button>
                <button className="btn btn-primary" onClick={downloadStockPdf} disabled={!stock.data}>
                  <Download size={15} /> Download PDF
                </button>
              </>
            ) : null}
            {tab === 'z' ? (
              <button className="btn btn-primary" onClick={downloadZReportPdf} disabled={!zReport.data}>
                <Download size={15} /> Download Z-report PDF
              </button>
            ) : null}
          </>
        }
      />

      <Tabs
        value={tab}
        onChange={(value) => setTab(value as Tab)}
        items={[
          { value: 'sales', label: 'Sales report' },
          { value: 'stock', label: 'Stock valuation' },
          { value: 'z', label: 'Z-report' },
        ]}
      />

      {tab === 'sales' ? (
        sales.loading && !data ? (
          <LoadingBlock label="Crunching the numbers…" />
        ) : data ? (
          <>
            <div className="stat-grid">
              <StatCard label="Gross sales" value={formatMoney(data.totals?.gross, currency)} hint={`${data.totals?.count || 0} transactions`} icon={<TrendingUp size={18} />} tone="green" />
              <StatCard label="Net sales" value={formatMoney(data.totals?.net, currency)} hint="Excluding VAT" icon={<BarChart3 size={18} />} tone="blue" />
              <StatCard label="VAT" value={formatMoney(data.totals?.vat, currency)} hint="Included in prices" icon={<ReceiptText size={18} />} tone="purple" />
              <StatCard label="Average basket" value={formatMoney(data.totals?.average, currency)} hint={`${data.voids?.count || 0} voids · ${formatMoney(data.voids?.amount, currency)}`} icon={<FileSpreadsheet size={18} />} tone="amber" />
            </div>

            <div className="split-cols">
              <section className="panel">
                <div className="panel-head">
                  <h3>Daily sales</h3>
                  <span className="muted small" style={{ marginLeft: 'auto' }}>
                    {data.from} → {data.to}
                  </span>
                </div>
                <div className="panel-body">
                  {(data.daily || []).length ? (
                    <div className="chart-bars">
                      {(data.daily || []).map((row: any) => (
                        <div className="chart-bar" key={row.date} title={`${row.date}: ${formatMoney(row.gross, currency)}`}>
                          <span className="bar-value">{row.gross ? Math.round(Number(row.gross)).toLocaleString() : ''}</span>
                          <div className="bar" style={{ height: `${Math.max(4, (Number(row.gross || 0) / maxDaily) * 100)}%` }} />
                          <span className="cap">{String(row.date).slice(5)}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <EmptyState icon={<BarChart3 size={34} />} title="No sales in this range" description="Pick a wider date range to see the trend." />
                  )}
                </div>
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h3>Payment mix</h3>
                </div>
                <div className="panel-body">
                  {(data.paymentMix || []).length ? (
                    <div className="mix-list">
                      {(data.paymentMix || []).map((row: any) => {
                        const percent = Math.round((Number(row.amount || 0) / payTotal) * 100);
                        return (
                          <div className="mix-row" key={row.paymentMethod}>
                            <div className="mix-top">
                              <strong>{row.paymentMethod}</strong>
                              <span className="muted small" style={{ marginLeft: 'auto' }}>
                                {row.count} · {formatMoney(row.amount, currency)}
                              </span>
                            </div>
                            <div className="mix-track">
                              <div className="mix-fill" style={{ width: `${percent}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="muted small">No payments recorded.</div>
                  )}
                </div>
              </section>
            </div>

            <div className="split-cols">
              <section className="panel">
                <div className="panel-head">
                  <h3>Top products</h3>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th style={{ textAlign: 'right' }}>Qty sold</th>
                        <th style={{ textAlign: 'right' }}>Revenue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.topProducts || []).map((row: any) => (
                        <tr key={`${row.productName}-${row.unitLabel}`}>
                          <td style={{ fontWeight: 600 }}>{row.productName}</td>
                          <td style={{ textAlign: 'right' }}>
                            {formatQty(row.quantity)} {row.unitLabel}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(row.revenue, currency)}</td>
                        </tr>
                      ))}
                      {!(data.topProducts || []).length ? (
                        <tr>
                          <td colSpan={3} className="muted small" style={{ padding: 16 }}>
                            No product sales in this range.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="panel">
                <div className="panel-head">
                  <h3>Sales by cashier</h3>
                </div>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Cashier</th>
                        <th style={{ textAlign: 'right' }}>Sales</th>
                        <th style={{ textAlign: 'right' }}>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(data.byCashier || []).map((row: any) => (
                        <tr key={row.cashier}>
                          <td style={{ fontWeight: 600 }}>{row.cashier}</td>
                          <td style={{ textAlign: 'right' }}>{row.count}</td>
                          <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(row.amount, currency)}</td>
                        </tr>
                      ))}
                      {!(data.byCashier || []).length ? (
                        <tr>
                          <td colSpan={3} className="muted small" style={{ padding: 16 }}>
                            No cashier activity.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </>
        ) : (
          <EmptyState icon={<BarChart3 size={34} />} title="Could not load the sales report" description="Try refreshing or a different date range." />
        )
      ) : null}

      {tab === 'stock' ? (
        stock.loading && !stock.data ? (
          <LoadingBlock label="Valuing stock…" />
        ) : stock.data ? (
          <>
            <div className="stat-grid">
              <StatCard label="SKUs" value={stock.data.totals?.skus || 0} hint="Active products" icon={<Warehouse size={18} />} tone="blue" />
              <StatCard label="Units on hand" value={formatQty(stock.data.totals?.units)} hint="Across all lines" tone="green" />
              <StatCard label="Stock at cost" value={formatMoney(stock.data.totals?.costValue, currency)} hint="Cost of goods on shelves" tone="amber" />
              <StatCard label="Retail value" value={formatMoney(stock.data.totals?.retailValue, currency)} hint={`${stock.data.totals?.lowStock || 0} low stock lines`} tone="purple" />
            </div>

            <section className="panel">
              <div className="panel-head">
                <h3>Stock valuation</h3>
                <span className="muted small" style={{ marginLeft: 'auto' }}>
                  {formatDateOnly(new Date().toISOString())}
                </span>
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Category</th>
                      <th style={{ textAlign: 'right' }}>Stock</th>
                      <th style={{ textAlign: 'right' }}>Cost</th>
                      <th style={{ textAlign: 'right' }}>Stock value</th>
                      <th style={{ textAlign: 'right' }}>Retail value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(stock.data.rows || []).map((row: any) => (
                      <tr key={row.id} className={row.low ? 'row-warn' : ''}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{row.name}</div>
                          <div className="muted small mono">{row.barcode || row.sku}</div>
                        </td>
                        <td className="small">{row.category || '—'}</td>
                        <td style={{ textAlign: 'right' }}>
                          <span className={`pill ${row.stock <= 0 ? 'red' : row.low ? 'amber' : 'green'}`}>
                            {formatQty(row.stock)} {row.unitLabel}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(row.costPrice, currency)}</td>
                        <td style={{ textAlign: 'right' }}>{formatMoney(row.stockValue, currency)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(row.retailValue, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        ) : (
          <EmptyState icon={<Warehouse size={34} />} title="Could not load stock valuation" description="Try refreshing." />
        )
      ) : null}

      {tab === 'z' ? (
        zReport.loading && !zReport.data ? (
          <LoadingBlock label="Building the Z-report…" />
        ) : zReport.data ? (
          <section className="panel z-report">
            <div className="panel-body">
              <div className="z-head">
                <div>
                  <div className="z-kicker">End of day · Z-report</div>
                  <h2>{business?.name || 'WhizPoint Supermarket'}</h2>
                  <div className="muted small">
                    {outlet?.name || 'Main Outlet'} · {formatDateOnly(zReport.data.date)} · KRA PIN{' '}
                    {business?.kraPin || '—'}
                  </div>
                </div>
                <div className="z-total">
                  <div className="muted small">Gross takings</div>
                  <div className="z-gross">{formatMoney(zReport.data.gross, currency)}</div>
                </div>
              </div>

              <div className="stat-grid" style={{ marginTop: 18 }}>
                <StatCard label="Transactions" value={zReport.data.transactions} tone="blue" />
                <StatCard label="VAT" value={formatMoney(zReport.data.vat, currency)} tone="purple" />
                <StatCard label="Voids" value={zReport.data.voids} hint={formatMoney(zReport.data.voidedAmount, currency)} tone="red" />
                <StatCard label="Cashier" value={zReport.data.cashier || user?.name || '—'} tone="green" />
              </div>

              <div className="table-wrap" style={{ marginTop: 16 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Payment method</th>
                      <th style={{ textAlign: 'right' }}>Count</th>
                      <th style={{ textAlign: 'right' }}>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(zReport.data.byMethod || {}).map(([method, value]: any) => (
                      <tr key={method}>
                        <td style={{ fontWeight: 600 }}>{method}</td>
                        <td style={{ textAlign: 'right' }}>{value.count}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(value.amount, currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="muted small" style={{ marginTop: 16 }}>
                Generated {new Date(zReport.data.generatedAt).toLocaleString('en-KE')}. Keep this report with the day's
                cash-up. Powered by WhizPoint POS.
              </div>
            </div>
          </section>
        ) : (
          <EmptyState icon={<ReceiptText size={34} />} title="Could not build the Z-report" description="Try refreshing or a different date." />
        )
      ) : null}
    </>
  );
}
