import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { one, query, run, nowIso, getBusinessId, getOutletId, getLocationId } from '../db';
import {
  authenticate,
  markLogin,
  sanitizeUser,
  signOverrideToken,
  signSession,
} from '../middleware/auth';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler, httpError } from '../middleware/errors';
import { isValidPin } from '../utils/money';
import {
  findManagerByCard,
  findManagerByPin,
  findUserByCard,
  findUserByIdentifier,
  findUserByPin,
} from '../utils/users';

const router = Router();

function parseSettings(raw: any): Record<string, any> {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw || {};
  } catch {
    return {};
  }
}

export function authPayload(user: any) {
  const business = one<any>('SELECT * FROM "Business" WHERE id = ?', [user.businessId]);
  const outlet = one<any>('SELECT * FROM "Outlet" WHERE id = ?', [user.outletId || getOutletId()]);
  const location = outlet
    ? one<any>('SELECT * FROM "StoreLocation" WHERE id = ?', [outlet.locationId])
    : null;
  return {
    token: signSession(user),
    user: sanitizeUser(user),
    business: business
      ? {
          id: business.id,
          name: business.name,
          email: business.email,
          kraPin: business.kraPin,
          settings: parseSettings(business.settings),
        }
      : null,
    outlet: outlet ? { id: outlet.id, name: outlet.name } : null,
    location: location ? { id: location.id, name: location.name, address: location.address } : null,
  };
}

function loginGuard() {
  return rateLimit({
    windowMs: 60_000,
    max: 20,
    keyPrefix: 'login',
    message: 'Too many sign-in attempts.',
  });
}

// ---------------------------------------------------------------------------
// Password login (email or username)
// ---------------------------------------------------------------------------
router.post(
  '/login',
  loginGuard(),
  asyncHandler(async (req, res) => {
    const { identifier, email, username, password } = req.body || {};
    const loginId = identifier || email || username;
    if (!loginId || !password) throw httpError(400, 'Enter your username/email and password.');

    const user = findUserByIdentifier(loginId);
    if (!user || Number(user.isActive) !== 1) throw httpError(401, 'Invalid credentials.');
    if (!bcrypt.compareSync(String(password), user.password)) {
      throw httpError(401, 'Invalid credentials.');
    }
    markLogin(user.id);
    res.json(authPayload(user));
  }),
);

// ---------------------------------------------------------------------------
// PIN login (cashier fast path)
// ---------------------------------------------------------------------------
router.post(
  '/pin-login',
  loginGuard(),
  asyncHandler(async (req, res) => {
    const pin = String(req.body?.pin || '').trim();
    if (!isValidPin(pin)) throw httpError(400, 'Enter a 4 to 6 digit PIN.');
    const user = findUserByPin(pin);
    if (!user) throw httpError(401, 'Incorrect PIN. Please try again.');
    markLogin(user.id);
    res.json(authPayload(user));
  }),
);

// ---------------------------------------------------------------------------
// Staff card login (barcode scan)
// ---------------------------------------------------------------------------
router.post(
  '/card-login',
  loginGuard(),
  asyncHandler(async (req, res) => {
    const token = String(req.body?.cardToken || req.body?.token || '').trim();
    if (!token) throw httpError(400, 'Scan a staff ID card to sign in.');
    const user = findUserByCard(token);
    if (!user) throw httpError(401, 'This staff card is not recognised or has been revoked.');
    markLogin(user.id);
    res.json(authPayload(user));
  }),
);

// ---------------------------------------------------------------------------
// Manager / supervisor override (PIN or card)
// ---------------------------------------------------------------------------
router.post(
  '/manager-verify',
  rateLimit({
    windowMs: 60_000,
    max: 12,
    keyPrefix: 'manager',
    message: 'Too many authorization attempts.',
  }),
  asyncHandler(async (req, res) => {
    const action = String(req.body?.action || '').trim();
    const pin = String(req.body?.pin || '').trim();
    const cardToken = String(req.body?.cardToken || '').trim();
    if (!action) throw httpError(400, 'The action being authorized is missing.');
    if (!pin && !cardToken) throw httpError(400, 'Enter a manager PIN or scan a manager card.');

    const manager = pin ? findManagerByPin(pin) : findManagerByCard(cardToken);
    if (!manager) throw httpError(401, 'Manager authorization failed. Check the PIN/card and role.');

    const overrideToken = signOverrideToken(manager, action);
    res.json({
      success: true,
      overrideToken,
      expiresIn: 120,
      manager: {
        id: manager.id,
        name: manager.name,
        role: manager.role,
      },
      action,
    });
  }),
);

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------
router.get(
  '/me',
  authenticate,
  asyncHandler(async (req: any, res) => {
    const user = one<any>('SELECT * FROM "User" WHERE id = ?', [req.user.userId]);
    if (!user) throw httpError(404, 'User not found.');
    res.json(authPayload(user));
  }),
);

