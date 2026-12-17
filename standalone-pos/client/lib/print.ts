import JsBarcode from 'jsbarcode';

const electron = (window as any).whiz;

export type ReceiptPayload = {
  receipt: any;
  items: any[];
  business?: { name?: string; kraPin?: string; settings?: any };
  outlet?: { name?: string } | null;
  cashierName?: string;
};

export type PrintReceiptOptions = {
  silent?: boolean;
  printerName?: string;
  isReprint?: boolean;
};

function escape(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Mirrors maskPhoneNumber() in the original POS print-jobs.cjs so printed
 * receipts never leak a full phone number.
 */
function maskPhoneNumber(phone: unknown) {
  if (!phone) return '';
  const clean = String(phone).trim();
  if (clean.length >= 25 || /^[a-f0-9]{20,}$/i.test(clean)) {
    return '07** *** ***';
  }
  const digits = clean.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('254')) {
    return '0' + digits.slice(3, 6) + ' xxx ' + digits.slice(-3);
  }
  if (digits.length === 10 && digits.startsWith('0')) {
    return digits.slice(0, 4) + ' xxx ' + digits.slice(-3);
  }
  if (digits.length === 9) {
    return '0' + digits.slice(0, 3) + ' xxx ' + digits.slice(-3);
  }
  if (clean.includes('*')) {
    return clean.replace(/\*+/g, 'xxx');
  }
  if (digits.length >= 7 && digits.length <= 13) {
    return digits.slice(0, 4) + ' xxx ' + digits.slice(-3);
  }
  return '07** *** ***';
}

