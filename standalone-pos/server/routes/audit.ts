import { Router } from 'express';
import { query, getBusinessId } from '../db';
import { authenticate, requireAdmin, verifyOverrideToken } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { round2, round3 } from '../utils/money';
import { recordAudit } from '../services/audit';

const router = Router();
router.use(authenticate);

// ---------------------------------------------------------------------------
// Authorize a cart action (quantity reduction / line removal / cart clear).
// The override token is single-use and bound to the action name.
// ---------------------------------------------------------------------------
router.post(
  '/override',
  asyncHandler(async (req: any, res) => {
    const {
      overrideToken,
      action,
      entityType,
      entityId,
      productId,
      productName,
      quantity,
      amount,
      reason,
      metadata,
    } = req.body || {};

    const actionName = String(action || '').trim();
    if (!actionName) throw httpError(400, 'Missing authorized action.');
    const manager = verifyOverrideToken(String(overrideToken || ''), actionName);

    const id = recordAudit({
      action: actionName,
      entityType: entityType || null,
      entityId: entityId || null,
      productId: productId || null,
      productName: productName || null,
      quantity: quantity === undefined || quantity === null ? null : round3(Number(quantity)),
      amount: amount === undefined || amount === null ? null : round2(Number(amount)),
      reason: String(reason || '').trim() || null,
      cashierId: req.user.userId,
      cashierName: req.user.name,
      managerId: manager.managerId,
      managerName: manager.managerName,
      managerRole: manager.managerRole,
      businessId: getBusinessId(),
      metadata: metadata && typeof metadata === 'object' ? metadata : null,
    });

    res.json({ success: true, auditId: id, authorizedBy: manager });
  }),
);

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (req: any, res) => {
    const clauses: string[] = ['a.businessId = ?'];
    const params: Array<string | number> = [getBusinessId()];

    if (req.query.from) {
      clauses.push('a.createdAt >= ?');
      params.push(String(req.query.from));
    }
    if (req.query.to) {
      clauses.push('a.createdAt <= ?');
      params.push(String(req.query.to));
    }
    if (req.query.action && req.query.action !== 'ALL') {
      clauses.push('a.action = ?');
      params.push(String(req.query.action).toUpperCase());
    }
    if (req.query.search) {
      const like = `%${String(req.query.search).trim()}%`;
      clauses.push(
        '(a.productName LIKE ? OR a.reason LIKE ? OR a.cashierName LIKE ? OR a.managerName LIKE ? OR a.action LIKE ?)',
      );
      params.push(like, like, like, like, like);
    }
    const limit = Math.min(Number(req.query.limit) || 150, 500);
    params.push(limit);

    const rows = query<any>(
      `SELECT a.* FROM "AuditLog" a WHERE ${clauses.join(' AND ')} ORDER BY a.createdAt DESC LIMIT ?`,
      params,
    );
    res.json(
      rows.map((row) => ({
        ...row,
        quantity: row.quantity === null ? null : round3(Number(row.quantity)),
        amount: row.amount === null ? null : round2(Number(row.amount)),
        metadata: row.metadata ? safeJson(row.metadata) : null,
      })),
    );
  }),
);

router.get(
  '/actions',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const rows = query<any>(
      `SELECT action, COUNT(*) AS count FROM "AuditLog" WHERE businessId = ? GROUP BY action ORDER BY action`,
      [getBusinessId()],
    );
    res.json(rows);
  }),
);

function safeJson(value: string) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export default router;
