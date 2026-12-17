import { Router } from 'express';
import { one, query, getBusinessId, getOutletId } from '../db';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler } from '../middleware/errors';
import { round2, round3 } from '../utils/money';

const router = Router();
router.use(authenticate);

function dayBounds(dateInput?: string) {
  const value = dateInput ? String(dateInput) : new Date().toISOString().slice(0, 10);
  const [year, month, day] = value.split('-').map(Number);
  const start = new Date(year, (month || 1) - 1, day || 1, 0, 0, 0, 0);
  const end = new Date(year, (month || 1) - 1, day || 1, 23, 59, 59, 999);
  return { start: start.toISOString(), end: end.toISOString(), date: value };
}

function totalsBetween(start: string, end: string) {
  const totals = one<any>(
    `SELECT
        COUNT(*) AS count,
        COALESCE(SUM(totalAmount), 0) AS gross,
        COALESCE(SUM(subtotal), 0) AS net,
        COALESCE(SUM(taxAmount), 0) AS vat,
        COALESCE(SUM(CASE WHEN status = 'VOIDED' THEN 1 ELSE 0 END), 0) AS voids,
        COALESCE(SUM(CASE WHEN status = 'VOIDED' THEN totalAmount ELSE 0 END), 0) AS voidedAmount
       FROM "Receipt"
      WHERE businessId = ? AND status <> 'VOIDED' AND createdAt >= ? AND createdAt <= ?`,
    [getBusinessId(), start, end],
  );
  const count = Number(totals?.count || 0);
  return {
    count,
    gross: round2(Number(totals?.gross || 0)),
    net: round2(Number(totals?.net || 0)),
    vat: round2(Number(totals?.vat || 0)),
    voids: Number(totals?.voids || 0),
    voidedAmount: round2(Number(totals?.voidedAmount || 0)),
    averageBasket: count ? round2(Number(totals?.gross || 0) / count) : 0,
  };
}

router.get(
  '/summary',
  requireAdmin,
  asyncHandler(async (req: any, res) => {
    const { start, end, date } = dayBounds(req.query.date);

    const today = totalsBetween(start, end);
    const paymentMix = query<any>(
      `SELECT paymentMethod, COUNT(*) AS count, COALESCE(SUM(totalAmount),0) AS amount
         FROM "Receipt"
        WHERE businessId = ? AND status <> 'VOIDED' AND createdAt >= ? AND createdAt <= ?
        GROUP BY paymentMethod ORDER BY amount DESC`,
      [getBusinessId(), start, end],
    ).map((row) => ({ ...row, amount: round2(Number(row.amount || 0)), count: Number(row.count || 0) }));

    const recentSales = query<any>(
      `SELECT id, receiptNumber, totalAmount, paymentMethod, status, cashierName, itemCount, createdAt
         FROM (
           SELECT r.*, (SELECT COUNT(*) FROM "ReceiptItem" ri WHERE ri.receiptId = r.id) AS itemCount
             FROM "Receipt" r
            WHERE r.businessId = ?
            ORDER BY r.createdAt DESC LIMIT 8
         )`,
      [getBusinessId()],
    ).map((row) => ({ ...row, totalAmount: round2(Number(row.totalAmount || 0)) }));

    const topProducts = query<any>(
      `SELECT ri.productName, ri.unitLabel,
              SUM(ri.quantity) AS quantity,
              SUM(ri.totalPrice) AS revenue
         FROM "ReceiptItem" ri
         JOIN "Receipt" r ON r.id = ri.receiptId
        WHERE r.businessId = ? AND r.status <> 'VOIDED' AND r.createdAt >= ? AND r.createdAt <= ?
        GROUP BY ri.productName, ri.unitLabel
        ORDER BY revenue DESC LIMIT 6`,
      [getBusinessId(), start, end],
    ).map((row) => ({
      ...row,
      quantity: round3(Number(row.quantity || 0)),
      revenue: round2(Number(row.revenue || 0)),
    }));

    const lowStock = query<any>(
      `SELECT p.id, p.name, p.unitLabel, COALESCE(i.stock,0) AS stock, COALESCE(i.reorderLevel,p.reorderLevel) AS reorderLevel
         FROM "Product" p
         LEFT JOIN "ProductInventory" i ON i.productId = p.id AND i.outletId = ?
        WHERE p.isActive = 1 AND COALESCE(i.stock,0) <= COALESCE(i.reorderLevel,p.reorderLevel)
        ORDER BY stock ASC LIMIT 8`,
      [getOutletId()],
    ).map((row) => ({ ...row, stock: round3(Number(row.stock || 0)) }));

    const counts = {
      products: Number(one<{ count: number }>('SELECT COUNT(*) AS count FROM "Product" WHERE isActive=1')?.count || 0),
      staff: Number(one<{ count: number }>('SELECT COUNT(*) AS count FROM "User" WHERE isActive=1')?.count || 0),
      lowStock: Number(lowStock.length),
    };

    const trend: any[] = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      const bounds = dayBounds(d.toISOString().slice(0, 10));
      const totals = totalsBetween(bounds.start, bounds.end);
      trend.push({
        date: bounds.date,
        label: d.toLocaleDateString(undefined, { weekday: 'short' }),
        gross: totals.gross,
        count: totals.count,
      });
    }

    res.json({
      date,
      business: one<any>('SELECT id, name, email, kraPin, settings FROM "Business" WHERE id = ?', [getBusinessId()]),
      outlet: one<any>('SELECT id, name FROM "Outlet" WHERE id = ?', [getOutletId()]),
      today,
      paymentMix,
      recentSales,
      topProducts,
      lowStock,
      counts,
      trend,
    });
  }),
);

export default router;
