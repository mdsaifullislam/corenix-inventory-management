import { createHash, randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import { ensureSchema, queryOrThrow, withTransaction } from './db';
import { validateNewPassword } from './password';

/**
 * Password reset tokens (forgot-password flow).
 *
 * Security properties:
 * - The raw token is 32 random bytes (base64url, 43 chars). Only its
 *   SHA-256 hash is stored, so a database leak does not hand out
 *   usable reset links. (SHA-256 is right here, unlike for passwords:
 *   the token is high-entropy random, not a human secret.)
 * - Tokens expire after PASSWORD_RESET_TTL_MS and are single-use:
 *   consuming one marks it used in the same transaction that sets the
 *   new password, and every other outstanding token for the account
 *   is invalidated at the same time. Requesting a new link also
 *   invalidates previous unused links for that account.
 * - The request endpoint answers identically whether or not the email
 *   belongs to an account (see the forgot-password route); this module
 *   never reveals existence either.
 *
 * Delivery: there is NO mailer in this codebase (no nodemailer/SMTP
 * dependency, and package.json is out of scope for this change), so
 * `deliverPasswordResetLink` below is a seam, not a sender. To make
 * reset emails actually arrive, a deployment must provide SMTP
 * settings and a transport:
 *   SMTP_HOST, SMTP_PORT (587 STARTTLS / 465 implicit TLS),
 *   SMTP_USER, SMTP_PASSWORD, SMTP_FROM (e.g. "Shop <no-reply@shop.example>")
 * plus SITE_URL (used to build the absolute reset link; the request's
 * Host header is never trusted for this — host-header poisoning would
 * let an attacker mail victims links to an attacker domain).
 * Until a transport is wired in, tokens are stored correctly but no
 * email leaves the server; the link is never logged and never returned
 * by the API in production. For local development only, setting
 * PASSWORD_RESET_DEV_RETURN_LINK=true (ignored when
 * NODE_ENV=production) makes the request endpoint return the link so
 * the flow can be tested end to end without a mail server.
 */

export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour

export const PASSWORD_RESET_SCRIPT_HINT =
  'run .\\scripts\\run-sql.ps1 scripts\\add-password-reset-tokens.sql as postgres, then restart';

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id SERIAL PRIMARY KEY,
  account_type VARCHAR(20) NOT NULL CHECK (account_type IN ('staff', 'customer')),
  account_id INTEGER NOT NULL,
  email VARCHAR(255) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
)`;

const CREATE_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_account ON password_reset_tokens (account_type, account_id)';

/**
 * Best-effort schema ensure, same pattern as menu-access/newsletter:
 * catalog-checked, warns once with the script hint when the app DB
 * user cannot create the table. False = reset storage unavailable;
 * callers must fail without leaking account existence.
 */
export function ensurePasswordResetSchema(): Promise<boolean> {
  return ensureSchema('password-reset-tokens', [CREATE_TABLE_SQL, CREATE_INDEX_SQL], {
    scriptHint: PASSWORD_RESET_SCRIPT_HINT,
  });
}

export type ResetAccountType = 'staff' | 'customer';

export interface ResetAccount {
  type: ResetAccountType;
  id: number;
  email: string;
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

/**
 * Find the account a reset email would belong to. Staff wins over
 * customer for the same email, mirroring login precedence (a customer
 * row sharing a staff email is already shadowed at login). Only
 * active accounts can reset; anything else looks exactly like "no
 * such account" to the caller. Throws on DB error (queryOrThrow) so
 * an outage is never mistaken for "account does not exist".
 */
export async function findResetAccount(email: string): Promise<ResetAccount | null> {
  const staff = await queryOrThrow<any[]>(
    `SELECT id, email FROM users WHERE LOWER(email) = ? AND status = 'active' LIMIT 1`,
    [email]
  );
  if (staff?.[0]) return { type: 'staff', id: staff[0].id, email: staff[0].email };

  const customer = await queryOrThrow<any[]>(
    `SELECT id, email FROM customers WHERE LOWER(email) = ? AND status = 'active' LIMIT 1`,
    [email]
  );
  if (customer?.[0]) return { type: 'customer', id: customer[0].id, email: customer[0].email };

  return null;
}

/**
 * Create a reset token for the account, invalidating any previous
 * unused tokens for it. Returns the RAW token — the caller must hand
 * it to the delivery seam (or, in dev only, the API response) and
 * must never log or persist it.
 */
export async function createPasswordResetToken(account: ResetAccount): Promise<string> {
  if (!(await ensurePasswordResetSchema())) {
    throw new Error(`Password reset storage is unavailable. To fix, ${PASSWORD_RESET_SCRIPT_HINT}.`);
  }
  const rawToken = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE password_reset_tokens SET used_at = ?
       WHERE account_type = ? AND account_id = ? AND used_at IS NULL`,
      [now, account.type, account.id]
    );
    await conn.query(
      `INSERT INTO password_reset_tokens (account_type, account_id, email, token_hash, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      [account.type, account.id, account.email, hashToken(rawToken), expiresAt]
    );
  });

  return rawToken;
}

/** Absolute reset link from configured SITE_URL, else a relative path. */
export function passwordResetLink(rawToken: string): string {
  const path = `/reset-password?token=${encodeURIComponent(rawToken)}`;
  const base = (process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '');
  return base ? `${base}${path}` : path;
}

/**
 * Delivery seam — see the module header. No mail transport exists in
 * this codebase yet, so this deliberately does NOT pretend to send:
 * it reports whether SMTP settings are present and logs a token-free
 * warning. Wire a real transport (e.g. nodemailer with the SMTP_*
 * env vars documented above) here; nothing else in the flow changes.
 */
export async function deliverPasswordResetLink(
  email: string,
  resetLink: string
): Promise<{ delivered: boolean; reason: string }> {
  void resetLink; // Never log the link/token.
  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
  console.warn(
    `[password-reset] Reset link created for ${email} but not emailed: ` +
      (smtpConfigured
        ? 'SMTP_HOST/SMTP_FROM are set but no mail transport is installed in this codebase yet.'
        : 'no mailer configured (set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM and wire a transport in src/lib/password-reset.ts).')
  );
  return { delivered: false, reason: smtpConfigured ? 'no-mail-transport' : 'no-mailer-configured' };
}

export type ConsumeResetResult =
  | { ok: true; accountType: ResetAccountType }
  | { ok: false; error: string; status: number };

const INVALID_TOKEN_ERROR =
  'This password reset link is invalid or has expired. Please request a new one.';

/**
 * Consume a reset token and set the new password atomically: the
 * token row is locked (SELECT ... FOR UPDATE), checked for
 * expiry/single-use, marked used, all sibling tokens invalidated,
 * and the account password updated — all in one transaction, so the
 * same link can never be redeemed twice, even concurrently.
 */
export async function consumePasswordResetToken(
  rawToken: string,
  newPassword: string
): Promise<ConsumeResetResult> {
  const policyError = validateNewPassword(newPassword);
  if (policyError) return { ok: false, error: policyError, status: 400 };
  if (!rawToken || rawToken.length > 200) {
    return { ok: false, error: INVALID_TOKEN_ERROR, status: 400 };
  }
  if (!(await ensurePasswordResetSchema())) {
    return {
      ok: false,
      error: 'Password reset is temporarily unavailable. Please try again later.',
      status: 503,
    };
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  const now = new Date();

  return withTransaction(async (conn): Promise<ConsumeResetResult> => {
    const [rows] = await conn.query<any[]>(
      `SELECT id, account_type, account_id, expires_at, used_at
       FROM password_reset_tokens WHERE token_hash = ? FOR UPDATE`,
      [hashToken(rawToken)]
    );
    const token = rows?.[0];
    if (!token || token.used_at || new Date(token.expires_at).getTime() <= now.getTime()) {
      return { ok: false, error: INVALID_TOKEN_ERROR, status: 400 };
    }

    const table = token.account_type === 'staff' ? 'users' : 'customers';
    const [accounts] = await conn.query<any[]>(
      `SELECT id FROM ${table} WHERE id = ? AND status = 'active' FOR UPDATE`,
      [token.account_id]
    );
    if (!accounts?.[0]) {
      // Account gone/deactivated since the link was issued. Same
      // generic error; token stays unused (transaction commits no
      // changes) and simply expires.
      return { ok: false, error: INVALID_TOKEN_ERROR, status: 400 };
    }

    await conn.query(`UPDATE ${table} SET password_hash = ? WHERE id = ?`, [
      passwordHash,
      token.account_id,
    ]);
    await conn.query(
      `UPDATE password_reset_tokens SET used_at = ?
       WHERE account_type = ? AND account_id = ? AND used_at IS NULL`,
      [now, token.account_type, token.account_id]
    );

    return { ok: true, accountType: token.account_type as ResetAccountType };
  });
}

/**
 * Invalidate outstanding reset tokens after a password change, so an
 * old reset link cannot undo the change. Best-effort: if the table
 * does not exist yet there is nothing to invalidate.
 */
export async function invalidatePasswordResetTokens(
  accountType: ResetAccountType,
  accountId: number
): Promise<void> {
  try {
    if (!(await ensurePasswordResetSchema())) return;
    await queryOrThrow(
      `UPDATE password_reset_tokens SET used_at = ?
       WHERE account_type = ? AND account_id = ? AND used_at IS NULL`,
      [new Date(), accountType, accountId]
    );
  } catch (err) {
    console.error('[password-reset] Failed to invalidate reset tokens:', err);
  }
}
