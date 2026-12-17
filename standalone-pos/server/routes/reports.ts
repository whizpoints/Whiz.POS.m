import { Router } from 'express';
import { one, query, getBusinessId, getOutletId } from '../db';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler } from '../middleware/errors';
import { round2, round3 } from '../utils/money';

const router = Router();
router.use(authenticate);
router.use(requireAdmin);

function range(req: any) {
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  const from = req.query.from
    ? new Date(String(req.query.from))
    : new Date(to.getFullYear(), to.getMonth(), to.getDate() - 6, 0, 0, 0, 0);
  const fromDate = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0, 0);
  const toDate = new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
  return {
    from: fromDate.toISOString(),
    to: toDate.toISOString(),
    fromLabel: fromDate.toISOString().slice(0, 10),
    toLabel: toDate.toISOString().slice(0, 10),
  };
}

router.get(
  '/sales',
  asyncHandler(async (req: any, res) => {
    const { from, to, fromLabel, toLabel } = range(req);
    const businessId = getBusinessId();

    const totals = one<any>(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(totalAmount),0) AS gross,
              COALESCE(SUM(subtotal),0) AS net,
              COALESCE(SUM(taxAmount),0) AS vat,
              COALESCE(AVG(totalAmount),0) AS average
         FROM "Receipt"
        WHERE businessId = ? AND status <> 'VOIDED' AND createdAt >= ? AND createdAt <= ?`,
      [businessId, from, to],
    );

    const voids = one<any>(
      `SELECT COUNT(*) AS count, COALESCE(SUM(totalAmount),0) AS amount
         FROM "Receipt"
        WHERE businessId = ? AND status = 'VOIDED' AND createdAt >= ? AND createdAt <= ?`,
      [businessId, from, to],
    );

    const daily = query<any>(
      `SELECT substr(createdAt,1,10) AS date,
              COUNT(*) AS count,
              COALESCE(SUM(totalAmount),0) AS gross,
              COALESCE(SUM(taxAmount),0) AS vat
         FROM "Receipt"
        WHERE businessId = ? AND status <> 'VOIDED' AND createdAt >= ? AND createdAt <= ?
        GROUP BY substr(createdAt,1,10) ORDER BY date`,
      [businessId, from, to],
    ).map((row) => ({
      ...row,
      count: Number(row.count || 0),
      gross: round2(Number(row.gross || 0)),
      vat: round2(Number(row.vat || 0)),
    }));

    const paymentMix = query<any>(
      `SELECT paymentMethod, COUNT(*) AS count, COALESCE(SUM(totalAmount),0) AS amount
         FROM "Receipt"
        WHERE businessId = ? AND status <> 'VOIDED' AND createdAt >= ? AND createdAt <= ?
        GROUP BY paymentMethod ORDER BY amount DESC`,
      [businessId, from, to],
    ).map((row) => ({ ...row, count: Number(row.count || 0), amount: round2(Number(row.amount || 0)) }));

    const byCashier = query<any>(
      `SELECT COALESCE(cashierName,'Unknown') AS cashier, COUNT(*) AS count, COALESCE(SUM(totalAmount),0) AS amount
         FROM "Receipt"
        WHERE businessId = ? AND status <> 'VOIDED' AND createdAt >= ? AND createdAt <= ?
        GROUP BY cashierName ORDER BY amount DESC`,
      [businessId, from, to],
    ).map((row) => ({ ...row, count: Number(row.count || 0), amount: round2(Number(row.amount || 0)) }));

    const topProducts = query<any>(
      `SELECT ri.productName, ri.unitLabel, SUM(ri.quantity) AS quantity, SUM(ri.totalPrice) AS revenue
         FROM "ReceiptItem" ri
         JOIN "Receipt" r ON r.id = ri.receiptId
        WHERE r.businessId = ? AND r.status <> 'VOIDED' AND r.createdAt >= ? AND r.createdAt <= ?
        GROUP BY ri.productName, ri.unitLabel ORDER BY revenue DESC LIMIT 15`,
      [businessId, from, to],
    ).map((row) => ({
      ...row,
      quantity: round3(Number(row.quantity || 0)),
      revenue: round2(Number(row.revenue || 0)),
    }));

    res.json({
      from: fromLabel,
      to: toLabel,
      totals: {
        count: Number(totals?.count || 0),
        gross: round2(Number(totals?.gross || 0)),
        net: round2(Number(totals?.net || 0)),
        vat: round2(Number(totals?.vat || 0)),
        average: round2(Number(totals?.average || 0)),
      },
      voids: { count: Number(voids?.count || 0), amount: round2(Number(voids?.amount || 0)) },
      daily,
      paymentMix,
      byCashier,
      topProducts,
    });
  }),
);

router.get(
  '/stock',
  asyncHandler(async (_req, res) => {
    const rows = query<any>(
      `SELECT p.id, p.name, p.sku, p.barcode, p.category, p.unitLabel, p.price, p.costPrice,
              COALESCE(i.stock,0) AS stock, COALESCE(i.reorderLevel,p.reorderLevel) AS reorderLevel
         FROM "Product" p
         LEFT JOIN "ProductInventory" i ON i.productId = p.id AND i.outletId = ?
        WHERE p.isActive = 1 ORDER BY p.name`,
      [getOutletId()],
    ).map((row) => {
      const stock = round3(Number(row.stock || 0));
      const cost = Number(row.costPrice || 0);
      return {
        ...row,
        stock,
        reorderLevel: round3(Number(row.reorderLevel || 0)),
        stockValue: round2(stock * cost),
        retailValue: round2(stock * Number(row.price || 0)),
        low: stock <= Number(row.reorderLevel || 0),
      };
    });
    res.json({
      rows,
      totals: {
        skus: rows.length,
        units: round3(rows.reduce((sum, row) => sum + row.stock, 0)),
        costValue: round2(rows.reduce((sum, row) => sum + row.stockValue, 0)),
        retailValue: round2(rows.reduce((sum, row) => sum + row.retailValue, 0)),
        lowStock: rows.filter((row) => row.low).length,
      },
    });
  }),
);

router.get(
  '/z-report',
  asyncHandler(async (req: any, res) => {
    const { from, to, fromLabel } = range(req);
    const businessId = getBusinessId();
    const receipts = query<any>(
      `SELECT r.* FROM "Receipt" r
        WHERE r.businessId = ? AND r.createdAt >= ? AND r.createdAt <= ?
        ORDER BY r.createdAt`,
      [businessId, from, to],
    );
    const completed = receipts.filter((row) => String(row.status).toUpperCase() !== 'VOIDED');
    const voided = receipts.filter((row) => String(row.status).toUpperCase() === 'VOIDED');
    const byMethod: Record<string, { count: number; amount: number }> = {};
    for (const receipt of completed) {
      const method = String(receipt.paymentMethod || 'CASH');
      byMethod[method] = byMethod[method] || { count: 0, amount: 0 };
      byMethod[method].count += 1;
      byMethod[method].amount = round2(byMethod[method].amount + Number(receipt.totalAmount || 0));
    }
    res.json({
      date: fromLabel,
      generatedAt: new Date().toISOString(),
      cashier: req.user.name,
      business: one<any>('SELECT name, kraPin FROM "Business" WHERE id = ?', [businessId]),
      gross: round2(completed.reduce((sum, row) => sum + Number(row.totalAmount || 0), 0)),
      vat: round2(completed.reduce((sum, row) => sum + Number(row.taxAmount || 0), 0)),
      transactions: completed.length,
      voids: voided.length,
      voidedAmount: round2(voided.reduce((sum, row) => sum + Number(row.totalAmount || 0), 0)),
      byMethod,
      receipts: receipts.map((row) => ({
        receiptNumber: row.receiptNumber,
        totalAmount: round2(Number(row.totalAmount || 0)),
        paymentMethod: row.paymentMethod,
        status: row.status,
        cashierName: row.cashierName,
        createdAt: row.createdAt,
      })),
    });
  }),
);

export default router;
