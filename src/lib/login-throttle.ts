import { createHash } from 'crypto';

/**
 * In-memory login throttling.
 *
 * Counters are keyed by RESOLVED ACCOUNT (`staff:<id>` / `customer:<id>`),
 * never by the submitted identifier. Email and phone are two identifiers
 * for the same account, so identifier keying would double the effective
 * limit; worse, a customer account registered with a staff member's phone
 * number would share counters with that staff account, and a successful
 * customer login would clear the staff member's failure counters
 * (unlimited staff password guessing). Account keying makes both
 * impossible: a success clears only the authenticated account's counters.
 *
 * The submitted identifier is counted only while no account has resolved
 * (unknown / inactive identifier), so 429s do not reveal account
 * existence and unknown-identifier guessing is throttled too. That
 * reservation is refunded as soon as an account resolves and the
 * account-keyed counters take over.
 *
 * Attempts are RESERVED synchronously: checking the limit and counting
 * the attempt happen in the same synchronous step, before any await
 * (DB lookup for unknown identifiers, bcrypt compare for accounts).
 * A parallel burst therefore cannot all pass the gate before failures
 * are recorded — only MAX_FAILURES_PER_ACCOUNT_IP reservations are
 * granted, the rest are denied before any password comparison. The
 * reservation is then settled exactly once: failure keeps the count
 * (and engages/escalates the lockout at the limit), success clears the
 * account's counters, refund (account resolved but not compared, e.g.
 * the other account type matched first) decrements.
 *
 * Two counters per account:
 *  - account+IP: locks after MAX_FAILURES_PER_ACCOUNT_IP failures, so one
 *    source cannot brute-force one account.
 *  - account (all IPs): locks after the much higher
 *    MAX_FAILURES_PER_ACCOUNT failures, so rotating IPs (or spoofed
 *    X-Forwarded-For values) cannot bypass throttling entirely. The higher
 *    threshold limits the denial-of-service risk of an attacker locking a
 *    victim out from elsewhere.
 * Lockouts escalate: each successive lockout of the same key doubles the
 * duration, capped at MAX_LOCKOUT_MS.
 *
 * Map keys are bounded: identifier/IP material is hashed (SHA-256) before
 * it enters a key, so key size is fixed regardless of input length. The
 * login route additionally rejects identifiers over 254 chars.
 *
 * LIMITATION: state is per-process. On multi-instance/serverless deployments
 * each instance throttles independently (effective limit multiplies by the
 * instance count) and counters reset on restart/redeploy. Move this store
 * to Redis or the database before relying on it as the only control.
 */

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_ACCOUNT_IP = 5;
const MAX_FAILURES_PER_ACCOUNT = 20;
const BASE_LOCKOUT_MS = 15 * 60 * 1000;
const MAX_LOCKOUT_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 10_000;

interface ThrottleEntry {
  failures: number;
  windowStart: number;
  lockedUntil: number;
  lockCount: number;
  lastSeen: number;
}

const globalStore = globalThis as typeof globalThis & {
  __loginThrottleStore?: Map<string, ThrottleEntry>;
};
const store: Map<string, ThrottleEntry> =
  globalStore.__loginThrottleStore ?? (globalStore.__loginThrottleStore = new Map());

export interface LoginAccountRef {
  type: 'staff' | 'customer';
  id: number | string;
}

interface KeyReservation {
  key: string;
  limit: number;
  entry: ThrottleEntry;
}

export interface LoginAttemptReservation {
  allowed: boolean;
  retryAfterSeconds: number;
  /** Internal: keys counted by this reservation. Settle exactly once. */
  keys: KeyReservation[];
  reservedAt: number;
  settled: boolean;
}

function hashMaterial(value: string): string {
  // Slice before hashing so even hashing cost is bounded for absurd input;
  // the login route rejects identifiers over 254 chars before this runs,
  // so truncation cannot merge distinct real identifiers.
  return createHash('sha256').update(value.slice(0, 512)).digest('hex');
}

function unknownKeysFor(identifier: string, ip: string): { key: string; limit: number }[] {
  const idHash = hashMaterial(identifier.trim().toLowerCase());
  const ipHash = hashMaterial(ip);
  return [
    { key: `unknown-ip:${idHash}|${ipHash}`, limit: MAX_FAILURES_PER_ACCOUNT_IP },
    { key: `unknown:${idHash}`, limit: MAX_FAILURES_PER_ACCOUNT },
  ];
}

function accountKeysFor(account: LoginAccountRef, ip: string): { key: string; limit: number }[] {
  const acct = `${account.type}:${String(account.id).slice(0, 32)}`;
  const ipHash = hashMaterial(ip);
  return [
    { key: `acct-ip:${acct}|${ipHash}`, limit: MAX_FAILURES_PER_ACCOUNT_IP },
    { key: `acct:${acct}`, limit: MAX_FAILURES_PER_ACCOUNT },
  ];
}

function prune(now: number) {
  if (store.size <= MAX_ENTRIES) return;
  for (const [key, entry] of store) {
    if (entry.lockedUntil <= now && now - entry.lastSeen > WINDOW_MS) store.delete(key);
    if (store.size <= MAX_ENTRIES) return;
  }
  // Still oversized (active attack): evict least-recently-seen entries.
  const byAge = [...store.entries()].sort((a, b) => a[1].lastSeen - b[1].lastSeen);
  for (const [key] of byAge) {
    if (store.size <= MAX_ENTRIES) break;
    store.delete(key);
  }
}

function getOrCreateEntry(key: string, now: number): ThrottleEntry {
  let entry = store.get(key);
  if (!entry) {
    entry = { failures: 0, windowStart: now, lockedUntil: 0, lockCount: 0, lastSeen: now };
    store.set(key, entry);
  }
  return entry;
}

