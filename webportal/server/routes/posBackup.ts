import { Router } from 'express';
import express from 'express';
import prisma from '../db.js';
import {
  putBackupObject,
  listBackupObjects,
  deleteBackupObject,
  getBackupObject,
} from '../services/s3Service.js';

// ---------------------------------------------------------------------------
// POS till backups → R2 (S3-compatible) storage
// ---------------------------------------------------------------------------
// Linked tills upload zipped database backups every 3 hours (see the
// standalone POS backup service). Objects live under
//   pos-backups/<businessId>/<outletId>/<timestamp>.zip
// and anything older than 7 days is pruned on each upload. Authenticated by
// the same API keys the sync endpoints accept (Server / Terminal /
// StoreLocation / Business).

const router = Router();
const RETENTION_DAYS = 7;

type BackupContext = { businessId: string; outletId: string | null; locationId: string | null };

const authenticateBackup = async (req: any, res: any, next: any) => {
  const rawKey =
    req.headers['x-api-key'] ||
    String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim() ||
    null;
  if (!rawKey) return res.status(401).json({ error: 'Missing API key' });
  try {
    const server = await prisma.server.findFirst({ where: { apiKey: rawKey } });
    if (server) {
      req.backupCtx = { businessId: server.businessId, outletId: null, locationId: null };
      return next();
    }
    const terminal = await prisma.terminal.findFirst({ where: { apiKey: rawKey } });
    if (terminal) {
      req.backupCtx = {
        businessId: terminal.businessId,
        outletId: terminal.outletId || null,
        locationId: null,
      };
      return next();
    }
    const storeLoc = await prisma.storeLocation.findFirst({ where: { apiKey: rawKey } });
    if (storeLoc) {
      req.backupCtx = { businessId: storeLoc.businessId, outletId: null, locationId: storeLoc.id };
      return next();
    }
    const business = await prisma.business.findFirst({ where: { apiKey: rawKey } }).catch(() => null);
    if (business) {
      req.backupCtx = { businessId: business.id, outletId: null, locationId: null };
      return next();
    }
  } catch (err) {
    console.error('[POS Backup] Auth DB error:', err);
  }
  return res.status(401).json({ error: 'Invalid API key' });
};

function safeSegment(value: unknown, fallback: string): string {
  const cleaned = String(value || '').trim().replace(/[^A-Za-z0-9_-]/g, '');
  return cleaned || fallback;
}

async function pruneOldBackups(businessId: string) {
  try {
    const cutoff = Date.now() - RETENTION_DAYS * 24 * 3600_000;
    const objects = await listBackupObjects(`pos-backups/${businessId}/`);
    await Promise.all(
      objects
        .filter((obj) => Date.parse(obj.lastModified) < cutoff)
        .map((obj) => deleteBackupObject(obj.key).catch(() => {})),
    );
  } catch {
    // Retention is best-effort; upload success already reported.
  }
}

router.post(
  '/upload',
  express.raw({ type: 'application/zip', limit: '150mb' }),
  authenticateBackup,
  async (req: any, res: any) => {
    try {
      const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!body.length) return res.status(400).json({ error: 'Empty backup payload' });
      const ctx = req.backupCtx as BackupContext;
      const outlet = safeSegment(req.headers['x-outlet-id'], ctx.outletId || 'main');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const key = `pos-backups/${ctx.businessId}/${outlet}/${stamp}.zip`;
      await putBackupObject(key, body);
      void pruneOldBackups(ctx.businessId);
      res.json({ success: true, key, size: body.length });
    } catch (err: any) {
      console.error('[POS Backup] Upload error:', err);
      res.status(502).json({ error: err.message || 'Backup upload failed' });
    }
  },
);

router.get('/list', authenticateBackup, async (req: any, res: any) => {
  try {
    const ctx = req.backupCtx as BackupContext;
    const backups = await listBackupObjects(`pos-backups/${ctx.businessId}/`);
    res.json({ success: true, backups });
  } catch (err: any) {
    res.status(502).json({ error: err.message || 'Could not list backups' });
  }
});

router.get('/download', authenticateBackup, async (req: any, res: any) => {
  try {
    const ctx = req.backupCtx as BackupContext;
    const key = String(req.query.key || '');
    if (!key.startsWith(`pos-backups/${ctx.businessId}/`)) {
      return res.status(400).json({ error: 'Invalid backup key' });
    }
    const buffer = await getBackupObject(key);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${key.split('/').pop()}"`);
    res.send(buffer);
  } catch (err: any) {
    res.status(502).json({ error: err.message || 'Backup download failed' });
  }
});

export default router;
