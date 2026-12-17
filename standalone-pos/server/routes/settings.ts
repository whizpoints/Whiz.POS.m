import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { one, run, nowIso, getBusinessId, getBusinessSettings, updateBusinessSettings, dbPath } from '../db';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { getBackupsDir } from '../paths';
import { round2, toNumber } from '../utils/money';

const router = Router();
router.use(authenticate);

function businessPayload() {
  const business = one<any>('SELECT * FROM "Business" WHERE id = ?', [getBusinessId()]);
  const outlet = one<any>('SELECT * FROM "Outlet" WHERE id = ?', ['1']);
  const location = one<any>('SELECT * FROM "StoreLocation" ORDER BY createdAt LIMIT 1');
  let settings: Record<string, any> = {};
  try {
    settings = JSON.parse(business?.settings || '{}');
  } catch {
    settings = {};
  }
  return {
    business: business
      ? {
          id: business.id,
          name: business.name,
          email: business.email,
          kraPin: business.kraPin,
          settings,
        }
      : null,
    outlet: outlet ? { id: outlet.id, name: outlet.name } : null,
    location: location ? { id: location.id, name: location.name, address: location.address } : null,
    settings,
  };
}

router.get('/business', requireAdmin, (_req, res) => res.json(businessPayload()));

router.put(
  '/business',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { name, email, kraPin, phone, address, settings } = req.body || {};
    const updates: Record<string, any> = {};

    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) throw httpError(400, 'Business name cannot be empty.');
      updates.name = trimmed;
    }
    if (email !== undefined) updates.email = String(email).trim() || 'admin@whizpoint.local';
    if (kraPin !== undefined) updates.kraPin = String(kraPin).trim() || null;

    if (Object.keys(updates).length) {
      updates.updatedAt = nowIso();
      const columns = Object.keys(updates);
      run(
        `UPDATE "Business" SET ${columns.map((c) => `"${c}" = ?`).join(', ')} WHERE id = ?`,
        [...columns.map((c) => updates[c]), getBusinessId()],
      );
    }

    if (settings && typeof settings === 'object') {
      const patch: Record<string, any> = { ...settings };
      if (patch.vatRate !== undefined) patch.vatRate = toNumber(patch.vatRate, 16);
      updateBusinessSettings(patch);
    }
    if (phone !== undefined || address !== undefined) {
      const patch: Record<string, any> = {};
      if (phone !== undefined) patch.phone = String(phone);
      if (address !== undefined) patch.address = String(address);
      updateBusinessSettings(patch);
    }

    const outlet = one<any>('SELECT * FROM "Outlet" WHERE id = ?', ['1']);
    if (outlet && req.body?.outletName) {
      run('UPDATE "Outlet" SET name = ?, updatedAt = ? WHERE id = ?', [
        String(req.body.outletName).trim() || outlet.name,
        nowIso(),
        outlet.id,
      ]);
    }
    if (req.body?.locationName) {
      const location = one<any>('SELECT * FROM "StoreLocation" ORDER BY createdAt LIMIT 1');
      if (location) {
        run('UPDATE "StoreLocation" SET name = ?, updatedAt = ? WHERE id = ?', [
          String(req.body.locationName).trim() || location.name,
          nowIso(),
          location.id,
        ]);
      }
    }

    res.json(businessPayload());
  }),
);

// ---------------------------------------------------------------------------
// Settings tabs (tax, receipt, printing, stock rules) are stored in the
// Business.settings JSON document so they travel with the sync payload.
// ---------------------------------------------------------------------------
router.get('/general', requireAdmin, (_req, res) => {
  const settings = getBusinessSettings();
  const business = one<any>('SELECT * FROM "Business" WHERE id = ?', [getBusinessId()]);
  res.json({
    businessName: business?.name,
    kraPin: business?.kraPin,
    email: business?.email,
    currency: settings.currency || 'KES',
    vatRate: Number(settings.vatRate ?? 16),
    receiptPrefix: settings.receiptPrefix || 'INV',
    receiptHeader: settings.receiptHeader || '',
    receiptFooter: settings.receiptFooter || 'Thank you for shopping with us!',
    phone: settings.phone || '',
    address: settings.address || '',
    printerName: settings.printerName || '',
    silentPrint: settings.silentPrint === true,
    autoPrintReceipt: settings.autoPrintReceipt !== false,
    printerPaperWidth: Number(settings.printerPaperWidth) === 58 ? 58 : 80,
    showDeveloperFooter: settings.showDeveloperFooter !== false,
    mpesaTill: settings.mpesaTill || '',
    mpesaPaybill: settings.mpesaPaybill || '',
    mpesaAccountNumber: settings.mpesaAccountNumber || '',
    allowNegativeStock: settings.allowNegativeStock === true,
    lowStockAlerts: settings.lowStockAlerts !== false,
    autoSync: settings.autoSync !== false,
    idleLogoutMinutes: Number(settings.idleLogoutMinutes ?? 5),
  });
});

