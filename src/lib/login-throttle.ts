/**
 * In-memory login throttling.
 *
 * Two counters are tracked per failed attempt:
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
 * Failures are recorded for the submitted identifier whether or not the
 * account exists, so a 429 response does not reveal account existence.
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

function keysFor(identifier: string, ip: string): { key: string; limit: number }[] {
  const account = identifier.trim().toLowerCase();
  return [
    { key: `acct-ip:${account}|${ip}`, limit: MAX_FAILURES_PER_ACCOUNT_IP },
    { key: `acct:${account}`, limit: MAX_FAILURES_PER_ACCOUNT },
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

export function checkLoginThrottle(
  identifier: string,
  ip: string
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  let retryAfterSeconds = 0;
  for (const { key } of keysFor(identifier, ip)) {
    const entry = store.get(key);
    if (entry && entry.lockedUntil > now) {
      retryAfterSeconds = Math.max(
        retryAfterSeconds,
        Math.ceil((entry.lockedUntil - now) / 1000)
      );
    }
  }
  return { allowed: retryAfterSeconds === 0, retryAfterSeconds };
}

export function recordLoginFailure(identifier: string, ip: string): void {
  const now = Date.now();
  prune(now);
  for (const { key, limit } of keysFor(identifier, ip)) {
    let entry = store.get(key);
    if (!entry) {
      entry = { failures: 0, windowStart: now, lockedUntil: 0, lockCount: 0, lastSeen: now };
      store.set(key, entry);
    }
    entry.lastSeen = now;
    if (entry.lockedUntil > now) continue; // already locked; don't extend on hammering
    if (now - entry.windowStart > WINDOW_MS) {
      entry.failures = 0;
      entry.windowStart = now;
    }
    entry.failures += 1;
    if (entry.failures >= limit) {
      entry.lockCount += 1;
      const lockout = Math.min(BASE_LOCKOUT_MS * 2 ** (entry.lockCount - 1), MAX_LOCKOUT_MS);
      entry.lockedUntil = now + lockout;
      entry.failures = 0;
      entry.windowStart = now;
    }
  }
}

export function recordLoginSuccess(identifier: string, ip: string): void {
  for (const { key } of keysFor(identifier, ip)) store.delete(key);
}

/**
 * Best-effort client IP. X-Forwarded-For is only trustworthy when the app
 * sits behind a proxy that sets/overwrites it; the per-account counter above
 * is the backstop when it is spoofable.
 */
export function clientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0].trim();
    if (first) return first;
  }
  return headers.get('x-real-ip')?.trim() || 'unknown';
}
