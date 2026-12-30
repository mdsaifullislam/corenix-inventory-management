import { unstable_cache } from 'next/cache';
import { query, queryOne } from './db';
import { getProductOptions } from './product-options';
import { getApprovedReviewsWithSummary } from './reviews';
import { ensureOfferTables } from './offer-sections';
import { ensureSpecialPriceTable, LIVE_SPECIAL_JOIN, LIVE_SPECIAL_PRICE_JOIN, LIVE_SPECIAL_COLUMNS, EFFECTIVE_PRICE_SQL } from './special-prices';
import { ensureInventorySyncColumn } from './inventory-sync';
import { stripProductCost, stripProductCosts, CARD_COLUMNS } from './public-product';
import { EFFECTIVE_STOCK_STATUS_SQL } from './inventory-sync-shared';
import { filterTrueCategories, getCategoryBrandSeparation, withTrueCategory } from './category-brand-separation';

// Server-side data cache for the storefront's heaviest read queries.
// Repeat visits within the TTL are served from the cache instead of
// hitting Neon again; admin edits become visible within ~2 minutes.
// Only plain DB rows are cached — nothing per-visitor lives here.

export const getProductPageData = unstable_cache(
  async (slug: string) => {
    await Promise.all([ensureOfferTables(), ensureSpecialPriceTable(), ensureInventorySyncColumn()]);
    const product = await queryOne<any>(
      `SELECT p.*, ${LIVE_SPECIAL_COLUMNS},
              b.name as brand_name, b.slug as brand_slug,
              c.name as category_name, c.slug as category_slug,
              pd.overview, pd.key_features_json, pd.what_in_box, pd.warranty_info, pd.faq_json,
              pi.image_url as primary_image
       FROM products p
       JOIN brands b ON p.brand_id = b.id
       JOIN categories c ON p.category_id = c.id
       LEFT JOIN product_descriptions pd ON p.id = pd.product_id
       LEFT JOIN product_images pi ON p.id = pi.product_id AND pi.is_primary = 1
       ${LIVE_SPECIAL_JOIN}
       WHERE p.slug = ? AND p.status = 'published'`,
      [slug]
    );
    if (!product) return null;

    const [allImages, specs, inventory, productOptions, reviewsWithSummary, rawRelated] =
      await Promise.all([
        query<any[]>(
          `SELECT image_url, alt_text, is_primary FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, id ASC`,
          [product.id]
        ),
        query<any[]>(
          `SELECT ps.id, ps.attribute_id, ps.attribute_value, ps.custom_label,
                  a.name as attribute_name, a.code as attribute_code,
                  ag.name as group_name
           FROM product_specifications ps
           JOIN attributes a ON ps.attribute_id = a.id
           LEFT JOIN attribute_groups ag ON a.group_id = ag.id
           WHERE ps.product_id = ?
           ORDER BY ag.order_index ASC, ps.order_index ASC`,
          [product.id]
        ),
        query<any[]>(
          `SELECT inv.branch_id, b.name as branch_name, b.code as branch_code,
                  inv.quantity, inv.reserved_qty, inv.rma_qty
           FROM inventory inv
           JOIN branches b ON inv.branch_id = b.id
           WHERE inv.product_id = ?
           ORDER BY b.type = 'shop' DESC, b.name ASC`,
          [product.id]
        ),
        getProductOptions(product.id).catch(() => []),
        // Summary + approved list in one window-aggregate query.
        getApprovedReviewsWithSummary(product.id).catch(() => ({
          reviews: [],
          summary: { count: 0, average: 0 },
        })),
        query<any[]>(
          `SELECT ${CARD_COLUMNS}, ${LIVE_SPECIAL_COLUMNS},
                  b.name as brand_name, b.slug as brand_slug,
                  c.name as category_name, c.slug as category_slug,
                  (SELECT image_url FROM product_images WHERE product_id = p.id AND is_primary = 1 LIMIT 1) as primary_image,
                  (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4) as total_stock
           FROM products p
           JOIN brands b ON p.brand_id = b.id
           JOIN categories c ON p.category_id = c.id
           ${LIVE_SPECIAL_JOIN}
           WHERE p.category_id = ? AND p.id != ? AND p.status = 'published'
           LIMIT 4`,
          [product.category_id, product.id]
        ),
      ]);

    // Strip cost fields before caching/returning: this data is serialized
    // into the public product page (ProductDetail + related ProductCards).
    const sep = await getCategoryBrandSeparation().catch(() => null);
    const trueProduct = sep ? withTrueCategory(sep, [product])[0] : product;
    const trueRelated = sep ? withTrueCategory(sep, rawRelated || []) : (rawRelated || []);
    return { product: stripProductCost(trueProduct), allImages, specs, inventory, productOptions, reviewSummary: reviewsWithSummary.summary, approvedReviews: reviewsWithSummary.reviews, rawRelated: stripProductCosts(trueRelated) };
  },
  ['product-page-data-v5-category-brand-separation'],
  { revalidate: 120, tags: ['storefront-products'] }
);

