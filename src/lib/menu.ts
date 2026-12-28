import { query } from '@/lib/db';
import type { TopCategory, ChildCategory } from '@/lib/categories-data';

// The storefront mega menu is built from the categories managed in
// Admin → Categories — nothing is hardcoded. Top-level categories ticked
// "Featured" appear in the menu bar, their active subcategories form the
// dropdown, and the third-level flyout lists the brands that actually have
// published products in each subcategory (the Star Tech pattern).
let cache: { tree: TopCategory[]; at: number } | null = null;
let inFlight: Promise<TopCategory[]> | null = null;
// Bumped on invalidate (see site-settings): a pre-edit refresh must
// not repopulate the cache or be handed to post-edit callers.
let generation = 0;
const TTL_MS = 60_000;

export function invalidateMenuCache() {
  cache = null;
  inFlight = null;
  generation++;
}

// Child categories are often split by platform, e.g. "MSI (Intel)" and
// "MSI (AMD)" under Motherboard. The flyout shows just the brand, once.
const stripPlatformSuffix = (name: string) =>
  name.replace(/\s*\([^)]*\)\s*$/, '').trim();

export async function getMenuTree(): Promise<TopCategory[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.tree;
  if (inFlight) return inFlight; // one refresh, not one per render
  const gen = generation;
  let promise!: Promise<any>;
  promise = (async () => {
  try {
    const [rows, brandRows, countRows] = await Promise.all([
      query<any[]>(
        `SELECT id, name, slug, parent_id, is_featured FROM categories
         WHERE is_active = 1 ORDER BY order_index ASC, name ASC`
      ),
      query<any[]>(`SELECT id, name, slug FROM brands`),
      query<any[]>(
        `SELECT category_id, brand_id, COUNT(*) AS n FROM products
         WHERE status = 'published' GROUP BY category_id, brand_id`
      ),
    ]);
    const cats = rows || [];
    const byId = new Map(cats.map((c) => [c.id, c]));
    const brandByName = new Map(
      (brandRows || []).map((b) => [String(b.name).toLowerCase(), b])
    );
    const brandById = new Map((brandRows || []).map((b) => [b.id, b]));

    // Published-product counts rolled up the category tree, overall and
    // per brand, so a flyout entry is only shown when its link actually
    // leads to products. (Most level-3 brand categories hold no products
    // directly — the products sit in the parent subcategory — so linking
    // to the leaf category showed "Showing 0-0".)
    const subtreeCount = new Map<number, number>();
    const brandInTree = new Map<string, number>(); // `${catId}:${brandId}`
    for (const r of countRows || []) {
      const n = Number(r.n) || 0;
      let cur = byId.get(r.category_id);
      const seen = new Set<number>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        subtreeCount.set(cur.id, (subtreeCount.get(cur.id) || 0) + n);
        const key = `${cur.id}:${r.brand_id}`;
        brandInTree.set(key, (brandInTree.get(key) || 0) + n);
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
    }

    const flyoutChildren = (sub: any): ChildCategory[] => {
      const out: ChildCategory[] = [];
      const seenBrands = new Set<number>();
      for (const ch of cats.filter((c) => c.parent_id === sub.id)) {
        const brand = brandByName.get(stripPlatformSuffix(ch.name).toLowerCase());
        if (brand) {
          // Just the brand, once — "MSI (Intel)"/"MSI (AMD)" collapse to
          // "MSI", linking to the subcategory filtered by that brand.
          if (seenBrands.has(brand.id)) continue;
          seenBrands.add(brand.id);
          if ((brandInTree.get(`${sub.id}:${brand.id}`) || 0) === 0) continue;
          out.push({
            name: brand.name,
            slug: `${sub.slug}-${brand.slug}`,
            href: `/${sub.slug}?brand=${brand.slug}`,
          });
        } else if ((subtreeCount.get(ch.id) || 0) > 0) {
          out.push({ name: ch.name, slug: ch.slug, href: `/${ch.slug}` });
        }
        // Empty non-brand children are dropped: no dead flyout links.
      }
      // Brands with products here but no child category at all (303 such
      // pairs in the Dec-3 data) were missing from the flyout entirely.
      const missing = [...brandInTree.entries()]
        .filter(([key]) => key.startsWith(`${sub.id}:`))
        .map(([key, n]) => ({ brand: brandById.get(Number(key.split(':')[1])), n }))
        .filter((x) => x.brand && !seenBrands.has(x.brand.id))
        .sort((a, b) => b.n - a.n || a.brand.name.localeCompare(b.brand.name));
      for (const { brand } of missing) {
        out.push({
          name: brand.name,
          slug: `${sub.slug}-${brand.slug}`,
          href: `/${sub.slug}?brand=${brand.slug}`,
        });
      }
      return out;
    };

    const tops = cats.filter((c) => !c.parent_id && Number(c.is_featured ?? 1) === 1);
    const tree: TopCategory[] = tops.map((top) => {
      const subs = cats
        .filter((c) => c.parent_id === top.id)
        .map((s) => ({ name: s.name, slug: s.slug, children: flyoutChildren(s) }));
      const result: TopCategory = { name: top.name, slug: top.slug, items: subs };
      if (subs.length > 8) {
        const cols = subs.length > 14 ? 3 : 2;
        const per = Math.ceil(subs.length / cols);
        result.columns = Array.from({ length: cols }, (_, i) => subs.slice(i * per, (i + 1) * per)).filter((c) => c.length);
        result.isMultiColumn = true;
        delete result.items;
      }
      return result;
    });
    if (gen === generation) cache = { tree, at: Date.now() };
    return tree;
  } catch {
    return cache?.tree || [];
  } finally {
    if (inFlight === promise) inFlight = null;
  }
  })();
  inFlight = promise;
  return inFlight;
}
