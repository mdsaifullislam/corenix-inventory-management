/**
 * New-password policy (sell-ready hardening).
 *
 * Applies ONLY when a password is being set: customer registration,
 * staff creation by an admin, admin password change (full edit),
 * self-service change-password, and password reset. It is never
 * applied at login, so existing accounts with shorter passwords keep
 * signing in exactly as before — they only meet the policy the next
 * time their password is changed/reset.
 *
 * Pure and dependency-free so client components (account page, admin
 * user form) can import the same rule the API routes enforce; the
 * server check is the authoritative one.
 */

export const PASSWORD_MIN_LENGTH = 10;

/**
 * bcrypt silently ignores input past 72 bytes, so a longer password
 * would not be as strong as the user thinks (and two different long
 * passwords sharing a 72-byte prefix would both match). Reject instead
 * of silently truncating.
 */
export const PASSWORD_MAX_BYTES = 72;

export const PASSWORD_POLICY_MESSAGE =
  `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`;

/**
 * Returns a user-facing error message, or null when the password is
 * acceptable as a NEW password. Never call this on a login attempt.
 */
export function validateNewPassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length === 0) {
    return PASSWORD_POLICY_MESSAGE;
  }
  if (password.trim().length === 0) {
    return 'Password cannot be only spaces. ' + PASSWORD_POLICY_MESSAGE;
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    return PASSWORD_POLICY_MESSAGE;
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return `Password is too long (maximum ${PASSWORD_MAX_BYTES} bytes). Please use a shorter passphrase.`;
  }
  return null;
}
