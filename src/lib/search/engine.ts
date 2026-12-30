import pool, { ensureSchema, query } from '../db';
import { Product } from '../types';
import { effectivePrice } from '../pricing';
import { LIVE_SPECIAL_JOIN, LIVE_SPECIAL_COLUMNS, ensureSpecialPriceTable } from '../special-prices';
import { ensureInventorySyncColumn } from '../inventory-sync';
import { ensureOfferTables } from '../offer-sections';
import { normalizeQuery, fuzzyThreshold } from './normalize';
import { expandTokens } from './synonyms';
import {
  correctQuery,
  FALLBACK_VOCABULARY,
  type CorrectedQuery,
  type Vocabulary,
} from './correct';
import { FIELD_WEIGHTS, BUSINESS_BOOSTS, MATCH_BONUSES } from './rank';
import { stripProductCosts, CARD_COLUMNS } from '../public-product';
import { getCategoryBrandSeparation, trueCategoryOf, withTrueCategory } from '../category-brand-separation';

/**
 * Typo-tolerant product search on PostgreSQL: pg_trgm (fuzzy/typo +
 * prefix) combined with tsvector full-text (stemming, multi-word), field
 * weights and business boosts from rank.ts.
 *
 * Everything auto-ensures at runtime (extension, indexes, analytics table)
 * like the other ensure* helpers, so no manual SQL is needed on the laptop.
 * If pg_trgm cannot be created (permissions), search transparently falls
 * back to ILIKE matching with the same ranking shape.
 */

export interface SearchOptions {
  q: string;
  category?: string;
  brand?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  sortBy?: 'price_asc' | 'price_desc' | 'newest' | 'relevance';
  limit?: number;
  offset?: number;
  debug?: boolean;
}

export interface SearchResult {
  products: Product[];
  total: number;
  didYouMean: string | null;
  /** Query after typo correction (equals input when nothing changed). */
  correctedQuery: string;
  /** Per-token correction breakdown, present when debug is requested. */
  correction?: CorrectedQuery;
  facets: {
    categories: Array<{ id: number; name: string; slug: string; count: number }>;
    brands: Array<{ id: number; name: string; slug: string; count: number }>;
  };
}

export interface Suggestion {
  id?: number;
  text: string;
  type: 'product' | 'category' | 'brand';
  slug: string;
  image?: string;
  /** Regular selling price (strikethrough base). */
  price?: number;
  /** Effective price incl. discount/live special, when below selling. */
  discount_price?: number;
  sku?: string;
  category?: string;
  brand?: string;
}

// ---------------------------------------------------------------------------
// Index / extension auto-ensure
// ---------------------------------------------------------------------------

let ensurePromise: Promise<boolean> | null = null;
let trgmAvailable: boolean | null = null;

/**
 * Create the pg_trgm extension and search indexes once per process.
 * Resolves true when trigram search is usable, false for ILIKE fallback.
 * Never throws.
 */
