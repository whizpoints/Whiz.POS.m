import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { one, query, run, nowIso, getBusinessId } from '../db';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { round2, toNumber } from '../utils/money';

const router = Router();
router.use(authenticate);

function mapCustomer(row: any) {
  return {
    ...row,
    loyaltyPoints: Number(row.loyaltyPoints || 0),
    totalSpent: round2(Number(row.totalSpent || 0)),
  };
}

router.get(
  '/',
  asyncHandler(async (req: any, res) => {
    const clauses: string[] = ['businessId = ?'];
    const params: Array<string | number> = [getBusinessId()];
    if (req.query.search) {
      const like = `%${String(req.query.search).trim()}%`;
      clauses.push('(name LIKE ? OR phone LIKE ? OR email LIKE ?)');
      params.push(like, like, like);
    }
    params.push(Math.min(Number(req.query.limit) || 300, 1000));
    const rows = query<any>(
      `SELECT * FROM "Customer" WHERE ${clauses.join(' AND ')} ORDER BY name COLLATE NOCASE LIMIT ?`,
      params,
    );
    res.json(rows.map(mapCustomer));
  }),
);

router.post(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) throw httpError(400, 'Customer name is required.');
    const id = randomUUID();
    const now = nowIso();
    run(
      `INSERT INTO "Customer" (id, businessId, name, phone, email, loyaltyPoints, totalSpent, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        getBusinessId(),
        name,
        String(req.body?.phone || '').trim() || null,
        String(req.body?.email || '').trim() || null,
        Math.round(toNumber(req.body?.loyaltyPoints, 0)),
        round2(toNumber(req.body?.totalSpent, 0)),
        now,
        now,
      ],
    );
    res.status(201).json(mapCustomer(one<any>('SELECT * FROM "Customer" WHERE id = ?', [id])));
  }),
);

router.put(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const existing = one<any>('SELECT * FROM "Customer" WHERE id = ?', [req.params.id]);
    if (!existing) throw httpError(404, 'Customer not found.');
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
    if (!name) throw httpError(400, 'Customer name cannot be empty.');
    run(
      `UPDATE "Customer" SET name = ?, phone = ?, email = ?, loyaltyPoints = ?, totalSpent = ?, updatedAt = ? WHERE id = ?`,
      [
        name,
        req.body?.phone !== undefined ? String(req.body.phone).trim() || null : existing.phone,
        req.body?.email !== undefined ? String(req.body.email).trim() || null : existing.email,
        req.body?.loyaltyPoints !== undefined
          ? Math.round(toNumber(req.body.loyaltyPoints, 0))
          : existing.loyaltyPoints,
        req.body?.totalSpent !== undefined
          ? round2(toNumber(req.body.totalSpent, 0))
          : existing.totalSpent,
        nowIso(),
        existing.id,
      ],
    );
    res.json(mapCustomer(one<any>('SELECT * FROM "Customer" WHERE id = ?', [existing.id])));
  }),
);

router.delete(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const existing = one<any>('SELECT * FROM "Customer" WHERE id = ?', [req.params.id]);
    if (!existing) throw httpError(404, 'Customer not found.');
    run('DELETE FROM "Customer" WHERE id = ?', [existing.id]);
    res.json({ success: true });
  }),
);

export default router;
