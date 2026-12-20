import { query, queryOne } from './db';

/**
 * Scheduled special prices per product, edited in Admin → Product → Pricing.
 * A product can have several special prices, each with its own schedule
 * (starts_at / ends_at, local wall-clock) and priority. While more than one
 * is live, the highest priority wins; ties go to the lower price.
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
export const LIVE_SPECIAL_JOIN = `
  LEFT JOIN LATERAL (
    SELECT sp.price AS special_price,
           to_char(sp.starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_starts_at,
           to_char(sp.ends_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_ends_at
    FROM product_special_prices sp
    WHERE sp.product_id = p.id
      AND sp.is_active = 1
      AND sp.price > 0
      AND (sp.starts_at IS NULL OR sp.starts_at <= CURRENT_TIMESTAMP)
      AND (sp.ends_at IS NULL OR sp.ends_at > CURRENT_TIMESTAMP)
    ORDER BY sp.priority DESC, sp.price ASC, sp.id ASC
    LIMIT 1
  ) sp ON true
  LEFT JOIN LATERAL (
    SELECT to_char(spu.starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_upcoming_starts_at
    FROM product_special_prices spu
    WHERE spu.product_id = p.id
      AND spu.is_active = 1
      AND spu.price > 0
      AND spu.starts_at IS NOT NULL
      AND spu.starts_at > CURRENT_TIMESTAMP
      AND (spu.ends_at IS NULL OR spu.ends_at > spu.starts_at)
    ORDER BY spu.starts_at ASC, spu.priority DESC, spu.id ASC
    LIMIT 1
  ) spu ON true`;
export const LIVE_SPECIAL_COLUMNS = `sp.special_price, sp.special_starts_at, sp.special_ends_at, spu.special_upcoming_starts_at`;

export interface LiveSpecialPrice {
  special_price: number;
  special_starts_at: string | null;
  special_ends_at: string | null;
  priority: number;
}

export async function getLiveSpecialPrice(productId: number): Promise<LiveSpecialPrice | null> {
  await ensureSpecialPriceTable();
  const row = await queryOne<any>(
    `SELECT price AS special_price, priority,
            to_char(starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_starts_at,
            to_char(ends_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS special_ends_at
     FROM product_special_prices
     WHERE product_id = ?
       AND is_active = 1
       AND price > 0
       AND (starts_at IS NULL OR starts_at <= CURRENT_TIMESTAMP)
       AND (ends_at IS NULL OR ends_at > CURRENT_TIMESTAMP)
     ORDER BY priority DESC, price ASC, id ASC
     LIMIT 1`,
    [productId]
  );
  return row || null;
}


/** Next upcoming scheduled special price start for a product, if any. */
export async function getUpcomingSpecialPriceStart(productId: number): Promise<string | null> {
  await ensureSpecialPriceTable();
  const row = await queryOne<any>(
    `SELECT to_char(starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS starts_at
     FROM product_special_prices
     WHERE product_id = ?
       AND is_active = 1
       AND price > 0
       AND starts_at IS NOT NULL
       AND starts_at > CURRENT_TIMESTAMP
       AND (ends_at IS NULL OR ends_at > starts_at)
     ORDER BY starts_at ASC, priority DESC, id ASC
     LIMIT 1`,
    [productId]
  );
  return row?.starts_at || null;
}
