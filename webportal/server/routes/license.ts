import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import prisma from '../db.js';
import { transporter } from '../services/emailService.js';

// ---------------------------------------------------------------------------
// Licensing: voucher redemption + signed license tokens (Ed25519)
// ---------------------------------------------------------------------------
// Flow: an admin (or the checkout.whizpoint.app webhook) creates a voucher;
// the customer redeems it on the POS, which binds the license to that
// machine and stores the signed token. The POS verifies the signature
// offline with the embedded public key, and re-checks online periodically.

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret';

// The license tables live only in Turso at runtime (schema.prisma's file URL
// is a local-dev convenience; `prisma db push` would target that file, not
// Turso). Self-provision them idempotently on first use — additive only
// (CREATE TABLE/INDEX IF NOT EXISTS), so existing data can never be lost.
let licenseTablesReady: Promise<void> | null = null;
function ensureLicenseTables(): Promise<void> {
  if (licenseTablesReady) return licenseTablesReady;
  licenseTablesReady = (async () => {
    const statements = [
      `CREATE TABLE IF NOT EXISTS "CheckoutConfig" ("id" TEXT NOT NULL PRIMARY KEY, "apiKeyEncrypted" TEXT, "webhookSecretEncrypted" TEXT, "checkoutBase" TEXT NOT NULL DEFAULT 'https://checkout.whizpoint.app', "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS "LicenseVoucher" ("id" TEXT NOT NULL PRIMARY KEY, "codeHash" TEXT NOT NULL, "codeEncrypted" TEXT, "codePrefix" TEXT NOT NULL, "plan" TEXT NOT NULL DEFAULT 'PRO', "durationDays" INTEGER NOT NULL DEFAULT 365, "valueKes" REAL NOT NULL DEFAULT 0, "status" TEXT NOT NULL DEFAULT 'UNUSED', "customerEmail" TEXT, "notes" TEXT, "paymentRef" TEXT, "redeemedLicenseId" TEXT, "redeemedAt" DATETIME, "expiresAt" DATETIME, "createdBy" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "LicenseVoucher_codeHash_key" ON "LicenseVoucher"("codeHash")`,
      `CREATE INDEX IF NOT EXISTS "LicenseVoucher_status_idx" ON "LicenseVoucher"("status")`,
      `CREATE INDEX IF NOT EXISTS "LicenseVoucher_createdAt_idx" ON "LicenseVoucher"("createdAt")`,
      `CREATE TABLE IF NOT EXISTS "License" ("id" TEXT NOT NULL PRIMARY KEY, "voucherId" TEXT, "plan" TEXT NOT NULL DEFAULT 'PRO', "status" TEXT NOT NULL DEFAULT 'ACTIVE', "machineIdHash" TEXT, "paymentRef" TEXT, "customerEmail" TEXT, "businessName" TEXT, "issuedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "expiresAt" DATETIME NOT NULL, "lastValidatedAt" DATETIME, "revokedReason" TEXT, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS "License_status_idx" ON "License"("status")`,
      `CREATE INDEX IF NOT EXISTS "License_machineIdHash_idx" ON "License"("machineIdHash")`,
      `CREATE INDEX IF NOT EXISTS "License_paymentRef_idx" ON "License"("paymentRef")`,
      `CREATE TABLE IF NOT EXISTS "LicensePlan" ("id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "priceKes" REAL NOT NULL DEFAULT 0, "durationDays" INTEGER NOT NULL DEFAULT 365, "features" TEXT, "active" BOOLEAN NOT NULL DEFAULT true, "sortOrder" INTEGER NOT NULL DEFAULT 0, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "LicensePlan_name_key" ON "LicensePlan"("name")`,
      `CREATE INDEX IF NOT EXISTS "LicensePlan_active_idx" ON "LicensePlan"("active")`,
    ];
    for (const sql of statements) {
      await prisma.$executeRawUnsafe(sql);
    }
  })().catch((err) => {
    licenseTablesReady = null;
    console.warn('[License] Could not ensure license tables (run prisma generate && db push):', err?.message || err);
  });
  return licenseTablesReady;
}

router.use(async (_req: any, _res: any, next: any) => {
  await ensureLicenseTables();
  next();
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let cachedPrivateKey: crypto.KeyObject | null = null;
let cachedPublicKey: crypto.KeyObject | null = null;

function loadPrivateKey(): crypto.KeyObject {
  if (cachedPrivateKey) return cachedPrivateKey;
  let pem = String(process.env.LICENSE_PRIVATE_KEY || '').trim();
  if (!pem) {
    const filePath = path.join(__dirname, '../../license-private-key.pem');
    if (fs.existsSync(filePath)) pem = fs.readFileSync(filePath, 'utf8').trim();
  }
  if (!pem) throw new Error('LICENSE_PRIVATE_KEY is not configured on the server.');
  pem = pem.replace(/\\n/g, '\n').trim();
  if (!pem.includes('-----BEGIN')) {
    // Bare base64 body (common when pasting into env vars) — wrap it.
    const body = pem.replace(/\s+/g, '');
    pem = ['-----BEGIN PRIVATE KEY-----', ...(body.match(/.{1,64}/g) || []), '-----END PRIVATE KEY-----'].join('\n');
  }
  cachedPrivateKey = crypto.createPrivateKey(pem);
  cachedPublicKey = crypto.createPublicKey(cachedPrivateKey);
  return cachedPrivateKey;
}

function publicKey(): crypto.KeyObject {
  loadPrivateKey();
  return cachedPublicKey as crypto.KeyObject;
}

function signLicense(payload: any): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.sign(null, Buffer.from(body), loadPrivateKey());
  return `${body}.${signature.toString('base64url')}`;
}

function verifyLicenseToken(token: string): any | null {
  try {
    const [body, sigB64] = String(token || '').split('.');
    if (!body || !sigB64) return null;
    const ok = crypto.verify(null, Buffer.from(body), publicKey(), Buffer.from(sigB64, 'base64url'));
    if (!ok) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload && payload.v === 1 ? payload : null;
  } catch {
    return null;
  }
}

const hashVoucherCode = (code: string) =>
  crypto.createHash('sha256').update(String(code || '').trim().toUpperCase()).digest('hex');

const VOUCHER_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function generateVoucherCode(): string {
  const groups: string[] = [];
  for (let g = 0; g < 4; g += 1) {
    let group = '';
    for (let i = 0; i < 4; i += 1) {
      group += VOUCHER_ALPHABET[crypto.randomInt(VOUCHER_ALPHABET.length)];
    }
    groups.push(group);
  }
  return `WZP-${groups.join('-')}`;
}

// Lightweight per-IP throttle for public redeem/validate attempts.
const attempts = new Map<string, number[]>();
function rateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(key) || []).filter((ts) => now - ts < 60_000);
  recent.push(now);
  attempts.set(key, recent);
  return recent.length > 20;
}

