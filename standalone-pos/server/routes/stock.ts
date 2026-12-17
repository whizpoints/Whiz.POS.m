import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { one, query, run, nowIso, getBusinessId, getLocationId, getOutletId } from '../db';
import { authenticate, requireRole } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { round2, round3, toNumber } from '../utils/money';
import { ensureBucketInventory, ensureInventory, inventoryFor, productWithStock } from '../utils/inventory';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

function resolveProduct(productId?: string, barcode?: string) {
  if (productId) return one<any>('SELECT * FROM "Product" WHERE id = ?', [productId]);
  if (barcode) return one<any>('SELECT * FROM "Product" WHERE barcode = ?', [String(barcode).trim()]);
  return null;
}

router.get(
  '/low-stock',
  asyncHandler(async (_req, res) => {
    const rows = query<any>(
      `SELECT p.id, p.name, p.sku, p.barcode, p.unitLabel, p.price, p.reorderLevel,
              COALESCE(i.stock, 0) AS stock
         FROM "Product" p
         LEFT JOIN "ProductInventory" i ON i.productId = p.id AND i.outletId = ?
        WHERE p.isActive = 1 AND COALESCE(i.stock, 0) <= COALESCE(i.reorderLevel, p.reorderLevel)
        ORDER BY (COALESCE(i.stock,0) - COALESCE(i.reorderLevel,p.reorderLevel)) ASC, p.name`,
      [getOutletId()],
    );
    res.json(
      rows.map((row) => ({
        ...row,
        stock: round3(Number(row.stock || 0)),
        reorderLevel: round3(Number(row.reorderLevel || 0)),
      })),
    );
  }),
);

router.get(
  '/movements',
  asyncHandler(async (req: any, res) => {
    const clauses: string[] = ['m.businessId = ?'];
    const params: Array<string | number> = [getBusinessId()];
    if (req.query.productId) {
      clauses.push('m.productId = ?');
      params.push(String(req.query.productId));
    }
    if (req.query.type && req.query.type !== 'ALL') {
      clauses.push('m.type = ?');
      params.push(String(req.query.type).toUpperCase());
    }
    if (req.query.from) {
      clauses.push('m.timestamp >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      clauses.push('m.timestamp <= ?');
      params.push(String(req.query.to));
    }
    if (req.query.search) {
      const like = `%${String(req.query.search).trim()}%`;
      clauses.push('(p.name LIKE ? OR m.reference LIKE ? OR m.reason LIKE ?)');
      params.push(like, like, like);
    }
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    params.push(limit);

    const rows = query<any>(
      `SELECT m.*, p.name AS productName, p.unitLabel, p.sku
         FROM "StockMovement" m
         JOIN "Product" p ON p.id = m.productId
        WHERE ${clauses.join(' AND ')}
        ORDER BY m.timestamp DESC
        LIMIT ?`,
      params,
    );
    res.json(
      rows.map((row) => ({
        ...row,
        quantity: round3(Number(row.quantity || 0)),
        unitCost: row.unitCost === null ? null : round2(Number(row.unitCost || 0)),
      })),
    );
  }),
);

// ---------------------------------------------------------------------------
// Stores (backroom stock locations) vs display shelves
// ---------------------------------------------------------------------------
// Goods can be received into a STORE (backroom) instead of the display
// shelves. The till only sells from display stock; store stock is moved to
// the shelves with transfers. Stores sync down from the webportal locations.
router.get(
  '/stores',
  asyncHandler(async (_req, res) => {
    const stores = query<any>('SELECT * FROM "StoreLocation" ORDER BY name COLLATE NOCASE').map(
      (row) => ({ id: row.id, name: row.name, address: row.address, kind: 'store' }),
    );
    res.json([{ id: '__display__', name: 'Display shelves (this till)', kind: 'display' }, ...stores]);
  }),
);

router.post(
  '/stores',
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req: any, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) throw httpError(400, 'Enter a name for the store.');
    const id = randomUUID();
    const now = nowIso();
    run(
      'INSERT INTO "StoreLocation" (id, businessId, name, address, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
      [id, getBusinessId(), name, String(req.body?.address || '').trim() || null, now, now],
    );
    res
      .status(201)
      .json({ success: true, store: one<any>('SELECT * FROM "StoreLocation" WHERE id = ?', [id]) });
  }),
);

