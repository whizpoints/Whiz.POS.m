import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { one, query, run, tx, nowIso, getBusinessId, getLocationId, getOutletId, getBusinessSettings } from '../db';
import { authenticate, verifyOverrideToken } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import {
  normalizePaymentMethod,
  round2,
  round3,
  toNumber,
} from '../utils/money';
import { ensureInventory, inventoryFor, setInventoryStock } from '../utils/inventory';
import { recordAudit } from '../services/audit';
import { notifyBackofficeConsume } from './mpesa';

const router = Router();
router.use(authenticate);

function parseSplitPayments(raw: any) {
  if (!raw) return undefined;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) && parsed.length ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function mapReceipt(row: any) {
  if (!row) return null;
  return {
    ...row,
    totalAmount: round2(Number(row.totalAmount || 0)),
    subtotal: round2(Number(row.subtotal || 0)),
    taxAmount: round2(Number(row.taxAmount || 0)),
    amountTendered: row.amountTendered === null ? null : round2(Number(row.amountTendered || 0)),
    changeAmount: row.changeAmount === null ? null : round2(Number(row.changeAmount || 0)),
    itemCount: row.itemCount === undefined ? undefined : Number(row.itemCount || 0),
    splitPayments: parseSplitPayments(row.splitPayments),
  };
}

function receiptWithItems(id: string) {
  const receipt = one<any>(
    `SELECT r.*, (SELECT COUNT(*) FROM "ReceiptItem" ri WHERE ri.receiptId = r.id) AS itemCount
       FROM "Receipt" r WHERE r.id = ?`,
    [id],
  );
  if (!receipt) return null;
  const items = query<any>('SELECT * FROM "ReceiptItem" WHERE receiptId = ? ORDER BY rowid', [id]).map(
    (item) => ({
      ...item,
      quantity: round3(Number(item.quantity || 0)),
      unitPrice: round2(Number(item.unitPrice || 0)),
      totalPrice: round2(Number(item.totalPrice || 0)),
      taxRate: Number(item.taxRate || 0),
    }),
  );
  return { receipt: mapReceipt(receipt), items };
}

function nextReceiptNumber() {
  const now = new Date();
  const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate(),
  ).padStart(2, '0')}`;
  const prefix = String(getBusinessSettings().receiptPrefix || 'INV').toUpperCase();
  const key = `receipt:${day}`;
  const existing = one<{ value: number }>('SELECT value FROM "Counter" WHERE key = ?', [key]);
  const next = Number(existing?.value || 0) + 1;
  run(
    `INSERT INTO "Counter" (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, next],
  );
  return `${prefix}-${day}-${String(next).padStart(4, '0')}`;
}

type CartInput = {
  productId?: string;
  barcode?: string;
  quantity?: number | string;
};

