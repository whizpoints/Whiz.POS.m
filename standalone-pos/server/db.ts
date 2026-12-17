import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { SCHEMA_SQL } from './db/schema';
import { getConfigPath, getDataDir, getDbPath } from './paths';
import { seedDatabase } from './seed';

/**
 * If a restore was staged before shutdown (see services/backup.ts), swap the
 * staged database/config into place before SQLite opens anything.
 */
function applyPendingRestore() {
  try {
    const dataDir = getDataDir();
    const flag = path.join(dataDir, 'restore-pending.json');
    if (!fs.existsSync(flag)) return;
    const pending = JSON.parse(fs.readFileSync(flag, 'utf8'));
    const staged =
      pending.stagedDir && fs.existsSync(path.join(pending.stagedDir, 'pos.db'))
        ? pending.stagedDir
        : path.join(dataDir, 'restore-staging');
    if (!fs.existsSync(path.join(staged, 'pos.db'))) {
      fs.rmSync(flag, { force: true });
      return;
    }
    const dbPath = getDbPath();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.rmSync(dbPath + suffix, { force: true });
      } catch {}
    }
    fs.copyFileSync(path.join(staged, 'pos.db'), dbPath);
    const stagedConfig = path.join(staged, 'server-config.json');
    if (fs.existsSync(stagedConfig)) fs.copyFileSync(stagedConfig, getConfigPath());
    fs.rmSync(staged, { recursive: true, force: true });
    fs.rmSync(flag, { force: true });
    console.log('[db] Pending restore applied from backup.');
  } catch (error) {
    console.warn('[db] Could not apply pending restore:', error);
  }
}

function openDatabase(): DatabaseSync {
  applyPendingRestore();
  const dbPath = getDbPath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const database = new DatabaseSync(dbPath);
  database.exec('PRAGMA journal_mode = WAL;');
  database.exec('PRAGMA synchronous = NORMAL;');
  database.exec('PRAGMA busy_timeout = 5000;');
  database.exec('PRAGMA foreign_keys = ON;');
  return database;
}

export const sqliteDb: DatabaseSync = openDatabase();
export const dbPath = getDbPath();

export function initialiseDatabase() {
  sqliteDb.exec(SCHEMA_SQL);
  runMigrations();
  seedDatabase(sqliteDb);
}

function columnExists(table: string, column: string): boolean {
  try {
    const rows = sqliteDb.prepare(`PRAGMA table_info("${table}")`).all() as any[];
    return rows.some((row) => row.name === column);
  } catch {
    return false;
  }
}

function tableExists(table: string): boolean {
  const row = sqliteDb
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
    .get(table) as any;
  return !!row;
}

/**
 * Idempotent upgrades for databases created by an older build.
 * New installs already have every column from schema.ts.
 */