export function ensureSearchIndexes(): Promise<boolean> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      // Catalog-checked best-effort DDL (ensureSchema): trigram indexes
      // on postgres-owned products/brands/categories no longer throw
      // 42501 on every search.
      await ensureSchema('search-extension', [
        `CREATE EXTENSION IF NOT EXISTS pg_trgm`,
      ]);
      try {
        const res = await pool.query(
          `SELECT 1 AS ok FROM pg_extension WHERE extname = 'pg_trgm'`
        );
        trgmAvailable = res.rows.length > 0;
      } catch {
        trgmAvailable = false;
      }
      const stmts = [
        `CREATE TABLE IF NOT EXISTS search_analytics (
           id SERIAL PRIMARY KEY,
           query VARCHAR(255) NOT NULL,
           results_count INTEGER DEFAULT 0,
           hits_count INTEGER DEFAULT 1,
           zero_results INTEGER DEFAULT 0,
           last_searched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
         )`,
      ];
      if (trgmAvailable) {
        stmts.push(
          `CREATE INDEX IF NOT EXISTS idx_products_name_trgm ON products USING gin (lower(name) gin_trgm_ops)`,
          `CREATE INDEX IF NOT EXISTS idx_brands_name_trgm ON brands USING gin (lower(name) gin_trgm_ops)`,
          `CREATE INDEX IF NOT EXISTS idx_categories_name_trgm ON categories USING gin (lower(name) gin_trgm_ops)`,
          `CREATE INDEX IF NOT EXISTS idx_products_search_fts ON products USING gin (to_tsvector('english', coalesce(name,'') || ' ' || coalesce(model,'') || ' ' || coalesce(sku,'')))`,
          // Round 3: the token match also probes sku/model/mpn and spec
          // values; without these, those OR branches force seq scans.
          // Predicates use lower(col) LIKE lower(?) so these expression
          // indexes (and the name ones above) are actually usable —
          // plain ILIKE cannot use a lower(name) index.
          `CREATE INDEX IF NOT EXISTS idx_products_sku_trgm ON products USING gin (lower(sku) gin_trgm_ops)`,
          `CREATE INDEX IF NOT EXISTS idx_products_model_trgm ON products USING gin (lower(coalesce(model,'')) gin_trgm_ops)`,
          `CREATE INDEX IF NOT EXISTS idx_products_mpn_trgm ON products USING gin (lower(coalesce(mpn,'')) gin_trgm_ops)`,
          `CREATE INDEX IF NOT EXISTS idx_product_specs_value_trgm ON product_specifications USING gin (lower(attribute_value) gin_trgm_ops)`
        );
      }
      stmts.push(
        `ALTER TABLE search_analytics ADD COLUMN IF NOT EXISTS corrected_query VARCHAR(255)`,
        `ALTER TABLE search_analytics ADD COLUMN IF NOT EXISTS was_corrected INTEGER DEFAULT 0`
      );
      await ensureSchema('search-indexes', stmts);
      return trgmAvailable;
    })().catch(() => {
      trgmAvailable = false;
      return false;
    });
  }
  return ensurePromise;
}

// ---------------------------------------------------------------------------
// Catalogue vocabulary for correction (brands/categories/product words),
// cached in memory for an hour, merged over the built-in fallback.
// ---------------------------------------------------------------------------

let vocabCache: { vocab: Vocabulary; loadedAt: number } | null = null;
let vocabInFlight: Promise<Vocabulary> | null = null;
const VOCAB_TTL_MS = 60 * 60 * 1000;

export async function getSearchVocabulary(): Promise<Vocabulary> {
  if (vocabCache && Date.now() - vocabCache.loadedAt < VOCAB_TTL_MS) {
    return vocabCache.vocab;
  }
  // Hourly expiry must not stampede: concurrent searches share one
  // reload (which pulls up to 5,000 product names).
  if (vocabInFlight) return vocabInFlight;
  vocabInFlight = loadSearchVocabulary().finally(() => {
    vocabInFlight = null;
  });
  return vocabInFlight;
}

async function loadSearchVocabulary(): Promise<Vocabulary> {
  const vocab: Vocabulary = new Map(FALLBACK_VOCABULARY);
  try {
    const addWords = (text: string, weight: number) => {
      for (const word of String(text || '').toLowerCase().split(/[^a-z]+/)) {
        if (word.length < 3) continue;
        vocab.set(word, Math.max(vocab.get(word) || 0, weight));
      }
    };
    const [brands, categories, products] = await Promise.all([
      query<any[]>(`SELECT name FROM brands WHERE is_active = 1`),
      query<any[]>(`SELECT id, name FROM categories WHERE is_active = 1`),
      query<any[]>(
        `SELECT name, model FROM products WHERE status = 'published' LIMIT 5000`
      ),
    ]);
    for (const b of Array.isArray(brands) ? brands : []) addWords(b.name, 10);
    const vocabSep = await getCategoryBrandSeparation().catch(() => null);
    for (const c of Array.isArray(categories) ? categories : []) if (!vocabSep?.brandCategoryIds.has(Number(c.id))) addWords(c.name, 8);
    const counts = new Map<string, number>();
    for (const prod of Array.isArray(products) ? products : []) {
      for (const word of `${prod.name || ''} ${prod.model || ''}`.toLowerCase().split(/[^a-z]+/)) {
        if (word.length < 3) continue;
        counts.set(word, (counts.get(word) || 0) + 1);
      }
    }
    for (const [word, count] of counts) {
      vocab.set(word, Math.max(vocab.get(word) || 0, Math.min(4 + count, 12)));
    }
  } catch {
    /* no DB yet: fallback vocabulary still corrects common terms */
  }
  vocabCache = { vocab, loadedAt: Date.now() };
  return vocab;
}

// ---------------------------------------------------------------------------
// SQL fragment builders (params always bound, never interpolated values)
// ---------------------------------------------------------------------------