function resolveBucket(id: unknown): { locationId: string; outletId: string | null; label: string } {
  const raw = String(id || '').trim();
  if (!raw || raw === '__display__') {
    return { locationId: getLocationId(), outletId: getOutletId(), label: 'Display shelves' };
  }
  const store = one<any>('SELECT * FROM "StoreLocation" WHERE id = ?', [raw]);
  if (!store) throw httpError(400, 'That store does not exist.');
  return { locationId: store.id, outletId: null, label: store.name };
}

// ---------------------------------------------------------------------------
// Receive stock (known barcode or product)
// ---------------------------------------------------------------------------
router.post(
  '/receive',
  requireRole('ADMIN', 'MANAGER', 'STOCK'),
  asyncHandler(async (req: any, res) => {
    const { productId, barcode, quantity, unitCost, reference, reason, storeLocationId } = req.body || {};
    const product = resolveProduct(productId, barcode);
    if (!product) throw httpError(404, 'Product not found for receiving.');

    const qty = round3(toNumber(quantity, 0));
    if (!(qty > 0)) throw httpError(400, 'Enter a quantity greater than zero.');

    const businessId = getBusinessId();
    const locationId = getLocationId();
    const outletId = getOutletId();
    const now = nowIso();
    const destination = resolveBucket(storeLocationId);
    const isStoreDest = destination.outletId === null;
    const inventory = isStoreDest
      ? ensureBucketInventory(product.id, destination.locationId, null, 0)
      : ensureInventory(product.id, 0);
    const newStock = round3(Number(inventory.stock || 0) + qty);

    run('UPDATE "ProductInventory" SET stock = ?, updatedAt = ? WHERE id = ?', [
      newStock,
      now,
      inventory.id,
    ]);
    if (unitCost !== undefined && unitCost !== null && unitCost !== '') {
      run('UPDATE "Product" SET costPrice = ?, updatedAt = ? WHERE id = ?', [
        round2(toNumber(unitCost, 0)),
        now,
        product.id,
      ]);
    }
    run(
      `INSERT INTO "StockMovement"
        (id, businessId, productId, locationId, outletId, type, quantity, unitCost, reference, reason, userId, timestamp, updatedAt)
       VALUES (?, ?, ?, ?, ?, 'RECEIVE', ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        businessId,
        product.id,
        destination.locationId,
        destination.outletId,
        qty,
        unitCost === undefined || unitCost === null || unitCost === '' ? null : round2(toNumber(unitCost, 0)),
        String(reference || '').trim() || null,
        String(reason || 'Stock received').trim(),
        req.user.userId,
        now,
        now,
      ],
    );

    recordAudit({
      action: 'STOCK_RECEIVED',
      entityType: 'Product',
      entityId: product.id,
      productId: product.id,
      productName: product.name,
      quantity: qty,
      amount:
        unitCost === undefined || unitCost === null || unitCost === ''
          ? null
          : round2(toNumber(unitCost, 0) * qty),
      reason: String(reason || 'Stock received').trim(),
      cashierId: req.user.userId,
      cashierName: req.user.name,
      businessId,
      metadata: { reference: reference || null, resultingStock: newStock, destination: destination.label },
    });

    res.json({
      success: true,
      product: productWithStock(product.id),
      previousStock: round3(Number(inventory.stock || 0)),
      newStock,
      quantity: qty,
      destination: destination.label,
      destinationStock: newStock,
    });
  }),
);

// ---------------------------------------------------------------------------
// Adjust stock to an absolute count (manager / admin)
// ---------------------------------------------------------------------------
router.post(
  '/adjust',
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req: any, res) => {
    const { productId, barcode, newStock, reason } = req.body || {};
    const product = resolveProduct(productId, barcode);
    if (!product) throw httpError(404, 'Product not found.');

    const target = round3(toNumber(newStock, NaN));
    if (!Number.isFinite(target) || target < 0) throw httpError(400, 'Enter a valid stock count.');

    const inventory = ensureInventory(product.id, 0);
    const previous = round3(Number(inventory.stock || 0));
    const delta = round3(target - previous);
    if (Math.abs(delta) < 0.0001) {
      return res.json({ success: true, product: productWithStock(product.id), previousStock: previous, newStock: target });
    }

    const now = nowIso();
    run('UPDATE "ProductInventory" SET stock = ?, updatedAt = ? WHERE id = ?', [
      target,
      now,
      inventory.id,
    ]);
    run(
      `INSERT INTO "StockMovement"
        (id, businessId, productId, locationId, outletId, type, quantity, reference, reason, userId, timestamp, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        randomUUID(),
        getBusinessId(),
        product.id,
        getLocationId(),
        getOutletId(),
        delta >= 0 ? 'ADJUSTMENT_UP' : 'ADJUSTMENT_DOWN',
        Math.abs(delta),
        `ADJ-${Date.now()}`,
        String(reason || 'Stock adjustment').trim(),
        req.user.userId,
        now,
        now,
      ],
    );

    recordAudit({
      action: 'STOCK_ADJUSTED',
      entityType: 'Product',
      entityId: product.id,
      productId: product.id,
      productName: product.name,
      quantity: delta,
      reason: String(reason || 'Stock adjustment').trim(),
      cashierId: req.user.userId,
      cashierName: req.user.name,
      businessId: getBusinessId(),
      metadata: { previous, target },
    });

    res.json({ success: true, product: productWithStock(product.id), previousStock: previous, newStock: target });
  }),
);