/** Same YYYY-MM-DD h:mm AM/PM format as print-jobs.cjs formatDate(). */
function formatReceiptDate(timestamp: unknown) {
  const date = timestamp ? new Date(String(timestamp)) : new Date();
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  const year = safe.getFullYear();
  const month = String(safe.getMonth() + 1).padStart(2, '0');
  const day = String(safe.getDate()).padStart(2, '0');
  let hours = safe.getHours();
  const minutes = String(safe.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${year}-${month}-${day} ${hours.toString().padStart(2, '0')}:${minutes} ${ampm}`;
}

function money2(value: unknown) {
  return Number(value || 0).toFixed(2);
}

function qtyText(value: unknown) {
  const n = Math.round(Number(value || 0) * 1000) / 1000;
  return String(n);
}

/**
 * Pixel-for-pixel clone of the original POS receipt-template.html +
 * print-jobs.cjs generateReceipt(): Arial bold thermal type on a 70mm
 * content column centred on 80mm paper (58mm supported via Settings),
 * dashed separators, Item/Qty/@/Total table, Subtotal + TOTAL rows,
 * Served By / Payment line, M-Pesa footer details and the Whizpoint
 * developer footer. Both the Electron thermal print and the on-screen
 * preview/PDF use this exact HTML.
 */
export function receiptHtml(payload: ReceiptPayload, options: PrintReceiptOptions = {}) {
  const { receipt, items } = payload;
  const settings = payload.business?.settings || {};
  const currency = String(settings.currency || 'KES').toUpperCase();
  const prefix = currency === 'KES' ? 'Ksh' : currency;
  const paperWidth = Number(settings.printerPaperWidth) === 58 ? 58 : 80;
  const contentWidth = paperWidth - 10;

  const businessName = payload.business?.name || 'WHIZ POS';
  const outletName = payload.outlet?.name || '';
  const phone = settings.phone || '';
  const locationLine = [outletName, phone].filter(Boolean).join(' | ');
  const address = settings.address || '';

  const receiptLabel =
    String(receipt.receiptNumber || receipt.id || '') + (options.isReprint ? ' (REPRINT)' : '');

  const cashierName = String(receipt.cashierName || payload.cashierName || 'Cashier');
  const servedByFirstName = cashierName.trim().split(/\s+/)[0] || 'Cashier';

  let singleCustomerName = 'Walk Through Customer';
  const rawCustomer = receipt.creditCustomer || receipt.mpesaName || receipt.customerName;
  if (rawCustomer) {
    let name = String(rawCustomer);
    if (name.includes(' - ')) {
      const parts = name.split(' - ');
      name = parts[parts.length - 1].trim();
    }
    singleCustomerName = name;
  }
  const customerFirstName = (singleCustomerName || 'Customer').trim().split(/\s+/)[0] || 'Customer';

  const paymentMethod = String(receipt.paymentMethod || 'CASH').toUpperCase();
  const total = Number(receipt.totalAmount || 0);
  const subtotal = Number(receipt.subtotal ?? total);

  let paymentDetailsHtml = '';
  if (Array.isArray(receipt.splitPayments) && receipt.splitPayments.length > 0) {
    paymentDetailsHtml = `
            <div style="font-size: 11px; margin-top: 4px; border-top: 1px dashed #ccc; padding-top: 4px;">
                <div style="font-weight: bold; margin-bottom: 3px; text-align: center;">SPLIT PAYMENT SETTLEMENT</div>
                ${receipt.splitPayments
                  .map(
                    (p: any) => `
                    <div style="display: flex; justify-content: space-between; margin-bottom: 2px;">
                        <span>${escape(String(p.method || 'PAYMENT').toUpperCase())}${p.mpesaCode ? ` (${escape(p.mpesaCode)})` : ''}:</span>
                        <span style="font-weight: bold;">${escape(prefix)} ${money2(p.amount)}</span>
                    </div>
                    ${p.phoneNumber ? `<div style="display: flex; justify-content: space-between; margin-bottom: 2px; font-size: 10px; color: #555;"><span>Phone:</span><span>${escape(maskPhoneNumber(p.phoneNumber))}</span></div>` : ''}
                `,
                  )
                  .join('')}
            </div>
        `;
  } else if (paymentMethod === 'CASH' && receipt.amountTendered !== null && receipt.amountTendered !== undefined) {
    paymentDetailsHtml = `
            <div style="display: flex; justify-content: space-between; font-size: 11px; margin-top: 2px;">
                <span>Amount Tendered:</span>
                <span>${escape(prefix)} ${money2(receipt.amountTendered)}</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: 11px; font-weight: bold; margin-top: 2px;">
                <span>Change:</span>
                <span>${escape(prefix)} ${money2(receipt.changeAmount)}</span>
            </div>
        `;
  } else if (paymentMethod === 'MPESA' && (receipt.mpesaCode || receipt.customerPhone || receipt.phoneNumber)) {
    paymentDetailsHtml = `
            <div style="font-size: 11px; margin-top: 4px; border-top: 1px dashed #ccc; padding-top: 4px;">
                <div style="font-weight: bold; margin-bottom: 2px; text-align: center;">M-PESA PAYMENT</div>
                ${receipt.customerPhone || receipt.phoneNumber ? `<div style="display: flex; justify-content: space-between; margin-bottom: 2px;"><span>Phone:</span><span>${escape(maskPhoneNumber(receipt.customerPhone || receipt.phoneNumber))}</span></div>` : ''}
                ${receipt.mpesaCode ? `<div style="display: flex; justify-content: space-between; margin-bottom: 2px;"><span>Ref Code:</span><span style="font-weight: bold;">${escape(receipt.mpesaCode)}</span></div>` : ''}
                <div style="display: flex; justify-content: space-between; margin-bottom: 2px;"><span>Amount:</span><span style="font-weight: bold;">${escape(prefix)} ${money2(total)}</span></div>
            </div>
        `;
  } else if (receipt.paymentReference) {
    paymentDetailsHtml = `
            <div style="display: flex; justify-content: space-between; font-size: 11px; margin-top: 2px;">
                <span>Reference:</span>
                <span style="font-weight: bold;">${escape(receipt.paymentReference)}</span>
            </div>
        `;
  }

  const itemsHtml = (items || [])
    .map((item: any) => {
      const price = Number(item.unitPrice || 0);
      const quantity = Number(item.quantity || 0);
      const lineTotal = Number(item.totalPrice ?? price * quantity);
      return `
        <tr>
            <td>${escape(item.productName || 'Unknown Item')}</td>
            <td class="qty">${escape(qtyText(quantity))}</td>
            <td class="price">${money2(price)}</td>
            <td class="total">${money2(lineTotal)}</td>
        </tr>
    `;
    })
    .join('');

  let mpesaDetailsHtml = '';
  const mpesaLines: string[] = [];
  if (settings.mpesaPaybill) {
    mpesaLines.push(
      `<p>Paybill No: <b>${escape(settings.mpesaPaybill)}</b> | A/C No: <b>${escape(settings.mpesaAccountNumber || 'Business No')}</b></p>`,
    );
  }
  if (settings.mpesaTill) {
    mpesaLines.push(`<p style="text-align: center;">Pay By Till : <b>${escape(settings.mpesaTill)}</b></p>`);
  }
  if (mpesaLines.length > 0) {
    mpesaDetailsHtml = `
            <div class="separator"></div>
            <div class="info">
                ${mpesaLines.join('')}
            </div>
        `;
  }

  let kraDetailsHtml = '';
  const kra = receipt.kraDetails || (receipt.kraInvoiceNo ? {
    invoiceNumber: receipt.kraInvoiceNo,
    receiptNumber: receipt.kraInvoiceNo,
    controlCode: receipt.kraSignature,
    date: receipt.kraDate ? formatReceiptDate(receipt.kraDate) : formatReceiptDate(receipt.createdAt),
  } : null);
  if (kra) {
    kraDetailsHtml = `
            <div style="text-align: center; margin-top: 10px; font-size: 11px;">
                <div style="border-top: 1px dashed #000; margin: 5px 0;"></div>
                <div style="font-weight: bold; margin-bottom: 2px;">KRA eTIMS RECEIPT</div>
                ${kra.invoiceNumber ? `<div>Invoice: ${escape(kra.invoiceNumber)}</div>` : ''}
                ${kra.receiptNumber ? `<div>Receipt: ${escape(kra.receiptNumber)}</div>` : ''}
                ${kra.date ? `<div>Date: ${escape(kra.date)}</div>` : ''}
                ${kra.controlCode ? `<div>Ctrl Code: ${escape(kra.controlCode)}</div>` : ''}
                <div style="border-top: 1px dashed #000; margin: 5px 0;"></div>
            </div>
        `;
  }

  const showDevFooter = settings.showDeveloperFooter !== false;
  const devFooterHtml = showDevFooter
    ? `
            <div class="footer-dev">
                <p>System Designed and serviced by Whizpoint Solutions</p>
                <p>Tell: 0740 841 168</p>
            </div>
        `
    : '';

  const receiptHeader = settings.receiptHeader || '';
  const footerText = settings.receiptFooter || '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>Receipt</title>
    <style>
        @page {
            margin: 0;
            size: ${paperWidth}mm auto;
        }
        body {
            font-family: Arial, sans-serif;
            font-size: 10.5px;
            font-weight: bold;
            color: #000;
            margin: 0;
            padding: 0;
            width: ${contentWidth}mm;
            margin-left: 5mm;
        }
        .container {
            padding: 5px 0;
            box-sizing: border-box;
            width: 100%;
        }
        .header {
            text-align: center;
            margin-bottom: 5px;
        }
        .header h1 {
            font-size: 18px;
            margin: 0 0 2px 0;
            text-transform: uppercase;
        }
        .header p {
            margin: 2px 0;
        }
        .separator {
            border-top: 1px dashed #000;
            margin: 5px 0;
        }
        .info {
            margin-bottom: 5px;
        }
        .info p {
            margin: 2px 0;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            table-layout: fixed;
        }
        th {
            text-align: left;
            border-bottom: 1px dashed #000;
            padding-bottom: 2px;
        }
        td {
            padding: 2px 0;
            vertical-align: top;
            word-wrap: break-word;
            overflow-wrap: break-word;
        }
        th:nth-child(1), td:nth-child(1) { width: 40%; }
        th:nth-child(2), td:nth-child(2) { width: 15%; text-align: center; }
        th:nth-child(3), td:nth-child(3) { width: 20%; text-align: right; }
        th:nth-child(4), td:nth-child(4) { width: 25%; text-align: right; }
        .totals {
            margin-top: 5px;
        }
        .totals .row {
            display: flex;
            justify-content: space-between;
            margin: 2px 0;
        }
        .totals .total-row {
            font-weight: 900;
            font-size: 14px;
            margin-top: 4px;
            border-top: 1px dashed #000;
            padding-top: 4px;
        }
        .footer {
            text-align: center;
            margin-top: 10px;
            font-size: 11px;
        }
        .footer p {
            margin: 2px 0;
        }
        .footer-dev {
            text-align: center;
            margin-top: 5px;
            font-size: 10px;
        }
        .payment-line {
            display: flex;
            justify-content: space-between;
            flex-wrap: wrap;
            font-size: 12px;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>${escape(businessName)}</h1>
            ${locationLine ? `<p>${escape(locationLine)}</p>` : ''}
            ${address ? `<p>${escape(address)}</p>` : ''}
        </div>

        <div class="separator"></div>

        <div class="info">
            <p>Receipt #: ${escape(receiptLabel)}</p>
            <p>Date: ${escape(formatReceiptDate(receipt.createdAt))}</p>
            <p>Customer: ${escape(customerFirstName)}</p>
        </div>

        <div class="separator"></div>

        <table>
            <thead>
                <tr>
                    <th>Item</th>
                    <th class="qty">Qty</th>
                    <th class="price">@</th>
                    <th class="total">Total</th>
                </tr>
            </thead>
            <tbody>
                ${itemsHtml}
            </tbody>
        </table>

        <div class="separator"></div>

        <div class="totals">
            <div class="row">
                <span>Subtotal:</span>
                <span>${escape(prefix)} ${money2(subtotal)}</span>
            </div>
            <div class="row total-row">
                <span>TOTAL:</span>
                <span>${escape(prefix)} ${money2(total)}</span>
            </div>
        </div>

        <div class="separator"></div>

        <div class="info">
            <div class="payment-line">
                <span>Served By: ${escape(servedByFirstName)}</span>
                <span>Payment : ${escape(paymentMethod)}</span>
            </div>
            ${paymentDetailsHtml}
        </div>

        <div style="text-align: center;">
            ${mpesaDetailsHtml}
        </div>

        <div class="separator"></div>

        <div class="footer">
            ${receiptHeader ? `<p>${escape(receiptHeader)}</p>` : ''}
            ${footerText ? `<p>${escape(footerText)}</p>` : ''}
        </div>

        ${kraDetailsHtml}

        <div class="separator"></div>

        ${devFooterHtml}
    </div>
</body>
</html>`;
}

function pageSizeFor(payload: ReceiptPayload) {
  const settings = payload.business?.settings || {};
  const paperWidth = Number(settings.printerPaperWidth) === 58 ? 58 : 80;
  // Electron pageSize is in microns (80mm = 80000).
  return { width: paperWidth * 1000, height: 297000 };
}

export async function printReceipt(payload: ReceiptPayload, options: PrintReceiptOptions = {}) {
  const html = receiptHtml(payload, options);
  const settings = payload.business?.settings || {};
  const silent = options.silent ?? settings.silentPrint === true;
  const printerName = options.printerName ?? (settings.printerName || undefined);
  const pageSize = pageSizeFor(payload);

  if (electron?.printHtml) {
    const result = await electron.printHtml({ html, silent, printerName, pageSize });
    if (result?.success) return { ...result, mode: silent ? 'silent' : 'dialog' };
    // Silent printing failed because the configured printer is not there:
    // fall back to a one-click PDF instead of leaving the cashier stuck.
    const printerMissing = ['PRINTER_NOT_FOUND', 'NO_PRINTER'].includes(String(result?.code || ''));
    if (silent && printerMissing && electron?.printPdf) {
      const pdf = await electron.printPdf({
        html,
        fileName: `receipt-${payload.receipt?.receiptNumber || 'sale'}.pdf`,
        pageSize,
      });
      return { ...pdf, fallbackFrom: result.code };
    }
    return result;
  }

  const win = window.open('', '_blank', 'width=420,height=640');
  if (!win) return { success: false, reason: 'Popup blocked' };
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 400);
  return { success: true, mode: 'dialog' };
}

