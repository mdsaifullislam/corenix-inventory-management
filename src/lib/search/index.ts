export {
  searchProducts,
  getAutocompleteSuggestions,
  ensureSearchIndexes,
  type SearchOptions,
  type SearchResult,
  type Suggestion,
} from './engine';
export { normalizeQuery, tokenizeQuery, allowedTypos, fuzzyThreshold } from './normalize';
export { SYNONYM_GROUPS, synonymsFor, expandTokens } from './synonyms';
export { FIELD_WEIGHTS, BUSINESS_BOOSTS, MATCH_BONUSES, computeScore } from './rank';
