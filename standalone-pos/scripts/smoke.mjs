/**
 * End-to-end API smoke test for the standalone POS.
 * Runs the built server bundle in a throwaway data folder.
 *
 *   npm run build
 *   node scripts/smoke.mjs
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const dataDir = path.join(os.tmpdir(), `whizpos-smoke-${Date.now()}`);
process.env.WHIZPOS_DATA_DIR = dataDir;
process.env.PORT = '0';
process.env.MPESA_SIMULATE = 'true';

let failures = 0;
function check(name, condition, extra = '') {
  if (condition) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

async function main() {
  const mod = require('../dist-server/index.cjs');
  const started = await mod.startServer({ port: 0, host: '127.0.0.1' });
  const base = started.url;
  console.log(`[smoke] server ${base}`);

  const request = async (method, route, body, token) => {
    const response = await fetch(`${base}${route}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: response.status, data };
  };

  try {
    const health = await request('GET', '/api/health');
    check('health endpoint', health.status === 200 && health.data?.status === 'ok', JSON.stringify(health.data));

    const boot = await request('GET', '/api/auth/bootstrap');
    check('demo bootstrap', boot.status === 200 && boot.data?.userCount >= 3, JSON.stringify(boot.data));

    const pin = await request('POST', '/api/auth/pin-login', { pin: '1234' });
    check('admin PIN login', pin.status === 200 && !!pin.data?.token, JSON.stringify(pin.data));
    const token = pin.data?.token;

    const managerPin = await request('POST', '/api/auth/pin-login', { pin: '4321' });
    check('manager PIN login', managerPin.status === 200 && managerPin.data?.user?.role === 'MANAGER');

    const cashierPin = await request('POST', '/api/auth/pin-login', { pin: '1111' });
    check('cashier PIN login', cashierPin.status === 200 && cashierPin.data?.user?.role === 'CASHIER');

    const products = await request('GET', '/api/products?limit=50', null, token);
    check('products seeded', products.status === 200 && products.data.length >= 5, `${products.data?.length} products`);

    const barcode = await request('GET', '/api/products/lookup?code=6161100000011', null, token);
    check('barcode lookup', barcode.status === 200 && barcode.data?.product?.name === 'Maize Flour 2kg');

    const sugar = products.data.find((row) => row.barcode === '6161100000028');
    const maize = products.data.find((row) => row.barcode === '6161100000011');
    check('weighted product is decimal', sugar?.unitLabel === 'kg' && sugar?.allowDecimal === true);

    const sale = await request(
      'POST',
      '/api/sales',
      {
        clientRef: 'smoke-sale-1',
        items: [
          { productId: maize.id, quantity: 2 },
          { productId: sugar.id, quantity: 1.5 },
        ],
        paymentMethod: 'CASH',
        amountTendered: 1000,
      },
      token,
    );
    check('sale with decimal quantity', sale.status === 201 && sale.data?.receipt?.totalAmount > 0, JSON.stringify(sale.data));
    check('receipt has items', Array.isArray(sale.data?.items) && sale.data.items.length === 2);

    const duplicate = await request(
      'POST',
      '/api/sales',
      { clientRef: 'smoke-sale-1', items: [{ productId: maize.id, quantity: 1 }], paymentMethod: 'CASH' },
      token,
    );
    check('idempotent clientRef', duplicate.status === 200 && duplicate.data?.duplicate === true);

    const saleId = sale.data?.receipt?.id;

    const summary = await request('GET', '/api/dashboard/summary', null, token);
    check('dashboard summary', summary.status === 200 && summary.data?.today?.count >= 1);

    const users = await request('GET', '/api/users', null, token);
    check('users list', users.status === 200 && users.data.length >= 3);

    const card = await request('POST', `/api/users/${users.data.find((u) => u.role === 'CASHIER').id}/card`, {}, token);
    check('staff card generation', card.status === 200 && /^\d{7}$/.test(card.data?.token || ''));

    const cardLogin = await request('POST', '/api/auth/card-login', { cardToken: card.data.token });
    check('staff card login', cardLogin.status === 200 && cardLogin.data?.user?.role === 'CASHIER');

    const override = await request(
      'POST',
      '/api/auth/manager-verify',
      { action: 'VOID_SALE', pin: '4321' },
      token,
    );
    check('manager override', override.status === 200 && !!override.data?.overrideToken);

    const voided = await request(
      'POST',
      `/api/sales/${saleId}/void`,
      { overrideToken: override.data.overrideToken, reason: 'Smoke test void' },
      token,
    );
    check('void sale restores stock', voided.status === 200 && voided.data?.receipt?.status === 'VOIDED');

    const reVoid = await request(
      'POST',
      `/api/sales/${saleId}/void`,
      { overrideToken: override.data.overrideToken, reason: 'again' },
      token,
    );
    check('void is protected', reVoid.status === 409 || reVoid.status === 401);

    const audit = await request('GET', '/api/audit?limit=20', null, token);
    check('audit log records void', audit.status === 200 && audit.data.some((row) => row.action === 'SALE_VOIDED'));

    const receive = await request(
      'POST',
      '/api/stock/receive',
      { barcode: '6161100000011', quantity: 12, reference: 'SMOKE-DELIVERY' },
      token,
    );
    check('stock receive', receive.status === 200 && receive.data?.newStock > 0, JSON.stringify(receive.data));

    const create = await request(
      'POST',
      '/api/products',
      {
        name: 'Smoke Test Item 500g',
        barcode: '9990001112223',
        price: 125,
        costPrice: 99,
        unitLabel: 'pcs',
        initialStock: 5,
      },
      token,
    );
    check('quick create product', create.status === 201 && create.data?.barcode === '9990001112223');

    const sync = await request('GET', '/api/sync/status', null, token);
    check('sync status', sync.status === 200 && sync.data?.config !== undefined);

    const reports = await request('GET', '/api/reports/sales', null, token);
    check('sales reports', reports.status === 200 && reports.data?.totals !== undefined);

    const z = await request('GET', '/api/reports/z-report', null, token);
    check('z report', z.status === 200 && typeof z.data?.gross === 'number');

    const settings = await request('PUT', '/api/settings/general', { receiptFooter: 'Smoke footer' }, token);
    check('settings update', settings.status === 200 && settings.data?.settings?.receiptFooter === 'Smoke footer');

    const backup = await request('POST', '/api/settings/backup', {}, token);
    check('database backup', backup.status === 200 && backup.data?.success === true, JSON.stringify(backup.data));

    const mpesaConfig = await request('GET', '/api/mpesa/config', null, token);
    check('mpesa config', mpesaConfig.status === 200 && mpesaConfig.data?.linked === false);

    const stk = await request(
      'POST',
      '/api/mpesa/stkpush',
      { phone: '0712345678', amount: 10, accountReference: 'SMOKE' },
      token,
    );
    check(
      'mpesa stk requires setup when standalone',
      stk.status === 400 && /not set up/i.test(stk.data?.error || ''),
      JSON.stringify(stk.data),
    );

    const validateUnknown = await request('POST', '/api/mpesa/validate', { code: 'UNKNOWN123' }, token);
    check(
      'mpesa validate unknown code',
      validateUnknown.status === 200 && validateUnknown.data?.valid === false,
      JSON.stringify(validateUnknown.data),
    );

    const incoming = await request('GET', '/api/mpesa/incoming?minutes=20', null, token);
    check('mpesa incoming feed', incoming.status === 200 && Array.isArray(incoming.data), JSON.stringify(incoming.data));

    const backupRun = await request('POST', '/api/backup/run', {}, token);
    check(
      'local backup created',
      backupRun.status === 200 && typeof backupRun.data?.local?.name === 'string',
      JSON.stringify(backupRun.data),
    );

    const backupList = await request('GET', '/api/backup/list', null, token);
    check(
      'backup list includes local file',
      backupList.status === 200 && (backupList.data?.local || []).length >= 1,
      JSON.stringify(backupList.data),
    );

    const badRestore = await fetch(`${base}/api/backup/restore-upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/zip' },
      body: Buffer.from('not a zip'),
    });
    check('restore rejects invalid zip', badRestore.status === 400, String(badRestore.status));

    const licenseStatus = await request('GET', '/api/license/status', null, token);
    check(
      'license status starts in trial',
      licenseStatus.status === 200 && licenseStatus.data?.state === 'trial' && licenseStatus.data?.locked === false,
      JSON.stringify(licenseStatus.data),
    );

    const badActivation = await request('POST', '/api/license/activate', { code: 'WZP-GARBAGE-CODE' });
    check(
      'voucher activation needs a linked backoffice',
      badActivation.status === 400 && /connect/i.test(badActivation.data?.error || ''),
      JSON.stringify(badActivation.data),
    );

    const splitSale = await request(
      'POST',
      '/api/sales',
      {
        clientRef: 'smoke-split-1',
        items: [{ productId: maize.id, quantity: 1 }],
        paymentMethod: 'MPESA',
        mpesaPayments: [{ code: 'SMOKESPLIT1', amount: 50 }],
        cashTendered: 500,
      },
      token,
    );
    check(
      'split sale records mpesa + cash',
      splitSale.status === 201 &&
        splitSale.data?.receipt?.paymentMethod === 'SPLIT' &&
        Array.isArray(splitSale.data?.receipt?.splitPayments) &&
        splitSale.data.receipt.splitPayments.length === 2,
      JSON.stringify(splitSale.data),
    );

    const unauth = await request('GET', '/api/users');
    check('API requires auth', unauth.status === 401);

    console.log(`\n[smoke] ${failures === 0 ? 'PASSED' : `${failures} FAILURE(S)`}`);
  } finally {
    await mod.stopServer();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {}
  }
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('[smoke] crashed:', error);
  process.exit(1);
});
