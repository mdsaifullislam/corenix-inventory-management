/**
 * Backwards-compatible shim: search now lives in src/lib/search/
 * (normalize / synonyms / rank / engine). Existing imports keep working.
 */
export * from './search/index';
