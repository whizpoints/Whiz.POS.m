import { Router } from 'express';
import express from 'express';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { isLinked } from '../config';
import {
  createBackupFile,
  downloadRemoteBackup,
  listLocalBackups,
  listRemoteBackups,
  runBackup,
  stageRestore,
} from '../services/backup';

const router = Router();
router.use(authenticate, requireAdmin);

function scheduleRestart() {
  setTimeout(() => process.exit(0), 1200);
}

router.post(
  '/run',
  asyncHandler(async (_req, res) => {
    const result = await runBackup();
    res.json({ success: true, linked: isLinked(), ...result });
  }),
);

router.get(
  '/list',
  asyncHandler(async (_req, res) => {
    let remote: any[] | null = null;
    let remoteError: string | null = null;
    if (isLinked()) {
      try {
        remote = await listRemoteBackups();
      } catch (err: any) {
        remoteError = err?.message || 'Could not reach the backoffice backup storage.';
      }
    }
    res.json({
      success: true,
      linked: isLinked(),
      local: listLocalBackups(),
      remote,
      remoteError,
    });
  }),
);

router.post(
  '/restore-upload',
  express.raw({ type: 'application/zip', limit: '200mb' }),
  asyncHandler(async (req: any, res) => {
    const body: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!body.length) throw httpError(400, 'No backup file was received.');
    // Safety snapshot first, so a bad restore can never strand the till.
    const safety = createBackupFile();
    try {
      stageRestore(body);
    } catch (err: any) {
      throw httpError(400, err?.message || 'That backup file could not be used.');
    }
    res.json({ success: true, restartRequired: true, safetyBackup: safety.name });
    scheduleRestart();
  }),
);

router.post(
  '/restore',
  asyncHandler(async (req, res) => {
    const key = String(req.body?.key || '').trim();
    if (!key) throw httpError(400, 'Choose a backup to restore.');
    if (!isLinked()) throw httpError(400, 'Link this POS to a backoffice to restore from cloud backups.');
    let buffer: Buffer;
    try {
      buffer = await downloadRemoteBackup(key);
    } catch (err: any) {
      throw httpError(502, err?.message || 'Backup download failed.');
    }
    const safety = createBackupFile();
    try {
      stageRestore(buffer);
    } catch (err: any) {
      throw httpError(400, err?.message || 'That backup file could not be used.');
    }
    res.json({ success: true, restartRequired: true, safetyBackup: safety.name });
    scheduleRestart();
  }),
);

export default router;
