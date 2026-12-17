import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { one, query, run, tx, nowIso, getBusinessId, getLocationId, getOutletId } from '../db';
import { authenticate, requireAdmin, requireRole } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { barcodeVariants, normalizeBarcode, round2, round3, toNumber } from '../utils/money';
import { ensureInventory, inventoryFor, productWithStock } from '../utils/inventory';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

const UNITS = ['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'box', 'dozen'];
const UNIT_TYPES = ['COUNT', 'WEIGHT', 'VOLUME'];

function mapProduct(row: any) {
  return {
    ...row,
    price: Number(row.price || 0),
    costPrice: row.costPrice === null ? null : Number(row.costPrice || 0),
    taxRate: Number(row.taxRate || 0),
    stock: round3(Number(row.stock || 0)),
    reorderLevel: Number(row.reorderLevel || 0),
    allowDecimal: Number(row.allowDecimal) === 1,
    isActive: Number(row.isActive ?? 1) === 1,
  };
}

function productList(filters: { search?: string; category?: string; includeInactive?: boolean; limit?: number }) {
  const clauses: string[] = [];
  const params: Array<string | number> = [getOutletId()];
  if (!filters.includeInactive) clauses.push('p.isActive = 1');
  if (filters.search) {
    clauses.push('(p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ? OR p.category LIKE ?)');
    const like = `%${filters.search}%`;
    params.push(like, like, like, like);
  }
  if (filters.category && filters.category !== 'ALL') {
    clauses.push('p.category = ?');
    params.push(filters.category);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(Math.min(Number(filters.limit) || 500, 2000));
  return query<any>(
    `SELECT p.*, COALESCE(i.stock, 0) AS stock,
            COALESCE(i.reorderLevel, p.reorderLevel) AS inventoryReorderLevel
       FROM "Product" p
       LEFT JOIN "ProductInventory" i ON i.productId = p.id AND i.outletId = ?
       ${where}
      ORDER BY p.name COLLATE NOCASE
      LIMIT ?`,
    params,
  ).map(mapProduct);
}

function findProductByCode(code: string) {
  const variants = barcodeVariants(code);
  if (!variants.length) return null;
  const placeholders = variants.map(() => '?').join(',');
  const row = one<any>(
    `SELECT p.*, COALESCE(i.stock, 0) AS stock,
            COALESCE(i.reorderLevel, p.reorderLevel) AS inventoryReorderLevel
       FROM "Product" p
       LEFT JOIN "ProductInventory" i ON i.productId = p.id AND i.outletId = ?
      WHERE p.isActive = 1 AND (p.barcode IN (${placeholders}) OR p.sku IN (${placeholders}) OR p.id IN (${placeholders}))
      LIMIT 1`,
    [getOutletId(), ...variants, ...variants, ...variants],
  );
  if (!row) return null;
  const storeRow = one<{ total: number }>(
    'SELECT COALESCE(SUM(stock), 0) AS total FROM "ProductInventory" WHERE productId = ? AND (outletId IS NULL OR outletId <> ?)',
    [row.id, getOutletId()],
  );
  return mapProduct({ ...row, storeStock: Number(storeRow?.total || 0) });
}

function nextSku() {
  const rows = query<any>(`SELECT sku FROM "Product" WHERE sku LIKE 'SKU-%'`);
  let highest = 0;
  for (const row of rows) {
    const match = String(row.sku || '').match(/(\d+)$/);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return `SKU-${String(highest + 1).padStart(4, '0')}`;
}

router.get(
  '/',
  asyncHandler(async (req: any, res) => {
    res.json(
      productList({
        search: String(req.query.search || '').trim(),
        category: String(req.query.category || ''),
        includeInactive: req.query.includeInactive === '1' || req.query.includeInactive === 'true',
        limit: Number(req.query.limit) || 500,
      }),
    );
  }),
);

router.get(
  '/categories',
  asyncHandler(async (_req, res) => {
    const rows = query<any>(
      `SELECT category AS name, COUNT(*) AS count
         FROM "Product"
        WHERE isActive = 1 AND category IS NOT NULL AND category <> ''
        GROUP BY category ORDER BY category COLLATE NOCASE`,
    );
    res.json(rows);
  }),
);

router.get(
  '/next-sku',
  asyncHandler(async (_req, res) => {
    res.json({ sku: nextSku() });
  }),
);

router.get(
  '/barcode/:code',
  asyncHandler(async (req: any, res) => {
    const code = normalizeBarcode(req.params.code);
    const product = findProductByCode(code);
    if (!product) {
      return res.status(404).json({
        error: 'Product not found for this barcode.',
        found: false,
        barcode: code,
      });
    }
    res.json({ found: true, product });
  }),
);

router.get(
  '/lookup',
  asyncHandler(async (req: any, res) => {
    const code = normalizeBarcode(req.query.code);
    const product = findProductByCode(code);
    if (!product) return res.status(404).json({ found: false, barcode: code });
    res.json({ found: true, product });
  }),
);

// ---------------------------------------------------------------------------
// Bulk import (Back Office → Inventory → Import CSV/Excel). Rows are keyed by
// barcode: new barcodes are created with their opening stock, existing ones
// are refreshed (price/cost/category/unit) and topped up by Initial Stock.
// ---------------------------------------------------------------------------
function importField(row: any, aliases: string[]): unknown {
  if (!row || typeof row !== 'object') return undefined;
  const byKey = new Map<string, unknown>();
  for (const [key, value] of Object.entries(row)) {
    byKey.set(String(key).toLowerCase().replace(/[^a-z0-9]/g, ''), value);
  }
  for (const alias of aliases) {
    if (byKey.has(alias)) return byKey.get(alias);
  }
  return undefined;
}

function importBool(value: unknown): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  if (['true', 'yes', 'y', '1', 'decimal', 'weighed'].includes(text)) return true;
  if (['false', 'no', 'n', '0'].includes(text)) return false;
  return undefined;
}

router.post(
  '/import',
  requireAdmin,
  asyncHandler(async (req: any, res) => {
    const businessId = getBusinessId();
    const locationId = getLocationId();
    const outletId = getOutletId();
    const rows: any[] = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!rows.length) throw httpError(400, 'No rows to import. Check the file has a header row and data underneath.');
    if (rows.length > 5000) throw httpError(400, 'That file has more than 5,000 rows. Split it into smaller batches.');

    let created = 0;
    let updated = 0;
    let stockAdded = 0;
    const errors: Array<{ row: number; barcode: string; error: string }> = [];
    const now = nowIso();

    tx(() => {
      rows.forEach((raw, index) => {
        const rowNumber = index + 2; // header is row 1 in the spreadsheet
        try {
          const name = String(importField(raw, ['name', 'productname', 'product', 'item', 'description']) ?? '').trim();
          const barcode = normalizeBarcode(importField(raw, ['barcode', 'ean', 'upc', 'productcode']));
          const priceRaw = importField(raw, ['sellingprice', 'selling', 'retailprice', 'saleprice', 'price', 'sp']);
          const price = priceRaw === undefined || priceRaw === '' ? NaN : toNumber(priceRaw, NaN);
          if (!name) throw new Error('Product name is missing.');
          if (!Number.isFinite(price) || price < 0) throw new Error('Selling price is missing or invalid.');

          const category = String(importField(raw, ['category', 'cat']) ?? '').trim() || null;
          const unitRaw = String(importField(raw, ['unit', 'unitlabel', 'uom', 'sellingunit']) ?? 'pcs').trim();
          const unitLabel = UNITS.includes(unitRaw) ? unitRaw : 'pcs';
          const unitType =
            unitLabel === 'kg' || unitLabel === 'g' ? 'WEIGHT' : unitLabel === 'L' || unitLabel === 'ml' ? 'VOLUME' : 'COUNT';
          const measured = unitLabel === 'kg' || unitLabel === 'g' || unitLabel === 'L' || unitLabel === 'ml';
          const decimalFlag = importBool(importField(raw, ['allowdecimal', 'decimal', 'weighed']));
          const allowDecimal = (decimalFlag ?? measured) ? 1 : 0;
          const costRaw = importField(raw, ['costprice', 'cost', 'buyingprice', 'purchaseprice', 'unitcost']);
          const costPrice = costRaw === undefined || costRaw === '' || costRaw === null ? null : round2(toNumber(costRaw, 0));
          const taxRaw = importField(raw, ['taxrate', 'vatrate', 'vat', 'tax']);
          const taxRate = taxRaw === undefined || taxRaw === '' ? 16 : toNumber(taxRaw, 16);
          const reorderRaw = importField(raw, ['reorderlevel', 'reorder', 'minstock']);
          const reorderLevel = round3(reorderRaw === undefined || reorderRaw === '' ? 5 : toNumber(reorderRaw, 5));
          const stockRaw = importField(raw, ['initialstock', 'openingstock', 'stock', 'qty', 'quantity', 'onhand']);
          const initialStock = Math.max(0, round3(stockRaw === undefined || stockRaw === '' ? 0 : toNumber(stockRaw, 0)));

          const existing = barcode
            ? one<any>('SELECT * FROM "Product" WHERE barcode = ? AND businessId = ?', [barcode, businessId])
            : null;

          if (existing) {
            run(
              `UPDATE "Product" SET name = ?, category = ?, price = ?, costPrice = ?, taxRate = ?,
                 reorderLevel = ?, unitLabel = ?, unitType = ?, allowDecimal = ?, isActive = 1, updatedAt = ?
                WHERE id = ?`,
              [name, category, round2(price), costPrice, toNumber(taxRate, 16), reorderLevel, unitLabel, unitType, allowDecimal, now, existing.id],
            );
            if (initialStock > 0) {
              const inventory = ensureInventory(existing.id, 0, reorderLevel);
              run(
                `INSERT INTO "StockMovement"
                  (id, businessId, productId, locationId, outletId, type, quantity, unitCost, reference, reason, userId, timestamp, updatedAt)
                 VALUES (?, ?, ?, ?, ?, 'RECEIVE', ?, ?, 'IMPORT', 'Bulk import top-up', ?, ?, ?)`,
                [randomUUID(), businessId, existing.id, locationId, outletId, initialStock, round2(costPrice || 0), req.user.userId, now, now],
              );
              run('UPDATE "ProductInventory" SET stock = stock + ?, updatedAt = ? WHERE id = ?', [
                initialStock,
                now,
                inventory.id,
              ]);
              stockAdded += initialStock;
            }
            updated += 1;
            return;
          }

          let sku = String(importField(raw, ['sku']) ?? '').trim();
          if (!sku || one<any>('SELECT id FROM "Product" WHERE sku = ? AND businessId = ?', [sku, businessId])) {
            sku = nextSku();
          }
          const id = randomUUID();
          run(
            `INSERT INTO "Product"
              (id, businessId, sku, barcode, name, category, price, costPrice, taxRate, reorderLevel,
               unitLabel, unitType, allowDecimal, isActive, createdAt, updatedAt)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
            [
              id,
              businessId,
              sku,
              barcode || null,
              name,
              category,
              round2(price),
              costPrice,
              toNumber(taxRate, 16),
              reorderLevel,
              unitLabel,
              unitType,
              allowDecimal,
              now,
              now,
            ],
          );
          ensureInventory(id, initialStock, reorderLevel);
          if (initialStock > 0) {
            run(
              `INSERT INTO "StockMovement"
                (id, businessId, productId, locationId, outletId, type, quantity, unitCost, reference, reason, userId, timestamp, updatedAt)
               VALUES (?, ?, ?, ?, ?, 'INITIAL', ?, ?, ?, 'Bulk import opening stock', ?, ?, ?)`,
              [randomUUID(), businessId, id, locationId, outletId, initialStock, round2(costPrice || 0), `OPEN-${sku}`, req.user.userId, now, now],
            );
            stockAdded += initialStock;
          }
          created += 1;
        } catch (error: any) {
          errors.push({
            row: rowNumber,
            barcode: String(importField(raw, ['barcode', 'ean', 'upc', 'productcode']) ?? ''),
            error: error?.message || 'This row could not be imported.',
          });
        }
      });
    });

    if (created || updated) {
      recordAudit({
        action: 'PRODUCTS_IMPORTED',
        entityType: 'Product',
        quantity: round3(stockAdded),
        amount: round2(created + updated),
        reason: `Bulk import: ${created} created, ${updated} updated, ${errors.length} skipped`,
        cashierId: req.user.userId,
        cashierName: req.user.name,
        businessId,
        metadata: { created, updated, skipped: errors.length },
      });
    }

    res.json({ created, updated, skipped: errors.length, total: rows.length, errors: errors.slice(0, 100) });
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const product = productWithStock(req.params.id);
    if (!product) throw httpError(404, 'Product not found.');
    res.json(mapProduct(product));
  }),
);

router.post(
  '/',
  requireRole('ADMIN', 'MANAGER', 'STOCK'),
  asyncHandler(async (req: any, res) => {
    const businessId = getBusinessId();
    const locationId = getLocationId();
    const outletId = getOutletId();
    const {
      name,
      barcode,
      sku,
      category,
      price,
      costPrice,
      taxRate,
      reorderLevel,
      unitLabel,
      unitType,
      allowDecimal,
      initialStock,
    } = req.body || {};

    const trimmedName = String(name || '').trim();
    if (!trimmedName) throw httpError(400, 'Product name is required.');

    const sellingPrice = toNumber(price, NaN);
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
      throw httpError(400, 'Enter a valid selling price.');
    }

    const cleanedBarcode = normalizeBarcode(barcode) || null;
    if (cleanedBarcode) {
      const duplicate = one<any>(
        'SELECT id, name FROM "Product" WHERE barcode = ? AND businessId = ?',
        [cleanedBarcode, businessId],
      );
      if (duplicate) throw httpError(409, `Barcode already belongs to ${duplicate.name}.`);
    }

    let finalSku = String(sku || '').trim() || nextSku();
    const skuTaken = one<any>('SELECT id FROM "Product" WHERE sku = ? AND businessId = ?', [
      finalSku,
      businessId,
    ]);
    if (skuTaken) finalSku = nextSku();

    const label = UNITS.includes(String(unitLabel)) ? String(unitLabel) : 'pcs';
    const type = UNIT_TYPES.includes(String(unitType))
      ? String(unitType)
      : label === 'kg' || label === 'g'
        ? 'WEIGHT'
        : label === 'L' || label === 'ml'
          ? 'VOLUME'
          : 'COUNT';
    const decimal = allowDecimal ? 1 : 0;
    const id = randomUUID();
    const now = nowIso();
    const openingStock = Math.max(0, round3(toNumber(initialStock, 0)));

    run(
      `INSERT INTO "Product"
        (id, businessId, sku, barcode, name, category, price, costPrice, taxRate, reorderLevel,
         unitLabel, unitType, allowDecimal, isActive, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        id,
        businessId,
        finalSku,
        cleanedBarcode,
        trimmedName,
        String(category || '').trim() || null,
        round2(sellingPrice),
        costPrice === '' || costPrice === undefined ? null : round2(toNumber(costPrice, 0)),
        toNumber(taxRate, 16),
        round3(toNumber(reorderLevel, 5)),
        label,
        type,
        decimal,
        now,
        now,
      ],
    );

    ensureInventory(id, openingStock, round3(toNumber(reorderLevel, 5)));
    if (openingStock > 0) {
      run(
        `INSERT INTO "StockMovement"
          (id, businessId, productId, locationId, outletId, type, quantity, unitCost, reference, reason, userId, timestamp, updatedAt)
         VALUES (?, ?, ?, ?, ?, 'INITIAL', ?, ?, ?, 'Opening stock', ?, ?, ?)`,
        [
          randomUUID(),
          businessId,
          id,
          locationId,
          outletId,
          openingStock,
          round2(toNumber(costPrice, 0)),
          `OPEN-${finalSku}`,
          req.user.userId,
          now,
          now,
        ],
      );
    }

    recordAudit({
      action: 'PRODUCT_CREATED',
      entityType: 'Product',
      entityId: id,
      productId: id,
      productName: trimmedName,
      quantity: openingStock,
      amount: round2(sellingPrice),
      cashierId: req.user.userId,
      cashierName: req.user.name,
      businessId,
    });

    res.status(201).json(mapProduct(productWithStock(id)));
  }),
);

router.put(
  '/:id',
  requireRole('ADMIN', 'MANAGER', 'STOCK'),
  asyncHandler(async (req: any, res) => {
    const { id } = req.params;
    const existing = one<any>('SELECT * FROM "Product" WHERE id = ?', [id]);
    if (!existing) throw httpError(404, 'Product not found.');

    const {
      name,
      barcode,
      sku,
      category,
      price,
      costPrice,
      taxRate,
      reorderLevel,
      unitLabel,
      unitType,
      allowDecimal,
      isActive,
    } = req.body || {};

    const updates: Record<string, any> = {};
    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) throw httpError(400, 'Product name cannot be empty.');
      updates.name = trimmed;
    }
    if (barcode !== undefined) {
      const cleaned = normalizeBarcode(barcode) || null;
      if (cleaned) {
        const duplicate = one<any>(
          'SELECT id, name FROM "Product" WHERE barcode = ? AND businessId = ? AND id <> ?',
          [cleaned, existing.businessId, id],
        );
        if (duplicate) throw httpError(409, `Barcode already belongs to ${duplicate.name}.`);
      }
      updates.barcode = cleaned;
    }
    if (sku !== undefined && String(sku).trim()) {
      const value = String(sku).trim();
      const duplicate = one<any>('SELECT id FROM "Product" WHERE sku = ? AND businessId = ? AND id <> ?', [
        value,
        existing.businessId,
        id,
      ]);
      if (duplicate) throw httpError(409, 'That SKU is already in use.');
      updates.sku = value;
    }
    if (category !== undefined) updates.category = String(category || '').trim() || null;
    if (price !== undefined) {
      const value = toNumber(price, NaN);
      if (!Number.isFinite(value) || value < 0) throw httpError(400, 'Enter a valid selling price.');
      updates.price = round2(value);
    }
    if (costPrice !== undefined) {
      updates.costPrice = costPrice === '' || costPrice === null ? null : round2(toNumber(costPrice, 0));
    }
    if (taxRate !== undefined) updates.taxRate = toNumber(taxRate, 16);
    if (reorderLevel !== undefined) updates.reorderLevel = round3(toNumber(reorderLevel, 5));
    if (unitLabel !== undefined) updates.unitLabel = UNITS.includes(String(unitLabel)) ? String(unitLabel) : 'pcs';
    if (unitType !== undefined && UNIT_TYPES.includes(String(unitType))) updates.unitType = String(unitType);
    if (allowDecimal !== undefined) updates.allowDecimal = allowDecimal ? 1 : 0;
    if (isActive !== undefined) updates.isActive = isActive ? 1 : 0;

    if (Object.keys(updates).length > 0) {
      updates.updatedAt = nowIso();
      const columns = Object.keys(updates);
      run(
        `UPDATE "Product" SET ${columns.map((column) => `"${column}" = ?`).join(', ')} WHERE id = ?`,
        [...columns.map((column) => updates[column]), id],
      );
    }
    if (reorderLevel !== undefined) {
      const inventory = inventoryFor(id);
      if (inventory) {
        run('UPDATE "ProductInventory" SET reorderLevel = ?, updatedAt = ? WHERE id = ?', [
          round3(toNumber(reorderLevel, 5)),
          nowIso(),
          inventory.id,
        ]);
      }
    }

    recordAudit({
      action: 'PRODUCT_UPDATED',
      entityType: 'Product',
      entityId: id,
      productId: id,
      productName: updates.name || existing.name,
      cashierId: req.user.userId,
      cashierName: req.user.name,
      businessId: existing.businessId,
    });

    res.json(mapProduct(productWithStock(id)));
  }),
);

router.delete(
  '/:id',
  requireRole('ADMIN', 'MANAGER'),
  asyncHandler(async (req: any, res) => {
    const { id } = req.params;
    const existing = one<any>('SELECT * FROM "Product" WHERE id = ?', [id]);
    if (!existing) throw httpError(404, 'Product not found.');
    run('UPDATE "Product" SET isActive = 0, updatedAt = ? WHERE id = ?', [nowIso(), id]);
    recordAudit({
      action: 'PRODUCT_DELETED',
      entityType: 'Product',
      entityId: id,
      productId: id,
      productName: existing.name,
      reason: String(req.body?.reason || 'Product removed from catalogue'),
      cashierId: req.user.userId,
      cashierName: req.user.name,
      businessId: existing.businessId,
    });
    res.json({ success: true });
  }),
);

export default router;
