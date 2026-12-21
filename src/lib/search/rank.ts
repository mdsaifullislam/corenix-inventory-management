/**
 * The ONE ranking formula for product search. The SQL engine builds its
 * ORDER BY from these weights, and computeScore() mirrors the same math in
 * TypeScript for tests. Tune search quality here, nowhere else.
 */

export const FIELD_WEIGHTS = {
  /** Exact phrase in the product name. */
  namePhrase: 100,
  /** Per-token match quality in the name (similarity 0..1 scaled). */
  name: 60,
  brand: 35,
  category: 25,
  /** SKU / model / MPN exact-ish matches (people paste model numbers). */
  skuModel: 45,
  /** Specification values (e.g. "16gb", "ddr5"). */
  spec: 12,
  /** Full-text (tsvector) rank over name+model+sku. */
  fullText: 20,
} as const;

export const BUSINESS_BOOSTS = {
  /** Product has stock available. */
  inStock: 8,
  /** Admin-flagged featured product. */
  featured: 4,
  hot: 2,
  isNew: 1,
  /** log-scaled views+sales popularity, capped. */
  popularityPerLog: 1.5,
  popularityCap: 6,
  /**
   * Rating weight is wired but 0: the catalogue has no real reviews yet
   * (rating_count is 0), so rating must not influence ranking. Raise this
   * once genuine reviews exist.
   */
  rating: 0,
} as const;

/** Bonus per matched query token, plus a big bonus when ALL tokens match. */
export const MATCH_BONUSES = {
  perToken: 15,
  allTokens: 40,
} as const;

export interface ScoreSignals {
  /** 0..1 best per-token name similarity, averaged over tokens. */
  nameSimilarity: number;
  brandSimilarity: number;
  categorySimilarity: number;
  skuModelMatch: boolean;
  specMatch: boolean;
  namePhraseMatch: boolean;
  fullTextRank: number;
  matchedTokens: number;
  totalTokens: number;
  inStock: boolean;
  featured: boolean;
  hot: boolean;
  isNew: boolean;
  viewsCount: number;
  salesCount: number;
  ratingAvg: number;
  ratingCount: number;
}

/** Mirror of the SQL ranking expression, for tests and tuning. */
export function computeScore(s: ScoreSignals): number {
  let score = 0;
  if (s.namePhraseMatch) score += FIELD_WEIGHTS.namePhrase;
  score += s.nameSimilarity * FIELD_WEIGHTS.name;
  score += s.brandSimilarity * FIELD_WEIGHTS.brand;
  score += s.categorySimilarity * FIELD_WEIGHTS.category;
  if (s.skuModelMatch) score += FIELD_WEIGHTS.skuModel;
  if (s.specMatch) score += FIELD_WEIGHTS.spec;
  score += Math.min(s.fullTextRank, 1) * FIELD_WEIGHTS.fullText;
  score += s.matchedTokens * MATCH_BONUSES.perToken;
  if (s.totalTokens > 0 && s.matchedTokens === s.totalTokens) {
    score += MATCH_BONUSES.allTokens;
  }
  if (s.inStock) score += BUSINESS_BOOSTS.inStock;
  if (s.featured) score += BUSINESS_BOOSTS.featured;
  if (s.hot) score += BUSINESS_BOOSTS.hot;
  if (s.isNew) score += BUSINESS_BOOSTS.isNew;
  const popularity = Math.log1p(Math.max(0, s.viewsCount) + Math.max(0, s.salesCount) * 10);
  score += Math.min(popularity * BUSINESS_BOOSTS.popularityPerLog, BUSINESS_BOOSTS.popularityCap);
  if (s.ratingCount > 0) score += (s.ratingAvg / 5) * BUSINESS_BOOSTS.rating;
  return score;
}
