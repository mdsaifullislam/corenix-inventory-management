/**
 * Pure visitor-analytics rules (unit-tested, no DB imports).
 *
 * One beacon per storefront page view. A visitor is a random browser
 * id kept in localStorage (unique visitor per day / period); a session
 * is a random id in sessionStorage (one browsing session). Only a
 * SHA-256 hash of each id is stored server-side — no IP, no user
 * agent, no query string, so no personal data lands in the DB.
 * Staff and bot traffic never counts.
 */

export const VISITOR_ID_STORAGE_KEY = 'bytex_visitor_id';
export const SESSION_ID_STORAGE_KEY = 'bytex_session_id';

/** Paths that are never storefront page views. */
const EXCLUDED_PREFIXES = ['/admin', '/api', '/_next'];

export function isTrackablePath(path: string | null | undefined): boolean {
  if (!path || typeof path !== 'string') return false;
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  return !EXCLUDED_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`)
  );
}

/**
 * Normalize a client-sent path for storage/grouping: pathname only
 * (query + hash dropped — they carry search terms and tokens),
 * trailing slash removed except root, length capped. Returns null
 * for anything that is not a trackable storefront path.
 */
export function normalizePagePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let path = raw.trim();
  if (!path) return null;
  const cut = path.search(/[?#]/);
  if (cut >= 0) path = path.slice(0, cut);
  try {
    path = decodeURIComponent(path);
  } catch {
    // keep the raw encoded form
  }
  if (path.length > 1 && path.endsWith('/')) path = path.replace(/\/+$/, '');
  if (!path) path = '/';
  if (path.length > 300) return null;
  // Control characters / whitespace inside a path = junk beacon.
  if (/[\s\u0000-\u001f\u007f]/.test(path)) return null;
  return isTrackablePath(path) ? path : null;
}

/** Client-generated ids: UUID or similar opaque token, bounded. */
export function isValidAnalyticsId(raw: unknown): raw is string {
  return (
    typeof raw === 'string' &&
    raw.length >= 16 &&
    raw.length <= 64 &&
    /^[A-Za-z0-9_-]+$/.test(raw)
  );
}

export type VisitorPeriod = 'today' | '7d' | '30d';

export const VISITOR_PERIODS: Array<{ key: VisitorPeriod; label: string; days: number }> = [
  { key: 'today', label: 'Today', days: 1 },
  { key: '7d', label: 'Last 7 days', days: 7 },
  { key: '30d', label: 'Last 30 days', days: 30 },
];

export function parseVisitorPeriod(raw: string | null | undefined): VisitorPeriod {
  return raw === 'today' || raw === '7d' ? raw : '30d';
}

export function visitorPeriodDays(period: VisitorPeriod): number {
  return VISITOR_PERIODS.find((p) => p.key === period)?.days ?? 30;
}

/** Friendly label for a stored path in Top Pages. */
export function pagePathLabel(path: string): string {
  if (path === '/') return 'Home';
  return path;
}