function resolveProduct(item: CartInput) {
  if (item.productId) {
    return one<any>('SELECT * FROM "Product" WHERE id = ? AND isActive = 1', [item.productId]);
  }
  if (item.barcode) {
    return one<any>('SELECT * FROM "Product" WHERE barcode = ? AND isActive = 1', [
      String(item.barcode).trim(),
    ]);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Create a sale
// ---------------------------------------------------------------------------
router.post(
  '/',
  asyncHandler(async (req: any, res) => {
    const businessId = getBusinessId();
    const locationId = getLocationId();
    const outletId = getOutletId();
    const settings = getBusinessSettings();
    const body = req.body || {};

    const clientRef = body.clientRef ? String(body.clientRef).trim() : null;
    if (clientRef) {
      const existing = one<any>('SELECT id FROM "Receipt" WHERE clientRef = ?', [clientRef]);
      if (existing) {
        const full = receiptWithItems(existing.id);
        return res.json({ ...full, duplicate: true });
      }
    }

    const rawItems: CartInput[] = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) throw httpError(400, 'The cart is empty.');
    if (rawItems.length > 300) throw httpError(400, 'This sale has too many lines.');

    const paymentMethod = normalizePaymentMethod(body.paymentMethod);
    const allowNegative = !!settings.allowNegativeStock;

    const lines: any[] = [];
    for (const raw of rawItems) {
      const product = resolveProduct(raw);
      if (!product) throw httpError(400, 'One of the products in the cart no longer exists.');
      const quantity = round3(toNumber(raw.quantity, 0));
      if (!(quantity > 0)) throw httpError(400, `Enter a quantity greater than zero for ${product.name}.`);
      if (Number(product.allowDecimal) !== 1 && Math.abs(quantity - Math.round(quantity)) > 0.0001) {
        throw httpError(400, `${product.name} is sold in whole ${product.unitLabel || 'units'}.`);
      }

      const unitPrice = round2(Number(product.price || 0));
      const lineTotal = round2(unitPrice * quantity);
      const taxRate = Number(product.taxRate || 0);
      const net = round2(lineTotal / (1 + taxRate / 100));
      const tax = round2(lineTotal - net);

      const inventory = inventoryFor(product.id, outletId);
      const stock = round3(Number(inventory?.stock || 0));
      if (!allowNegative && stock + 0.0001 < quantity) {
        return res.status(409).json({
          error: `Not enough stock for ${product.name}. Available: ${stock} ${product.unitLabel}.`,
          code: 'INSUFFICIENT_STOCK',
          productId: product.id,
          available: stock,
          requested: quantity,
        });
      }

      lines.push({
        product,
        quantity,
        unitPrice,
        lineTotal,
        net,
        tax,
        taxRate,
        inventory,
      });
    }

    const total = round2(lines.reduce((sum, line) => sum + line.lineTotal, 0));
    const net = round2(lines.reduce((sum, line) => sum + line.net, 0));
    const taxAmount = round2(total - net);

    let amountTendered: number | null = null;
    let changeAmount: number | null = null;
    if (paymentMethod === 'CASH') {
      amountTendered =
        body.amountTendered === undefined || body.amountTendered === null
          ? total
          : round2(toNumber(body.amountTendered, 0));
      if (amountTendered + 0.009 < total) {
        throw httpError(400, 'Cash tendered is less than the sale total.');
      }
      changeAmount = round2(amountTendered - total);
    }

    let mpesaCode = String(body.mpesaCode || body.paymentReference || '').trim() || null;
    let effectivePaymentMethod = paymentMethod;
    let splitPayments: Array<{ method: string; amount: number; mpesaCode?: string; phoneNumber?: string }> | null =
      null;
    let usedMpesaCodes: string[] = [];

    // Split tender: one or more M-Pesa payments (STK confirmations and/or
    // C2B codes picked from the incoming feed) plus optional cash for the
    // remainder. Overpayment is recorded as change to hand back.
    const mpesaPaymentsInput = Array.isArray(body.mpesaPayments) ? body.mpesaPayments : null;
    if (mpesaPaymentsInput && mpesaPaymentsInput.length > 0) {
      const payments = mpesaPaymentsInput
        .map((entry: any) => ({
          code: String(entry?.code || entry?.mpesaCode || '').trim().toUpperCase(),
          amount: round2(toNumber(entry?.amount, 0)),
        }))
        .filter((entry) => entry.code && entry.amount > 0);
      if (!payments.length) throw httpError(400, 'Add at least one M-Pesa payment.');

      const mpesaAmount = round2(payments.reduce((sum, entry) => sum + entry.amount, 0));
      const remainder = round2(total - mpesaAmount);
      const cashTendered = round2(toNumber(body.cashTendered ?? body.cashAmount ?? 0, 0));

      for (const payment of payments) {
        const duplicate = one<any>(
          `SELECT receiptNumber FROM "Receipt"
            WHERE status = 'COMPLETED' AND (mpesaCode = ? OR mpesaCodes LIKE ?)
            LIMIT 1`,
          [payment.code, `%${payment.code}%`],
        );
        if (duplicate) {
          throw httpError(
            409,
            `M-Pesa code ${payment.code} was already used on sale ${duplicate.receiptNumber}.`,
          );
        }
      }

      if (remainder > 0.005) {
        if (cashTendered + 0.009 < remainder) {
          throw httpError(400, `Cash tendered is less than the remaining ${remainder}.`);
        }
        amountTendered = cashTendered;
        changeAmount = round2(cashTendered - remainder);
        effectivePaymentMethod = 'SPLIT';
      } else {
        amountTendered = total;
        changeAmount = round2(Math.max(0, mpesaAmount - total));
        effectivePaymentMethod = 'MPESA';
      }

      splitPayments = [
        ...payments.map((payment) => ({
          method: 'MPESA',
          amount: payment.amount,
          mpesaCode: payment.code,
          phoneNumber: String(body.customerPhone || '').trim() || undefined,
        })),
        ...(remainder > 0.005 ? [{ method: 'CASH', amount: remainder }] : []),
      ];
      usedMpesaCodes = payments.map((payment) => payment.code);
      mpesaCode = payments[0].code;
    } else if (paymentMethod === 'MPESA' && !mpesaCode) {
      throw httpError(400, 'An M-Pesa confirmation code is required.');
    }
    if (mpesaCode && !usedMpesaCodes.length) usedMpesaCodes = [mpesaCode];

    const receiptId = randomUUID();
    const receiptNumber = nextReceiptNumber();
    const now = nowIso();
    const customerPhone = String(body.customerPhone || '').trim() || null;

    const result = tx(() => {
      run(
        `INSERT INTO "Receipt"
          (id, businessId, locationId, outletId, receiptNumber, clientRef, totalAmount, subtotal, taxAmount,
           amountTendered, changeAmount, paymentMethod, paymentReference, customerPhone, mpesaCode, splitPayments, mpesaCodes, status,
           cashierId, cashierName, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?)`,
        [
          receiptId,
          businessId,
          locationId,
          outletId,
          receiptNumber,
          clientRef,
          total,
          net,
          taxAmount,
          amountTendered,
          changeAmount,
          effectivePaymentMethod,
          mpesaCode,
          customerPhone,
          mpesaCode,
          splitPayments ? JSON.stringify(splitPayments) : null,
          usedMpesaCodes.length ? usedMpesaCodes.join(',') : null,
          req.user.userId,
          req.user.name,
          now,
          now,
        ],
      );

      for (const line of lines) {
        run(
          `INSERT INTO "ReceiptItem"
            (id, receiptId, productId, productName, quantity, unitLabel, unitPrice, totalPrice, taxRate)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            randomUUID(),
            receiptId,
            line.product.id,
            line.product.name,
            line.quantity,
            line.product.unitLabel || 'pcs',
            line.unitPrice,
            line.lineTotal,
            line.taxRate,
          ],
        );

        const inventory = line.inventory || ensureInventory(line.product.id, 0);
        const newStock = round3(Number(inventory.stock || 0) - line.quantity);
        setInventoryStock(line.product.id, newStock);
        run(
          `INSERT INTO "StockMovement"
            (id, businessId, productId, locationId, outletId, type, quantity, unitCost, reference, reason, userId, timestamp, updatedAt)
           VALUES (?, ?, ?, ?, ?, 'SALE', ?, ?, ?, 'Sale', ?, ?, ?)`,
          [
            randomUUID(),
            businessId,
            line.product.id,
            locationId,
            outletId,
            line.quantity,
            round2(Number(line.product.costPrice || 0)),
            receiptNumber,
            req.user.userId,
            now,
            now,
          ],
        );
      }

      if (customerPhone) {
        const customer = one<any>('SELECT id FROM "Customer" WHERE phone = ?', [customerPhone]);
        if (customer) {
          run('UPDATE "Customer" SET totalSpent = totalSpent + ?, updatedAt = ? WHERE id = ?', [
            total,
            now,
            customer.id,
          ]);
        }
      }

      return receiptWithItems(receiptId);
    });

    for (const usedCode of usedMpesaCodes) {
      notifyBackofficeConsume(usedCode, receiptNumber);
    }

    res.status(201).json({ ...result, duplicate: false });
  }),
);

// ---------------------------------------------------------------------------
// List sales
// ---------------------------------------------------------------------------
router.get(
  '/',
  asyncHandler(async (req: any, res) => {
    const clauses: string[] = ['r.businessId = ?'];
    const params: Array<string | number> = [getBusinessId()];

    if (req.query.from) {
      clauses.push('r.createdAt >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      clauses.push('r.createdAt <= ?');
      params.push(String(req.query.to));
    }
    if (req.query.status && req.query.status !== 'ALL') {
      clauses.push('r.status = ?');
      params.push(String(req.query.status).toUpperCase());
    }
    if (req.query.paymentMethod && req.query.paymentMethod !== 'ALL') {
      clauses.push('r.paymentMethod = ?');
      params.push(String(req.query.paymentMethod).toUpperCase());
    }
    if (req.query.search) {
      const like = `%${String(req.query.search).trim()}%`;
      clauses.push(
        '(r.receiptNumber LIKE ? OR r.cashierName LIKE ? OR r.mpesaCode LIKE ? OR r.customerPhone LIKE ?)',
      );
      params.push(like, like, like, like);
    }

    const limit = Math.min(Number(req.query.limit) || 100, 500);
    params.push(limit);

    const rows = query<any>(
      `SELECT r.*, (SELECT COUNT(*) FROM "ReceiptItem" ri WHERE ri.receiptId = r.id) AS itemCount
         FROM "Receipt" r
        WHERE ${clauses.join(' AND ')}
        ORDER BY r.createdAt DESC
        LIMIT ?`,
      params,
    );
    res.json(rows.map(mapReceipt));
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const data = receiptWithItems(req.params.id);
    if (!data) throw httpError(404, 'Receipt not found.');
    res.json(data);
  }),
);

// ---------------------------------------------------------------------------
// Void a sale (manager authorized; restores stock and writes audit trail)
// ---------------------------------------------------------------------------
router.post(
  '/:id/void',
  asyncHandler(async (req: any, res) => {
    const { id } = req.params;
    const receipt = one<any>('SELECT * FROM "Receipt" WHERE id = ?', [id]);
    if (!receipt) throw httpError(404, 'Receipt not found.');
    if (String(receipt.status).toUpperCase() === 'VOIDED') {
      throw httpError(409, 'This sale has already been voided.');
    }

    const overrideToken = String(req.body?.overrideToken || '');
    const manager = verifyOverrideToken(overrideToken, 'VOID_SALE');
    const reason = String(req.body?.reason || '').trim() || 'Voided by manager';
    const items = query<any>('SELECT * FROM "ReceiptItem" WHERE receiptId = ?', [id]);
    const now = nowIso();
    const businessId = getBusinessId();
    const locationId = getLocationId();
    const outletId = getOutletId();

    tx(() => {
      for (const item of items) {
        if (!item.productId) continue;
        const product = one<any>('SELECT id, unitLabel FROM "Product" WHERE id = ?', [item.productId]);
        if (!product) continue;
        const inventory = inventoryFor(item.productId, outletId) || ensureInventory(item.productId, 0);
        const newStock = round3(Number(inventory.stock || 0) + Number(item.quantity || 0));
        setInventoryStock(item.productId, newStock);
        run(
          `INSERT INTO "StockMovement"
            (id, businessId, productId, locationId, outletId, type, quantity, reference, reason, userId, timestamp, updatedAt)
           VALUES (?, ?, ?, ?, ?, 'VOID_RETURN', ?, ?, ?, ?, ?, ?)`,
          [
            randomUUID(),
            businessId,
            item.productId,
            locationId,
            outletId,
            Number(item.quantity || 0),
            receipt.receiptNumber,
            reason,
            req.user.userId,
            now,
            now,
          ],
        );
      }

      run(
        `UPDATE "Receipt"
            SET status = 'VOIDED', voidedAt = ?, voidedBy = ?, voidReason = ?, updatedAt = ?
          WHERE id = ?`,
        [now, manager.managerId, reason, now, id],
      );

      recordAudit({
        action: 'SALE_VOIDED',
        entityType: 'Receipt',
        entityId: id,
        amount: Number(receipt.totalAmount || 0),
        reason,
        cashierId: receipt.cashierId || req.user.userId,
        cashierName: receipt.cashierName || req.user.name,
        managerId: manager.managerId,
        managerName: manager.managerName,
        managerRole: manager.managerRole,
        businessId,
        metadata: {
          receiptNumber: receipt.receiptNumber,
          total: Number(receipt.totalAmount || 0),
          items: items.map((item) => ({
            productId: item.productId,
            productName: item.productName,
            quantity: Number(item.quantity || 0),
          })),
        },
      });
    });

    const voided = receiptWithItems(id);
    res.json({ success: true, ...voided, authorizedBy: manager });
  }),
);

export default router;
