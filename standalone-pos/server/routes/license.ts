import { Router } from 'express';
import { rateLimit } from '../middleware/rateLimit';
import { asyncHandler, httpError } from '../middleware/errors';
import { activateLicense, licenseState } from '../services/license';

const router = Router();

// Public on purpose: the license gate renders before sign-in, so the till
// must be able to read its license state (and activate) with no session.
router.get('/status', (_req, res) => {
  res.json(licenseState());
});

router.post(
  '/activate',
  rateLimit({
    windowMs: 60_000,
    max: 10,
    keyPrefix: 'license-activate',
    message: 'Too many activation attempts.',
  }),
  asyncHandler(async (req, res) => {
    const code = String(
      req.body?.code || req.body?.voucherCode || req.body?.licenseToken || '',
    ).trim();
    const result = await activateLicense(code);
    if (!result.ok) {
      const failure = result as { ok: false; error: string };
      throw httpError(400, failure.error);
    }
    res.json({ success: true, license: result.state });
  }),
);

export default router;
