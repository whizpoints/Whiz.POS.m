import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import {
  one,
  query,
  run,
  nowIso,
  getBusinessId,
  getLocationId,
  getOutletId,
} from '../db';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { isLinked, loadConfig, saveConfig } from '../config';
import { round2, toNumber } from '../utils/money';

const router = Router();
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

function normalizePhone(value: unknown) {
  let phone = String(value || '').replace(/[^\d+]/g, '');
  if (phone.startsWith('+')) phone = phone.slice(1);
  if (phone.startsWith('0')) phone = `254${phone.slice(1)}`;
  if (phone.startsWith('7') || phone.startsWith('1')) phone = `254${phone}`;
  if (!/^254\d{9}$/.test(phone)) throw httpError(400, 'Enter a valid Safaricom phone number (07XX XXX XXX).');
  return phone;
}

/** Mask a phone for display/validation: +254 71••• 678 (never the full number). */
function maskPhone(value: unknown): string {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length < 9) return digits ? `•••${digits.slice(-3)}` : '';
  const local = digits.startsWith('254') && digits.length === 12 ? digits.slice(3) : digits.slice(-9);
  return `+254 ${local.slice(0, 2)}••• ${local.slice(-3)}`;
}

function mpesaTimestamp() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(
    d.getMinutes(),
  )}${pad(d.getSeconds())}`;
}

async function getOAuthToken(consumerKey: string, consumerSecret: string, environment: string) {
  const cacheKey = `${environment}_${consumerKey}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.token;
  const production = ['production', 'live'].includes(String(environment).toLowerCase());
  const url = production
    ? 'https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials'
    : 'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials';
  const auth = Buffer.from(`${consumerKey.trim()}:${consumerSecret.trim()}`).toString('base64');
  const response = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`M-Pesa OAuth failed (${response.status}): ${body.slice(0, 200)}`);
  }
  const data: any = await response.json();
  const ttl = (Number(data.expires_in) || 3599) * 1000;
  tokenCache.set(cacheKey, { token: data.access_token, expiresAt: Date.now() + Math.min(ttl - 60_000, 3_000_000) });
  return data.access_token as string;
}

// ---------------------------------------------------------------------------
// Linked backoffice (webportal) proxy
// ---------------------------------------------------------------------------
// When this till is linked, Daraja runs in the webportal over HTTPS and this
// server is only a pass-through: STK pushes go to the backoffice, payment
// status comes from its transaction search, and reconciliation is delegated
// back to it. Local Daraja credentials are only used when standalone.
function backofficeHeaders() {
  const { apiKey } = loadConfig();
  return {
    'Content-Type': 'application/json',
    'x-api-key': apiKey,
    Authorization: `Bearer ${apiKey}`,
  };
}

async function backofficeFetch(path: string, init: RequestInit = {}, timeoutMs = 15_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${loadConfig().backofficeUrl.replace(/\/+$/, '')}${path}`, {
      ...init,
      signal: controller.signal,
    });
    const data: any = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

function requireCloudBusinessId() {
  const config = loadConfig();
  if (!config.cloudBusinessId) {
    throw httpError(
      400,
      'This till is linked but has no backoffice business yet. Reconnect it under Back Office → Sync.',
    );
  }
  return config;
}

let healAttemptedAt = 0;

/**
 * Tills linked before cloudBusinessId was persisted (manual API-key connect)
 * heal themselves: one delta probe reveals the business scope from its rows,
 * and the result is stored so later calls never re-probe (60s cooldown while
 * the backoffice is unreachable).
 */
export async function ensureCloudBusinessId(): Promise<string> {
  const config = loadConfig();
  if (config.cloudBusinessId) return config.cloudBusinessId;
  if (!isLinked()) return '';
  const now = Date.now();
  if (now - healAttemptedAt < 60_000) return '';
  healAttemptedAt = now;
  try {
    const upstream = await backofficeFetch(
      `/api/sync/delta?since=${encodeURIComponent('1970-01-01T00:00:00.000Z')}`,
      { headers: backofficeHeaders() },
    );
    const data = upstream.data?.data || {};
    const businessId =
      data.outlets?.find((row: any) => row?.businessId)?.businessId ||
      data.mpesaConfigs?.find((row: any) => row?.businessId)?.businessId ||
      data.users?.find((row: any) => row?.businessId)?.businessId ||
      '';
    if (businessId) {
      saveConfig({ cloudBusinessId: String(businessId) });
      return String(businessId);
    }
  } catch {}
  return '';
}

/**
 * After a sale completes with an M-Pesa code, tell the backoffice to link
 * that transaction to the sale (fire-and-forget; failures never block sales).
 */
export function notifyBackofficeConsume(transactionId: string, receiptNumber?: string) {
  if (!isLinked() || !transactionId) return;
  void (async () => {
    try {
      await ensureCloudBusinessId();
      const config = loadConfig();
      if (!config.cloudBusinessId) return;
      await backofficeFetch('/api/mpesa/payments/consume', {
        method: 'POST',
        headers: backofficeHeaders(),
        body: JSON.stringify({
          transactionId,
          businessId: config.cloudBusinessId,
          receiptNumber: receiptNumber || undefined,
        }),
      });
    } catch {}
  })();
}

/**
 * Persist a payment pushed in realtime by the backoffice (Socket.IO) into
 * the local mirror so the feed/status checks see it immediately.
 */
export function recordExternalMpesaPayment(payload: any) {
  try {
    const transactionId = String(payload?.transactionId || '').trim();
    if (!transactionId) return;
    const amount = round2(Number(payload.amount || 0));
    const phoneNumber = String(payload.phoneNumber || '');
    const customerName = payload.customerName ? String(payload.customerName) : null;
    const timestamp = payload.timestamp ? new Date(payload.timestamp).toISOString() : nowIso();
    const existing = one<any>('SELECT id FROM "MpesaTransaction" WHERE transactionId = ?', [
      transactionId,
    ]);
    if (existing) {
      run(
        `UPDATE "MpesaTransaction"
            SET amount = ?, phoneNumber = CASE WHEN ? <> '' THEN ? ELSE phoneNumber END,
                customerName = COALESCE(?, customerName), updatedAt = ?
          WHERE id = ?`,
        [amount, phoneNumber, phoneNumber, customerName, nowIso(), existing.id],
      );
      return;
    }
    run(
      `INSERT INTO "MpesaTransaction"
         (id, businessId, locationId, outletId, transactionId, amount, phoneNumber, customerName, status, isEnriched, rawPayload, timestamp, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UNLINKED', ?, ?, ?, ?)`,
      [
        randomUUID(),
        getBusinessId(),
        getLocationId(),
        getOutletId(),
        transactionId,
        amount,
        phoneNumber,
        customerName,
        payload.isEnriched ? 1 : 0,
        JSON.stringify({ via: 'realtime' }),
        timestamp,
        nowIso(),
      ],
    );
  } catch {}
}

