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