const requireAdminUser = async (req: any, res: any, next: any) => {
  try {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded: any = jwt.verify(token, JWT_SECRET);
    if (!decoded.isSuperAdmin && decoded.role !== 'ADMIN' && decoded.role !== 'MANAGER') {
      return res.status(403).json({ error: 'Admin access required' });
    }
    req.user = decoded;
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

// Voucher codes are stored hashed for lookup, plus AES-256-GCM encrypted so
// the post-payment success page can display the code for the buyer.
function voucherEncKey(): Buffer {
  const secret =
    process.env.LICENSE_VOUCHER_ENC_KEY ||
    loadPrivateKey().export({ type: 'pkcs8', format: 'pem' }).toString();
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptString(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', voucherEncKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

function decryptString(stored?: string | null): string | null {
  if (!stored) return null;
  try {
    const [ivB64, tagB64, dataB64] = stored.split('.');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      voucherEncKey(),
      Buffer.from(ivB64, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

const encryptVoucherCode = encryptString;
const decryptVoucherCode = decryptString;

function publicBase(): string {
  return (process.env.API_BASE_URL || 'https://pos.whizpoint.app').replace(/\/+$/, '');
}

// Checkout credentials live in the DB (editable from Admin → Licenses) with
// environment variables as fallback, so the payment app can be rotated at will.
async function getCheckoutConfig() {
  const row = await prisma.checkoutConfig.findFirst().catch(() => null);
  return {
    apiKey: decryptString(row?.apiKeyEncrypted) || process.env.WHIZPOINT_API_KEY || '',
    webhookSecret:
      decryptString(row?.webhookSecretEncrypted) || process.env.CHECKOUT_WEBHOOK_SECRET || '',
    checkoutBase:
      row?.checkoutBase || process.env.WHIZPOINT_CHECKOUT_BASE || 'https://checkout.whizpoint.app',
    _fromDb: Boolean(row),
  };
}

async function sendVoucherEmail(to: string, code: string, plan: string, durationDays: number) {
  if (!to) return;
  try {
    await transporter.sendMail({
      from: `"${process.env.BREVO_FROM_NAME || 'WhizPoint Support'}" <${process.env.BREVO_FROM_EMAIL || 'support@whizpoint.app'}>`,
      to,
      subject: 'Your WhizPoint POS license voucher',
      html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e5e7eb; border-radius: 8px;">
        <h2 style="color: #4f46e5;">Your license voucher is ready</h2>
        <p>Hi there,</p>
        <p>Your <strong>${plan}</strong> license voucher (${durationDays} days) was created for this email address.</p>
        <div style="background-color: #f3f4f6; padding: 15px; border-radius: 6px; margin: 20px 0; text-align: center;">
          <p style="font-family: monospace; font-size: 20px; font-weight: bold; margin: 0; letter-spacing: 1px;">${code}</p>
        </div>
        <p>Open your POS till, go to the license screen, and enter this code to activate instantly. You can also apply it when buying or renewing at <strong>pos.whizpoint.app/license/buy</strong>.</p>
        <p style="font-size: 13px; color: #6b7280;">Keep this code safe — it can only be redeemed once, on one machine.</p>
        <hr style="border: 0; border-top: 1px solid #e5e7eb; margin: 30px 0;" />
        <p style="font-size: 12px; color: #6b7280; text-align: center;">Powered by Whiz POS Cloud</p>
      </div>
    `,
    });
  } catch (err) {
    console.warn('[License] Voucher email failed:', err);
  }
}

async function findVoucherByCode(codeRaw: string) {
  const raw = String(codeRaw || '').trim();
  if (!raw) return null;
  const direct = await prisma.licenseVoucher
    .findUnique({ where: { codeHash: hashVoucherCode(raw) } })
    .catch(() => null);
  if (direct) return direct;
  // Tolerate codes typed/pasted without dashes or in any case.
  const normalized = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!normalized || normalized === raw.toUpperCase()) return null;
  const redashed =
    normalized.startsWith('WZP') && normalized.length === 19
      ? `WZP-${normalized.slice(3, 7)}-${normalized.slice(7, 11)}-${normalized.slice(11, 15)}-${normalized.slice(15, 19)}`
      : normalized;
  if (redashed === raw) return null;
  return prisma.licenseVoucher
    .findUnique({ where: { codeHash: hashVoucherCode(redashed) } })
    .catch(() => null);
}

async function sendLicenseEmail(
  to: string,
  opts: { token: string; voucherCode?: string | null; plan: string; durationDays: number; expiresAt: string },
) {
  if (!to) return;
  try {
    const voucherBlock = opts.voucherCode
      ? `<div style="background-color: #f3f4f6; padding: 15px; border-radius: 6px; margin: 20px 0; text-align: center;"><p style="font-size: 12px; color: #6b7280; margin: 0 0 6px;">Redeemed voucher</p><p style="font-family: monospace; font-size: 18px; font-weight: bold; margin: 0;">${opts.voucherCode}</p></div>`
      : '';
    await transporter.sendMail({
      from: `"${process.env.BREVO_FROM_NAME || 'WhizPoint Support'}" <${process.env.BREVO_FROM_EMAIL || 'support@whizpoint.app'}>`,
      to,
      subject: 'Your WhizPoint POS license is ready',
      html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e5e7eb; border-radius: 8px;">
        <h2 style="color: #4f46e5;">Your license is ready</h2>
        <p>Thank you for your purchase. Your <strong>${opts.plan}</strong> license (${opts.durationDays} days, valid until ${new Date(opts.expiresAt).toLocaleDateString('en-KE')}) is ready to activate:</p>
        ${voucherBlock}
        <p>Your license key — paste this on the POS license screen:</p>
        <div style="background-color: #f3f4f6; padding: 15px; border-radius: 6px; margin: 20px 0; font-family: monospace; font-size: 12px; word-break: break-all; line-height: 1.7;">${opts.token}</div>
        <p><strong>To activate:</strong> open WhizPoint POS on the till, paste the license key on the license screen, and tap Activate. If the till is linked to the backoffice it will stay activated automatically.</p>
        <hr style="border: 0; border-top: 1px solid #e5e7eb; margin: 30px 0;" />
        <p style="font-size: 12px; color: #6b7280; text-align: center;">Powered by Whiz POS Cloud</p>
      </div>
    `,
    });
  } catch (err) {
    console.warn('[License] License email failed:', err);
  }
}

async function createCheckoutSession(opts: { apiKey: string; payload: any }) {
  const cfg = await getCheckoutConfig();
  const base = cfg.checkoutBase.replace(/\/+$/, '');
  const response = await fetch(`${base}/api/v1/checkout/sessions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(opts.payload),
    signal: AbortSignal.timeout(30_000),
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || data?.message || `Checkout returned ${response.status}`);
  }
  return { sessionId: data.session_id, checkoutUrl: data.checkout_url, status: data.status };
}

// ---------------------------------------------------------------------------
// Public: redeem a voucher on a machine → signed license token
// ---------------------------------------------------------------------------
router.post('/redeem', async (req: any, res: any) => {
  try {
    const ipKey = `redeem:${req.ip || 'unknown'}`;
    if (rateLimited(ipKey)) {
      return res.status(429).json({ error: 'Too many attempts. Try again in a minute.' });
    }
    const voucherCode = String(req.body?.voucherCode || '').trim().toUpperCase();
    const machineId = String(req.body?.machineId || '').trim();
    if (!voucherCode || !machineId) {
      return res.status(400).json({ error: 'Enter the voucher code from your receipt.' });
    }
    const voucher = await findVoucherByCode(voucherCode);
    if (!voucher) return res.status(404).json({ error: 'That voucher code is not valid.' });
    if (voucher.status === 'REVOKED') return res.status(403).json({ error: 'That voucher has been revoked.' });
    if (voucher.status === 'REDEEMED') {
      return res.status(409).json({ error: 'That voucher has already been redeemed on a machine.' });
    }
    if (voucher.expiresAt && voucher.expiresAt.getTime() < Date.now()) {
      return res.status(403).json({ error: 'That voucher has expired.' });
    }

    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + voucher.durationDays * 86400_000);
    const license = await prisma.license.create({
      data: {
        voucherId: voucher.id,
        plan: voucher.plan,
        status: 'ACTIVE',
        machineIdHash: machineId,
        businessName: req.body?.businessName ? String(req.body.businessName).slice(0, 120) : null,
        issuedAt,
        expiresAt,
        lastValidatedAt: issuedAt,
      },
    });
    await prisma.licenseVoucher.update({
      where: { id: voucher.id },
      data: { status: 'REDEEMED', redeemedLicenseId: license.id, redeemedAt: issuedAt },
    });

    const licenseToken = signLicense({
      v: 1,
      licenseId: license.id,
      plan: license.plan,
      machineIdHash: machineId,
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    return res.json({
      success: true,
      licenseToken,
      license: { id: license.id, plan: license.plan, expiresAt: expiresAt.toISOString() },
    });
  } catch (err: any) {
    console.error('[License] Redeem error:', err);
    return res.status(500).json({ error: 'Could not redeem that voucher. Try again.' });
  }
});

// ---------------------------------------------------------------------------
// Public: online validation (POS re-checks periodically)
// ---------------------------------------------------------------------------
router.post('/validate', async (req: any, res: any) => {
  try {
    const ipKey = `validate:${req.ip || 'unknown'}`;
    if (rateLimited(ipKey)) {
      return res.status(429).json({ valid: false, reason: 'RATE_LIMITED', error: 'Too many checks. Try again shortly.' });
    }
    const token = String(req.body?.licenseToken || '');
    const machineId = String(req.body?.machineId || '').trim();
    const payload = verifyLicenseToken(token);
    if (!payload) return res.json({ valid: false, reason: 'BAD_SIGNATURE' });

    const license = await prisma.license.findUnique({ where: { id: payload.licenseId } });
    if (!license) return res.json({ valid: false, reason: 'NOT_FOUND' });
    if (license.status === 'REVOKED') return res.json({ valid: false, reason: 'REVOKED' });
    if (license.expiresAt.getTime() < Date.now()) return res.json({ valid: false, reason: 'EXPIRED' });

    if (license.machineIdHash && machineId && license.machineIdHash !== machineId) {
      return res.json({ valid: false, reason: 'MACHINE_MISMATCH' });
    }
    if (!license.machineIdHash && machineId) {
      await prisma.license.update({
        where: { id: license.id },
        data: { machineIdHash: machineId, lastValidatedAt: new Date() },
      });
    } else {
      await prisma.license.update({
        where: { id: license.id },
        data: { lastValidatedAt: new Date() },
      });
    }
    return res.json({
      valid: true,
      plan: license.plan,
      expiresAt: license.expiresAt.toISOString(),
    });
  } catch (err: any) {
    console.error('[License] Validate error:', err);
    return res.status(500).json({ valid: false, reason: 'SERVER_ERROR', error: 'Validation failed' });
  }
});

// ---------------------------------------------------------------------------
// Checkout webhook: checkout.whizpoint.app issues a voucher after payment
// ---------------------------------------------------------------------------
router.post('/voucher/issue', async (req: any, res: any) => {
  try {
    const secret = process.env.CHECKOUT_WEBHOOK_SECRET || '';
    const provided = String(req.headers['x-checkout-secret'] || '');
    if (!secret || !timingSafeEqual(provided, secret)) {
      return res.status(401).json({ error: 'Invalid checkout secret' });
    }
    const plan = String(req.body?.plan || 'PRO').slice(0, 40) || 'PRO';
    const durationDays = Math.max(1, Math.min(Number(req.body?.durationDays) || 365, 3650));
    const code = generateVoucherCode();
    const voucher = await prisma.licenseVoucher.create({
      data: {
        codeHash: hashVoucherCode(code),
        codePrefix: code.slice(0, 9),
        codeEncrypted: encryptVoucherCode(code),
        plan,
        durationDays,
        valueKes: Math.max(0, Number(req.body?.valueKes) || 0),
        customerEmail: req.body?.email ? String(req.body.email).slice(0, 160) : null,
        paymentRef: req.body?.paymentReference ? String(req.body.paymentReference).slice(0, 120) : null,
        createdBy: 'checkout',
      },
    });
    return res.json({ success: true, voucherCode: code, voucherId: voucher.id, plan, durationDays });
  } catch (err: any) {
    console.error('[License] Voucher issue error:', err);
    return res.status(500).json({ error: 'Could not issue voucher' });
  }
});

// ---------------------------------------------------------------------------
// Admin (JWT): voucher + license management
// ---------------------------------------------------------------------------
router.post('/admin/vouchers', requireAdminUser, async (req: any, res: any) => {
  try {
    const plan = String(req.body?.plan || 'PRO').slice(0, 40) || 'PRO';
    const durationDays = Math.max(1, Math.min(Number(req.body?.durationDays) || 365, 3650));
    const count = Math.max(1, Math.min(Number(req.body?.count) || 1, 100));
    const created: Array<{ id: string; code: string }> = [];
    for (let i = 0; i < count; i += 1) {
      const code = generateVoucherCode();
      const voucher = await prisma.licenseVoucher.create({
        data: {
          codeHash: hashVoucherCode(code),
          codePrefix: code.slice(0, 9),
          codeEncrypted: encryptVoucherCode(code),
          plan,
          durationDays,
          valueKes: Math.max(0, Number(req.body?.valueKes) || 0),
          customerEmail: req.body?.customerEmail ? String(req.body.customerEmail).slice(0, 160) : null,
          notes: req.body?.notes ? String(req.body.notes).slice(0, 500) : null,
          createdBy: req.user?.email || req.user?.username || 'admin',
        },
      });
      created.push({ id: voucher.id, code });
    }
    const customerEmailForMail = req.body?.customerEmail ? String(req.body.customerEmail) : '';
    if (customerEmailForMail && created.length && req.body?.sendEmail !== false) {
      created.forEach((entry) => {
        void sendVoucherEmail(customerEmailForMail, entry.code, plan, durationDays);
      });
    }
    return res.json({ success: true, vouchers: created });
  } catch (err: any) {
    console.error('[License] Admin voucher create error:', err);
    if (isMissingTableError(err)) return res.status(503).json({ error: DB_NOT_READY });
    return res.status(500).json({ error: 'Could not create vouchers' });
  }
});

router.get('/admin/vouchers', requireAdminUser, async (_req: any, res: any) => {
  try {
    const vouchers = await prisma.licenseVoucher.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true, codePrefix: true, plan: true, durationDays: true, valueKes: true, status: true,
        customerEmail: true, notes: true, paymentRef: true, redeemedLicenseId: true,
        redeemedAt: true, expiresAt: true, createdBy: true, createdAt: true,
      },
    });
    return res.json({ success: true, vouchers });
  } catch (err: any) {
    if (isMissingTableError(err)) return res.status(503).json({ error: DB_NOT_READY });
    throw err;
  }
});

router.post('/admin/vouchers/:id/revoke', requireAdminUser, async (req: any, res: any) => {
  const voucher = await prisma.licenseVoucher.findUnique({ where: { id: req.params.id } });
  if (!voucher) return res.status(404).json({ error: 'Voucher not found' });
  if (voucher.status === 'REDEEMED') return res.status(400).json({ error: 'That voucher was already redeemed.' });
  await prisma.licenseVoucher.update({ where: { id: voucher.id }, data: { status: 'REVOKED' } });
  return res.json({ success: true });
});

router.get('/admin/licenses', requireAdminUser, async (_req: any, res: any) => {
  try {
    const licenses = await prisma.license.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return res.json({ success: true, licenses });
  } catch (err: any) {
    if (isMissingTableError(err)) return res.status(503).json({ error: DB_NOT_READY });
    throw err;
  }
});

router.post('/admin/licenses/:id/revoke', requireAdminUser, async (req: any, res: any) => {
  const license = await prisma.license.findUnique({ where: { id: req.params.id } });
  if (!license) return res.status(404).json({ error: 'License not found' });
  await prisma.license.update({
    where: { id: license.id },
    data: {
      status: 'REVOKED',
      revokedReason: req.body?.reason ? String(req.body.reason).slice(0, 300) : null,
    },
  });
  return res.json({ success: true });
});

router.post('/admin/licenses/:id/unbind', requireAdminUser, async (req: any, res: any) => {
  const license = await prisma.license.findUnique({ where: { id: req.params.id } });
  if (!license) return res.status(404).json({ error: 'License not found' });
  await prisma.license.update({ where: { id: license.id }, data: { machineIdHash: null } });
  return res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Whizpoint Checkout integration (hosted payment page + webhook)
// ---------------------------------------------------------------------------
router.post('/checkout/session', requireAdminUser, async (req: any, res: any) => {
  try {
    const checkoutCfg = await getCheckoutConfig();
    const apiKey = checkoutCfg.apiKey;
    if (!apiKey) {
      return res.status(502).json({
        error: 'Checkout API key is not configured. Set it under Admin → Licenses → Checkout settings.',
      });
    }
    const resolvedPlan = await resolvePlan(req.body?.planId || req.body?.plan);
    const amount = Number(req.body?.amount) || (resolvedPlan ? Number(resolvedPlan.priceKes) : 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Enter the amount to charge (or pick a priced plan).' });
    }
    const plan = resolvedPlan?.name || String(req.body?.plan || 'PRO').slice(0, 40) || 'PRO';
    const durationDays = resolvedPlan
      ? Math.max(1, Math.min(Number(req.body?.durationDays) || resolvedPlan.durationDays, 3650))
      : Math.max(1, Math.min(Number(req.body?.durationDays) || 365, 3650));
    const base = checkoutCfg.checkoutBase.replace(/\/+$/, '');
    const payload = {
      amount,
      currency: String(req.body?.currency || 'KES').toUpperCase(),
      description: String(req.body?.description || `WhizPoint POS license (${plan}, ${durationDays} days)`).slice(0, 200),
      customer_name: req.body?.customerName ? String(req.body.customerName).slice(0, 120) : undefined,
      customer_email: req.body?.customerEmail ? String(req.body.customerEmail).slice(0, 160) : undefined,
      customer_phone: req.body?.customerPhone ? String(req.body.customerPhone).slice(0, 30) : undefined,
      success_url: `${publicBase()}/license/success`,
      cancel_url: `${publicBase()}/license/success?status=cancelled`,
      metadata: {
        licensePlan: plan,
        durationDays,
        customerEmail: req.body?.customerEmail || '',
        source: 'webportal-admin',
      },
    };
    const session = await createCheckoutSession({ apiKey, payload });
    return res.json({
      success: true,
      sessionId: session.sessionId,
      checkoutUrl: session.checkoutUrl,
      status: session.status,
    });
  } catch (err: any) {
    console.error('[License] Checkout session error:', err);
    return res.status(502).json({ error: err?.message || 'Could not create checkout session' });
  }
});

router.post('/checkout-webhook', async (req: any, res: any) => {
  try {
    const secret = (await getCheckoutConfig()).webhookSecret;
    if (!secret) return res.status(500).json({ error: 'Webhook secret is not configured' });
    const raw: Buffer =
      req.rawBody && Buffer.isBuffer(req.rawBody)
        ? req.rawBody
        : Buffer.from(JSON.stringify(req.body || {}));
    const signature = String(req.headers['x-whizpoint-signature'] || '');
    const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    if (!signature || !timingSafeEqual(signature, expected)) {
      return res.status(401).json({ error: 'Invalid signature' });
    }
    let event: any;
    try {
      event = JSON.parse(raw.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'Invalid JSON' });
    }
    const type = String(event?.type || event?.event || '');
    const session = event?.data || event?.session || event || {};
    const status = String(session.status || '').toLowerCase();
    const isCompleted =
      !type ||
      type.toLowerCase().includes('completed') ||
      status === 'completed' ||
      status === 'complete' ||
      status === 'paid';
    if (!isCompleted) return res.json({ received: true, ignored: true });

    const reference = String(session.reference || session.session_id || session.id || '').trim();
    const metadata = session.metadata || {};
    const resolvedPlan = await resolvePlan(metadata.planId || metadata.plan || metadata.licensePlan);
    const plan =
      resolvedPlan?.name || String(metadata.licensePlan || metadata.plan || 'PRO').slice(0, 40) || 'PRO';
    const durationDays = resolvedPlan
      ? Math.max(1, Math.min(Number(metadata.durationDays) || resolvedPlan.durationDays, 3650))
      : Math.max(1, Math.min(Number(metadata.durationDays) || 365, 3650));
    const email = session.customer_email || metadata.customerEmail || null;

    if (reference) {
      const existingLicense = await prisma.license.findFirst({ where: { paymentRef: reference } });
      if (existingLicense) {
        return res.json({ received: true, duplicate: true, licenseId: existingLicense.id });
      }
    }

    const voucherCodeMeta = String(metadata.voucherCode || '').trim();
    let voucher: any = null;
    if (voucherCodeMeta) {
      voucher = await findVoucherByCode(voucherCodeMeta);
    }

    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + durationDays * 86400_000);
    const license = await prisma.license.create({
      data: {
        voucherId: voucher?.id || null,
        plan,
        status: 'ACTIVE',
        machineIdHash: null,
        businessName: session.customer_name ? String(session.customer_name).slice(0, 120) : null,
        customerEmail: email || null,
        paymentRef: reference || null,
        issuedAt,
        expiresAt,
      },
    });

    let voucherCode: string | null = null;
    if (voucher && voucher.status === 'UNUSED') {
      voucherCode = decryptVoucherCode(voucher.codeEncrypted);
      await prisma.licenseVoucher.update({
        where: { id: voucher.id },
        data: { status: 'REDEEMED', redeemedLicenseId: license.id, redeemedAt: issuedAt },
      });
    }

    const licenseToken = signLicense({
      v: 1,
      licenseId: license.id,
      plan,
      machineIdHash: '',
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    if (email) {
      void sendLicenseEmail(email, {
        token: licenseToken,
        voucherCode,
        plan,
        durationDays,
        expiresAt: expiresAt.toISOString(),
      });
    }
    return res.json({ received: true, licenseId: license.id, voucherId: voucher?.id || null });
  } catch (err: any) {
    console.error('[License] Checkout webhook error:', err);
    return res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// Public: success page polls this with the payment reference until the
// webhook has issued the voucher, then displays the code to the buyer.
router.get('/voucher/by-reference', async (req: any, res: any) => {
  try {
    const reference = String(req.query.reference || '').trim();
    if (!reference) return res.status(400).json({ error: 'Missing reference' });
    if (rateLimited(`byref:${req.ip || 'unknown'}`)) {
      return res.status(429).json({ error: 'Too many attempts' });
    }
    const voucher = await prisma.licenseVoucher.findFirst({ where: { paymentRef: reference } });
    let license: any = null;
    if (voucher?.redeemedLicenseId) {
      license = await prisma.license
        .findUnique({ where: { id: voucher.redeemedLicenseId } })
        .catch(() => null);
    }
    if (!license) {
      license = await prisma.license.findFirst({ where: { paymentRef: reference } }).catch(() => null);
    }
    if (!voucher && !license) return res.status(404).json({ found: false });
    let licenseToken: string | null = null;
    if (license) {
      try {
        licenseToken = signLicense({
          v: 1,
          licenseId: license.id,
          plan: license.plan,
          machineIdHash: license.machineIdHash || '',
          issuedAt: license.issuedAt.toISOString(),
          expiresAt: license.expiresAt.toISOString(),
        });
      } catch {}
    }
    return res.json({
      found: true,
      voucherCode: voucher ? decryptVoucherCode(voucher.codeEncrypted) : null,
      licenseToken,
      plan: license?.plan || voucher?.plan || null,
      durationDays: voucher?.durationDays || null,
      expiresAt: license?.expiresAt || null,
      status: voucher?.status || license?.status || null,
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Lookup failed' });
  }
});

// Admin: checkout settings (DB-stored, encrypted; env vars remain fallback)
router.get('/admin/checkout-config', requireAdminUser, async (_req: any, res: any) => {
  const cfg = await getCheckoutConfig();
  return res.json({
    success: true,
    checkoutBase: cfg.checkoutBase,
    apiKeyMasked: cfg.apiKey ? `••••${cfg.apiKey.slice(-4)}` : null,
    webhookSecretSet: Boolean(cfg.webhookSecret),
    source: cfg._fromDb ? 'dashboard' : 'environment',
  });
});

router.put('/admin/checkout-config', requireAdminUser, async (req: any, res: any) => {
  try {
    const existing = await prisma.checkoutConfig.findFirst();
    const data: any = {};
    if (typeof req.body?.apiKey === 'string' && req.body.apiKey.trim()) {
      data.apiKeyEncrypted = encryptString(req.body.apiKey.trim());
    }
    if (typeof req.body?.webhookSecret === 'string' && req.body.webhookSecret.trim()) {
      data.webhookSecretEncrypted = encryptString(req.body.webhookSecret.trim());
    }
    if (typeof req.body?.checkoutBase === 'string' && req.body.checkoutBase.trim()) {
      const base = req.body.checkoutBase.trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(base)) {
        return res.status(400).json({ error: 'Checkout base URL must start with https://' });
      }
      data.checkoutBase = base;
    }
    if (!Object.keys(data).length) return res.json({ success: true, unchanged: true });
    if (existing) await prisma.checkoutConfig.update({ where: { id: existing.id }, data });
    else await prisma.checkoutConfig.create({ data });
    return res.json({ success: true });
  } catch (err: any) {
    console.error('[License] Checkout config save error:', err);
    if (isMissingTableError(err)) return res.status(503).json({ error: DB_NOT_READY });
    return res.status(500).json({ error: 'Could not save checkout settings' });
  }
});

function isMissingTableError(err: any): boolean {
  const msg = String(err?.message || '');
  return (
    String(err?.code || '') === 'P2021' ||
    /does not exist|no such table|cannot read properties of undefined|is not a function|unknown argument|invalid invocation/i.test(
      msg,
    )
  );
}
const DB_NOT_READY =
  'License storage is not ready — on the server run `npx prisma generate && npx prisma db push`, then restart.';

// ---------------------------------------------------------------------------
// License plans (admin-managed catalog)
// ---------------------------------------------------------------------------
const DEFAULT_PLANS = [
  { name: 'STARTER', priceKes: 2500, durationDays: 30, features: 'Single outlet · core POS + M-Pesa', sortOrder: 1 },
  { name: 'PRO', priceKes: 9500, durationDays: 365, features: 'Multi-outlet sync · stores · cloud backups · priority support', sortOrder: 2 },
  { name: 'ENTERPRISE', priceKes: 25000, durationDays: 365, features: 'Unlimited outlets · dedicated support · custom integrations', sortOrder: 3 },
];

async function listPlans() {
  let existing: any[] = [];
  try {
    existing = await prisma.licensePlan.findMany({
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  } catch {
    return [];
  }
  if (existing.length) return existing;
  for (const plan of DEFAULT_PLANS) {
    await prisma.licensePlan.create({ data: plan }).catch(() => {});
  }
  return prisma.licensePlan
    .findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] })
    .catch(() => []);
}

async function resolvePlan(nameOrId?: string | null) {
  const key = String(nameOrId || '').trim();
  if (!key) return null;
  const plans = await listPlans();
  return (
    plans.find(
      (p: any) => p.active && (p.id === key || p.name.toUpperCase() === key.toUpperCase()),
    ) || null
  );
}

router.get('/admin/plans', requireAdminUser, async (_req: any, res: any) => {
  return res.json({ success: true, plans: await listPlans() });
});

router.post('/admin/plans', requireAdminUser, async (req: any, res: any) => {
  try {
    const name = String(req.body?.name || '').trim().toUpperCase();
    if (!name) return res.status(400).json({ error: 'Plan name is required' });
    const plan = await prisma.licensePlan.create({
      data: {
        name: name.slice(0, 60),
        priceKes: Math.max(0, Number(req.body?.priceKes) || 0),
        durationDays: Math.max(1, Math.min(Number(req.body?.durationDays) || 365, 3650)),
        features: req.body?.features ? String(req.body.features).slice(0, 500) : null,
        active: req.body?.active !== false,
        sortOrder: Number(req.body?.sortOrder) || 0,
      },
    });
    return res.json({ success: true, plan });
  } catch (err: any) {
    if (String(err?.code) === 'P2002') {
      return res.status(409).json({ error: 'A plan with that name already exists' });
    }
    if (isMissingTableError(err)) return res.status(503).json({ error: DB_NOT_READY });
    return res.status(500).json({ error: 'Could not create plan' });
  }
});

router.put('/admin/plans/:id', requireAdminUser, async (req: any, res: any) => {
  try {
    const plan = await prisma.licensePlan.findUnique({ where: { id: req.params.id } });
    if (!plan) return res.status(404).json({ error: 'Plan not found' });
    const data: any = {};
    if (typeof req.body?.name === 'string' && req.body.name.trim()) {
      data.name = req.body.name.trim().toUpperCase().slice(0, 60);
    }
    if (req.body?.priceKes !== undefined) data.priceKes = Math.max(0, Number(req.body.priceKes) || 0);
    if (req.body?.durationDays !== undefined) {
      data.durationDays = Math.max(1, Math.min(Number(req.body.durationDays) || 365, 3650));
    }
    if (req.body?.features !== undefined) {
      data.features = req.body.features ? String(req.body.features).slice(0, 500) : null;
    }
    if (req.body?.active !== undefined) data.active = Boolean(req.body.active);
    if (req.body?.sortOrder !== undefined) data.sortOrder = Number(req.body.sortOrder) || 0;
    const updated = await prisma.licensePlan.update({ where: { id: plan.id }, data });
    return res.json({ success: true, plan: updated });
  } catch (err: any) {
    if (String(err?.code) === 'P2002') {
      return res.status(409).json({ error: 'A plan with that name already exists' });
    }
    if (isMissingTableError(err)) return res.status(503).json({ error: DB_NOT_READY });
    return res.status(500).json({ error: 'Could not update plan' });
  }
});

router.delete('/admin/plans/:id', requireAdminUser, async (req: any, res: any) => {
  const plan = await prisma.licensePlan.findUnique({ where: { id: req.params.id } });
  if (!plan) return res.status(404).json({ error: 'Plan not found' });
  await prisma.licensePlan.update({ where: { id: plan.id }, data: { active: false } });
  return res.json({ success: true });
});

// Vouchers assigned to the signed-in user's email (shown on their dashboard)
router.get('/my-vouchers', async (req: any, res: any) => {
  try {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) return res.status(401).json({ error: 'Unauthorized' });
    const decoded: any = jwt.verify(token, JWT_SECRET);
    let email = String(decoded.email || '').toLowerCase();
    if (!email && decoded.userId) {
      const account = await prisma.user
        .findUnique({ where: { id: decoded.userId }, select: { email: true } })
        .catch(() => null);
      email = String(account?.email || '').toLowerCase();
    }
    if (!email) return res.json({ success: true, vouchers: [], licenses: [] });
    const all = await prisma.licenseVoucher.findMany({
      where: { customerEmail: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const mine = all.filter(
      (v: any) => String(v.customerEmail || '').toLowerCase() === email,
    );
    const myLicenses = await prisma.license
      .findMany({
        where: { customerEmail: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 200,
      })
      .catch(() => []);
    const licenses = (myLicenses as any[])
      .filter((l: any) => String(l.customerEmail || '').toLowerCase() === email)
      .map((l: any) => {
        let licenseToken: string | null = null;
        try {
          licenseToken = signLicense({
            v: 1,
            licenseId: l.id,
            plan: l.plan,
            machineIdHash: l.machineIdHash || '',
            issuedAt: l.issuedAt.toISOString(),
            expiresAt: l.expiresAt.toISOString(),
          });
        } catch {}
        return {
          id: l.id,
          plan: l.plan,
          status: l.status,
          expiresAt: l.expiresAt,
          createdAt: l.createdAt,
          licenseToken,
        };
      });

    return res.json({
      success: true,
      licenses,
      vouchers: mine.map((v: any) => ({
        id: v.id,
        voucherCode: decryptVoucherCode(v.codeEncrypted),
        plan: v.plan,
        durationDays: v.durationDays,
        valueKes: v.valueKes || 0,
        status: v.status,
        createdAt: v.createdAt,
        redeemedAt: v.redeemedAt,
        expiresAt: v.expiresAt,
      })),
    });
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
});

// ---------------------------------------------------------------------------
// Public purchase flow (user-facing license page)
// ---------------------------------------------------------------------------
router.get('/plans', async (_req: any, res: any) => {
  try {
    const plans = await listPlans().catch(() => []);
    return res.json({
      success: true,
      plans: (plans as any[])
        .filter((p: any) => p.active)
        .map((p: any) => ({
          id: p.id,
          name: p.name,
          priceKes: p.priceKes,
          durationDays: p.durationDays,
          features: p.features,
        })),
    });
  } catch {
    return res.json({ success: true, plans: [] });
  }
});

router.post('/voucher/preview', async (req: any, res: any) => {
  try {
    if (rateLimited(`preview:${req.ip || 'unknown'}`)) {
      return res.status(429).json({ valid: false, error: 'Too many attempts. Try again in a minute.' });
    }
    const code = String(req.body?.code || req.body?.voucherCode || '').trim();
    if (!code) return res.json({ valid: false, error: 'Enter a voucher code.' });
    const voucher = await findVoucherByCode(code);
    if (!voucher) return res.json({ valid: false, error: 'That voucher code is not valid.' });
    if (voucher.status === 'REDEEMED') return res.json({ valid: false, error: 'That voucher has already been used.' });
    if (voucher.status === 'REVOKED') return res.json({ valid: false, error: 'That voucher has been revoked.' });
    if (voucher.expiresAt && voucher.expiresAt.getTime() < Date.now()) {
      return res.json({ valid: false, error: 'That voucher has expired.' });
    }
    return res.json({
      valid: true,
      valueKes: Number(voucher.valueKes || 0),
      plan: voucher.plan,
      durationDays: voucher.durationDays,
      expiresAt: voucher.expiresAt,
    });
  } catch {
    return res.status(500).json({ valid: false, error: 'Could not check that voucher.' });
  }
});

router.post('/purchase-with-voucher', async (req: any, res: any) => {
  try {
    if (rateLimited(`purchase:${req.ip || 'unknown'}`)) {
      return res.status(429).json({ error: 'Too many attempts. Try again in a minute.' });
    }
    const plan = await resolvePlan(req.body?.planId || req.body?.plan);
    if (!plan) return res.status(404).json({ error: 'Plan not found.' });
    const voucherCode = String(req.body?.voucherCode || '').trim();
    if (!voucherCode) return res.status(400).json({ error: 'Enter your voucher code.' });
    const voucher = await findVoucherByCode(voucherCode);
    if (!voucher) return res.status(404).json({ error: 'That voucher code is not valid.' });
    if (voucher.status === 'REDEEMED') return res.status(409).json({ error: 'That voucher has already been redeemed.' });
    if (voucher.status === 'REVOKED') return res.status(403).json({ error: 'That voucher has been revoked.' });
    if (voucher.expiresAt && voucher.expiresAt.getTime() < Date.now()) {
      return res.status(403).json({ error: 'That voucher has expired.' });
    }
    const credit = Number(voucher.valueKes || 0);
    const price = Number(plan.priceKes || 0);
    if (credit < price) {
      return res.status(400).json({
        error: `Voucher covers KES ${credit} of KES ${price}. Proceed to checkout for the remaining KES ${price - credit}.`,
        partial: true,
        dueKes: price - credit,
        voucherValueKes: credit,
      });
    }

    const email = req.body?.customerEmail ? String(req.body.customerEmail).slice(0, 160) : voucher.customerEmail || null;
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + plan.durationDays * 86400_000);
    const license = await prisma.license.create({
      data: {
        voucherId: voucher.id,
        plan: plan.name,
        status: 'ACTIVE',
        machineIdHash: null,
        businessName: req.body?.customerName ? String(req.body.customerName).slice(0, 120) : null,
        customerEmail: email,
        paymentRef: `VOUCHER-${voucher.id}`,
        issuedAt,
        expiresAt,
      },
    });
    await prisma.licenseVoucher.update({
      where: { id: voucher.id },
      data: { status: 'REDEEMED', redeemedLicenseId: license.id, redeemedAt: issuedAt },
    });
    const licenseToken = signLicense({
      v: 1,
      licenseId: license.id,
      plan: plan.name,
      machineIdHash: '',
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });
    if (email) {
      void sendLicenseEmail(email, {
        token: licenseToken,
        voucherCode: decryptVoucherCode(voucher.codeEncrypted),
        plan: plan.name,
        durationDays: plan.durationDays,
        expiresAt: expiresAt.toISOString(),
      });
    }
    return res.json({
      success: true,
      licenseToken,
      license: { id: license.id, plan: plan.name, expiresAt: expiresAt.toISOString() },
    });
  } catch (err: any) {
    console.error('[License] Purchase-with-voucher error:', err);
    return res.status(500).json({ error: 'Could not complete the purchase. Try again.' });
  }
});

router.post('/checkout/session-public', async (req: any, res: any) => {
  try {
    if (rateLimited(`session:${req.ip || 'unknown'}`)) {
      return res.status(429).json({ error: 'Too many attempts. Try again in a minute.' });
    }
    const cfg = await getCheckoutConfig();
    if (!cfg.apiKey) {
      return res.status(502).json({ error: 'Checkout is not configured yet.' });
    }
    const plan = await resolvePlan(req.body?.planId || req.body?.plan);
    if (!plan) return res.status(404).json({ error: 'Plan not found' });

    const voucherCode = String(req.body?.voucherCode || '').trim();
    let credit = 0;
    if (voucherCode) {
      const voucher = await findVoucherByCode(voucherCode);
      if (!voucher || voucher.status !== 'UNUSED') {
        return res.status(400).json({ error: 'That voucher is not valid.' });
      }
      if (voucher.expiresAt && voucher.expiresAt.getTime() < Date.now()) {
        return res.status(400).json({ error: 'That voucher has expired.' });
      }
      credit = Number(voucher.valueKes || 0);
    }

    const amount = Math.max(0, Number(plan.priceKes || 0) - credit);
    if (amount <= 0) {
      return res.status(400).json({
        error: 'This voucher covers the full amount — use Activate with voucher instead.',
        fullyCovered: true,
      });
    }

    const session = await createCheckoutSession({
      apiKey: cfg.apiKey,
      payload: {
        amount,
        currency: 'KES',
        description: `WhizPoint POS license (${plan.name}, ${plan.durationDays} days)`,
        customer_name: req.body?.customerName ? String(req.body.customerName).slice(0, 120) : undefined,
        customer_email: req.body?.customerEmail ? String(req.body.customerEmail).slice(0, 160) : undefined,
        customer_phone: req.body?.customerPhone ? String(req.body.customerPhone).slice(0, 30) : undefined,
        success_url: `${publicBase()}/license/success`,
        cancel_url: `${publicBase()}/license/success?status=cancelled`,
        metadata: {
          licensePlan: plan.name,
          durationDays: plan.durationDays,
          voucherCode: voucherCode || '',
          customerEmail: req.body?.customerEmail || '',
          source: 'purchase-page',
        },
      },
    });
    return res.json({
      success: true,
      sessionId: session.sessionId,
      checkoutUrl: session.checkoutUrl,
      status: session.status,
      amountDue: amount,
      voucherCreditKes: credit,
    });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || 'Could not create checkout session' });
  }
});

export default router;
