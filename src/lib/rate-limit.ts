/**
 * In-memory per-key failure rate limiter (same pattern as the
 * db-tables unlock route, generalised for login/register).
 *
 * Semantics: failures are counted per key; once `maxFails` is reached
 * the key is locked for `windowMs`. Failures also decay — if no failure
 * is recorded for `windowMs`, the counter resets, so occasional typos
 * spread over time never accumulate into a lockout.
 *
 * Limits of in-memory state: it resets on server restart and is not
 * shared across multiple instances/processes. Fine for the current
 * single-instance local deployment; move to DB/Redis if that changes.
 */

interface RateLimitEntry {
  fails: number;
  lockedUntil: number;
  lastFailAt: number;
}

const entries = new Map<string, RateLimitEntry>();

function prune(now: number): void {
  if (entries.size <= 1000) return;
  for (const [key, entry] of entries) {
    if (entry.lockedUntil <= now && now - entry.lastFailAt > 60 * 60 * 1000) {
      entries.delete(key);
    }
  }
}

/**
 * Client IP from proxy headers, mirroring the db-tables unlock route.
 * NOTE: x-forwarded-for is only trustworthy behind a proxy that sets /
 * overwrites it. If the app is ever exposed directly, an attacker can
 * spoof it to dodge per-IP limits — configure the proxy accordingly.
 */
export function clientIp(req: { headers: Headers }): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'local'
  );
}

export interface RateLimitStatus {
  limited: boolean;
  retryAfterSeconds: number;
}

/** Check without recording anything. Call before the guarded action. */
export function checkRateLimit(key: string): RateLimitStatus {
  const now = Date.now();
  const entry = entries.get(key);
  if (entry && entry.lockedUntil > now) {
    return {
      limited: true,
      retryAfterSeconds: Math.ceil((entry.lockedUntil - now) / 1000),
    };
  }
  return { limited: false, retryAfterSeconds: 0 };
}

/**
 * Record one failure (or, for register, one successful creation).
 * Returns the resulting status: `limited: true` when this failure
 * tripped the lockout.
 */
export function recordFailure(
  key: string,
  maxFails: number,
  windowMs: number
): RateLimitStatus & { fails: number } {
  const now = Date.now();
  prune(now);

  let entry = entries.get(key);
  if (!entry || (entry.lockedUntil <= now && now - entry.lastFailAt > windowMs)) {
    entry = { fails: 0, lockedUntil: 0, lastFailAt: now };
  }

  entry.fails += 1;
  entry.lastFailAt = now;
  if (entry.fails >= maxFails) {
    entry.lockedUntil = now + windowMs;
  }
  entries.set(key, entry);

  return {
    fails: entry.fails,
    limited: entry.lockedUntil > now,
    retryAfterSeconds:
      entry.lockedUntil > now
        ? Math.ceil((entry.lockedUntil - now) / 1000)
        : 0,
  };
}

/** Clear a key's failures, e.g. after a successful login. */
export function clearFailures(key: string): void {
  entries.delete(key);
}