function likePattern(variant: string): string {
  return `%${variant.replace(/[%_\\]/g, '\\$&')}%`;
}

/**
 * Per-token match condition + score across all synonym variants.
 * A token matches when any variant hits name/brand/category/sku/model/spec
 * exactly-ish (ILIKE / prefix) or fuzzily (word_similarity over threshold,
 * first character anchored to a word start in the name).
 */
function tokenFragments(variants: string[], useTrgm: boolean) {
  const matchParts: string[] = [];
  const matchParams: any[] = [];
  const scoreParts: string[] = [];
  const scoreParams: any[] = [];

  for (const variant of variants) {
    const like = likePattern(variant);
    const thr = useTrgm ? fuzzyThreshold(variant) : null;

    // Exact-ish matches (always available, also the no-pg_trgm fallback).
    matchParts.push(
      `(lower(p.name) LIKE lower(?) OR lower(b.name) LIKE lower(?) OR lower(c.name) LIKE lower(?) OR lower(p.sku) LIKE lower(?) OR lower(coalesce(p.model,'')) LIKE lower(?) OR lower(coalesce(p.mpn,'')) LIKE lower(?)
        OR EXISTS (SELECT 1 FROM product_specifications ps WHERE ps.product_id = p.id AND lower(ps.attribute_value) LIKE lower(?)))`
    );
    matchParams.push(like, like, like, like, like, like, like);

    scoreParts.push(
      `GREATEST(
         CASE WHEN lower(p.name) LIKE lower(?) THEN 0.9 ELSE 0 END,
         CASE WHEN lower(p.name) LIKE ? OR lower(p.name) LIKE ? THEN 0.95 ELSE 0 END
       ) * ${FIELD_WEIGHTS.name}
       + CASE WHEN lower(b.name) LIKE lower(?) THEN ${FIELD_WEIGHTS.brand} ELSE 0 END
       + CASE WHEN lower(c.name) LIKE lower(?) THEN ${FIELD_WEIGHTS.category} ELSE 0 END
       + CASE WHEN lower(p.sku) LIKE lower(?) OR lower(coalesce(p.model,'')) LIKE lower(?) OR lower(coalesce(p.mpn,'')) LIKE lower(?) THEN ${FIELD_WEIGHTS.skuModel} ELSE 0 END
       + CASE WHEN EXISTS (SELECT 1 FROM product_specifications ps WHERE ps.product_id = p.id AND lower(ps.attribute_value) LIKE lower(?)) THEN ${FIELD_WEIGHTS.spec} ELSE 0 END`
    );
    scoreParams.push(
      like,
      `${variant}%`,
      `% ${variant}%`,
      like,
      like,
      like,
      like,
      like,
      like
    );

    if (thr !== null) {
      const first = variant[0];
      // Fuzzy match, anchored: some word in the name/brand/category must
      // start with the same first character as the typed word.
      matchParts.push(
        `((word_similarity(?, lower(p.name)) >= ? AND (lower(p.name) LIKE ? OR lower(p.name) LIKE ?))
          OR (word_similarity(?, lower(b.name)) >= ? AND (lower(b.name) LIKE ? OR lower(b.name) LIKE ?))
          OR (word_similarity(?, lower(c.name)) >= ? AND (lower(c.name) LIKE ? OR lower(c.name) LIKE ?)))`
      );
      matchParams.push(
        variant, thr, `${first}%`, `% ${first}%`,
        variant, thr, `${first}%`, `% ${first}%`,
        variant, thr, `${first}%`, `% ${first}%`
      );
      scoreParts.push(
        `word_similarity(?, lower(p.name)) * ${FIELD_WEIGHTS.name}
         + word_similarity(?, lower(b.name)) * ${FIELD_WEIGHTS.brand}
         + word_similarity(?, lower(c.name)) * ${FIELD_WEIGHTS.category}`
      );
      scoreParams.push(variant, variant, variant);
    }
  }

  return {
    matchSql: `(${matchParts.join(' OR ')})`,
    matchParams,
    // Best variant wins for this token.
    scoreSql: `GREATEST(${scoreParts.map((s) => `(${s})`).join(', ')})`,
    scoreParams,
  };
}

interface BuiltQuery {
  matchSql: string;
  matchParams: any[];
  scoreSql: string;
  scoreParams: any[];
  matchedTokensSql: string;
  matchedTokensParams: any[];
}

