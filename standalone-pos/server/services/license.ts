import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { nowIso } from '../db';
import { isLinked, loadConfig, saveConfig } from '../config';
import { ensureCloudBusinessId } from '../routes/mpesa';

// ---------------------------------------------------------------------------
// Licensing: signed license tokens (Ed25519), machine-bound, verified offline
// with the embedded public key; re-validated online periodically when linked.
// Tokens are issued by the webportal after voucher redemption
// (checkout.whizpoint.app sells the vouchers).
// ---------------------------------------------------------------------------

export const LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA0mztywYqzFDmkxO7bq3B3A7+qFDfbm+9oLIeGZ0bNKg=
-----END PUBLIC KEY-----`;

const TRIAL_DAYS = 14;
const GRACE_DAYS = 7;

let cachedMachineId: string | null = null;

export function machineId(): string {
  if (cachedMachineId) return cachedMachineId;
  let seed = '';
  try {
    const out = execFileSync(
      'reg',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
      { encoding: 'utf8', timeout: 5000, windowsHide: true },
    );
    const match = out.match(/MachineGuid\s+REG_SZ\s+(.+)/i);
    if (match) seed = match[1].trim();
  } catch {}
  if (!seed) seed = `${os.hostname()}|${os.platform()}|${os.arch()}|${os.userInfo().username}`;
  cachedMachineId = crypto.createHash('sha256').update(seed).digest('hex');
  return cachedMachineId;
}

export function machineIdShort(): string {
  const hash = machineId();
  return `${hash.slice(0, 4)}-${hash.slice(4, 8)}-${hash.slice(8, 12)}`.toUpperCase();
}

export type LicensePayload = {
  v: number;
  licenseId: string;
  plan: string;
  machineIdHash: string;
  issuedAt: string;
  expiresAt: string;
};

export function verifyLicenseToken(token: string): LicensePayload | null {
  try {
    const [body, sigB64] = String(token || '').split('.');
    if (!body || !sigB64) return null;
    const ok = crypto.verify(
      null,
      Buffer.from(body),
      LICENSE_PUBLIC_KEY,
      Buffer.from(sigB64, 'base64url'),
    );
    if (!ok) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload && payload.v === 1 ? payload : null;
  } catch {
    return null;
  }
}

export type LicenseState = {
  state: 'trial' | 'active' | 'grace' | 'expired' | 'invalid' | 'machine-mismatch' | 'revoked';
  locked: boolean;
  plan: string | null;
  expiresAt: string | null;
  daysLeft: number | null;
  trialEndsAt: string | null;
  lastValidatedAt: string | null;
  machineId: string;
  machineIdShort: string;
};

export function licenseState(): LicenseState {
  const cfg = loadConfig();
  const now = Date.now();
  const base = {
    machineId: machineId(),
    machineIdShort: machineIdShort(),
    lastValidatedAt: cfg.lastValidatedAt || null,
    trialEndsAt: cfg.trialEndsAt || null,
  };

  if (!cfg.licenseToken) {
    let trialEndsAt = cfg.trialEndsAt || null;
    if (!trialEndsAt) {
      trialEndsAt = new Date(now + TRIAL_DAYS * 86400_000).toISOString();
      saveConfig({ trialEndsAt });
    }
    const left = Math.ceil((Date.parse(trialEndsAt) - now) / 86400_000);
    return {
      ...base,
      trialEndsAt,
      state: left > 0 ? 'trial' : 'expired',
      locked: left <= 0,
      plan: null,
      expiresAt: null,
      daysLeft: left,
    };
  }

  if (cfg.licenseRevoked) {
    return { ...base, state: 'revoked', locked: true, plan: null, expiresAt: null, daysLeft: null };
  }

  const payload = verifyLicenseToken(cfg.licenseToken);
  if (!payload) {
    return { ...base, state: 'invalid', locked: true, plan: null, expiresAt: null, daysLeft: null };
  }
  if (payload.machineIdHash && payload.machineIdHash !== machineId()) {
    return {
      ...base,
      state: 'machine-mismatch',
      locked: true,
      plan: payload.plan,
      expiresAt: payload.expiresAt,
      daysLeft: null,
    };
  }

  const expiresMs = Date.parse(payload.expiresAt);
  const daysLeft = Math.ceil((expiresMs - now) / 86400_000);
  if (now > expiresMs + GRACE_DAYS * 86400_000) {
    return { ...base, state: 'expired', locked: true, plan: payload.plan, expiresAt: payload.expiresAt, daysLeft };
  }
  if (now > expiresMs) {
    return { ...base, state: 'grace', locked: false, plan: payload.plan, expiresAt: payload.expiresAt, daysLeft };
  }
  return { ...base, state: 'active', locked: false, plan: payload.plan, expiresAt: payload.expiresAt, daysLeft };
}

export async function validateOnline(): Promise<boolean> {
  const cfg = loadConfig();
  if (!cfg.licenseToken || !isLinked()) return false;
  try {
    await ensureCloudBusinessId();
    const response = await fetch(`${cfg.backofficeUrl.replace(/\/+$/, '')}/api/license/validate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({ licenseToken: cfg.licenseToken, machineId: machineId() }),
      signal: AbortSignal.timeout(20_000),
    });
    const data: any = await response.json().catch(() => ({}));
    if (response.ok && data?.valid) {
      saveConfig({ lastValidatedAt: nowIso(), licenseRevoked: false });
      return true;
    }
    if (['REVOKED', 'EXPIRED', 'NOT_FOUND'].includes(String(data?.reason || ''))) {
      saveConfig({ licenseRevoked: true });
    }
    return false;
  } catch {
    return false;
  }
}

