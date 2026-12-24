// Cost fields that must never reach the public storefront or an
// unauthenticated API response. `purchase_cost` is the headline leak;
// `avg_cost` and `min_selling_price` reveal the same margin information,
// so they are stripped alongside it. Staff/admin responses keep all three.
export const PRODUCT_COST_FIELDS = [
  'purchase_cost',
  'avg_cost',
  'min_selling_price',
] as const;

/** Return a copy of a product row without any cost fields. */
export function stripProductCost<T extends Record<string, any>>(product: T): T {
  if (!product || typeof product !== 'object') return product;
  const copy: Record<string, any> = { ...product };
  for (const field of PRODUCT_COST_FIELDS) {
    delete copy[field];
  }
  return copy as T;
}

/** Strip cost fields from every row in a product list. */
export function stripProductCosts<T extends Record<string, any>>(products: T[]): T[] {
  if (!Array.isArray(products)) return products;
  return products.map((product) => stripProductCost(product));
}

/**
 * Columns a public ProductCard actually renders. Listing queries select
 * this instead of p.* (~35 columns serialized into RSC HTML per card).
 * Assumes product table alias `p`. Every column must exist in the real
 * products schema — there is no is_emi_eligible column (ProductCard
 * derives EMI from price); selecting it 500s every listing.
 */
export const CARD_COLUMNS = `p.id, p.name, p.slug, p.sku, p.brand_id, p.category_id,
              p.selling_price, p.discount_price, p.stock_status, p.sync_with_inventory, p.custom_stock_qty, p.status,
              p.created_at`;
