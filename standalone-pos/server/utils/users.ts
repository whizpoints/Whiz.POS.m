import bcrypt from 'bcryptjs';
import { one, query, run } from '../db';
import { isValidPin } from '../utils/money';
import { hashCardToken } from '../middleware/auth';

export function findUserByPin(pin: string): any | null {
  if (!isValidPin(pin)) return null;
  const users = query<any>(
    `SELECT * FROM "User" WHERE isActive = 1 AND (pinHash IS NOT NULL OR pin IS NOT NULL)`,
  );
  for (const user of users) {
    if (user.pinHash && bcrypt.compareSync(pin, user.pinHash)) return user;
    if (!user.pinHash && user.pin && String(user.pin) === pin) {
      // Upgrade legacy plaintext PINs to bcrypt on first successful login.
      try {
        const hash = bcrypt.hashSync(pin, 10);
        run('UPDATE "User" SET pinHash = ?, pin = NULL, updatedAt = ? WHERE id = ?', [
          hash,
          new Date().toISOString(),
          user.id,
        ]);
      } catch {}
      return user;
    }
  }
  return null;
}

export function findUserByCard(token: string): any | null {
  const cleaned = String(token || '').trim();
  if (cleaned.length < 6) return null;
  // New cards are short 7-digit numeric codes; previously issued long-format
  // cards still verify (only hashes are stored, and the UI only ever accepts
  // a physical scan — codes are never displayed or pasteable anywhere).
  const hashes = [
    hashCardToken(cleaned),
    hashCardToken(cleaned.toUpperCase()),
    hashCardToken(cleaned.toLowerCase()),
  ];
  for (const hash of hashes) {
    const row = one<any>('SELECT * FROM "User" WHERE staffCardTokenHash = ? AND isActive = 1', [hash]);
    if (row) return row;
  }
  return null;
}

export function findManagerByPin(pin: string): any | null {
  const user = findUserByPin(pin);
  if (!user) return null;
  return ['ADMIN', 'MANAGER', 'SUPERVISOR'].includes(String(user.role).toUpperCase()) ? user : null;
}

export function findManagerByCard(token: string): any | null {
  const user = findUserByCard(token);
  if (!user) return null;
  return ['ADMIN', 'MANAGER', 'SUPERVISOR'].includes(String(user.role).toUpperCase()) ? user : null;
}

export function findUserByIdentifier(identifier: string): any | null {
  const value = String(identifier || '').trim();
  if (!value) return null;
  return (
    one<any>('SELECT * FROM "User" WHERE lower(email) = lower(?) LIMIT 1', [value]) ||
    one<any>('SELECT * FROM "User" WHERE lower(username) = lower(?) LIMIT 1', [value]) ||
    null
  );
}

export function findUserByCardHash(hash: string): any | null {
  return one<any>('SELECT * FROM "User" WHERE staffCardTokenHash = ? AND isActive = 1', [hash]) || null;
}
