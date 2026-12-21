import crypto from 'crypto';

/**
 * Password gate for Admin -> Database Tables.
 *
 * Only the SHA-256 hash of the password lives here, never the plaintext.
 * To change the password: compute the SHA-256 hex digest of the new
 * password (e.g. `printf %s 'new-password' | sha256sum`) and replace
 * PASSWORD_SHA256 below, then redeploy/restart.
 */
const PASSWORD_SHA256 =
  '3a182f6a3eefe4149e0801fc23031f7cd03244a1e0f066790872a664fa00121c';

export const DB_TABLES_COOKIE = 'db_tables_unlock';
export const DB_TABLES_UNLOCK_TTL_SECONDS = 2 * 60 * 60; // 2 hours

// Same secret + fallback pattern as src/lib/auth.ts.
const SECRET =
  process.env.JWT_SECRET || 'corenix_super_secure_jwt_token_key_2026_enterprise';

export function verifyDbTablesPassword(candidate: string): boolean {
  const digest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const expected = Buffer.from(PASSWORD_SHA256, 'hex');
  return digest.length === expected.length && crypto.timingSafeEqual(digest, expected);
}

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
  if (!token) return false;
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