function buildTextQuery(tokens: string[], phrase: string, useTrgm: boolean): BuiltQuery {
  const expanded = expandTokens(tokens);
  const frags = expanded.map((variants) => tokenFragments(variants, useTrgm));

  const matchSql = `(${frags.map((f) => f.matchSql).join(' OR ')})`;
  const matchParams = frags.flatMap((f) => f.matchParams);

  const matchedTokensSql = `(${frags.map((f) => `CASE WHEN ${f.matchSql} THEN 1 ELSE 0 END`).join(' + ')})`;
  const matchedTokensParams = frags.flatMap((f) => f.matchParams);

  const scoreParts: string[] = [];
  const scoreParams: any[] = [];
  // Whole-phrase name match is the strongest signal.
  scoreParts.push(`CASE WHEN lower(p.name) LIKE lower(?) THEN ${FIELD_WEIGHTS.namePhrase} ELSE 0 END`);
  scoreParams.push(likePattern(phrase));
  for (const f of frags) {
    scoreParts.push(`(${f.scoreSql})`);
    scoreParams.push(...f.scoreParams);
  }
  if (useTrgm && tokens.length > 0) {
    // Full-text rank (stemming) over name+model+sku.
    scoreParts.push(
      `LEAST(ts_rank(to_tsvector('english', coalesce(p.name,'') || ' ' || coalesce(p.model,'') || ' ' || coalesce(p.sku,'')),
                     plainto_tsquery('english', ?)), 1) * ${FIELD_WEIGHTS.fullText}`
    );
    scoreParams.push(tokens.join(' '));
  }
  scoreParts.push(`(${matchedTokensSql}) * ${MATCH_BONUSES.perToken}`);
  scoreParams.push(...matchedTokensParams);
  scoreParts.push(
    `CASE WHEN (${matchedTokensSql}) = ${tokens.length} THEN ${MATCH_BONUSES.allTokens} ELSE 0 END`
  );
  scoreParams.push(...matchedTokensParams);

  return {
    matchSql,
    matchParams,
    scoreSql: `(${scoreParts.join(' + ')})`,
    scoreParams,
    matchedTokensSql,
    matchedTokensParams,
  };
}

const BUSINESS_SCORE_SQL = `(
  CASE WHEN EXISTS (SELECT 1 FROM inventory inv WHERE inv.product_id = p.id AND inv.quantity > inv.reserved_qty)
       THEN ${BUSINESS_BOOSTS.inStock} ELSE 0 END
  + CASE WHEN p.is_featured = 1 THEN ${BUSINESS_BOOSTS.featured} ELSE 0 END
  + CASE WHEN p.is_hot = 1 THEN ${BUSINESS_BOOSTS.hot} ELSE 0 END
  + CASE WHEN p.is_new = 1 THEN ${BUSINESS_BOOSTS.isNew} ELSE 0 END
  + LEAST(ln(1 + GREATEST(coalesce(p.views_count,0),0) + GREATEST(coalesce(p.sales_count,0),0) * 10)
          * ${BUSINESS_BOOSTS.popularityPerLog}, ${BUSINESS_BOOSTS.popularityCap})
  + CASE WHEN coalesce(p.rating_count,0) > 0 THEN (coalesce(p.rating_avg,0) / 5.0) * ${BUSINESS_BOOSTS.rating} ELSE 0 END
)`;

// ---------------------------------------------------------------------------
// Analytics (existing search_analytics table; zero-result logging)
// ---------------------------------------------------------------------------

async function trackSearchQuery(q: string, correction?: CorrectedQuery) {
  try {
    await query(
      `INSERT INTO search_analytics (query, hits_count, corrected_query, was_corrected)
       VALUES (?, 1, ?, ?)`,
      [
        q.toLowerCase(),
        correction && correction.wasCorrected ? correction.correctedQuery : null,
        correction && correction.wasCorrected ? 1 : 0,
      ]
    );
  } catch {
    try {
      await query(`INSERT INTO search_analytics (query, hits_count) VALUES (?, 1)`, [
        q.toLowerCase(),
      ]);
    } catch {
      /* analytics must never break search */
    }
  }
}

