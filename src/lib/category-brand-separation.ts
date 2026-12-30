import { query } from '@/lib/db';
import { findBrandCategoryIds } from '@/lib/stock-report-grouping';

/**
 * Categories and brands are separate taxonomies.
 *
 * The legacy catalogue contains brand leaves inside `categories`
 * (Phone > Samsung, Accessories > Mouse > AJAZZ). Those rows are kept
 * only as inactive redirect tombstones after
 * scripts/separate-brand-categories.sql runs. Every category list,
 * picker, menu, filter, report and URL resolver must therefore use
 * this separation instead of trusting `categories` alone: a brand may
 * appear as a brand filter/link (products.brand_id), never as a
 * category. Detection is the shared, catalogue-validated detector in
 * stock-report-grouping.ts so menus/reports/SQL cannot drift apart.
 */
export interface CategoryBrandSeparation {
  categories: any[];
  brands: any[];
  brandCategoryIds: Set<number>;
  trueCategories: any[];
  categoryById: Map<number, any>;
  brandById: Map<number, any>;
  /** Brand-category id -> brand its products carry (dominant product
   * brand, else the leaf-name brand, else tombstone link_url brand). */
  brandByCategoryId: Map<number, any>;
}

const normalizeKey = (name: string) =>
  String(name || '').replace(/\(.*?\)/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

let cache: { value: CategoryBrandSeparation; at: number } | null = null;
let inFlight: Promise<CategoryBrandSeparation> | null = null;
const TTL_MS = 30_000;

export function invalidateCategoryBrandSeparation() {
  cache = null;
  inFlight = null;
}

export async function getCategoryBrandSeparation(): Promise<CategoryBrandSeparation> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    const [categories, brands] = await Promise.all([
      query<any[]>(`SELECT * FROM categories ORDER BY order_index ASC, name ASC`),
      query<any[]>(`SELECT * FROM brands ORDER BY name ASC`),
    ]);
    const cats = (categories || []).map((c: any) => ({ ...c, id: Number(c.id), parent_id: c.parent_id == null ? null : Number(c.parent_id) }));
    const brandRows = (brands || []).map((b: any) => ({ ...b, id: Number(b.id) }));
    const brandCategoryIds = findBrandCategoryIds(
      cats.map((c: any) => ({ id: c.id, name: String(c.name || ''), parentId: c.parent_id })),
      brandRows.map((b: any) => String(b.name || ''))
    );
    const brandByKey = new Map<string, any>();
    for (const b of brandRows) {
      const key = normalizeKey(b.name);
      if (key && !brandByKey.has(key)) brandByKey.set(key, b);
    }
    const brandByCategoryId = new Map<number, any>();
    for (const c of cats) {
      if (!brandCategoryIds.has(c.id)) continue;
      const brand = brandByKey.get(normalizeKey(c.name));
      if (brand) brandByCategoryId.set(c.id, brand);
    }
    // A leaf name is not always the products' brand: Phone > Redmi holds
    // 9 Xiaomi-brand phones and no Redmi brand row exists. Redirects and
    // legacy category filters must land on the brand the products
    // actually carry, otherwise /phone?brand=redmi is an empty page.
    // Before the SQL moves products, use each leaf's dominant product
    // brand; after it, the tombstone link_url the SQL stored
    // (/phone?brand=xiaomi) carries the same answer.
    if (brandCategoryIds.size) {
      const ids = [...brandCategoryIds].map((n) => Number(n)).filter(Number.isFinite);
      const rows = await query<any[]>(
        `SELECT category_id, brand_id, COUNT(*) AS n FROM products
          WHERE category_id IN (${ids.join(',')}) AND brand_id IS NOT NULL
          GROUP BY category_id, brand_id`
      ).catch(() => []);
      const best = new Map<number, { brandId: number; n: number }>();
      for (const r of rows || []) {
        const cid = Number(r.category_id); const bid = Number(r.brand_id); const n = Number(r.n) || 0;
        if (!best.has(cid) || n > best.get(cid)!.n) best.set(cid, { brandId: bid, n });
      }
      const brandByIdTmp = new Map(brandRows.map((b: any) => [b.id, b]));
      for (const [cid, v] of best) {
        const brand = brandByIdTmp.get(v.brandId);
        if (brand) brandByCategoryId.set(cid, brand);
      }
      const brandBySlug = new Map(brandRows.map((b: any) => [String(b.slug || ''), b]));
      for (const c of cats) {
        if (!brandCategoryIds.has(c.id) || best.has(c.id)) continue;
        const m = String(c.link_url || '').match(/[?&]brand=([^&]+)/);
        const brand = m ? brandBySlug.get(decodeURIComponent(m[1])) : null;
        if (brand) brandByCategoryId.set(c.id, brand);
      }
    }
    const value: CategoryBrandSeparation = {
      categories: cats,
      brands: brandRows,
      brandCategoryIds,
      trueCategories: cats.filter((c: any) => !brandCategoryIds.has(c.id)),
      categoryById: new Map(cats.map((c: any) => [c.id, c])),
      brandById: new Map(brandRows.map((b: any) => [b.id, b])),
      brandByCategoryId,
    };
    cache = { value, at: Date.now() };
    return value;
  })().finally(() => { inFlight = null; });
  return inFlight;
}

