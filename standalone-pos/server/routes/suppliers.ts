import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { one, query, run, nowIso, getBusinessId } from '../db';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  asyncHandler(async (req: any, res) => {
    const clauses: string[] = ['businessId = ?'];
    const params: Array<string | number> = [getBusinessId()];
    if (req.query.search) {
      const like = `%${String(req.query.search).trim()}%`;
      clauses.push('(name LIKE ? OR contact LIKE ? OR phone LIKE ? OR email LIKE ?)');
      params.push(like, like, like, like);
    }
    params.push(Math.min(Number(req.query.limit) || 300, 1000));
    res.json(
      query<any>(
        `SELECT * FROM "Supplier" WHERE ${clauses.join(' AND ')} ORDER BY name COLLATE NOCASE LIMIT ?`,
        params,
      ),
    );
  }),
);

router.post(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) throw httpError(400, 'Supplier name is required.');
    const id = randomUUID();
    const now = nowIso();
    run(
      `INSERT INTO "Supplier" (id, businessId, name, contact, phone, email, address, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        getBusinessId(),
        name,
        String(req.body?.contact || '').trim() || null,
        String(req.body?.phone || '').trim() || null,
        String(req.body?.email || '').trim() || null,
        String(req.body?.address || '').trim() || null,
        now,
        now,
      ],
    );
    res.status(201).json(one<any>('SELECT * FROM "Supplier" WHERE id = ?', [id]));
  }),
);

router.put(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const existing = one<any>('SELECT * FROM "Supplier" WHERE id = ?', [req.params.id]);
    if (!existing) throw httpError(404, 'Supplier not found.');
    const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
    if (!name) throw httpError(400, 'Supplier name cannot be empty.');
    run(
      `UPDATE "Supplier" SET name = ?, contact = ?, phone = ?, email = ?, address = ?, updatedAt = ? WHERE id = ?`,
      [
        name,
        req.body?.contact !== undefined ? String(req.body.contact).trim() || null : existing.contact,
        req.body?.phone !== undefined ? String(req.body.phone).trim() || null : existing.phone,
        req.body?.email !== undefined ? String(req.body.email).trim() || null : existing.email,
        req.body?.address !== undefined ? String(req.body.address).trim() || null : existing.address,
        nowIso(),
        existing.id,
      ],
    );
    res.json(one<any>('SELECT * FROM "Supplier" WHERE id = ?', [existing.id]));
  }),
);

router.delete(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const existing = one<any>('SELECT * FROM "Supplier" WHERE id = ?', [req.params.id]);
    if (!existing) throw httpError(404, 'Supplier not found.');
    run('DELETE FROM "Supplier" WHERE id = ?', [existing.id]);
    res.json({ success: true });
  }),
);

export default router;
