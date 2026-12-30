import { query } from '@/lib/db';
import { getCategoryBrandSeparation, trueCategoryOf } from '@/lib/category-brand-separation';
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

export async function getMenuTree(): Promise<TopCategory[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.tree;
  if (inFlight) return inFlight; // one refresh, not one per render
  const gen = generation;
  let promise!: Promise<any>;
  promise = (async () => {
  try {
    const [sep, countRows] = await Promise.all([
      getCategoryBrandSeparation(),
      query<any[]>(
        `SELECT category_id, brand_id, COUNT(*) AS n FROM products
         WHERE status = 'published' GROUP BY category_id, brand_id`
      ),
    ]);
    // Only true categories form the menu tree. Legacy brand leaves are
    // excluded even before the separation SQL runs; brands below come
    // solely from products.brand_id and link as brand filters.
    const cats = sep.trueCategories.filter((c: any) => Number(c.is_active ?? 1) === 1);
    const byId = new Map(cats.map((c: any) => [c.id, c]));
    const subtreeCount = new Map<number, number>();
    const brandInTree = new Map<string, number>();
    for (const r of countRows || []) {
      const n = Number(r.n) || 0;
      const trueCat = trueCategoryOf(sep, Number(r.category_id));
      let cur: any = trueCat ? byId.get(trueCat.id) : undefined;
      const seen = new Set<number>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        subtreeCount.set(cur.id, (subtreeCount.get(cur.id) || 0) + n);
        if (r.brand_id) {
          const key = `${cur.id}:${Number(r.brand_id)}`;
          brandInTree.set(key, (brandInTree.get(key) || 0) + n);
        }
        cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
      }
    }
    const brandChildren = (cat: any): ChildCategory[] =>
      [...brandInTree.entries()]
        .filter(([key]) => key.startsWith(`${cat.id}:`))
        .map(([key, n]) => ({ brand: sep.brandById.get(Number(key.split(':')[1])), n }))
        .filter((x) => x.brand && Number(x.brand.is_active ?? 1) === 1)
        .sort((a, b) => b.n - a.n || a.brand.name.localeCompare(b.brand.name))
        .map(({ brand }) => ({
          name: brand.name,
          slug: `${cat.slug}-${brand.slug}`,
          href: `/${cat.slug}?brand=${brand.slug}`,
          kind: 'brand' as const,
        }));
    const flyoutChildren = (sub: any): ChildCategory[] => [
      ...cats
        .filter((c: any) => c.parent_id === sub.id && (subtreeCount.get(c.id) || 0) > 0)
        .map((ch: any) => ({ name: ch.name, slug: ch.slug, href: `/${ch.slug}`, kind: 'category' as const })),
      ...brandChildren(sub),
    ];
    const tops = cats.filter((c: any) => !c.parent_id && Number(c.is_featured ?? 1) === 1);
    const tree: TopCategory[] = tops.map((top: any) => {
      const subs: any[] = cats
        .filter((c: any) => c.parent_id === top.id)
        .map((s: any) => ({ name: s.name, slug: s.slug, kind: 'category', children: flyoutChildren(s) }));
      // Brands whose products sit directly in the root (Phone > Samsung
      // after separation) get one clearly-labelled Brands group, never
      // fake subcategories named after each brand.
      const directBrandIds = new Set<number>();
      for (const r of countRows || []) {
        const tc = trueCategoryOf(sep, Number(r.category_id));
        if (tc?.id === top.id && r.brand_id) directBrandIds.add(Number(r.brand_id));
      }
      const directBrands = brandChildren(top).filter((b) => {
        const brand = sep.brands.find((x: any) => b.slug === `${top.slug}-${x.slug}`);
        return brand && directBrandIds.has(brand.id);
      });
      if (directBrands.length) {
        subs.push({ name: 'Brands', slug: `${top.slug}-brands`, href: `/${top.slug}`, kind: 'brands', children: directBrands });
      }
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
