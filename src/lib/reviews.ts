import { query, queryOne } from '@/lib/db';

// Real customer reviews. A review is stored as 'pending' when submitted and
// only counts publicly (display + AggregateRating schema) once a staff member
// approves it. AggregateRating is therefore always backed by real reviews —
// it is never emitted for a product with no approved reviews.
let ensurePromise: Promise<void> | null = null;

export function ensureReviewsTable(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
  await query(
    `CREATE TABLE IF NOT EXISTS product_reviews (
       id SERIAL PRIMARY KEY,
       product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
       author_name VARCHAR(120) NOT NULL,
       author_email VARCHAR(190),
       rating SMALLINT NOT NULL,
       title VARCHAR(190),
       body TEXT NOT NULL,
       status VARCHAR(20) NOT NULL DEFAULT 'pending',
       created_at TIMESTAMP NOT NULL DEFAULT NOW(),
       reviewed_at TIMESTAMP
     )`
  );
  await query(
    `CREATE INDEX IF NOT EXISTS idx_product_reviews_product ON product_reviews (product_id, status)`
  ).catch(() => undefined);
    })().catch((error) => { ensurePromise = null; throw error; });
  }
  return ensurePromise;
}

export interface ReviewSummary {
  count: number;
  average: number;
}

export async function getReviewSummary(productId: number): Promise<ReviewSummary> {
  try {
    await ensureReviewsTable();
    const row = await queryOne<{ c: string; avg: string | null }>(
      `SELECT COUNT(*) AS c, AVG(rating) AS avg FROM product_reviews WHERE product_id = ? AND status = 'approved'`,
      [productId]
    );
    const count = Number(row?.c || 0);
    return { count, average: count > 0 ? Math.round(Number(row?.avg || 0) * 10) / 10 : 0 };
  } catch {
    return { count: 0, average: 0 };
  }
}

export async function getApprovedReviews(productId: number, limit = 20) {
  try {
    await ensureReviewsTable();
    return await query<any[]>(
      `SELECT id, author_name, rating, title, body, created_at
       FROM product_reviews
       WHERE product_id = ? AND status = 'approved'
       ORDER BY created_at DESC LIMIT ?`,
      [productId, limit]
    );
  } catch {
    return [];
  }
}

export function cleanReviewInput(input: any) {
  const name = String(input?.author_name || '').trim().slice(0, 120);
  const email = String(input?.author_email || '').trim().slice(0, 190);
  const rating = Math.round(Number(input?.rating));
  const title = String(input?.title || '').trim().slice(0, 190);
  const body = String(input?.body || '').trim().slice(0, 2000);
  if (!name) return { error: 'Your name is required.' };
  if (!body) return { error: 'Please write a short review.' };
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) return { error: 'Rating must be between 1 and 5.' };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'Email looks invalid.' };
  return { value: { author_name: name, author_email: email || null, rating, title: title || null, body } };
}

/**
 * Approved reviews + summary in ONE query (window aggregates over the
 * full approved set, list capped by LIMIT) for the product page, which
 * previously ran getReviewSummary and getApprovedReviews separately.
 * Zero approved reviews => no rows => summary {count:0, average:0}.
 */
export async function getApprovedReviewsWithSummary(
  productId: number,
  limit = 20
): Promise<{ reviews: any[]; summary: ReviewSummary }> {
  try {
    await ensureReviewsTable();
    const rows = await query<any[]>(
      `SELECT id, author_name, rating, title, body, created_at,
              COUNT(*) OVER () AS total_count,
              AVG(rating) OVER () AS avg_rating
       FROM product_reviews
       WHERE product_id = ? AND status = 'approved'
       ORDER BY created_at DESC LIMIT ?`,
      [productId, limit]
    );
    const list = Array.isArray(rows) ? rows : [];
    const count = Number(list[0]?.total_count || 0);
    const avg = list[0]?.avg_rating;
    return {
      reviews: list.map(({ total_count, avg_rating, ...rest }: any) => rest),
      summary: {
        count,
        average: count > 0 && avg !== null && avg !== undefined
          ? Math.round(Number(avg) * 10) / 10
          : 0,
      },
    };
  } catch {
    return { reviews: [], summary: { count: 0, average: 0 } };
  }
}