export async function activateLicense(
  codeRaw: string,
): Promise<{ ok: true; state: LicenseState } | { ok: false; error: string }> {
  const code = String(codeRaw || '').trim();
  if (!code) return { ok: false, error: 'Enter a license key or voucher code.' };

  // Direct license token: verifiable fully offline.
  if (code.includes('.')) {
    const payload = verifyLicenseToken(code);
    if (!payload) return { ok: false, error: 'That license key is not valid.' };
    if (payload.machineIdHash && payload.machineIdHash !== machineId()) {
      return {
        ok: false,
        error: 'That license belongs to a different machine. Ask support to transfer it.',
      };
    }
    saveConfig({ licenseToken: code, licenseRevoked: false, lastValidatedAt: nowIso() });
    void validateOnline();
    return { ok: true, state: licenseState() };
  }

  // Voucher code: redeem online against the linked backoffice.
  if (!isLinked()) {
    return {
      ok: false,
      error: 'Connect this POS to your backoffice first (Back Office → Sync), then redeem the voucher.',
    };
  }
  try {
    const cfg = loadConfig();
    const response = await fetch(`${cfg.backofficeUrl.replace(/\/+$/, '')}/api/license/redeem`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({ voucherCode: code, machineId: machineId() }),
      signal: AbortSignal.timeout(30_000),
    });
    const data: any = await response.json().catch(() => ({}));
    if (!response.ok || !data?.licenseToken) {
      return { ok: false, error: data?.error || 'That voucher could not be redeemed.' };
    }
    saveConfig({ licenseToken: data.licenseToken, licenseRevoked: false, lastValidatedAt: nowIso() });
    return { ok: true, state: licenseState() };
  } catch (err: any) {
    return {
      ok: false,
      error: `Could not reach the backoffice: ${err?.message || 'network error'}`,
    };
  }
}

let checksTimer: NodeJS.Timeout | null = null;

export function startLicenseChecks() {
  if (checksTimer) return;
  const kick = setTimeout(() => void validateOnline(), 20_000);
  kick.unref?.();
  checksTimer = setInterval(() => void validateOnline(), 24 * 3600_000);
  checksTimer.unref?.();
}
