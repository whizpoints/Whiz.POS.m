import { randomUUID } from 'node:crypto';
import { one, query, run, nowIso, getLocationId, getOutletId } from '../db';
import { round3 } from './money';

export function inventoryFor(productId: string, outletId = getOutletId()) {
  return one<any>(
    'SELECT * FROM "ProductInventory" WHERE productId = ? AND outletId = ? ORDER BY updatedAt DESC LIMIT 1',
    [productId, outletId],
  );
}

export function ensureInventory(productId: string, stock = 0, reorderLevel = 5) {
  const locationId = getLocationId();
  const outletId = getOutletId();
  const existing = inventoryFor(productId, outletId);
  if (existing) return existing;
  const id = randomUUID();
  const now = nowIso();
  run(
    `INSERT INTO "ProductInventory" (id, productId, locationId, outletId, stock, reorderLevel, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, productId, locationId, outletId, stock, reorderLevel, now],
  );
  return inventoryFor(productId, outletId);
}

export function setInventoryStock(productId: string, stock: number, reorderLevel?: number) {
  const locationId = getLocationId();
  const outletId = getOutletId();
  const existing = ensureInventory(productId, 0);
  const now = nowIso();
  if (existing) {
    run(
      'UPDATE "ProductInventory" SET stock = ?, reorderLevel = COALESCE(?, reorderLevel), updatedAt = ? WHERE id = ?',
      [stock, reorderLevel ?? null, now, existing.id],
    );
  } else {
    run(
      `INSERT INTO "ProductInventory" (id, productId, locationId, outletId, stock, reorderLevel, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [randomUUID(), productId, locationId, outletId, stock, reorderLevel ?? 5, now],
    );
  }
}

export function inventoryForBucket(productId: string, locationId: string, outletId: string | null) {
  return outletId
    ? one<any>('SELECT * FROM "ProductInventory" WHERE productId = ? AND locationId = ? AND outletId = ?', [
        productId,
        locationId,
        outletId,
      ])
    : one<any>(
        'SELECT * FROM "ProductInventory" WHERE productId = ? AND locationId = ? AND outletId IS NULL',
        [productId, locationId],
      );
}

export function ensureBucketInventory(
  productId: string,
  locationId: string,
  outletId: string | null,
  stock = 0,
  reorderLevel = 5,
) {
  const existing = inventoryForBucket(productId, locationId, outletId);
  if (existing) return existing;
  const id = randomUUID();
  const now = nowIso();
  run(
    `INSERT INTO "ProductInventory" (id, productId, locationId, outletId, stock, reorderLevel, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, productId, locationId, outletId, stock, reorderLevel, now],
  );
  return inventoryForBucket(productId, locationId, outletId);
}

/** Total stock held anywhere except this till's display shelves. */
export function storeStockTotal(productId: string) {
  const row = one<{ total: number }>(
    'SELECT COALESCE(SUM(stock), 0) AS total FROM "ProductInventory" WHERE productId = ? AND (outletId IS NULL OR outletId <> ?)',
    [productId, getOutletId()],
  );
  return round3(Number(row?.total || 0));
}

export function movementEntries(productId: string, limit = 20) {
  return query<any>(
    `SELECT m.*, p.name AS productName, p.unitLabel
       FROM "StockMovement" m
       JOIN "Product" p ON p.id = m.productId
      WHERE m.productId = ?
      ORDER BY m.timestamp DESC
      LIMIT ?`,
    [productId, limit],
  );
}

export function productWithStock(productId: string) {
  const row = one<any>(
    `SELECT p.*, COALESCE(i.stock, 0) AS stock, COALESCE(i.reorderLevel, p.reorderLevel) AS inventoryReorderLevel
       FROM "Product" p
       LEFT JOIN "ProductInventory" i ON i.productId = p.id AND i.outletId = ?
      WHERE p.id = ?`,
    [getOutletId(), productId],
  );
  if (!row) return row;
  return { ...row, storeStock: storeStockTotal(productId) };
}
