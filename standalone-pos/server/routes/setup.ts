import { Router } from 'express';
import { loadConfig, saveConfig, publicConfig, isLinked } from '../config';
import { authenticate, requireAdmin } from '../middleware/auth';
import { asyncHandler, httpError } from '../middleware/errors';
import { pullChanges, pushChanges, runSync } from '../services/cloudSync';
import { one, getBusinessId } from '../db';

const router = Router();
router.use(authenticate);
const pairingSessions = new Map<string, { url: string; requestId: string; createdAt: number }>();

function normaliseUrl(value: string) {
  let url = String(value || '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/\/+$/, '');
}

async function fetchJson(url: string, init: RequestInit = {}, apiKey?: string) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (apiKey) {
    headers['x-api-key'] = apiKey;
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const response = await fetch(url, {
    ...init,
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { ok: response.ok, status: response.status, data };
}

async function validateConnection(backofficeUrl: string, apiKey: string) {
  if (!backofficeUrl) throw httpError(400, 'Enter the backoffice URL.');
  if (!apiKey) throw httpError(400, 'Enter the backoffice API key.');

  // A delta pull since the beginning confirms the key, URL and business scope.
  const probe = await fetchJson(
    `${backofficeUrl}/api/sync/delta?since=${encodeURIComponent('1970-01-01T00:00:00.000Z')}`,
    { method: 'GET' },
    apiKey,
  );
  if (probe.status === 401 || probe.status === 403) {
    throw httpError(401, 'The backoffice rejected this API key.');
  }
  if (!probe.ok) {
    throw httpError(
      502,
      probe.data?.error || `The backoffice responded with status ${probe.status}. Check the URL.`,
    );
  }
  const data = probe.data?.data || {};
  // The delta payload has no top-level business object, but its rows carry
  // businessId — derive the cloud business scope from any of them.
  const businessId =
    data.outlets?.find((row: any) => row?.businessId)?.businessId ||
    data.mpesaConfigs?.find((row: any) => row?.businessId)?.businessId ||
    data.users?.find((row: any) => row?.businessId)?.businessId ||
    '';
  return {
    outlets: Array.isArray(data.outlets) ? data.outlets : [],
    businessId: String(businessId || ''),
    businessName: data.businessSetup?.businessName || data.businessSetup?.name || null,
    counts: {
      users: (data.users || []).length,
      products: (data.products || []).length,
      inventory: (data.inventory || []).length,
      customers: (data.customers || []).length,
    },
  };
}

router.get('/status', (_req, res) => {
  const config = loadConfig();
  const business = one<any>('SELECT name FROM "Business" WHERE id = ?', [getBusinessId()]);
  res.json({
    ...publicConfig(),
    linked: isLinked(),
    localBusinessName: business?.name || 'WhizPoint Supermarket',
    ready: true,
  });
});

router.post(
  '/test',
  asyncHandler(async (req, res) => {
    const backofficeUrl = normaliseUrl(req.body?.backofficeUrl);
    const result = await validateConnection(backofficeUrl, String(req.body?.apiKey || '').trim());
    res.json({ success: true, backofficeUrl, ...result });
  }),
);

router.post(
  '/connect',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const backofficeUrl = normaliseUrl(req.body?.backofficeUrl);
    const apiKey = String(req.body?.apiKey || '').trim();
    const result = await validateConnection(backofficeUrl, apiKey);

    let outletId = String(req.body?.outletId || '').trim();
    let locationId = String(req.body?.locationId || '').trim();
    let locationName = String(req.body?.locationName || '').trim();
    let outletName = String(req.body?.outletName || '').trim();

    if (result.outlets.length === 1) {
      outletId = outletId || String(result.outlets[0].id);
      locationId = locationId || String(result.outlets[0].locationId || '');
      outletName = outletName || String(result.outlets[0].name || '');
    }

    const existing = loadConfig();
    saveConfig({
      mode: 'linked',
      backofficeUrl,
      apiKey,
      cloudBusinessId: result.businessId || existing.cloudBusinessId,
      cloudOutletId: outletId,
      cloudLocationId: locationId,
      cloudOutletName: outletName,
      cloudLocationName: locationName,
      lastError: null,
    });

    const sync = await runSync({ direction: 'pull' });
    res.json({
      success: true,
      config: publicConfig(),
      discovered: result,
      sync,
    });
  }),
);

router.post(
  '/select-outlet',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const config = loadConfig();
    if (!config.backofficeUrl || !config.apiKey) {
      throw httpError(400, 'Connect the backoffice first.');
    }
    const outletId = String(req.body?.outletId || '').trim();
    if (!outletId) throw httpError(400, 'Choose an outlet to bind this POS to.');
    const result = await validateConnection(config.backofficeUrl, config.apiKey);
    const outlet = result.outlets.find((row: any) => String(row.id) === outletId);
    saveConfig({
      cloudBusinessId: result.businessId || (outlet?.businessId ? String(outlet.businessId) : '') || config.cloudBusinessId,
      cloudOutletId: outletId,
      cloudLocationId: outlet ? String(outlet.locationId || '') : config.cloudLocationId,
      cloudOutletName: outlet ? String(outlet.name || '') : config.cloudOutletName,
    });
    const sync = await runSync({ direction: 'pull' });
    res.json({ success: true, config: publicConfig(), sync });
  }),
);