/**
 * Synchronously check-and-count an attempt against the given keys.
 * Either every key is counted (allowed) or none is (denied). In-flight
 * reservations count toward the limit, which is what stops parallel
 * bursts: the (limit+1)-th concurrent attempt is denied here, before
 * any password comparison.
 */
function reserve(keys: { key: string; limit: number }[]): LoginAttemptReservation {
  const now = Date.now();
  prune(now);
  let retryAfterSeconds = 0;
  const entries: KeyReservation[] = [];
  for (const { key, limit } of keys) {
    const entry = getOrCreateEntry(key, now);
    entry.lastSeen = now;
    if (entry.lockedUntil > now) {
      retryAfterSeconds = Math.max(
        retryAfterSeconds,
        Math.ceil((entry.lockedUntil - now) / 1000)
      );
    } else {
      if (now - entry.windowStart > WINDOW_MS) {
        entry.failures = 0;
        entry.windowStart = now;
      }
      if (entry.failures >= limit) {
        // Limit already consumed by recorded failures + in-flight
        // reservations. Retry once the window rolls over (a confirmed
        // failure may engage a lockout sooner; that is then reported).
        retryAfterSeconds = Math.max(
          retryAfterSeconds,
          Math.max(1, Math.ceil((entry.windowStart + WINDOW_MS - now) / 1000))
        );
      }
    }
    entries.push({ key, limit, entry });
  }
  if (retryAfterSeconds > 0) {
    return { allowed: false, retryAfterSeconds, keys: [], reservedAt: now, settled: true };
  }
  for (const { entry } of entries) entry.failures += 1;
  return { allowed: true, retryAfterSeconds: 0, keys: entries, reservedAt: now, settled: false };
}

/**
 * Reserve an attempt against the submitted identifier before account
 * resolution. Settle as failure if no account resolves; refund once an
 * account resolves (account counters then govern).
 */
export function reserveUnknownIdentifierAttempt(
  identifier: string,
  ip: string
): LoginAttemptReservation {
  return reserve(unknownKeysFor(identifier, ip));
}

/**
 * Reserve an attempt against each resolved account, independently: a
 * locked staff account does not block a customer sharing the identifier
 * (and vice versa) — the caller compares passwords only for accounts
 * whose reservation was allowed. Must be called synchronously after
 * resolution, before any password comparison.
 */
export function reserveAccountAttempts(
  accounts: LoginAccountRef[],
  ip: string
): { account: LoginAccountRef; reservation: LoginAttemptReservation }[] {
  return accounts.map((account) => ({
    account,
    reservation: reserve(accountKeysFor(account, ip)),
  }));
}

function engageLockIfNeeded(entry: ThrottleEntry, limit: number, now: number) {
  if (entry.lockedUntil > now) return; // already locked; don't extend on hammering
  if (entry.failures >= limit) {
    entry.lockCount += 1;
    const lockout = Math.min(BASE_LOCKOUT_MS * 2 ** (entry.lockCount - 1), MAX_LOCKOUT_MS);
    entry.lockedUntil = now + lockout;
    entry.failures = 0;
    entry.windowStart = now;
  }
}

/** The reserved attempt failed: keep the count, lock at the limit. */
export function settleAttemptFailure(reservation: LoginAttemptReservation): void {
  if (reservation.settled) return;
  reservation.settled = true;
  const now = Date.now();
  for (const { key, limit, entry } of reservation.keys) {
    const current = store.get(key);
    if (current === entry) {
      entry.lastSeen = now;
      // Window rolled over (or a lockout reset the counter) while this
      // attempt was in flight, erasing its reservation: count it again,
      // unless a lockout is already in force.
      if (entry.windowStart > reservation.reservedAt && entry.lockedUntil <= now) {
        entry.failures += 1;
      }
      engageLockIfNeeded(entry, limit, now);
    } else {
      // Entry was cleared by a concurrent success on this same account
      // (or evicted). This wrong guess must still count.
      const fresh = getOrCreateEntry(key, now);
      fresh.lastSeen = now;
      if (fresh.lockedUntil > now) continue;
      if (now - fresh.windowStart > WINDOW_MS) {
        fresh.failures = 0;
        fresh.windowStart = now;
      }
      fresh.failures += 1;
      engageLockIfNeeded(fresh, limit, now);
    }
  }
}

/**
 * The reserved attempt authenticated as this account: clear ONLY this
 * account's counters. Keys are account-scoped, so a customer success can
 * never clear a staff account's counters (or vice versa), even when the
 * two accounts share an email/phone string.
 */
export function settleAttemptSuccess(reservation: LoginAttemptReservation): void {
  if (reservation.settled) return;
  reservation.settled = true;
  for (const { key } of reservation.keys) store.delete(key);
}

/** The reserved attempt was never actually compared: give the count back. */
export function refundAttempt(reservation: LoginAttemptReservation): void {
  if (reservation.settled) return;
  reservation.settled = true;
  for (const { key, entry } of reservation.keys) {
    if (store.get(key) !== entry) continue; // cleared/replaced meanwhile
    if (entry.windowStart > reservation.reservedAt) continue; // window reset meanwhile
    if (entry.lockedUntil > Date.now()) continue;
    entry.failures = Math.max(0, entry.failures - 1);
    if (entry.failures === 0 && entry.lockCount === 0) store.delete(key);
  }
}

/**
 * Best-effort client IP. X-Forwarded-For is only trustworthy when the app
 * sits behind a proxy that sets/overwrites it; the per-account counter above
 * is the backstop when it is spoofable. The value is length-capped here
 * and hashed before it enters any throttle key.
 */
export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0].trim();
    if (first) return first.slice(0, 64);
  }
  return (headers.get('x-real-ip')?.trim() || 'unknown').slice(0, 64);
}