router.post('/logout', authenticate, (_req, res) => {
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// PIN change
// ---------------------------------------------------------------------------
router.post(
  '/change-pin',
  authenticate,
  asyncHandler(async (req: any, res) => {
    const { currentPin, currentPassword, newPin } = req.body || {};
    const user = one<any>('SELECT * FROM "User" WHERE id = ?', [req.user.userId]);
    if (!user) throw httpError(404, 'User not found.');

    const pinOk = currentPin && user.pinHash && bcrypt.compareSync(String(currentPin), user.pinHash);
    const passwordOk =
      currentPassword && bcrypt.compareSync(String(currentPassword), String(user.password));
    if (!pinOk && !passwordOk) throw httpError(401, 'Current PIN or password is incorrect.');

    if (!isValidPin(newPin)) throw httpError(400, 'The new PIN must be 4 to 6 digits.');
    const duplicate = findUserByPin(String(newPin));
    if (duplicate && duplicate.id !== user.id) throw httpError(409, 'That PIN is already in use.');

    run('UPDATE "User" SET pinHash = ?, pin = NULL, mustChangePin = 0, updatedAt = ? WHERE id = ?', [
      bcrypt.hashSync(String(newPin), 10),
      nowIso(),
      user.id,
    ]);
    res.json({ success: true });
  }),
);

// ---------------------------------------------------------------------------
// Forced first-run credential setup
// ---------------------------------------------------------------------------
// Admins flag an account with mustChangePin when creating/resetting it. The
// session is already authenticated, so the user can set a new PIN and password
// without re-entering the old ones. The flag is cleared on success and a fresh
// session payload is returned so the client leaves the setup screen immediately.
router.post(
  '/setup-credentials',
  authenticate,
  asyncHandler(async (req: any, res) => {
    const { newPin, newPassword, confirmPassword } = req.body || {};
    const user = one<any>('SELECT * FROM "User" WHERE id = ?', [req.user.userId]);
    if (!user) throw httpError(404, 'User not found.');

    if (!isValidPin(String(newPin || ''))) throw httpError(400, 'Choose a new 4 to 6 digit PIN.');
    const pin = String(newPin);
    const duplicate = findUserByPin(pin);
    if (duplicate && duplicate.id !== user.id) throw httpError(409, 'That PIN is already in use.');

    const password = String(newPassword || '');
    if (password.length < 8) throw httpError(400, 'Password must be at least 8 characters.');
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      throw httpError(400, 'Password must include at least one letter and one number.');
    }
    if (confirmPassword !== undefined && String(confirmPassword) !== password) {
      throw httpError(400, 'The passwords do not match.');
    }

    run(
      'UPDATE "User" SET pinHash = ?, pin = NULL, password = ?, mustChangePin = 0, updatedAt = ? WHERE id = ?',
      [bcrypt.hashSync(pin, 10), bcrypt.hashSync(password, 10), nowIso(), user.id],
    );
    markLogin(user.id);

    const updated = one<any>('SELECT * FROM "User" WHERE id = ?', [user.id]);
    res.json(authPayload(updated));
  }),
);

// ---------------------------------------------------------------------------
// Public bootstrap information (login screen branding)
// ---------------------------------------------------------------------------
router.get(
  '/bootstrap',
  asyncHandler(async (_req, res) => {
    const business = one<any>('SELECT name, settings FROM "Business" WHERE id = ?', [getBusinessId()]);
    const productCount = one<{ count: number }>('SELECT COUNT(*) AS count FROM "Product"');
    const userCount = one<{ count: number }>('SELECT COUNT(*) AS count FROM "User"');
    res.json({
      businessName: business?.name || 'WhizPoint Supermarket',
      settings: parseSettings(business?.settings),
      outlet: one<any>('SELECT id, name FROM "Outlet" WHERE id = ?', [getOutletId()]),
      productCount: Number(productCount?.count || 0),
      userCount: Number(userCount?.count || 0),
    });
  }),
);

export default router;