router.post(
  '/disconnect',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    saveConfig({
      mode: 'standalone',
      backofficeUrl: '',
      apiKey: '',
      cloudBusinessId: '',
      cloudLocationId: '',
      cloudOutletId: '',
      cloudLocationName: '',
      cloudOutletName: '',
      lastError: null,
    });
    res.json({ success: true, config: publicConfig() });
  }),
);

// ---------------------------------------------------------------------------
// Pairing-code flow (approve from the cloud web portal)
// ---------------------------------------------------------------------------
router.post(
  '/pair/start',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const backofficeUrl = normaliseUrl(req.body?.backofficeUrl);
    if (!backofficeUrl) throw httpError(400, 'Enter the backoffice URL.');

    const response = await fetchJson(`${backofficeUrl}/api/pairing/request`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'SERVER',
        deviceInfo: {
          name: req.body?.deviceName || 'WhizPoint Standalone POS',
          platform: process.platform,
          version: '1.0.0',
        },
      }),
    });
    if (!response.ok || !response.data?.requestId) {
      throw httpError(
        502,
        response.data?.error || 'The backoffice did not accept the pairing request.',
      );
    }
    pairingSessions.set(String(response.data.requestId), {
      url: backofficeUrl,
      requestId: String(response.data.requestId),
      createdAt: Date.now(),
    });
    res.json({
      success: true,
      requestId: response.data.requestId,
      expiresAt: response.data.expiresAt,
      message: 'Approve this device in the backoffice under Settings > Devices / Setup.',
    });
  }),
);

router.get(
  '/pair/status',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const requestId = String(req.query.requestId || '').trim();
    if (!requestId) throw httpError(400, 'Missing pairing request id.');
    const session = pairingSessions.get(requestId);
    const config = loadConfig();
    const baseUrl = session?.url || normaliseUrl(String(req.query.backofficeUrl || '')) || config.backofficeUrl;
    if (!baseUrl) throw httpError(400, 'Start pairing again from this device.');

    const response = await fetchJson(`${baseUrl}/api/pairing/${requestId}/status`, { method: 'GET' });
    if (!response.ok) {
      throw httpError(502, response.data?.error || 'Could not check pairing status.');
    }
    if (response.data?.status !== 'APPROVED') {
      return res.json({ success: true, status: response.data?.status || 'PENDING' });
    }

    const credentials = response.data.credentials || {};
    if (!credentials.apiKey) throw httpError(502, 'The backoffice did not return an API key.');
    pairingSessions.delete(requestId);

    saveConfig({
      mode: 'linked',
      backofficeUrl: baseUrl,
      apiKey: String(credentials.apiKey),
      cloudBusinessId: String(credentials.businessId || ''),
      cloudLocationId: String(credentials.outletId || ''),
      cloudLocationName: String(credentials.locationName || ''),
      cloudOutletName: String(credentials.locationName || ''),
      lastError: null,
    });

    const sync = await runSync({ direction: 'pull' });
    res.json({
      success: true,
      status: 'APPROVED',
      credentials: {
        businessName: credentials.businessName,
        locationName: credentials.locationName,
      },
      config: publicConfig(),
      sync,
    });
  }),
);

router.post(
  '/pull',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const pulled = await pullChanges();
    res.json({ success: true, pulled });
  }),
);

router.post(
  '/push',
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const pushed = await pushChanges();
    res.json({ success: true, pushed });
  }),
);

export default router;
