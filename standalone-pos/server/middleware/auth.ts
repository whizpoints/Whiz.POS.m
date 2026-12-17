import jwt from 'jsonwebtoken';
import { randomUUID, createHash } from 'node:crypto';
import { getJwtSecret } from '../config';
import { one, run, nowIso } from '../db';

export type SessionUser = {
  userId: string;
  businessId: string;
  role: string;
  name: string;
  username?: string | null;
  outletId?: string | null;
};

export type ManagerIdentity = {
  managerId: string;
  managerName: string;
  managerRole: string;
};

const OVERRIDE_TTL_SECONDS = 120;
const usedOverrideIds = new Map<string, number>();

function cleanupOverrideIds() {
  const now = Date.now();
  for (const [jid, expiresAt] of usedOverrideIds) {
    if (expiresAt < now) usedOverrideIds.delete(jid);
  }
}

export function signSession(user: any): string {
  const payload: SessionUser = {
    userId: user.id,
    businessId: user.businessId,
    role: user.role,
    name: user.name,
    username: user.username || null,
    outletId: user.outletId || '1',
  };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '12h' });
}

export function signOverrideToken(manager: any, action: string): string {
  return jwt.sign(
    {
      kind: 'manager-override',
      managerId: manager.id,
      managerName: manager.name,
      managerRole: manager.role,
      action,
      jti: randomUUID(),
    },
    getJwtSecret(),
    { expiresIn: OVERRIDE_TTL_SECONDS },
  );
}

export function verifyOverrideToken(token: string, action: string): ManagerIdentity {
  if (!token) throw new Error('Manager authorization is required.');
  let payload: any;
  try {
    payload = jwt.verify(token, getJwtSecret());
  } catch {
    throw new Error('Manager authorization expired or invalid. Please authorize again.');
  }
  if (payload?.kind !== 'manager-override') throw new Error('Invalid manager authorization.');
  if (!payload?.action || payload.action !== action) {
    throw new Error('This authorization was issued for a different action.');
  }
  cleanupOverrideIds();
  if (usedOverrideIds.has(payload.jti)) {
    throw new Error('This authorization has already been used.');
  }
  const manager = one<any>('SELECT id, name, role, isActive FROM "User" WHERE id = ?', [
    payload.managerId,
  ]);
  if (!manager || Number(manager.isActive) !== 1) {
    throw new Error('The authorizing manager account is no longer active.');
  }
  if (!['ADMIN', 'MANAGER', 'SUPERVISOR'].includes(String(manager.role).toUpperCase())) {
    throw new Error('This user is not allowed to authorize manager actions.');
  }
  usedOverrideIds.set(payload.jti, Date.now() + OVERRIDE_TTL_SECONDS * 1000);
  return {
    managerId: manager.id,
    managerName: manager.name,
    managerRole: manager.role,
  };
}

export async function authenticate(req: any, res: any, next: any) {
  const header = req.headers.authorization || '';
  const token = header.replace(/^Bearer\s+/i, '').trim() || req.headers['x-api-key'];
  if (!token) return res.status(401).json({ error: 'Missing authorization token' });

  try {
    const payload = jwt.verify(String(token), getJwtSecret()) as any;
    if (payload?.kind === 'manager-override') {
      return res.status(401).json({ error: 'Manager override tokens cannot be used as a session' });
    }
    const user = one<any>('SELECT id, businessId, role, name, username, outletId, isActive FROM "User" WHERE id = ?', [
      payload.userId,
    ]);
    if (!user || Number(user.isActive) !== 1) {
      return res.status(401).json({ error: 'Session user is inactive. Please sign in again.' });
    }
    req.user = {
      userId: user.id,
      businessId: user.businessId,
      role: user.role,
      name: user.name,
      username: user.username,
      outletId: user.outletId || '1',
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }
}

export function requireRole(...roles: string[]) {
  const allowed = roles.map((role) => role.toUpperCase());
  return (req: any, res: any, next: any) => {
    const role = String(req.user?.role || '').toUpperCase();
    if (!allowed.includes(role)) {
      return res.status(403).json({ error: 'You do not have permission to perform this action.' });
    }
    return next();
  };
}

/** Back-office routes are strictly ADMIN-only (manager override tokens are separate). */
export function requireAdmin(req: any, res: any, next: any) {
  const role = String(req.user?.role || '').toUpperCase();
  if (role !== 'ADMIN') {
    return res.status(403).json({ error: 'Back office access is restricted to administrators.' });
  }
  return next();
}

export function hashCardToken(token: string): string {
  return createHash('sha256').update(String(token || '').trim()).digest('hex');
}

export function sanitizeUser(user: any) {
  if (!user) return null;
  const {
    password,
    pin,
    pinHash,
    staffCardTokenHash,
    verificationToken,
    pairingCode,
    ...safe
  } = user;
  return {
    ...safe,
    isActive: Number(safe.isActive ?? 1) === 1,
    mustChangePin: Number(safe.mustChangePin ?? 0) === 1,
  };
}

export function markLogin(userId: string) {
  try {
    run('UPDATE "User" SET lastLoginAt = ?, updatedAt = ? WHERE id = ?', [nowIso(), nowIso(), userId]);
  } catch {}
}