function runMigrations() {
  const add = (table: string, column: string, definition: string) => {
    if (!tableExists(table)) return;
    if (columnExists(table, column)) return;
    try {
      sqliteDb.exec(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${definition};`);
      console.log(`[db] Added ${table}.${column}`);
    } catch (error) {
      console.warn(`[db] Could not add ${table}.${column}:`, error);
    }
  };

  add('User', 'username', 'TEXT');
  add('User', 'pinHash', 'TEXT');
  add('User', 'staffCardTokenHash', 'TEXT');
  add('User', 'staffCardIssuedAt', 'DATETIME');
  add('User', 'isActive', 'INTEGER NOT NULL DEFAULT 1');
  add('User', 'mustChangePin', 'INTEGER NOT NULL DEFAULT 0');
  add('User', 'lastLoginAt', 'DATETIME');
  add('Receipt', 'splitPayments', 'TEXT');
  add('Receipt', 'mpesaCodes', 'TEXT');

  add('Product', 'unitLabel', "TEXT NOT NULL DEFAULT 'pcs'");
  add('Product', 'unitType', "TEXT NOT NULL DEFAULT 'COUNT'");
  add('Product', 'allowDecimal', 'INTEGER NOT NULL DEFAULT 0');
  add('Product', 'isActive', 'INTEGER NOT NULL DEFAULT 1');

  add('StockMovement', 'unitCost', 'REAL');
  add('StockMovement', 'reason', 'TEXT');
  add('StockMovement', 'userId', 'TEXT');

  add('Receipt', 'clientRef', 'TEXT');
  add('Receipt', 'subtotal', 'REAL NOT NULL DEFAULT 0');
  add('Receipt', 'taxAmount', 'REAL NOT NULL DEFAULT 0');
  add('Receipt', 'amountTendered', 'REAL');
  add('Receipt', 'changeAmount', 'REAL');
  add('Receipt', 'paymentReference', 'TEXT');
  add('Receipt', 'cashierId', 'TEXT');
  add('Receipt', 'voidedAt', 'DATETIME');
  add('Receipt', 'voidedBy', 'TEXT');
  add('Receipt', 'voidReason', 'TEXT');

  add('ReceiptItem', 'productId', 'TEXT');
  add('ReceiptItem', 'unitLabel', "TEXT NOT NULL DEFAULT 'pcs'");
  add('ReceiptItem', 'taxRate', 'REAL NOT NULL DEFAULT 16');

  add('MpesaTransaction', 'receiptId', 'TEXT');
  add('MpesaTransaction', 'rawPayload', 'TEXT');

  // The old schema used INTEGER for these columns; SQLite is dynamically typed,
  // so existing numeric values continue to work with decimal quantities.
}

initialiseDatabase();

// ---------------------------------------------------------------------------
// Small query helpers around the synchronous node:sqlite API
// ---------------------------------------------------------------------------
export function query<T = any>(sql: string, params: Array<string | number | null> = []): T[] {
  const statement = sqliteDb.prepare(sql);
  return statement.all(...params) as T[];
}

export function one<T = any>(sql: string, params: Array<string | number | null> = []): T | undefined {
  const statement = sqliteDb.prepare(sql);
  return statement.get(...params) as T | undefined;
}

export function run(
  sql: string,
  params: Array<string | number | null> = [],
): { changes: number; lastInsertRowid: number } {
  const statement = sqliteDb.prepare(sql);
  const result = statement.run(...params) as any;
  return {
    changes: Number(result?.changes ?? 0),
    lastInsertRowid: Number(result?.lastInsertRowid ?? 0),
  };
}

export function tx<T>(fn: () => T): T {
  sqliteDb.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    sqliteDb.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      sqliteDb.exec('ROLLBACK');
    } catch {}
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Business / outlet helpers (single outlet is always id '1')
// ---------------------------------------------------------------------------
let cachedBusinessId: string | null = null;

export function getBusinessId(): string {
  if (cachedBusinessId) return cachedBusinessId;
  const row = one<{ id: string }>('SELECT id FROM "Business" ORDER BY createdAt LIMIT 1');
  cachedBusinessId = row?.id || 'biz-standalone-1';
  return cachedBusinessId;
}

export function getOutletId(): string {
  return '1';
}

export function getLocationId(): string {
  const row = one<{ id: string }>('SELECT id FROM "StoreLocation" ORDER BY createdAt LIMIT 1');
  return row?.id || 'loc-1';
}

export function getBusinessSettings(): Record<string, any> {
  const business = one<{ settings: string }>('SELECT settings FROM "Business" WHERE id = ?', [
    getBusinessId(),
  ]);
  if (!business?.settings) return {};
  try {
    return JSON.parse(business.settings);
  } catch {
    return {};
  }
}

export function updateBusinessSettings(patch: Record<string, any>): Record<string, any> {
  const merged = { ...getBusinessSettings(), ...patch };
  run('UPDATE "Business" SET settings = ?, updatedAt = ? WHERE id = ?', [
    JSON.stringify(merged),
    nowIso(),
    getBusinessId(),
  ]);
  return merged;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function dbInfo() {
  return {
    path: dbPath,
    businessId: getBusinessId(),
    outletId: getOutletId(),
    locationId: getLocationId(),
  };
}
