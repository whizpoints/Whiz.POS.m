import fs from 'node:fs';
import crypto from 'node:crypto';
import { getConfigPath, getDataDir } from './paths';

export type AppConfig = {
  mode: 'standalone' | 'linked';
  backofficeUrl: string;
  apiKey: string;
  cloudBusinessId: string;
  cloudLocationId: string;
  cloudOutletId: string;
  cloudLocationName: string;
  cloudOutletName: string;
  jwtSecret: string;
  deviceId: string;
  lastPullAt: string;
  lastPushAt: string;
  lastError: string | null;
  lastSyncAt: string | null;
  autoSync: boolean;
  lastBackupAt?: string;
  licenseToken?: string;
  licenseRevoked?: boolean;
  trialEndsAt?: string;
  lastValidatedAt?: string;
  createdAt: string;
};

const DEFAULTS: AppConfig = {
  mode: 'standalone',
  backofficeUrl: '',
  apiKey: '',
  cloudBusinessId: '',
  cloudLocationId: '',
  cloudOutletId: '',
  cloudLocationName: '',
  cloudOutletName: '',
  jwtSecret: '',
  deviceId: '',
  lastPullAt: '1970-01-01T00:00:00.000Z',
  lastPushAt: '1970-01-01T00:00:00.000Z',
  lastError: null,
  lastSyncAt: null,
  autoSync: true,
  createdAt: new Date().toISOString(),
};

let cached: AppConfig | null = null;

function normaliseUrl(value: string): string {
  let url = String(value || '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/\/+$/, '');
}

export function loadConfig(): AppConfig {
  if (cached) return cached;
  getDataDir();
  const file = getConfigPath();
  let stored: Partial<AppConfig> = {};
  if (fs.existsSync(file)) {
    try {
      stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      stored = {};
    }
  }
  const config: AppConfig = {
    ...DEFAULTS,
    ...stored,
    backofficeUrl: normaliseUrl((stored as any).backofficeUrl || process.env.BACKOFFICE_URL || ''),
    apiKey: stored.apiKey || process.env.BACKOFFICE_API_KEY || '',
  };
  if (!config.jwtSecret) config.jwtSecret = crypto.randomBytes(48).toString('hex');
  if (!config.deviceId) config.deviceId = crypto.randomUUID();
  cached = config;
  saveConfig(config);
  return config;
}

export function saveConfig(next: Partial<AppConfig>): AppConfig {
  const current = cached || { ...DEFAULTS };
  const merged: AppConfig = {
    ...current,
    ...next,
    backofficeUrl: next.backofficeUrl !== undefined ? normaliseUrl(next.backofficeUrl) : current.backofficeUrl,
  };
  cached = merged;
  fs.writeFileSync(getConfigPath(), JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

export function getJwtSecret(): string {
  return loadConfig().jwtSecret;
}

export function isLinked(): boolean {
  const config = loadConfig();
  return config.mode === 'linked' && !!config.backofficeUrl && !!config.apiKey;
}

export function publicConfig() {
  const config = loadConfig();
  return {
    mode: config.mode,
    backofficeUrl: config.backofficeUrl,
    hasApiKey: !!config.apiKey,
    cloudBusinessId: config.cloudBusinessId,
    cloudLocationId: config.cloudLocationId,
    cloudOutletId: config.cloudOutletId,
    cloudLocationName: config.cloudLocationName,
    cloudOutletName: config.cloudOutletName,
    deviceId: config.deviceId,
    lastPullAt: config.lastPullAt,
    lastPushAt: config.lastPushAt,
    lastSyncAt: config.lastSyncAt,
    lastError: config.lastError,
    autoSync: config.autoSync,
  };
}