export function getActiveMpesaConfig() {
  return (
    one<any>('SELECT * FROM "MpesaConfig" WHERE outletId = ? ORDER BY updatedAt DESC LIMIT 1', [
      getOutletId(),
    ]) || one<any>('SELECT * FROM "MpesaConfig" ORDER BY updatedAt DESC LIMIT 1')
  );
}

function publicConfig(config: any) {
  if (!config) {
    return {
      configured: false,
      merchantType: 'BUY_GOODS',
      tillNumber: '',
      paybillNumber: '',
      accountReference: '',
      environment: 'sandbox',
      shortcode: '',
      stkEnabled: true,
      c2bEnabled: true,
      hasConsumerKey: false,
      hasConsumerSecret: false,
      hasPasskey: false,
    };
  }
  return {
    configured: true,
    id: config.id,
    merchantType: config.merchantType,
    tillNumber: config.tillNumber || '',
    paybillNumber: config.paybillNumber || '',
    accountReference: config.accountReference || '',
    environment: config.environment || 'sandbox',
    shortcode: config.shortcode || '',
    stkEnabled: Number(config.stkEnabled) === 1,
    c2bEnabled: Number(config.c2bEnabled) === 1,
    hasConsumerKey: !!config.consumerKey,
    hasConsumerSecret: !!config.consumerSecret,
    hasPasskey: !!config.passkey,
  };
}

router.use(authenticate);

router.get(
  '/config',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const appConfig = loadConfig();
    if (isLinked()) {
      const cloudBusinessId = await ensureCloudBusinessId();
      let remote: any = null;
      if (cloudBusinessId) {
        try {
          const upstream = await backofficeFetch(
            `/api/mpesa/config?businessId=${encodeURIComponent(cloudBusinessId)}`,
            { headers: backofficeHeaders() },
          );
          if (upstream.ok && upstream.data && !upstream.data.error) remote = upstream.data;
        } catch {
          remote = null;
        }
      }
      return res.json({
        configured: !!remote,
        merchantType: remote?.merchantType || 'BUY_GOODS',
        tillNumber: remote?.tillNumber || '',
        paybillNumber: remote?.paybillNumber || '',
        accountReference: remote?.accountReference || '',
        environment: remote?.environment || 'sandbox',
        shortcode: remote?.shortcode || '',
        stkEnabled: remote?.stkEnabled !== false,
        c2bEnabled: remote?.c2bEnabled !== false,
        hasConsumerKey: !!(remote?.consumerKey || remote?.hasConsumerKey),
        hasConsumerSecret: !!(remote?.consumerSecret || remote?.hasConsumerSecret),
        hasPasskey: !!(remote?.passkey || remote?.hasPasskey),
        callbackBaseUrl: remote?.callbackBaseUrl || '',
        linked: true,
        viaBackoffice: true,
        backofficeUrl: appConfig.backofficeUrl,
        cloudBusinessId,
        cloudLocationName: appConfig.cloudLocationName,
      });
    }
    res.json({ ...publicConfig(getActiveMpesaConfig()), linked: false, viaBackoffice: false });
  }),
);