export const getProductMeta = unstable_cache(
  async (slug: string) => {
    return queryOne<any>(
      `SELECT p.name, p.slug, b.name as brand_name,
              ps.meta_title, ps.meta_desc, ps.canonical_url, ps.og_title, ps.og_desc, ps.og_image,
              (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id AND pi.is_primary = 1 LIMIT 1) as primary_image
       FROM products p
       JOIN brands b ON p.brand_id = b.id
       LEFT JOIN product_seo ps ON p.id = ps.product_id
       WHERE p.slug = ? AND p.status = 'published'`,
      [slug]
    );
  },
  ['product-meta-v1'],
  { revalidate: 120, tags: ['storefront-products'] }
);

export const getCategoryFacets = unstable_cache(
  async (treeRootId: number) => {
    return query<any[]>(
      `SELECT a.code as code, a.name as name, ps.attribute_value as value, COUNT(DISTINCT ps.product_id) as n,
              a.is_filterable as "isFilterable", a.order_index as "orderIndex",
              ca.is_visible_filter as "catVisible", ca.filter_order as "catOrder",
              (SELECT COUNT(*) FROM products tp WHERE tp.status = 'published' AND tp.category_id IN (
                 WITH RECURSIVE t AS (
                   SELECT id FROM categories WHERE id = ?
                   UNION ALL
                   SELECT c.id FROM categories c JOIN t ON c.parent_id = t.id
                 ) SELECT id FROM t)) as total
       FROM product_specifications ps
       JOIN attributes a ON a.id = ps.attribute_id
       JOIN products p ON p.id = ps.product_id
       LEFT JOIN category_attributes ca ON ca.attribute_id = a.id AND ca.category_id = ?
       WHERE p.status = 'published' AND p.category_id IN (
         WITH RECURSIVE cat_tree AS (
           SELECT id FROM categories WHERE id = ?
           UNION ALL
           SELECT c.id FROM categories c JOIN cat_tree ct ON c.parent_id = ct.id
         )
         SELECT id FROM cat_tree
       )
       GROUP BY a.code, a.name, ps.attribute_value, a.is_filterable, a.order_index, ca.is_visible_filter, ca.filter_order`,
      [treeRootId, treeRootId, treeRootId]
    );
  },
  ['category-facets-v2'],
  { revalidate: 120, tags: ['storefront-categories'] }
);

export const getCategoryAvailability = unstable_cache(
  async (treeRootId: number) => {
    await ensureInventorySyncColumn();
    return query<any[]>(
      // GROUP BY 1 (the effective-status expression), never GROUP BY
      // stock_status: Postgres resolves that name to the raw input
      // column p.stock_status, leaving p.sync_with_inventory in the
      // CASE ungrouped -> "must appear in the GROUP BY clause".
      `SELECT ${EFFECTIVE_STOCK_STATUS_SQL} as stock_status,
              COUNT(*) as n
       FROM products p
       WHERE p.status = 'published' AND p.category_id IN (
         WITH RECURSIVE cat_tree AS (
           SELECT id FROM categories WHERE id = ?
           UNION ALL
           SELECT c.id FROM categories c JOIN cat_tree ct ON c.parent_id = ct.id
         )
         SELECT id FROM cat_tree
       )
       GROUP BY 1`,
      [treeRootId]
    );
  },
  ['category-availability-v2'],
  { revalidate: 120, tags: ['storefront-categories'] }
);