async function markZeroResults(q: string) {
  try {
    await query(
      `UPDATE search_analytics SET zero_results = 1, results_count = 0 WHERE query = ?`,
      [q.toLowerCase()]
    );
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Did you mean
// ---------------------------------------------------------------------------

async function findDidYouMean(tokens: string[], useTrgm: boolean): Promise<string | null> {
  if (!useTrgm || tokens.length === 0) return null;
  try {
    // Per-token probes are independent; they used to run sequentially,
    // each re-scanning every published product name's distinct words.
    const results = await Promise.all(
      tokens.map(async (token) => {
        const thr = fuzzyThreshold(token);
        if (thr === null) return { word: token, changed: false };
        const rows = await query<any[]>(
          `SELECT w AS word, word_similarity(?, w) AS sim
           FROM (
             SELECT DISTINCT lower(unnest(string_to_array(regexp_replace(p.name, '[^a-zA-Z0-9 ]', ' ', 'g'), ' '))) AS w
             FROM products p WHERE p.status = 'published'
           ) words
           WHERE length(w) >= 3 AND left(w, 1) = ? AND w <> ?
           ORDER BY sim DESC LIMIT 1`,
          [token, token[0], token]
        );
        const best = rows?.[0];
        return best && Number(best.sim) >= thr
          ? { word: best.word as string, changed: true }
          : { word: token, changed: false };
      })
    );
    return results.some((r) => r.changed)
      ? results.map((r) => r.word).join(' ')
      : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Main search
// ---------------------------------------------------------------------------

export async function searchProducts(options: SearchOptions): Promise<SearchResult> {
  const {
    q,
    category,
    brand,
    minPrice,
    maxPrice,
    inStock,
    sortBy = 'relevance',
    limit = 24,
    offset = 0,
  } = options;

  const useTrgm = await ensureSearchIndexes();
  const vocab = await getSearchVocabulary();
  const correction = correctQuery(q || '', vocab);
  const cleanQ = correction.correctedQuery;
  const tokens = correction.tokens;
  // Price/sort intent parsed from the query ("under 80000", "cheap")
  // applies only when the caller did not set those filters explicitly.
  const effectiveMaxPrice = maxPrice ?? correction.maxPrice;
  const effectiveMinPrice = minPrice ?? correction.minPrice;
  const effectiveSort =
    sortBy === 'relevance' && correction.sortHint ? correction.sortHint : sortBy;

  const conditions: string[] = ["p.status = 'published'"];
  const params: any[] = [];

  let built: BuiltQuery | null = null;
  if (tokens.length > 0) {
    built = buildTextQuery(tokens, cleanQ, useTrgm);
    conditions.push(built.matchSql);
    params.push(...built.matchParams);
    trackSearchQuery(normalizeQuery(q || ''), correction);
  }

  // Facets are scoped to the text match (before category/brand filters).
  const facetWhere = conditions.join(' AND ');
  const facetParams = [...params];

  let effectiveCategory = category;
  let effectiveBrand = brand;
  const sep = await getCategoryBrandSeparation().catch(() => null);
  if (sep && category) {
    const row = sep.categories.find((c: any) => c.slug === category);
    if (row && sep.brandCategoryIds.has(row.id)) {
      const parent = trueCategoryOf(sep, row.id);
      const leafBrand = sep.brandByCategoryId.get(row.id);
      if (parent) effectiveCategory = parent.slug;
      if (!effectiveBrand && leafBrand) effectiveBrand = leafBrand.slug;
    }
  }
  if (effectiveCategory) {
    conditions.push('(c.slug = ? OR c.parent_id IN (SELECT id FROM categories WHERE slug = ?))');
    params.push(effectiveCategory, effectiveCategory);
  }
  if (effectiveBrand) {
    const brandSlugs = effectiveBrand.split(',').filter(Boolean);
    if (brandSlugs.length) {
      conditions.push(`b.slug IN (${brandSlugs.map(() => '?').join(',')})`);
      params.push(...brandSlugs);
    }
  }
  if (effectiveMinPrice !== undefined && effectiveMinPrice > 0) {
    conditions.push('p.selling_price >= ?');
    params.push(effectiveMinPrice);
  }
  if (effectiveMaxPrice !== undefined && effectiveMaxPrice > 0) {
    conditions.push('p.selling_price <= ?');
    params.push(effectiveMaxPrice);
  }
  if (inStock) {
    conditions.push(
      `EXISTS (SELECT 1 FROM inventory inv WHERE inv.product_id = p.id AND inv.quantity > inv.reserved_qty)`
    );
  }

  const whereClause = conditions.join(' AND ');
  const safeLimit = Math.min(Math.max(1, limit || 24), 100);
  const safeOffset = Math.max(0, offset || 0);

  let orderBy = 'p.is_featured DESC, p.created_at DESC';
  const orderParams: any[] = [];
  if (effectiveSort === 'price_asc') orderBy = 'p.selling_price ASC, p.id DESC';
  else if (effectiveSort === 'price_desc') orderBy = 'p.selling_price DESC, p.id DESC';
  else if (effectiveSort === 'newest') orderBy = 'p.created_at DESC, p.id DESC';
  else if (built) {
    orderBy = `(${built.scoreSql} + ${BUSINESS_SCORE_SQL}) DESC, p.is_featured DESC, p.created_at DESC`;
    orderParams.push(...built.scoreParams);
  }

  // Live special price columns so cards show the true effective price.
  let specialJoin = '';
  let specialColumns = 'NULL AS special_price, NULL AS special_starts_at, NULL AS special_ends_at, NULL AS offer_title, NULL AS offer_starts_at, NULL AS offer_ends_at';
  try {
    await Promise.all([ensureSpecialPriceTable(), ensureOfferTables(), ensureInventorySyncColumn()]);
    specialJoin = LIVE_SPECIAL_JOIN;
    specialColumns = LIVE_SPECIAL_COLUMNS;
  } catch {
    /* special-price tables unavailable: search still works */
  }

  // Products/count/facets are independent — run them in one parallel round
  // instead of four sequential heavy queries re-scanning the catalogue.
  const [products, countRes, categoryFacets, brandFacets] = await Promise.all([
    query<Product[]>(
    `SELECT ${CARD_COLUMNS}, ${specialColumns},
            b.name as brand_name, b.slug as brand_slug,
            c.name as category_name, c.slug as category_slug,
            (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) as primary_image,
            (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4) as total_stock
     FROM products p
     JOIN brands b ON p.brand_id = b.id
     JOIN categories c ON p.category_id = c.id
     ${specialJoin}
     WHERE ${whereClause}
     ORDER BY ${orderBy}
     LIMIT ? OFFSET ?`,
    [...params, ...orderParams, safeLimit, safeOffset]
    ),
    query<{ total: number }[]>(
    `SELECT COUNT(*) as total
     FROM products p
     JOIN brands b ON p.brand_id = b.id
     JOIN categories c ON p.category_id = c.id
     WHERE ${whereClause}`,
    params
    ),
    query<any[]>(
    `SELECT c.id, c.name, c.slug, COUNT(p.id) as count
     FROM products p
     JOIN categories c ON p.category_id = c.id
     JOIN brands b ON p.brand_id = b.id
     WHERE ${facetWhere}
     GROUP BY c.id, c.name, c.slug
     ORDER BY count DESC LIMIT 10`,
    facetParams
    ),
    query<any[]>(
    `SELECT b.id, b.name, b.slug, COUNT(p.id) as count
     FROM products p
     JOIN brands b ON p.brand_id = b.id
     JOIN categories c ON p.category_id = c.id
     WHERE ${facetWhere}
     GROUP BY b.id, b.name, b.slug
     ORDER BY count DESC LIMIT 10`,
    facetParams
    ),
  ]);
  const total = Number(countRes?.[0]?.total || 0);

  let didYouMean: string | null = null;
  if (tokens.length > 0 && total < 3) {
    didYouMean =
      correction.suggestions[0] || (await findDidYouMean(tokens, useTrgm));
    if (total === 0) markZeroResults(normalizeQuery(q || ''));
  }

  return {
    // Public search results: never ship cost fields to the client.
    products: Array.isArray(products) ? stripProductCosts(withTrueCategory(sep, products)) : [],
    total,
    didYouMean,
    correctedQuery: cleanQ,
    correction: options.debug ? correction : undefined,
    facets: {
      categories: Array.isArray(categoryFacets)
        ? [...categoryFacets.reduce((map: Map<number, any>, f: any) => {
            const parent = sep ? trueCategoryOf(sep, Number(f.id)) : null;
            const key = parent?.id ?? Number(f.id);
            const existing = map.get(key);
            if (existing) existing.count = Number(existing.count) + Number(f.count);
            else map.set(key, parent ? { ...f, id: parent.id, name: parent.name, slug: parent.slug, count: Number(f.count) } : f);
            return map;
          }, new Map()).values()].sort((a: any, b: any) => Number(b.count) - Number(a.count)).slice(0, 10)
        : [],
      brands: Array.isArray(brandFacets) ? brandFacets : [],
    },
  };
}

// ---------------------------------------------------------------------------
// Autocomplete suggestions (max 8, light fields, effective price)
// ---------------------------------------------------------------------------

export async function getAutocompleteSuggestions(
  queryText: string,
  opts?: { debug?: boolean }
): Promise<{
  suggestions: Suggestion[];
  didYouMean: string | null;
  correctedQuery: string;
  correction?: CorrectedQuery;
}> {
  const vocab = await getSearchVocabulary();
  const correction = correctQuery(queryText || '', vocab);
  const tokens = correction.tokens;
  if (tokens.length === 0 || normalizeQuery(queryText).length < 2) {
    return {
      suggestions: [],
      didYouMean: correction.suggestions[0] || null,
      correctedQuery: correction.correctedQuery,
      correction: opts?.debug ? correction : undefined,
    };
  }
  const useTrgm = await ensureSearchIndexes();
  const built = buildTextQuery(tokens, correction.correctedQuery, useTrgm);

  let specialJoin = '';
  let specialColumns = 'NULL AS special_price';
  try {
    await Promise.all([ensureSpecialPriceTable(), ensureOfferTables(), ensureInventorySyncColumn()]);
    specialJoin = LIVE_SPECIAL_JOIN;
    specialColumns = 'sp.special_price';
  } catch {
    /* fall back to discount price only */
  }

  const like = likePattern(tokens.join(' '));
  // Products + category + brand suggestions in one parallel round
  // (was 3 sequential queries per keystroke-debounce). Append order
  // below is unchanged: products, then categories, then brands, cap 8.
  const [products, categories, brands] = await Promise.all([
    query<any[]>(
    `SELECT p.id, p.name, p.slug, p.sku, p.category_id, p.selling_price, p.discount_price,
            ${specialColumns},
            b.name as brand_name, c.name as category_name,
            (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) as primary_image
     FROM products p
     JOIN brands b ON p.brand_id = b.id
     JOIN categories c ON p.category_id = c.id
     ${specialJoin}
     WHERE p.status = 'published' AND ${built.matchSql}
     ORDER BY (${built.scoreSql} + ${BUSINESS_SCORE_SQL}) DESC
     LIMIT 6`,
    [...built.matchParams, ...built.scoreParams]
    ),
    query<any[]>(
      `SELECT id, name, slug FROM categories WHERE is_active = 1 AND lower(name) LIKE lower(?) LIMIT 10`,
      [like]
    ),
    query<any[]>(
      `SELECT name, slug FROM brands WHERE is_active = 1 AND lower(name) LIKE lower(?) LIMIT 2`,
      [like]
    ),
  ]);

  const suggestionSepEarly = await getCategoryBrandSeparation().catch(() => null);
  const suggestions: Suggestion[] = withTrueCategory(suggestionSepEarly, Array.isArray(products) ? products : []).map((p) => {
    const selling = Number(p.selling_price || 0);
    const eff = effectivePrice(selling, p.discount_price, p.special_price);
    return {
      id: p.id,
      text: p.name,
      type: 'product' as const,
      slug: `/${p.slug}`,
      image:
        p.primary_image ||
        '/logo-icon.png',
      price: selling,
      discount_price: eff < selling ? eff : undefined,
      sku: p.sku,
      category: p.category_name,
      brand: p.brand_name,
    };
  });

  const suggestionSep = suggestionSepEarly;
  for (const c of (Array.isArray(categories) ? categories : []).filter((c: any) => !suggestionSep?.brandCategoryIds.has(Number(c.id))).slice(0, 2)) {
    if (suggestions.length >= 8) break;
    suggestions.push({ text: c.name, type: 'category', slug: `/${c.slug}` });
  }
  for (const b of Array.isArray(brands) ? brands : []) {
    if (suggestions.length >= 8) break;
    suggestions.push({ text: b.name, type: 'brand', slug: `/brand/${b.slug}` });
  }

  const didYouMean =
    suggestions.filter((s) => s.type === 'product').length < 3
      ? correction.suggestions[0] || (await findDidYouMean(tokens, useTrgm))
      : null;

  return {
    suggestions: suggestions.slice(0, 8),
    didYouMean,
    correctedQuery: correction.correctedQuery,
    correction: opts?.debug ? correction : undefined,
  };
}
