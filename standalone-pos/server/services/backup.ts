import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import AdmZip from 'adm-zip';
import { sqliteDb, nowIso } from '../db';
import { getConfigPath, getDataDir } from '../paths';
import { isLinked, loadConfig, saveConfig } from '../config';
import { ensureCloudBusinessId } from '../routes/mpesa';

// ---------------------------------------------------------------------------
// Backup service: consistent ZIP snapshots of the till database, uploaded
// to the backoffice R2 bucket every 3 hours (7-day retention server-side),
// plus restore staging (applied on next boot — see db.ts).
// ---------------------------------------------------------------------------

const BACKUP_INTERVAL_MS = 3 * 3600_000;
const LOCAL_KEEP = 5;

function backupsDir(): string {
  const dir = path.join(getDataDir(), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function pruneLocalBackups(dir: string) {
  try {
    const files = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith('whizpoint-pos-backup-') && name.endsWith('.zip'))
      .map((name) => {
        const full = path.join(dir, name);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    for (const file of files.slice(LOCAL_KEEP)) {
      try {
        fs.unlinkSync(file.full);
      } catch {}
    }
  } catch {}
}

export function createBackupFile(): { path: string; name: string; size: number } {
  const dir = backupsDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `whizpoint-pos-backup-${stamp}.zip`;
  const zipPath = path.join(dir, name);
  const snapshotPath = path.join(dir, `.snapshot-${stamp}.db`);
  sqliteDb.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}'`);
  try {
    const zip = new AdmZip();
    zip.addLocalFile(snapshotPath, '', 'pos.db');
    if (fs.existsSync(getConfigPath())) zip.addLocalFile(getConfigPath(), '', 'server-config.json');
    zip.addFile(
      'manifest.json',
      Buffer.from(
        JSON.stringify(
          {
            app: 'whizpoint-standalone-pos',
            version: '1.0.0',
            createdAt: new Date().toISOString(),
            outletId: loadConfig().cloudOutletId || null,
            cloudBusinessId: loadConfig().cloudBusinessId || null,
          },
          null,
          2,
        ),
      ),
    );
    zip.writeZip(zipPath);
  } finally {
    try {
      fs.unlinkSync(snapshotPath);
    } catch {}
  }
  pruneLocalBackups(dir);
  return { path: zipPath, name, size: fs.statSync(zipPath).size };
}

export function listLocalBackups() {
  const dir = backupsDir();
  return fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('whizpoint-pos-backup-') && name.endsWith('.zip'))
    .map((name) => {
      const stat = fs.statSync(path.join(dir, name));
      return { name, size: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

async function backofficeRequest(pathname: string, init: RequestInit = {}): Promise<any> {
  const cfg = loadConfig();
  const response = await fetch(`${cfg.backofficeUrl.replace(/\/+$/, '')}${pathname}`, {
    ...init,
    headers: {
      'x-api-key': cfg.apiKey,
      Authorization: `Bearer ${cfg.apiKey}`,
      ...((init.headers as any) || {}),
    },
  });
  return response;
}

export async function uploadBackupFile(zipPath: string): Promise<{ key: string; size: number }> {
  if (!isLinked()) throw new Error('This POS is not linked to a backoffice.');
  await ensureCloudBusinessId();
  const cfg = loadConfig();
  if (!cfg.cloudBusinessId) throw new Error('Backoffice business could not be resolved yet.');
  const body = fs.readFileSync(zipPath);
  const response = await backofficeRequest('/api/pos-backup/upload', {
    method: 'POST',
    headers: { 'content-type': 'application/zip', 'x-outlet-id': cfg.cloudOutletId || 'main' },
    body,
    signal: AbortSignal.timeout(180_000),
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || `Backup upload failed (${response.status}).`);
  return { key: data.key, size: data.size ?? body.length };
}

export async function listRemoteBackups(): Promise<any[]> {
  if (!isLinked()) return [];
  const response = await backofficeRequest('/api/pos-backup/list', {
    signal: AbortSignal.timeout(30_000),
  });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || `Could not list remote backups (${response.status}).`);
  return Array.isArray(data.backups) ? data.backups : [];
}

export async function downloadRemoteBackup(key: string): Promise<Buffer> {
  const response = await backofficeRequest(
    `/api/pos-backup/download?key=${encodeURIComponent(key)}`,
    { signal: AbortSignal.timeout(180_000) },
  );
  if (!response.ok) {
    const data: any = await response.json().catch(() => ({}));
    throw new Error(data?.error || `Backup download failed (${response.status}).`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Validate and stage a restore. The swap itself happens on next boot
 * (db.ts applyPendingRestore), so we can exit cleanly right after staging.
 */
export function stageRestore(zipBuffer: Buffer): { stagedDir: string } {
  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw new Error('That file is not a valid ZIP backup.');
  }
  const byName = new Map(zip.getEntries().map((entry) => [entry.entryName.replace(/\\/g, '/'), entry]));
  if (!byName.has('pos.db')) {
    throw new Error('That file is not a WhizPoint POS backup (pos.db is missing).');
  }
  const staging = path.join(getDataDir(), 'restore-staging');
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  for (const allowed of ['pos.db', 'server-config.json', 'manifest.json']) {
    const entry = byName.get(allowed);
    if (entry) fs.writeFileSync(path.join(staging, allowed), entry.getData());
  }
  const check = new DatabaseSync(path.join(staging, 'pos.db'), { readOnly: true });
  try {
    const rows = check.prepare('PRAGMA integrity_check').all() as any[];
    const verdict = rows[0] ? String(Object.values(rows[0])[0]) : '';
    if (verdict !== 'ok') {
      throw new Error('Backup database failed its integrity check — the file may be corrupted.');
    }
    const tables = check
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'Receipt'")
      .all();
    if (!tables.length) {
      throw new Error('That database does not look like a WhizPoint POS backup.');
    }
  } finally {
    check.close();
  }
  fs.writeFileSync(
    path.join(getDataDir(), 'restore-pending.json'),
    JSON.stringify({ stagedDir: staging, createdAt: nowIso() }),
  );
  return { stagedDir: staging };
}

export async function runBackup(): Promise<{
  local: { name: string; size: number };
  uploaded: boolean;
  key?: string;
  error?: string;
}> {
  const local = createBackupFile();
  let uploaded = false;
  let key: string | undefined;
  let error: string | undefined;
  if (isLinked()) {
    try {
      const result = await uploadBackupFile(local.path);
      uploaded = true;
      key = result.key;
    } catch (err: any) {
      error = err?.message || 'Upload failed';
    }
  }
  if (uploaded || !isLinked()) saveConfig({ lastBackupAt: nowIso() });
  return { local: { name: local.name, size: local.size }, uploaded, key, error };
}

let schedulerTimer: NodeJS.Timeout | null = null;

export function startBackupScheduler() {
  if (schedulerTimer) return;
  const check = async () => {
    try {
      const cfg = loadConfig();
      const last = cfg.lastBackupAt ? Date.parse(cfg.lastBackupAt) : 0;
      if (!last || Date.now() - last > BACKUP_INTERVAL_MS) await runBackup();
    } catch {}
  };
  const kick = setTimeout(() => void check(), 15_000);
  kick.unref?.();
  schedulerTimer = setInterval(() => void check(), 30 * 60_000);
  schedulerTimer.unref?.();
}
