/**
 * Pure product-view counting rules (unit-tested, no DB imports).
 *
 * A view counts once per browser session per product per
 * VIEW_DEDUPE_MINUTES — refreshes and back-and-forth navigation inside
 * that window do not inflate the number. Staff (admin) views never
 * count, so the numbers are customer interest only. The beacon only
 * fires from a real browser after the product page mounts, which
 * already excludes most crawlers/prefetch; obvious bot user-agents
 * are rejected server-side too.
 */

export const VIEW_DEDUPE_MINUTES = 30;

const BOT_UA =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegram|discord|preview|headless|lighthouse|pingdom|uptime|curl|wget|python-requests|axios|node-fetch/i;

export function isBotUserAgent(ua: string | null | undefined): boolean {
  if (!ua) return true; // no UA = not a real browser visit
  return BOT_UA.test(ua);
}

/** Client-side dedupe decision from the last counted timestamp. */
export function shouldCountView(
  lastCountedAtMs: number | null | undefined,
  nowMs: number,
  dedupeMinutes: number = VIEW_DEDUPE_MINUTES
): boolean {
  if (!lastCountedAtMs || !Number.isFinite(lastCountedAtMs)) return true;
  return nowMs - lastCountedAtMs >= dedupeMinutes * 60_000;
}

export function parseProductId(raw: string | number | null | undefined): number | null {
  const id = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Periods the Product Views section can rank by. */
export type ProductViewPeriod = 'today' | '7d' | '30d' | 'all';

export const PRODUCT_VIEW_PERIODS: Array<{ key: ProductViewPeriod; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'all', label: 'All time' },
];

export function parseProductViewPeriod(raw: string | null | undefined): ProductViewPeriod {
  return raw === 'today' || raw === '30d' || raw === 'all' ? raw : '7d';
}

/** SQL alias the ranking sorts by — whitelist, never raw user input. */
export function productViewSortAlias(period: ProductViewPeriod): string {
  switch (period) {
    case 'today':
      return 'views_today';
    case '30d':
      return 'views_30d';
    case 'all':
      return 'views_total';
    default:
      return 'views_7d';
  }
}

export function clampViewPage(raw: string | number | null | undefined): number {
  const page = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

export function clampViewLimit(raw: string | number | null | undefined, fallback = 25): number {
  const limit = typeof raw === 'number' ? raw : parseInt(String(raw ?? ''), 10);
  if (!Number.isInteger(limit) || limit <= 0) return fallback;
  return Math.min(limit, 100);
}
