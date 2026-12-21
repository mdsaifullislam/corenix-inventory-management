export {
  searchProducts,
  getAutocompleteSuggestions,
  ensureSearchIndexes,
  getSearchVocabulary,
  type SearchOptions,
  type SearchResult,
  type Suggestion,
} from './engine';
export { normalizeQuery, tokenizeQuery, allowedTypos, fuzzyThreshold } from './normalize';
export { SYNONYM_GROUPS, synonymsFor, expandTokens } from './synonyms';
export { FIELD_WEIGHTS, BUSINESS_BOOSTS, MATCH_BONUSES, computeScore } from './rank';
export {
  correctQuery,
  preclean,
  correctionBudget,
  weightedEditDistance,
  FALLBACK_VOCABULARY,
  type CorrectedQuery,
  type TokenCorrection,
  type Vocabulary,
} from './correct';
export { doubleMetaphone, phoneticKey, consonantSkeleton } from './phonetic';
export { AMBIGUOUS_ALIASES, PHRASE_ALIASES } from './synonyms';