/**
 * Till-level print preferences. Any signed-in till user (including cashiers)
 * may flip auto-print / silent-print from the POS top bar or checkout modal;
 * these keys stay synced with the admin Settings screen.
 */
router.put(
  '/print-prefs',
  asyncHandler(async (req: any, res) => {
    const body = req.body || {};
    const patch: Record<string, any> = {};
    if (body.autoPrintReceipt !== undefined) patch.autoPrintReceipt = !!body.autoPrintReceipt;
    if (body.silentPrint !== undefined) patch.silentPrint = !!body.silentPrint;
    if (body.printerName !== undefined) patch.printerName = String(body.printerName);
    if (body.printerPaperWidth !== undefined) {
      patch.printerPaperWidth = Number(body.printerPaperWidth) === 58 ? 58 : 80;
    }
    updateBusinessSettings(patch);
    const settings = getBusinessSettings();
    res.json({
      success: true,
      settings: {
        autoPrintReceipt: settings.autoPrintReceipt !== false,
        silentPrint: settings.silentPrint === true,
        printerName: settings.printerName || '',
        printerPaperWidth: Number(settings.printerPaperWidth) === 58 ? 58 : 80,
      },
    });
  }),
);

router.put(
  '/general',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const patch: Record<string, any> = {};
    const allowedNumbers = ['vatRate', 'printerPaperWidth', 'idleLogoutMinutes'];
    const allowedBooleans = [
      'silentPrint',
      'autoPrintReceipt',
      'showDeveloperFooter',
      'allowNegativeStock',
      'lowStockAlerts',
      'autoSync',
    ];
    const allowedStrings = [
      'currency',
      'receiptPrefix',
      'receiptHeader',
      'receiptFooter',
      'phone',
      'address',
      'printerName',
      'mpesaTill',
      'mpesaPaybill',
      'mpesaAccountNumber',
    ];

    for (const key of allowedNumbers) {
      if (body[key] !== undefined) {
        patch[key] =
          key === 'printerPaperWidth'
            ? Number(body[key]) === 58
              ? 58
              : 80
            : key === 'idleLogoutMinutes'
              ? Math.min(120, Math.max(0, Math.round(toNumber(body[key], 5))))
              : toNumber(body[key], 16);
      }
    }
    for (const key of allowedBooleans) {
      if (body[key] !== undefined) patch[key] = !!body[key];
    }
    for (const key of allowedStrings) {
      if (body[key] !== undefined) patch[key] = String(body[key]);
    }

    if (body.businessName !== undefined) {
      const name = String(body.businessName).trim();
      if (!name) throw httpError(400, 'Business name cannot be empty.');
      run('UPDATE "Business" SET name = ?, updatedAt = ? WHERE id = ?', [name, nowIso(), getBusinessId()]);
    }
    if (body.kraPin !== undefined) {
      run('UPDATE "Business" SET kraPin = ?, updatedAt = ? WHERE id = ?', [
        String(body.kraPin).trim() || null,
        nowIso(),
        getBusinessId(),
      ]);
    }

    updateBusinessSettings(patch);
    res.json({ success: true, settings: getBusinessSettings() });
  }),
);

// ---------------------------------------------------------------------------
// Backup / restore
// ---------------------------------------------------------------------------
router.get(
  '/backups',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const dir = getBackupsDir();
    const files = fs
      .readdirSync(dir)
      .filter((file) => file.endsWith('.db'))
      .map((file) => {
        const full = path.join(dir, file);
        const stat = fs.statSync(full);
        return { file, size: stat.size, createdAt: stat.mtime.toISOString() };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json(files);
  }),
);

router.post(
  '/backup',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const dir = getBackupsDir();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(dir, `pos-backup-${stamp}.db`);
    run('PRAGMA wal_checkpoint(TRUNCATE)');
    fs.copyFileSync(dbPath, target);
    const stat = fs.statSync(target);
    res.json({ success: true, file: path.basename(target), size: stat.size, createdAt: stat.mtime.toISOString() });
  }),
);

router.get(
  '/stats',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const counts = {
      products: Number(one<{ count: number }>('SELECT COUNT(*) AS count FROM "Product"')?.count || 0),
      users: Number(one<{ count: number }>('SELECT COUNT(*) AS count FROM "User"')?.count || 0),
      receipts: Number(one<{ count: number }>('SELECT COUNT(*) AS count FROM "Receipt"')?.count || 0),
      movements: Number(one<{ count: number }>('SELECT COUNT(*) AS count FROM "StockMovement"')?.count || 0),
    };
    const totals = one<any>('SELECT COALESCE(SUM(totalAmount),0) AS revenue FROM "Receipt" WHERE status <> \'VOIDED\'');
    let size = 0;
    try {
      size = fs.statSync(dbPath).size;
    } catch {}
    res.json({ counts, revenue: round2(Number(totals?.revenue || 0)), databaseSize: size, dbPath });
  }),
);

export default router;
