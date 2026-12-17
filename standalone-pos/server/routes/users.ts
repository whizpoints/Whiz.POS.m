import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { one, query, run, nowIso } from '../db';
import { authenticate, hashCardToken, requireAdmin, sanitizeUser } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { isValidPin } from '../utils/money';
import { generateStaffCardToken } from '../utils/cards';
import { findUserByPin } from '../utils/users';

const router = Router();
router.use(authenticate);

const ROLES = ['ADMIN', 'MANAGER', 'SUPERVISOR', 'CASHIER', 'STOCK'];

function normaliseUsername(value: string, fallback: string) {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  return cleaned || fallback;
}

function validateNewPassword(password: string) {
  if (!password) return;
  if (password.length < 8) throw httpError(400, 'Password must be at least 8 characters.');
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw httpError(400, 'Password must include at least one letter and one number.');
  }
}

function listUsers() {
  return query<any>(
    `SELECT u.id, u.name, u.email, u.username, u.role, u.outletId, u.locationId,
            u.isActive, u.mustChangePin, u.lastLoginAt, u.staffCardIssuedAt, u.createdAt, u.updatedAt,
            CASE WHEN u.staffCardTokenHash IS NULL THEN 0 ELSE 1 END AS hasCard,
            o.name AS outletName
       FROM "User" u
       LEFT JOIN "Outlet" o ON o.id = u.outletId
      ORDER BY CASE u.role WHEN 'ADMIN' THEN 0 WHEN 'MANAGER' THEN 1 WHEN 'SUPERVISOR' THEN 2 ELSE 3 END,
               u.name COLLATE NOCASE`,
  ).map((user) => ({
    ...user,
    isActive: Number(user.isActive) === 1,
    mustChangePin: Number(user.mustChangePin) === 1,
    hasCard: Number(user.hasCard) === 1,
  }));
}

router.get(
  '/',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    res.json(listUsers());
  }),
);

router.get('/roles', requireAdmin, (_req, res) => res.json(ROLES));

router.post(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const {
      name,
      email,
      username,
      password,
      pin,
      role = 'CASHIER',
      mustChangePin = false,
    } = req.body || {};

    const trimmedName = String(name || '').trim();
    if (!trimmedName) throw httpError(400, 'Staff name is required.');

    const upperRole = String(role || 'CASHIER').toUpperCase();
    if (!ROLES.includes(upperRole)) throw httpError(400, 'Invalid staff role.');

    const existing = one<any>('SELECT id FROM "Business" LIMIT 1');
    const businessId = existing?.id;
    if (!businessId) throw httpError(400, 'Business is not configured yet.');

    const outlet = one<any>('SELECT id, locationId FROM "Outlet" ORDER BY createdAt LIMIT 1');

    const fallbackUsername = normaliseUsername(
      trimmedName,
      `staff${Math.floor(Math.random() * 9000 + 1000)}`,
    );
    let finalUsername = normaliseUsername(username, fallbackUsername);
    let attempt = 0;
    while (one<any>('SELECT id FROM "User" WHERE lower(username) = lower(?)', [finalUsername])) {
      attempt += 1;
      finalUsername = `${fallbackUsername}${attempt}`;
    }

    const finalEmail = String(email || '').trim() || `${finalUsername}@pos.local`;
    if (one<any>('SELECT id FROM "User" WHERE lower(email) = lower(?)', [finalEmail])) {
      throw httpError(409, 'That email address is already in use.');
    }

    const trimmedPin = String(pin || '').trim();
    if (trimmedPin) {
      if (!isValidPin(trimmedPin)) throw httpError(400, 'PIN must be 4 to 6 digits.');
      const duplicatePin = findUserByPin(trimmedPin);
      if (duplicatePin) throw httpError(409, 'That PIN is already in use by another staff member.');
    }

    validateNewPassword(password);
    const passwordValue = password
      ? bcrypt.hashSync(String(password), 10)
      : bcrypt.hashSync(`pos-${randomUUID()}`, 10);

    const id = randomUUID();
    const now = nowIso();
    run(
      `INSERT INTO "User"
        (id, businessId, locationId, outletId, email, username, password, pin, pinHash, name, role,
         isActive, mustChangePin, lastLoginAt, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, NULL, ?, ?)`,
      [
        id,
        businessId,
        outlet?.locationId || null,
        outlet?.id || '1',
        finalEmail,
        finalUsername,
        passwordValue,
        trimmedPin ? bcrypt.hashSync(trimmedPin, 10) : null,
        trimmedName,
        upperRole,
        mustChangePin ? 1 : 0,
        now,
        now,
      ],
    );

    const user = one<any>('SELECT * FROM "User" WHERE id = ?', [id]);
    res.status(201).json(sanitizeUser(user));
  }),
);