router.put(
  '/config',
  requireAdmin,
  asyncHandler(async (req, res) => {
    if (isLinked()) {
      throw httpError(
        409,
        'M-Pesa is managed by your linked backoffice. Change Daraja settings in the web portal.',
      );
    }
    const body = req.body || {};
    const existing = getActiveMpesaConfig();
    const id = existing?.id || randomUUID();
    const now = nowIso();
    const keep = (key: string) => (body[key] === undefined ? existing?.[key] ?? '' : String(body[key]).trim());

    const values = [
      String(body.merchantType || existing?.merchantType || 'BUY_GOODS').toUpperCase(),
      keep('tillNumber') || null,
      keep('paybillNumber') || null,
      keep('accountReference') || null,
      String(body.environment || existing?.environment || 'sandbox').toLowerCase(),
      keep('consumerKey'),
      keep('consumerSecret'),
      keep('passkey'),
      keep('shortcode'),
      body.stkEnabled === undefined ? (existing ? Number(existing.stkEnabled) : 1) : body.stkEnabled ? 1 : 0,
      body.c2bEnabled === undefined ? (existing ? Number(existing.c2bEnabled) : 1) : body.c2bEnabled ? 1 : 0,
      now,
    ];

    if (existing) {
      run(
        `UPDATE "MpesaConfig" SET merchantType = ?, tillNumber = ?, paybillNumber = ?, accountReference = ?,
           environment = ?, consumerKey = ?, consumerSecret = ?, passkey = ?, shortcode = ?,
           stkEnabled = ?, c2bEnabled = ?, updatedAt = ? WHERE id = ?`,
        [...values, existing.id],
      );
    } else {
      run(
        `INSERT INTO "MpesaConfig"
          (id, businessId, locationId, outletId, merchantType, tillNumber, paybillNumber, accountReference,
           environment, consumerKey, consumerSecret, passkey, shortcode, stkEnabled, c2bEnabled, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, getBusinessId(), getLocationId(), getOutletId(), ...values.slice(0, 11), now, now],
      );
    }
    res.json({ success: true, ...publicConfig(getActiveMpesaConfig()), linked: false });
  }),
);

// ---------------------------------------------------------------------------
// STK push
// ---------------------------------------------------------------------------
router.post(
  '/stkpush',
  asyncHandler(async (req: any, res) => {
    const phone = normalizePhone(req.body?.phone);
    const amount = Math.max(1, Math.round(toNumber(req.body?.amount, 0)));
    if (!amount) throw httpError(400, 'Enter the amount to request.');
    const accountReference = String(req.body?.accountReference || '').trim() || `INV-${Date.now().toString().slice(-5)}`;
    const receiptRef = String(req.body?.receiptRef || '').trim() || null;
    const now = nowIso();

    // Linked tills never touch Daraja directly: the backoffice runs Daraja
    // over HTTPS and owns the callback.
    if (isLinked()) {
      await ensureCloudBusinessId();
      const appConfig = requireCloudBusinessId();
      let upstream: Awaited<ReturnType<typeof backofficeFetch>>;
      try {
        upstream = await backofficeFetch('/api/mpesa/stkpush', {
          method: 'POST',
          headers: backofficeHeaders(),
          body: JSON.stringify({
            phone,
            amount,
            businessId: appConfig.cloudBusinessId,
            locationId: appConfig.cloudLocationId || undefined,
            accountReference,
          }),
        });
      } catch {
        throw httpError(
          502,
          'Could not reach the backoffice M-Pesa service. Check the link under Back Office → Sync.',
        );
      }
      const checkoutRequestId = upstream.data?.CheckoutRequestID || upstream.data?.checkoutRequestId;
      if (!upstream.ok || !checkoutRequestId) {
        throw httpError(
          502,
          upstream.data?.message || upstream.data?.error || 'The backoffice rejected the STK push.',
        );
      }
      run(
        `INSERT INTO "StkRequest"
          (id, businessId, outletId, checkoutRequestId, merchantRequestId, phone, amount, accountReference, receiptRef, status, rawPayload, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
        [
          randomUUID(),
          getBusinessId(),
          getOutletId(),
          checkoutRequestId,
          upstream.data?.MerchantRequestID || null,
          phone,
          amount,
          accountReference,
          receiptRef,
          JSON.stringify({ viaBackoffice: true, accountReference }),
          now,
          now,
        ],
      );
      return res.json({
        success: true,
        simulated: false,
        viaBackoffice: true,
        checkoutRequestId,
        merchantRequestId: upstream.data?.MerchantRequestID || null,
        customerMessage: upstream.data?.message || 'STK push sent. Ask the customer to enter their M-Pesa PIN.',
        amount,
        phone,
      });
    }

    const config = getActiveMpesaConfig();
    if (!config) {
      throw httpError(
        400,
        'M-Pesa is not set up on this till yet. Link it to your backoffice (Back Office → Sync) or add Daraja credentials under Back Office → M-Pesa.',
      );
    }
    if (Number(config.stkEnabled) !== 1) throw httpError(400, 'STK Push is disabled in M-Pesa settings.');
    if (!config.consumerKey || !config.consumerSecret || !config.passkey || !config.shortcode) {
      throw httpError(400, 'M-Pesa credentials are incomplete. Add them under Back Office → M-Pesa, or link this till to your backoffice.');
    }

    const token = await getOAuthToken(config.consumerKey, config.consumerSecret, config.environment);
    const timestamp = mpesaTimestamp();
    const password = Buffer.from(`${config.shortcode}${config.passkey}${timestamp}`).toString('base64');
    const production = ['production', 'live'].includes(String(config.environment).toLowerCase());
    const url = production
      ? 'https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest'
      : 'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest';
    const transactionType = config.merchantType === 'BUY_GOODS' ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline';
    const partyB =
      config.merchantType === 'BUY_GOODS'
        ? config.tillNumber || config.shortcode
        : config.paybillNumber || config.shortcode;

    const callbackBase =
      String(req.body?.callbackUrl || '').trim() ||
      process.env.MPESA_CALLBACK_URL ||
      `${req.protocol}://${req.get('host')}/api/mpesa/callback/stk`;

    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        BusinessShortCode: config.shortcode,
        Password: password,
        Timestamp: timestamp,
        TransactionType: transactionType,
        Amount: amount,
        PartyA: phone,
        PartyB: partyB,
        PhoneNumber: phone,
        CallBackURL: callbackBase,
        AccountReference: accountReference,
        TransactionDesc: 'WhizPoint POS payment',
      }),
    });
    const data: any = await response.json().catch(() => ({}));
    if (data.ResponseCode !== '0') {
      throw httpError(502, data.errorMessage || data.ResponseDescription || 'M-Pesa rejected the STK push.');
    }

    run(
      `INSERT INTO "StkRequest"
        (id, businessId, outletId, checkoutRequestId, merchantRequestId, phone, amount, accountReference, receiptRef, status, rawPayload, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
      [
        randomUUID(),
        getBusinessId(),
        getOutletId(),
        data.CheckoutRequestID,
        data.MerchantRequestID,
        phone,
        amount,
        accountReference,
        receiptRef,
        JSON.stringify(data),
        now,
        now,
      ],
    );

    res.json({
      success: true,
      simulated: false,
      checkoutRequestId: data.CheckoutRequestID,
      merchantRequestId: data.MerchantRequestID,
      customerMessage: data.CustomerMessage,
      amount,
      phone,
    });
  }),
);

router.get(
  '/status/:checkoutRequestId',
  asyncHandler(async (req, res) => {
    let row = one<any>('SELECT * FROM "StkRequest" WHERE checkoutRequestId = ?', [
      req.params.checkoutRequestId,
    ]);
    if (!row) throw httpError(404, 'Payment request not found.');

    let customerName: string | null = null;

    // Realtime mirror first: payments pushed over the backoffice socket land
    // in the local mirror instantly, often before the ledger search catches up.
    if (row.status === 'PENDING' && isLinked()) {
      try {
        const suffix = String(row.phone || '').replace(/\D/g, '').slice(-9);
        const createdMs = Date.parse(row.createdAt || '') || 0;
        const localMatch = query<any>(
          'SELECT * FROM "MpesaTransaction" WHERE amount = ? AND phoneNumber LIKE ? ORDER BY timestamp DESC LIMIT 5',
          [Number(row.amount || 0), `%${suffix}`],
        ).find((txn) => {
          const txnMs = Date.parse(txn.timestamp || '') || 0;
          return !createdMs || txnMs >= createdMs - 60_000;
        });
        if (localMatch) {
          customerName = localMatch.customerName || null;
          completeStk(
            row.checkoutRequestId,
            true,
            String(localMatch.transactionId),
            'Payment confirmed by the backoffice.',
            customerName || undefined,
          );
          row =
            one<any>('SELECT * FROM "StkRequest" WHERE checkoutRequestId = ?', [
              row.checkoutRequestId,
            ]) || row;
        }
      } catch {}
    }

    // Linked tills confirm payment from the backoffice: Daraja's callback
    // lands there, so poll its transaction search for this phone + amount.
    if (row.status === 'PENDING' && isLinked()) {
      try {
        const appConfig = loadConfig();
        if (appConfig.cloudBusinessId) {
          const phoneSuffix = String(row.phone || '').replace(/\D/g, '').slice(-9);
          const upstream = await backofficeFetch(
            `/api/mpesa/payments/search?businessId=${encodeURIComponent(appConfig.cloudBusinessId)}&q=${encodeURIComponent(phoneSuffix)}`,
            { headers: backofficeHeaders() },
          );
          const txns: any[] = Array.isArray(upstream.data) ? upstream.data : upstream.data?.transactions || [];
          const created = Date.parse(row.createdAt || '') || 0;
          let match = txns.find((txn: any) => {
            const txnPhone = String(txn.phoneNumber || '').replace(/\D/g, '');
            const txnTime = Date.parse(txn.timestamp || '') || 0;
            return (
              Number(txn.amount) === Number(row.amount) &&
              txnPhone.endsWith(phoneSuffix) &&
              (!created || txnTime >= created - 60_000)
            );
          });
          if (!match && created && Date.now() - created > 30_000) {
            // Loose rescue: exactly one same-amount payment in the window.
            // The cashier still verifies payer name + masked number on the
            // confirmation screen before the sale completes.
            const candidates = txns.filter((txn: any) => {
              const txnTime = Date.parse(txn.timestamp || '') || 0;
              return (
                Number(txn.amount) === Number(row.amount) &&
                (!created || txnTime >= created - 60_000)
              );
            });
            if (candidates.length === 1) match = candidates[0];
          }
          if (match) {
            customerName = match.customerName || null;
            completeStk(row.checkoutRequestId, true, String(match.transactionId), 'Payment confirmed by the backoffice.', customerName || undefined);
          } else if (created && Date.now() - created > 4 * 60_000) {
            completeStk(row.checkoutRequestId, false, undefined, 'The payment prompt expired without a confirmed payment.');
          }
          row =
            one<any>('SELECT * FROM "StkRequest" WHERE checkoutRequestId = ?', [row.checkoutRequestId]) || row;
        }
      } catch {
        // Backoffice unreachable right now: stay PENDING, the till keeps polling.
      }
    }

    if (!customerName && row.mpesaReceipt) {
      const known = one<any>('SELECT customerName FROM "MpesaTransaction" WHERE transactionId = ?', [
        row.mpesaReceipt,
      ]);
      customerName = known?.customerName || null;
    }

    res.json({
      checkoutRequestId: row.checkoutRequestId,
      status: row.status,
      resultCode: row.resultCode,
      resultDesc: row.resultDesc,
      mpesaReceipt: row.mpesaReceipt,
      customerName,
      phoneMasked: maskPhone(row.phone),
      amount: Number(row.amount || 0),
      phone: row.phone,
      accountReference: row.accountReference,
    });
  }),
);

// ---------------------------------------------------------------------------
// Payment validation (manual code / C2B lookup)
// ---------------------------------------------------------------------------
// Cashier types the confirmation code → we look the payment up (backoffice
// ledger when linked, local mirror otherwise) and return the payer details
// so the till can show name + masked phone for the cashier to verify before
// completing the sale.
router.post(
  '/validate',
  asyncHandler(async (req: any, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    if (!code) throw httpError(400, 'Enter the M-Pesa confirmation code.');

    // Already spent on a completed sale at this till?
    const spent = one<any>(
      `SELECT receiptNumber FROM "Receipt"
        WHERE status = 'COMPLETED' AND (mpesaCode = ? OR mpesaCodes LIKE ?)
        LIMIT 1`,
      [code, `%${code}%`],
    );
    if (spent) {
      return res.json({
        valid: false,
        message: `That payment was already used on sale ${spent.receiptNumber}.`,
      });
    }

    const presentLocal = () => {
      const local = one<any>(
        'SELECT * FROM "MpesaTransaction" WHERE upper(transactionId) = ? ORDER BY timestamp DESC LIMIT 1',
        [code],
      );
      if (!local) return null;
      if (local.status === 'LINKED') {
        return {
          valid: false,
          message: 'That payment was already used on a completed sale.',
        };
      }
      return {
        valid: true,
        transactionId: String(local.transactionId),
        amount: round2(Number(local.amount || 0)),
        customerName: local.customerName || null,
        phone: local.phoneNumber || '',
        phoneMasked: maskPhone(local.phoneNumber || ''),
        status: local.status || null,
      };
    };

    if (isLinked()) {
      await ensureCloudBusinessId();
      const appConfig = loadConfig();
      if (appConfig.cloudBusinessId) {
        let backofficeReached = false;
        try {
          const upstream = await backofficeFetch(
            `/api/mpesa/payments/search?businessId=${encodeURIComponent(appConfig.cloudBusinessId)}&q=${encodeURIComponent(code)}`,
            { headers: backofficeHeaders() },
          );
          if (upstream.ok) {
            backofficeReached = true;
            const txns: any[] = Array.isArray(upstream.data) ? upstream.data : upstream.data?.transactions || [];
            const match = txns.find(
              (txn: any) => String(txn.transactionId || '').toUpperCase() === code,
            );
            if (match && match.status === 'LINKED') {
              return res.json({
                valid: false,
                message: 'That payment was already used on a completed sale.',
              });
            }
            if (match) {
              return res.json({
                valid: true,
                transactionId: String(match.transactionId),
                amount: round2(Number(match.amount || 0)),
                customerName: match.customerName || null,
                phone: match.phoneNumber || '',
                phoneMasked: maskPhone(match.phoneNumber || ''),
                status: match.status || null,
              });
            }
          }
        } catch {}

        // Not in the backoffice ledger (its callback may have been missed) —
        // ask Daraja directly via the backoffice transaction-status lookup,
        // which also persists the payment there for next time.
        try {
          const lookedUp = await backofficeFetch(
            '/api/mpesa/transaction-status',
            {
              method: 'POST',
              headers: backofficeHeaders(),
              body: JSON.stringify({ businessId: appConfig.cloudBusinessId, receiptNumber: code }),
            },
            35_000,
          );
          if (lookedUp.ok && lookedUp.data?.found) {
            return res.json({
              valid: true,
              transactionId: code,
              amount: round2(Number(lookedUp.data.amount || 0)),
              customerName: lookedUp.data.customerName || null,
              phone: lookedUp.data.phoneNumber || '',
              phoneMasked: maskPhone(lookedUp.data.phoneNumber || ''),
              status: lookedUp.data.status || null,
            });
          }
          if (lookedUp.status === 504) {
            return res.json({
              valid: false,
              message:
                lookedUp.data?.error ||
                'Daraja has not confirmed that code yet — try again in a few seconds.',
            });
          }
          if (lookedUp.ok) backofficeReached = true;
          else if (lookedUp.data?.error) {
            return res.json({ valid: false, message: String(lookedUp.data.error) });
          }
        } catch {}

        const local = presentLocal();
        if (local) return res.json(local);
        return res.json({
          valid: false,
          message: backofficeReached
            ? 'No payment with that code was found at the backoffice.'
            : 'Could not reach the backoffice to verify that code. Check the link under Back Office → Sync.',
        });
      }
    }

    const local = presentLocal();
    if (local) return res.json(local);
    res.json({ valid: false, message: 'That code does not match any known M-Pesa payment.' });
  }),
);

// ---------------------------------------------------------------------------
// Incoming payments feed (auto-detection surface for the till)
// ---------------------------------------------------------------------------
// Recent unclaimed M-Pesa money — STK confirmations and C2B payments sent
// straight to the till/paybill — so the cashier can pick the matching one
// instead of typing codes. Linked tills read the backoffice ledger; the
// local mirror is the fallback. Already-claimed or already-sold codes are
// filtered out.
router.get(
  '/incoming',
  asyncHandler(async (req: any, res) => {
    const minutes = Math.min(Math.max(Number(req.query.minutes) || 20, 1), 120);
    const sinceTs = Date.now() - minutes * 60_000;
    let rows: any[] = [];

    if (isLinked()) {
      await ensureCloudBusinessId();
      const appConfig = loadConfig();
      if (appConfig.cloudBusinessId) {
        try {
          const upstream = await backofficeFetch(
            `/api/mpesa/payments/search?businessId=${encodeURIComponent(appConfig.cloudBusinessId)}`,
            { headers: backofficeHeaders() },
          );
          const txns: any[] = Array.isArray(upstream.data) ? upstream.data : upstream.data?.transactions || [];
          rows = txns
            .map((txn: any) => ({
              transactionId: String(txn.transactionId || ''),
              amount: round2(Number(txn.amount || 0)),
              phoneNumber: txn.phoneNumber || '',
              customerName: txn.customerName || null,
              status: txn.status || null,
              timestamp: txn.timestamp || null,
            }))
            .filter((row) => row.transactionId && (Date.parse(row.timestamp || '') || 0) >= sinceTs);
        } catch {
          rows = [];
        }
      }
    }

    if (!rows.length) {
      const sinceIso = new Date(sinceTs).toISOString();
      rows = query<any>(
        'SELECT * FROM "MpesaTransaction" WHERE timestamp >= ? ORDER BY timestamp DESC LIMIT 100',
        [sinceIso],
      ).map((row) => ({
        transactionId: String(row.transactionId || ''),
        amount: round2(Number(row.amount || 0)),
        phoneNumber: row.phoneNumber || '',
        customerName: row.customerName || null,
        status: row.status || null,
        timestamp: row.timestamp || null,
      }));
    }

    const usedCodes = new Set<string>();
    for (const receipt of query<any>(
      `SELECT mpesaCode, mpesaCodes FROM "Receipt"
        WHERE status = 'COMPLETED' AND (mpesaCode IS NOT NULL OR mpesaCodes IS NOT NULL)`,
    )) {
      if (receipt.mpesaCode) usedCodes.add(String(receipt.mpesaCode).toUpperCase());
      if (receipt.mpesaCodes) {
        String(receipt.mpesaCodes)
          .split(',')
          .forEach((code) => usedCodes.add(code.trim().toUpperCase()));
      }
    }

    const fresh = rows
      .filter(
        (row) =>
          row.status !== 'LINKED' && !usedCodes.has(String(row.transactionId).toUpperCase()),
      )
      .slice(0, 50)
      .map((row) => ({ ...row, phoneMasked: maskPhone(row.phoneNumber) }));

    res.json(fresh);
  }),
);

// ---------------------------------------------------------------------------
// Connection diagnostics (Back Office → M-Pesa)
// ---------------------------------------------------------------------------
router.get(
  '/diagnose',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const appConfig = loadConfig();
    const result: any = {
      linked: isLinked(),
      backofficeUrl: appConfig.backofficeUrl || null,
      cloudBusinessId: appConfig.cloudBusinessId || null,
      callbackBaseUrl: null,
      shortcode: null,
      configProbe: null,
      search: null,
    };
    if (!isLinked()) return res.json(result);

    const cloudBusinessId = await ensureCloudBusinessId();
    result.cloudBusinessId = cloudBusinessId || null;
    if (!cloudBusinessId) {
      result.error = 'Backoffice business could not be resolved from the API key.';
      return res.json(result);
    }

    try {
      const cfgUp = await backofficeFetch(
        `/api/mpesa/config?businessId=${encodeURIComponent(cloudBusinessId)}`,
        { headers: backofficeHeaders() },
      );
      result.configProbe = { ok: cfgUp.ok, status: cfgUp.status };
      if (cfgUp.ok) {
        result.callbackBaseUrl = cfgUp.data?.callbackBaseUrl || null;
        result.shortcode = cfgUp.data?.shortcode || null;
      }
    } catch (err: any) {
      result.configProbe = { ok: false, error: String(err?.message || err) };
    }

    try {
      const searchUp = await backofficeFetch(
        `/api/mpesa/payments/search?businessId=${encodeURIComponent(cloudBusinessId)}`,
        { headers: backofficeHeaders() },
      );
      const txns = Array.isArray(searchUp.data) ? searchUp.data : [];
      result.search = { ok: searchUp.ok, status: searchUp.status, count: txns.length };

      const firstPhone = txns[0]?.phoneNumber
        ? String(txns[0].phoneNumber).replace(/\D/g, '').slice(-9)
        : '';
      if (firstPhone) {
        const qUp = await backofficeFetch(
          `/api/mpesa/payments/search?businessId=${encodeURIComponent(cloudBusinessId)}&q=${encodeURIComponent(firstPhone)}`,
          { headers: backofficeHeaders() },
        );
        const qTxns = Array.isArray(qUp.data) ? qUp.data : [];
        result.searchWithPhoneQuery = { ok: qUp.ok, status: qUp.status, count: qTxns.length };
      }
    } catch (err: any) {
      result.search = { ok: false, error: String(err?.message || err) };
    }

    try {
      const mirror = one<any>(
        'SELECT COUNT(*) AS count FROM "MpesaTransaction" WHERE timestamp >= ?',
        [new Date(Date.now() - 3600_000).toISOString()],
      );
      result.localMirrorCount = Number(mirror?.count || 0);
    } catch {}

    try {
      const realtime = await import('../services/realtime');
      result.socket = realtime.realtimeStatus();
    } catch {
      result.socket = null;
    }

    return res.json(result);
  }),
);

function completeStk(checkoutRequestId: string, success: boolean, receipt?: string, description?: string, customerName?: string) {
  const now = nowIso();
  run(
    `UPDATE "StkRequest" SET status = ?, resultCode = ?, resultDesc = ?, mpesaReceipt = ?, updatedAt = ?
      WHERE checkoutRequestId = ?`,
    [
      success ? 'COMPLETED' : 'FAILED',
      success ? '0' : '1032',
      description || (success ? 'Request processed successfully.' : 'Request cancelled by user.'),
      receipt || null,
      now,
      checkoutRequestId,
    ],
  );
  if (success && receipt) {
    const request = one<any>('SELECT * FROM "StkRequest" WHERE checkoutRequestId = ?', [checkoutRequestId]);
    if (request && !one<any>('SELECT id FROM "MpesaTransaction" WHERE transactionId = ?', [receipt])) {
      run(
        `INSERT INTO "MpesaTransaction"
          (id, businessId, outletId, transactionId, amount, phoneNumber, customerName, status, isEnriched, receiptId, rawPayload, timestamp, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'UNLINKED', 0, NULL, ?, ?, ?)`,
        [
          randomUUID(),
          getBusinessId(),
          getOutletId(),
          receipt,
          Number(request.amount || 0),
          request.phone,
          customerName || 'M-Pesa Customer',
          JSON.stringify({ checkoutRequestId }),
          now,
          now,
        ],
      );
    }
  }
}

router.post(
  '/callback/stk',
  asyncHandler(async (req, res) => {
    const callback = req.body?.Body?.stkCallback;
    if (!callback?.CheckoutRequestID) {
      return res.json({ ResultCode: 0, ResultDesc: 'Ignored' });
    }
    const items = callback.CallbackMetadata?.Item || [];
    const receipt = items.find((item: any) => item.Name === 'MpesaReceiptNumber')?.Value;
    const success = String(callback.ResultCode) === '0';
    completeStk(
      String(callback.CheckoutRequestID),
      success,
      receipt ? String(receipt) : undefined,
      callback.ResultDesc,
    );
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  }),
);

// ---------------------------------------------------------------------------
// Daraja callback registration (linked tills register at the backoffice)
// ---------------------------------------------------------------------------
router.post(
  '/register-callbacks',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    if (!isLinked()) {
      throw httpError(
        400,
        'This till is not linked. Link it to your backoffice first — Daraja callbacks are registered there.',
      );
    }
    await ensureCloudBusinessId();
    const appConfig = loadConfig();
    if (!appConfig.cloudBusinessId) {
      throw httpError(400, 'The linked backoffice business could not be resolved yet. Reconnect under Back Office → Sync.');
    }
    let upstream: Awaited<ReturnType<typeof backofficeFetch>>;
    try {
      upstream = await backofficeFetch('/api/mpesa/c2b/v1/registerurl', {
        method: 'POST',
        headers: backofficeHeaders(),
        body: JSON.stringify({ businessId: appConfig.cloudBusinessId }),
      });
    } catch {
      throw httpError(502, 'Could not reach the backoffice to register the callbacks.');
    }
    if (!upstream.ok) {
      throw httpError(
        502,
        upstream.data?.error || upstream.data?.message || 'The backoffice could not register the callbacks.',
      );
    }
    res.json({ success: true, daraja: upstream.data });
  }),
);

// ---------------------------------------------------------------------------
// Transaction reconciliation
// ---------------------------------------------------------------------------
router.get(
  '/transactions',
  requireAdmin,
  asyncHandler(async (req: any, res) => {
    // Linked tills read the backoffice ledger — it owns every Daraja callback.
    if (isLinked()) {
      await ensureCloudBusinessId();
      const appConfig = loadConfig();
      if (appConfig.cloudBusinessId) {
        try {
          const search = String(req.query.search || '').trim();
          const upstream = await backofficeFetch(
            `/api/mpesa/payments/search?businessId=${encodeURIComponent(appConfig.cloudBusinessId)}${search ? `&q=${encodeURIComponent(search)}` : ''}`,
            { headers: backofficeHeaders() },
          );
          const txns: any[] = Array.isArray(upstream.data) ? upstream.data : upstream.data?.transactions || [];
          let rows = txns.map((txn: any) => ({
            id: String(txn.transactionId),
            transactionId: String(txn.transactionId),
            phoneNumber: txn.phoneNumber || '',
            customerName: txn.customerName || '',
            amount: round2(Number(txn.amount || 0)),
            status: txn.status === 'LINKED' || txn.isAlreadyClaimed ? 'LINKED' : 'UNLINKED',
            timestamp: txn.timestamp,
          }));
          if (req.query.status && req.query.status !== 'ALL') {
            const wanted = String(req.query.status).toUpperCase();
            rows = rows.filter((row) => row.status === wanted);
          }
          const limit = Math.min(Number(req.query.limit) || 100, 500);
          return res.json(rows.slice(0, limit));
        } catch {
          // Fall through to the local mirror below.
        }
      }
    }
    const clauses: string[] = ['businessId = ?'];
    const params: Array<string | number> = [getBusinessId()];
    if (req.query.status && req.query.status !== 'ALL') {
      clauses.push('status = ?');
      params.push(String(req.query.status).toUpperCase());
    }
    if (req.query.search) {
      const like = `%${String(req.query.search).trim()}%`;
      clauses.push('(transactionId LIKE ? OR phoneNumber LIKE ? OR COALESCE(customerName,\'\') LIKE ?)');
      params.push(like, like, like);
    }
    params.push(Math.min(Number(req.query.limit) || 100, 500));
    const rows = query<any>(
      `SELECT * FROM "MpesaTransaction" WHERE ${clauses.join(' AND ')}
        ORDER BY timestamp DESC LIMIT ?`,
      params,
    ).map((row) => ({ ...row, amount: round2(Number(row.amount || 0)) }));
    res.json(rows);
  }),
);

router.post(
  '/transactions/:id/consume',
  requireAdmin,
  asyncHandler(async (req, res) => {
    // Linked: reconciliation happens in the backoffice ledger.
    if (isLinked()) {
      const appConfig = loadConfig();
      if (!appConfig.cloudBusinessId) throw httpError(400, 'This till has no linked backoffice business yet.');
      let upstream: Awaited<ReturnType<typeof backofficeFetch>>;
      try {
        upstream = await backofficeFetch('/api/mpesa/payments/consume', {
          method: 'POST',
          headers: backofficeHeaders(),
          body: JSON.stringify({
            transactionId: String(req.params.id),
            businessId: appConfig.cloudBusinessId,
            receiptNumber: String(req.body?.receiptRef || req.body?.receiptNumber || '').trim() || undefined,
          }),
        });
      } catch {
        throw httpError(502, 'Could not reach the backoffice to reconcile that transaction.');
      }
      if (!upstream.ok) {
        throw httpError(502, upstream.data?.error || upstream.data?.message || 'The backoffice could not reconcile that transaction.');
      }
      return res.json({ success: true });
    }
    const row = one<any>('SELECT * FROM "MpesaTransaction" WHERE id = ?', [req.params.id]);
    if (!row) throw httpError(404, 'M-Pesa transaction not found.');
    if (row.receiptId) throw httpError(409, 'This transaction is already linked to a sale.');
    const receiptRef = String(req.body?.receiptRef || '').trim() || null;
    run(
      'UPDATE "MpesaTransaction" SET status = ?, receiptId = ?, updatedAt = ? WHERE id = ?',
      ['LINKED', receiptRef, nowIso(), row.id],
    );
    res.json({ success: true, transaction: one<any>('SELECT * FROM "MpesaTransaction" WHERE id = ?', [row.id]) });
  }),
);

export default router;
