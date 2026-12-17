import path from 'node:path';
import fs from 'node:fs';

/**
 * Writable root for the POS database, configuration, logs and backups.
 * Electron main sets WHIZPOS_DATA_DIR before starting the server. In plain
 * Node (development or smoke tests) it defaults to ./data next to the app.
 */
export function getDataDir(): string {
  const dir = process.env.WHIZPOS_DATA_DIR
    ? path.resolve(process.env.WHIZPOS_DATA_DIR)
    : path.join(process.cwd(), 'data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDbPath(): string {
  if (process.env.DB_PATH) return path.resolve(process.env.DB_PATH);
  return path.join(getDataDir(), 'pos.db');
}

export function getConfigPath(): string {
  return path.join(getDataDir(), 'server-config.json');
}

export function getLogsDir(): string {
  const dir = path.join(getDataDir(), 'logs');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getBackupsDir(): string {
  const dir = path.join(getDataDir(), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getDataDirInfo() {
  return {
    dataDir: getDataDir(),
    dbPath: getDbPath(),
    configPath: getConfigPath(),
    logsDir: getLogsDir(),
    backupsDir: getBackupsDir(),
  };
}