router.put(
  '/:id',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const existing = one<any>('SELECT * FROM "User" WHERE id = ?', [id]);
    if (!existing) throw httpError(404, 'Staff member not found.');

    const { name, email, username, password, pin, role, isActive, mustChangePin } = req.body || {};
    const updates: Record<string, any> = {};

    if (name !== undefined) {
      const trimmed = String(name).trim();
      if (!trimmed) throw httpError(400, 'Staff name cannot be empty.');
      updates.name = trimmed;
    }
    if (email !== undefined) {
      const value = String(email).trim();
      if (value) {
        const duplicate = one<any>('SELECT id FROM "User" WHERE lower(email) = lower(?) AND id <> ?', [
          value,
          id,
        ]);
        if (duplicate) throw httpError(409, 'That email address is already in use.');
      }
      updates.email = value || existing.email;
    }
    if (username !== undefined) {
      const value = normaliseUsername(username, existing.username || 'staff');
      const duplicate = one<any>(
        'SELECT id FROM "User" WHERE lower(username) = lower(?) AND id <> ?',
        [value, id],
      );
      if (duplicate) throw httpError(409, 'That username is already in use.');
      updates.username = value;
    }
    if (role !== undefined) {
      const value = String(role).toUpperCase();
      if (!ROLES.includes(value)) throw httpError(400, 'Invalid staff role.');
      updates.role = value;
    }
    if (isActive !== undefined) updates.isActive = isActive ? 1 : 0;
    if (mustChangePin !== undefined) updates.mustChangePin = mustChangePin ? 1 : 0;

    if (pin !== undefined) {
      const value = String(pin || '').trim();
      if (value) {
        if (!isValidPin(value)) throw httpError(400, 'PIN must be 4 to 6 digits.');
        const duplicate = findUserByPin(value);
        if (duplicate && duplicate.id !== id) throw httpError(409, 'That PIN is already in use.');
        updates.pinHash = bcrypt.hashSync(value, 10);
        updates.pin = null;
      }
    }

    if (password) {
      validateNewPassword(String(password));
      updates.password = bcrypt.hashSync(String(password), 10);
    }

    if (Object.keys(updates).length === 0) {
      return res.json(sanitizeUser(existing));
    }

    updates.updatedAt = nowIso();
    const columns = Object.keys(updates);
    run(
      `UPDATE "User" SET ${columns.map((column) => `"${column}" = ?`).join(', ')} WHERE id = ?`,
      [...columns.map((column) => updates[column]), id],
    );

    if (existing.role === 'ADMIN' && updates.role && updates.role !== 'ADMIN') {
      const admins = one<{ count: number }>(
        `SELECT COUNT(*) AS count FROM "User" WHERE role = 'ADMIN' AND isActive = 1 AND id <> ?`,
        [id],
      );
      if (Number(admins?.count || 0) === 0) {
        run(`UPDATE "User" SET role = 'ADMIN' WHERE id = ?`, [id]);
        throw httpError(400, 'At least one active administrator is required.');
      }
    }

    res.json(sanitizeUser(one<any>('SELECT * FROM "User" WHERE id = ?', [id])));
  }),
);

router.delete(
  '/:id',
  requireAdmin,
  asyncHandler(async (req: any, res) => {
    const { id } = req.params;
    if (id === req.user.userId) throw httpError(400, 'You cannot deactivate your own account.');
    const existing = one<any>('SELECT * FROM "User" WHERE id = ?', [id]);
    if (!existing) throw httpError(404, 'Staff member not found.');

    if (existing.role === 'ADMIN') {
      const admins = one<{ count: number }>(
        `SELECT COUNT(*) AS count FROM "User" WHERE role = 'ADMIN' AND isActive = 1 AND id <> ?`,
        [id],
      );
      if (Number(admins?.count || 0) === 0) throw httpError(400, 'The last administrator cannot be removed.');
    }

    run('UPDATE "User" SET isActive = 0, staffCardTokenHash = NULL, updatedAt = ? WHERE id = ?', [
      nowIso(),
      id,
    ]);
    res.json({ success: true, deactivated: true });
  }),
);

// ---------------------------------------------------------------------------
// Staff ID cards
// ---------------------------------------------------------------------------
router.post(
  '/:id/card',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const user = one<any>('SELECT * FROM "User" WHERE id = ?', [id]);
    if (!user) throw httpError(404, 'Staff member not found.');
    if (Number(user.isActive) !== 1) throw httpError(400, 'Activate the staff member first.');

    const token = generateStaffCardToken();
    const now = nowIso();
    run('UPDATE "User" SET staffCardTokenHash = ?, staffCardIssuedAt = ?, updatedAt = ? WHERE id = ?', [
      hashCardToken(token),
      now,
      now,
      id,
    ]);
    res.json({
      success: true,
      token,
      issuedAt: now,
      user: sanitizeUser(one<any>('SELECT * FROM "User" WHERE id = ?', [id])),
    });
  }),
);

router.delete(
  '/:id/card',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const user = one<any>('SELECT * FROM "User" WHERE id = ?', [id]);
    if (!user) throw httpError(404, 'Staff member not found.');
    run('UPDATE "User" SET staffCardTokenHash = NULL, staffCardIssuedAt = NULL, updatedAt = ? WHERE id = ?', [
      nowIso(),
      id,
    ]);
    res.json({ success: true });
  }),
);

export default router;