export function trueCategoryOf(sep: CategoryBrandSeparation, categoryId: number | null | undefined): any | null {
  let cur = categoryId ? sep.categoryById.get(Number(categoryId)) : null;
  const seen = new Set<number>();
  while (cur && sep.brandCategoryIds.has(cur.id) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = cur.parent_id ? sep.categoryById.get(cur.parent_id) : null;
  }
  return cur || null;
}

export function filterTrueCategories<T extends { id: any }>(sep: CategoryBrandSeparation | null, rows: T[] | null | undefined): T[] {
  if (!sep) return rows || [];
  return (rows || []).filter((r) => !sep.brandCategoryIds.has(Number(r.id)));
}

/** Replace a legacy brand-leaf category on product rows with its true parent category. */
export function withTrueCategory<T extends Record<string, any>>(sep: CategoryBrandSeparation | null, rows: T[] | null | undefined): T[] {
  if (!sep) return rows || [];
  return (rows || []).map((row) => {
    const categoryId = Number(row.category_id);
    if (!categoryId || !sep.brandCategoryIds.has(categoryId)) return row;
    const parent = trueCategoryOf(sep, categoryId);
    if (!parent) return row;
    return {
      ...row,
      category_id: parent.id,
      ...(row.category_name !== undefined ? { category_name: parent.name } : {}),
      ...(row.category_slug !== undefined ? { category_slug: parent.slug } : {}),
    };
  });
}

/**
 * Normalize a product assignment: brand leaf -> true parent category,
 * brand preserved; the leaf's brand only fills a missing brand_id.
 */
export async function normalizeProductCategoryBrand(categoryId: any, brandId: any) {
  const sep = await getCategoryBrandSeparation();
  const cid = Number(categoryId) || null;
  const bid = Number(brandId) || null;
  if (!cid || !sep.brandCategoryIds.has(cid)) return { categoryId: cid, brandId: bid, changed: false };
  const parent = trueCategoryOf(sep, cid);
  const leafBrand = sep.brandByCategoryId.get(cid);
  return {
    categoryId: parent?.id ?? cid,
    brandId: bid ?? leafBrand?.id ?? null,
    changed: true,
  };
}

/** Old brand-category URL -> true category filtered by that brand. */
export function brandCategoryRedirect(sep: CategoryBrandSeparation, category: any): string | null {
  if (!category || !sep.brandCategoryIds.has(Number(category.id))) return null;
  const parent = trueCategoryOf(sep, Number(category.id));
  if (!parent) return '/products';
  const brand = sep.brandByCategoryId.get(Number(category.id));
  return brand ? `/${parent.slug}?brand=${brand.slug}` : `/${parent.slug}`;
}

export function categoryNameIsBrand(sep: CategoryBrandSeparation, name: string): any | null {
  const key = normalizeKey(name);
  return sep.brands.find((b) => normalizeKey(b.name) === key) || null;
}