// ---------------------------------------------------------------------------
// Transfer stock between display shelves and stores
// ---------------------------------------------------------------------------
router.post(
  '/transfer',
  requireRole('ADMIN', 'MANAGER', 'STOCK'),
  asyncHandler(async (req: any, res) => {
    const { productId, barcode, fromId, toId, quantity, reason } = req.body || {};
    const product = resolveProduct(productId, barcode);
    if (!product) throw httpError(404, 'Product not found.');

    const qty = round3(toNumber(quantity, 0));
    if (!(qty > 0)) throw httpError(400, 'Enter a quantity greater than zero.');

    const from = resolveBucket(fromId);
    const to = resolveBucket(toId);
    if (from.locationId === to.locationId && from.outletId === to.outletId) {
      throw httpError(400, 'Choose two different places to move stock between.');
    }

    const fromInv = ensureBucketInventory(product.id, from.locationId, from.outletId, 0);
    const fromStock = Number(fromInv.stock || 0);
    if (fromStock + 0.0001 < qty) {
      throw httpError(400, `Only ${fromStock} available in ${from.label}.`);
    }
    const toInv = ensureBucketInventory(product.id, to.locationId, to.outletId, 0);
    const businessId = getBusinessId();
    const now = nowIso();
    const transferReason = String(reason || `Transfer: ${from.label} → ${to.label}`).trim();
    const reference = `TRF-${Date.now()}`;

    run('UPDATE "ProductInventory" SET stock = ?, updatedAt = ? WHERE id = ?', [
      round3(fromStock - qty),
      now,
      fromInv.id,
    ]);
    run('UPDATE "ProductInventory" SET stock = ?, updatedAt = ? WHERE id = ?', [
      round3(Number(toInv.stock || 0) + qty),
      now,
      toInv.id,
    ]);
    const insertMovement = (bucket: typeof from, type: string) =>
      run(
        `INSERT INTO "StockMovement"
           (id, businessId, productId, locationId, outletId, type, quantity, reference, reason, userId, timestamp, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          businessId,
          product.id,
          bucket.locationId,
          bucket.outletId,
          type,
          qty,
          reference,
          transferReason,
          req.user.userId,
          now,
          now,
        ],
      );
    insertMovement(from, 'TRANSFER_OUT');
    insertMovement(to, 'TRANSFER_IN');

    recordAudit({
      action: 'STOCK_TRANSFERRED',
      entityType: 'Product',
      entityId: product.id,
      productId: product.id,
      productName: product.name,
      quantity: qty,
      reason: transferReason,
      cashierId: req.user.userId,
      cashierName: req.user.name,
      businessId,
      metadata: { from: from.label, to: to.label, reference },
    });

    res.json({
      success: true,
      product: productWithStock(product.id),
      fromStock: round3(fromStock - qty),
      toStock: round3(Number(toInv.stock || 0) + qty),
      quantity: qty,
    });
  }),
);

export default router;