export const getCategorySidebar = unstable_cache(
  async (treeRootId: number, categoryId: number) => {
    await Promise.all([ensureSpecialPriceTable(), ensureInventorySyncColumn()]);
    const [availableBrands, priceBounds, subcategories] = await Promise.all([
      query<any[]>(
        `SELECT b.id, b.name, b.slug, COUNT(DISTINCT p.id) as product_count
         FROM products p
         JOIN brands b ON p.brand_id = b.id
         WHERE p.category_id IN (
           WITH RECURSIVE cat_tree AS (
             SELECT id FROM categories WHERE id = ?
             UNION ALL
             SELECT c.id FROM categories c JOIN cat_tree ct ON c.parent_id = ct.id
           )
           SELECT id FROM cat_tree
         ) AND p.status = 'published'
         GROUP BY b.id, b.name, b.slug
         ORDER BY b.name ASC`,
        [treeRootId]
      ),
      queryOne<any>(
        `SELECT COUNT(*) as n, MIN(${EFFECTIVE_PRICE_SQL}) as lo,
                MAX(${EFFECTIVE_PRICE_SQL}) as hi
         FROM products p
         ${LIVE_SPECIAL_PRICE_JOIN}
         WHERE p.status = 'published' AND p.selling_price > 0 AND p.category_id IN (
           WITH RECURSIVE cat_tree AS (
             SELECT id FROM categories WHERE id = ?
             UNION ALL
             SELECT c.id FROM categories c JOIN cat_tree ct ON c.parent_id = ct.id
           )
           SELECT id FROM cat_tree
         )`,
        [treeRootId]
      ),
      // Subcategory pills carry their subtree product count so empty
      // children (most level-3 brand leaves) never render as dead pills.
      query<any[]>(
        `SELECT c.id, c.name, c.slug,
                (WITH RECURSIVE t AS (
                   SELECT c.id AS id
                   UNION ALL
                   SELECT x.id FROM categories x JOIN t ON x.parent_id = t.id
                 )
                 SELECT COUNT(*) FROM products p
                 WHERE p.status = 'published' AND p.category_id IN (SELECT id FROM t)
                ) AS product_count
         FROM categories c
         WHERE c.parent_id = ? AND c.is_active = 1
         ORDER BY c.order_index ASC, c.name ASC`,
        [categoryId]
      ),
    ]);
    const sep = await getCategoryBrandSeparation().catch(() => null);
    return { availableBrands, priceBounds, subcategories: sep ? filterTrueCategories(sep, subcategories || []) : subcategories };
  },
  ['category-sidebar-v4-category-brand-separation'],
  { revalidate: 120, tags: ['storefront-categories'] }
);

/**
 * /products sidebar (categories holding products + brands holding
 * products): identical on every catalogue request, previously 2 fresh
 * queries per click. Cached like the category sidebar; admin product
 * edits purge it via the storefront-categories tag.
 */
export const getCatalogueSidebar = unstable_cache(
  async () => {
    const [categories, brands] = await Promise.all([
      query<any[]>(
        `SELECT id, name, slug FROM categories
         WHERE is_active = 1 AND (
           id IN (SELECT DISTINCT category_id FROM products WHERE status = 'published')
           OR id IN (SELECT DISTINCT parent_id FROM categories WHERE parent_id IS NOT NULL AND id IN (SELECT DISTINCT category_id FROM products WHERE status = 'published'))
           OR parent_id IS NULL
         )
         ORDER BY order_index ASC`
      ),
      query<any[]>(
        `SELECT id, name, slug FROM brands WHERE is_active = 1 AND id IN (SELECT DISTINCT brand_id FROM products WHERE status = 'published') ORDER BY name ASC`
      ),
    ]);
    const sep = await getCategoryBrandSeparation().catch(() => null);
    return { categories: sep ? filterTrueCategories(sep, categories || []) : categories, brands };
  },
  ['catalogue-sidebar-v2-category-brand-separation'],
  { revalidate: 120, tags: ['storefront-categories'] }
);
