import crypto from 'node:crypto';

/**
 * Staff card code: a short numeric code of exactly 7 digits
 * (1000000–9999999). Short numeric codes scan reliably on any reader and are
 * never displayed or typed anywhere in the app — only a physical scan
 * (scanner burst or camera) can present one, so there is nothing to copy,
 * paste or shoulder-surf.
 */
export function generateStaffCardToken(): string {
  const value = 1_000_000 + (crypto.randomInt(9_000_000));
  return String(value);
}
