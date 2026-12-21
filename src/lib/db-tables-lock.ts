import crypto from 'crypto';

/**
 * Password gate for Admin -> Database Tables.
 *
 * The password hash lives ONLY in the server environment, never in this
 * (public) repo: set DB_TABLES_PASSWORD_HASH in .env.local to the output of
 *   node scripts/set-db-tables-password.mjs
 * Format: scrypt$N$r$p$saltHex$hashHex (salted, memory-hard).
 * If the variable is missing the gate fails closed (nothing unlocks).
 * Use a long password (12+ characters): a short numeric code can be
 * brute-forced offline if a hash ever leaks.
 */
export const DB_TABLES_COOKIE = 'db_tables_unlock';
export const DB_TABLES_UNLOCK_TTL_SECONDS = 2 * 60 * 60; // 2 hours

export function isDbTablesPasswordConfigured(): boolean {
  return Boolean(process.env.DB_TABLES_PASSWORD_HASH);
}

export function verifyDbTablesPassword(candidate: string): boolean {
  const stored = process.env.DB_TABLES_PASSWORD_HASH || '';
  const parts = stored.split(/[:$]/);
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltHex, hashHex] = parts;
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const derived = crypto.scryptSync(candidate, Buffer.from(saltHex, 'hex'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: 256 * 1024 * 1024,
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

// Unlock tokens are signed with JWT_SECRET. No fallback secret: a known
// fallback in a public repo would let anyone forge an unlock cookie, so
// without JWT_SECRET the gate fails closed.
const SECRET = process.env.JWT_SECRET || '';

function sign(payload: string): string {
  return crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}

/** Signed unlock token: base64url({exp}) + '.' + HMAC-SHA256. */
export function createDbTablesUnlockToken(): string {
  const payload = Buffer.from(
    JSON.stringify({ exp: Date.now() + DB_TABLES_UNLOCK_TTL_SECONDS * 1000 })
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function isDbTablesUnlocked(token: string | undefined | null): boolean {
  if (!SECRET || !token) return false;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return false;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return false;
  }
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof exp === 'number' && exp > Date.now();
  } catch {
    return false;
  }
}
