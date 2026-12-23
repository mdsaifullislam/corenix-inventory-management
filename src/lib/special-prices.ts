import { query, queryOne } from './db';

/**
 * Scheduled special prices per product, edited in Admin → Product → Pricing.
 * A product can have several special prices, each with its own schedule
 * (starts_at / ends_at, local wall-clock) and priority. While more than one
 * is live, the lowest priority number wins (0 is first priority, then 1, 2, 3...); ties go to the lower price.
 */

let ensurePromise: Promise<void> | null = null;

export function ensureSpecialPriceTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await query(
        `CREATE TABLE IF NOT EXISTS product_special_prices (
          id SERIAL PRIMARY KEY,
          product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
          price NUMERIC(12,2) NOT NULL,
          starts_at TIMESTAMP,
          ends_at TIMESTAMP,
          priority INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`
      );
      await query(
        `CREATE INDEX IF NOT EXISTS idx_product_special_prices_product
         ON product_special_prices (product_id)`
      );
      // Covering index for the LIVE_SPECIAL lateral join, which probes
      // per product row on every listing/card query.
      await query(
        `CREATE INDEX IF NOT EXISTS idx_product_special_prices_live
         ON product_special_prices (product_id, is_active, priority, price, id)
         INCLUDE (starts_at, ends_at)`
      );
    })().catch((error) => {
      ensurePromise = null;
      throw error;
    });
  }
  return ensurePromise;
}

/**
 * SQL fragment: the winning live special price for product alias `p`.
 * Requires ensureSpecialPriceTable() to have run.
 */
export const LIVE_SPECIAL_PRICE_JOIN = `
  LEFT JOIN LATERAL (
    SELECT sp.price AS special_price,
           to_char(sp.starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_starts_at,
           to_char(sp.ends_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_ends_at
    FROM product_special_prices sp
    WHERE sp.product_id = p.id
      AND sp.is_active = 1
      AND sp.price > 0
      AND sp.price < p.selling_price
      AND (sp.starts_at IS NULL OR sp.starts_at <= CURRENT_TIMESTAMP)
      AND (sp.ends_at IS NULL OR sp.ends_at > CURRENT_TIMESTAMP)
    ORDER BY sp.priority ASC, sp.price ASC, sp.id ASC
    LIMIT 1
  ) sp ON true`;
export const LIVE_SPECIAL_JOIN = `${LIVE_SPECIAL_PRICE_JOIN}
  LEFT JOIN LATERAL (
    SELECT s.title AS offer_title,
           to_char(s.starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS offer_starts_at,
           to_char(s.ends_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS offer_ends_at
    FROM offer_section_products osp
    JOIN offer_sections s ON s.id = osp.section_id
    WHERE osp.product_id = p.id
      AND s.is_active = 1
      AND (s.ends_at IS NULL OR s.ends_at > CURRENT_TIMESTAMP)
      AND (s.starts_at IS NOT NULL OR s.ends_at IS NOT NULL)
    ORDER BY
      CASE WHEN s.starts_at IS NULL OR s.starts_at <= CURRENT_TIMESTAMP THEN 0 ELSE 1 END,
      CASE WHEN s.starts_at IS NULL OR s.starts_at <= CURRENT_TIMESTAMP THEN s.ends_at END ASC NULLS LAST,
      CASE WHEN s.starts_at > CURRENT_TIMESTAMP THEN s.starts_at END ASC,
      s.order_index ASC, s.id ASC
    LIMIT 1
  ) oc ON true`;
export const LIVE_SPECIAL_COLUMNS = `sp.special_price, sp.special_starts_at, sp.special_ends_at, oc.offer_title, oc.offer_starts_at, oc.offer_ends_at`;

/**
 * SQL mirror of effectivePrice() in pricing.ts (special first, then
 * discount, each only when below selling price) for price filter/sort/
 * bounds. Requires LIVE_SPECIAL_JOIN or LIVE_SPECIAL_PRICE_JOIN in the
 * query (alias `sp`) and product alias `p`.
 */
export const EFFECTIVE_PRICE_SQL = `(CASE
  WHEN sp.special_price > 0 AND p.selling_price > 0 AND sp.special_price < p.selling_price THEN sp.special_price
  WHEN p.discount_price > 0 AND p.selling_price > 0 AND p.discount_price < p.selling_price THEN p.discount_price
  ELSE p.selling_price END)`;

export interface LiveSpecialPrice {
  special_price: number;
  special_starts_at: string | null;
  special_ends_at: string | null;
  priority: number;
}

export async function getLiveSpecialPrice(productId: number): Promise<LiveSpecialPrice | null> {
  await ensureSpecialPriceTable();
  const row = await queryOne<any>(
    `SELECT sp.price AS special_price, sp.priority,
            to_char(sp.starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_starts_at,
            to_char(sp.ends_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_ends_at
     FROM product_special_prices sp
     JOIN products p ON p.id = sp.product_id
     WHERE sp.product_id = ?
       AND sp.is_active = 1
       AND sp.price > 0
       AND sp.price < p.selling_price
       AND (sp.starts_at IS NULL OR sp.starts_at <= CURRENT_TIMESTAMP)
       AND (sp.ends_at IS NULL OR sp.ends_at > CURRENT_TIMESTAMP)
     ORDER BY sp.priority ASC, sp.price ASC, sp.id ASC
     LIMIT 1`,
    [productId]
  );
  return row || null;
}
