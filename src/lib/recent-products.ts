/**
 * Recently viewed products (the ones the visitor pressed/opened),
 * kept in localStorage so the search dropdown can show them with
 * live price + stock status. Snapshot fields are only a fallback —
 * the dropdown refetches live data by id.
 */
export interface RecentProduct {
  id: number;
  name: string;
  slug: string;
  image?: string | null;
  price?: number | null;
  stockStatus?: string | null;
}

export const RECENT_PRODUCTS_KEY = 'bytex_recent_products';
export const RECENT_PRODUCTS_MAX = 8;

/** Latest first, deduped by id, capped. Pure — unit tested. */
export function mergeRecentProduct(
  list: RecentProduct[],
  item: RecentProduct,
  max = RECENT_PRODUCTS_MAX
): RecentProduct[] {
  if (!item || !Number.isFinite(item.id) || item.id <= 0 || !item.slug) return list.slice(0, max);
  return [item, ...list.filter((x) => x.id !== item.id)].slice(0, max);
}

export function parseRecentProducts(raw: string | null): RecentProduct[] {
  try {
    const saved = JSON.parse(raw || '[]');
    if (!Array.isArray(saved)) return [];
    return saved
      .filter(
        (x): x is RecentProduct =>
          x && Number.isFinite(x.id) && x.id > 0 && typeof x.name === 'string' && typeof x.slug === 'string'
      )
      .slice(0, RECENT_PRODUCTS_MAX);
  } catch {
    return [];
  }
}

export function readRecentProducts(): RecentProduct[] {
  try {
    return parseRecentProducts(localStorage.getItem(RECENT_PRODUCTS_KEY));
  } catch {
    return [];
  }
}

export function saveRecentProduct(item: RecentProduct): void {
  try {
    const next = mergeRecentProduct(readRecentProducts(), item);
    localStorage.setItem(RECENT_PRODUCTS_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('bytex:recent-products'));
  } catch {}
}

export function clearRecentProducts(): void {
  try {
    localStorage.removeItem(RECENT_PRODUCTS_KEY);
    window.dispatchEvent(new Event('bytex:recent-products'));
  } catch {}
}
