import { Router } from 'express';
import { one, query, getBusinessId } from '../db';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { publicConfig } from '../config';
import { runSync, isSyncing } from '../services/cloudSync';

const router = Router();
router.use(authenticate);

router.get('/status', (_req, res) => {
  const last = one<any>(
    `SELECT * FROM "SyncLog" WHERE businessId = ? ORDER BY createdAt DESC LIMIT 1`,
    [getBusinessId()],
  );
  const pending = {
    receipts: Number(
      one<{ count: number }>(
        `SELECT COUNT(*) AS count FROM "Receipt" WHERE updatedAt > ?`,
        [publicConfig().lastPushAt || '1970-01-01T00:00:00.000Z'],
      )?.count || 0,
    ),
    products: Number(
      one<{ count: number }>(
        `SELECT COUNT(*) AS count FROM "Product" WHERE updatedAt > ?`,
        [publicConfig().lastPullAt || '1970-01-01T00:00:00.000Z'],
      )?.count || 0,
    ),
  };
  res.json({
    config: publicConfig(),
    syncing: isSyncing(),
    lastLog: last
      ? {
          ...last,
          details: safeJson(last.details),
        }
      : null,
    pending,
  });
});

router.post(
  '/now',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const direction = String(req.body?.direction || 'both').toLowerCase();
    if (!['both', 'pull', 'push'].includes(direction)) {
      throw httpError(400, 'Direction must be both, pull or push.');
    }
    const result = await runSync({ direction: direction as 'both' | 'pull' | 'push' });
    res.json(result);
  }),
);

router.post(
  '/force',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const result = await runSync({ direction: 'both' });
    res.json(result);
  }),
);

router.get(
  '/logs',
  requireAdmin,
  asyncHandler(async (req: any, res) => {
    const clauses: string[] = ['businessId = ?'];
    const params: Array<string | number> = [getBusinessId()];
    if (req.query.status && req.query.status !== 'ALL') {
      clauses.push('status = ?');
      params.push(String(req.query.status).toUpperCase());
    }
    if (req.query.type && req.query.type !== 'ALL') {
      clauses.push('type = ?');
      params.push(String(req.query.type).toUpperCase());
    }
    params.push(Math.min(Number(req.query.limit) || 100, 500));
    const rows = query<any>(
      `SELECT * FROM "SyncLog" WHERE ${clauses.join(' AND ')} ORDER BY createdAt DESC LIMIT ?`,
      params,
    );
    res.json(rows.map((row) => ({ ...row, details: safeJson(row.details) })));
  }),
);

function safeJson(value: string) {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export default router;