export async function saveReceiptPdf(payload: ReceiptPayload, options: PrintReceiptOptions = {}) {
  const html = receiptHtml(payload, options);
  const pageSize = pageSizeFor(payload);
  if (electron?.printPdf) {
    return electron.printPdf({
      html,
      fileName: `receipt-${payload.receipt?.receiptNumber || 'sale'}.pdf`,
      pageSize,
    });
  }
  const win = window.open('', '_blank', 'width=420,height=640');
  if (!win) return { success: false, reason: 'Popup blocked' };
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 400);
  return { success: true, mode: 'dialog' };
}

export function badgeHtml(options: {
  staff: any;
  business: { name?: string; settings?: any };
  outlet?: { name?: string } | null;
  barcodeDataUrl: string;
}) {
  const { staff, business, outlet, barcodeDataUrl } = options;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: 85.6mm 54mm; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: 'Segoe UI', Arial, sans-serif; }
    .card { width: 85.6mm; height: 54mm; padding: 4mm 5mm; background: #0f172a; color: #fff; position: relative; overflow: hidden; }
    .brand { font-size: 11px; letter-spacing: 1.5px; text-transform: uppercase; color: #38bdf8; font-weight: 700; }
    .biz { font-size: 10px; color: #cbd5e1; }
    .name { font-size: 16px; font-weight: 700; margin-top: 5mm; line-height: 1.1; }
    .role { font-size: 9px; margin-top: 1mm; color: #93c5fd; text-transform: uppercase; letter-spacing: 1px; }
    .outlet { font-size: 8.5px; margin-top: 1mm; color: #cbd5e1; }
    .barcode { position: absolute; right: 4mm; bottom: 3mm; background: #fff; padding: 1mm 2mm; border-radius: 1mm; }
    .barcode img { height: 10mm; display: block; }
    .barcode span { display: block; font-family: monospace; font-size: 6px; color: #0f172a; text-align: center; margin-top: .5mm; }
    .stripe { position: absolute; left: 0; top: 0; width: 1.5mm; height: 100%; background: #38bdf8; }
    .footer { position: absolute; left: 5mm; bottom: 3mm; font-size: 6.5px; color: #64748b; }
  </style></head><body>
    <div class="card">
      <div class="stripe"></div>
      <div class="brand">WhizPoint POS</div>
      <div class="biz">${escape(business?.name || 'WhizPoint Supermarket')}</div>
      <div class="name">${escape(staff?.name || 'Staff Member')}</div>
      <div class="role">${escape(staff?.role || 'STAFF')}</div>
      <div class="outlet">${escape(outlet?.name || 'Main Outlet')}</div>
      <div class="barcode">
        ${barcodeDataUrl ? `<img src="${barcodeDataUrl}" alt="barcode"/>` : ''}
        <span>${escape(staff?.id || '')}</span>
      </div>
      <div class="footer">Scan at any POS terminal to sign in</div>
    </div>
  </body></html>`;
}

export async function printBadge(html: string) {
  if (electron?.printHtml) {
    return electron.printHtml({
      html,
      silent: false,
      pageSize: { width: 85600, height: 54000 },
    });
  }
  const win = window.open('', '_blank', 'width=480,height=360');
  if (!win) return { success: false, reason: 'Popup blocked' };
  win.document.write(html);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 400);
  return { success: true };
}

export function barcodeDataUrl(value: string) {
  try {
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, value, {
      format: 'CODE128',
      displayValue: false,
      margin: 0,
      height: 60,
      width: 1.6,
      background: '#ffffff',
      lineColor: '#0f172a',
    });
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}
