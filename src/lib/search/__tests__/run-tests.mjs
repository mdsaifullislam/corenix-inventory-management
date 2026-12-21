/**
 * Unit tests for the pure search logic (normalize / synonyms / rank).
 * No test runner, no new dependencies: this script compiles the pure
 * TypeScript modules with the project's own tsc into a temp dir, then
 * runs node:assert checks.
 *
 * Run:  node src/lib/search/__tests__/run-tests.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const searchDir = join(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-search-tests-'));

execSync(
  `npx tsc ${join(searchDir, 'normalize.ts')} ${join(searchDir, 'synonyms.ts')} ${join(searchDir, 'rank.ts')} ` +
    `--outDir ${outDir} --module nodenext --target es2022 --moduleResolution nodenext --skipLibCheck`,
  { stdio: 'inherit', cwd: join(searchDir, '..', '..', '..') }
);

const normalize = await import(pathToFileURL(join(outDir, 'normalize.js')).href);
const synonyms = await import(pathToFileURL(join(outDir, 'synonyms.js')).href);
const rank = await import(pathToFileURL(join(outDir, 'rank.js')).href);

const { normalizeQuery, tokenizeQuery, stemWord, allowedTypos, fuzzyThreshold, isTypoMatch, editDistance } = normalize;
const { synonymsFor, expandTokens } = synonyms;
const { computeScore } = rank;

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

// --- Normalization ---------------------------------------------------------
check('lowercase/trim/collapse spaces', () => {
  assert.equal(normalizeQuery('  Gaming   LAPTOP  '), 'gaming laptop');
});
check('accents stripped', () => {
  assert.equal(normalizeQuery('Café'), 'cafe');
});
check('plural stemming', () => {
  assert.equal(stemWord('laptops'), 'laptop');
  assert.equal(stemWord('batteries'), 'battery');
  assert.equal(stemWord('watches'), 'watch');
  assert.equal(stemWord('glass'), 'glass');
  assert.equal(stemWord('ddr5'), 'ddr5');
});
check('tokenize dedupes and stems', () => {
  assert.deepEqual(tokenizeQuery('Laptops laptop GAMING'), ['laptop', 'gaming']);
});
check('model tokens preserved', () => {
  assert.deepEqual(tokenizeQuery('RTX 5060 i7'), ['rtx', '5060', 'i7']);
});
check('Bangla script mapped', () => {
  assert.deepEqual(tokenizeQuery('ল্যাপটপ'), ['laptop']);
  assert.deepEqual(tokenizeQuery('গেমিং মাউস'), ['gaming', 'mouse']);
});
check('transliterated Bangla mapped', () => {
  assert.deepEqual(tokenizeQuery('lyaptop'), ['laptop']);
  assert.deepEqual(tokenizeQuery('maus'), ['mouse']);
});

// --- Typo budget -----------------------------------------------------------
check('typo budget by length', () => {
  assert.equal(allowedTypos('ram'), 0);
  assert.equal(allowedTypos('laptop'), 1);
  assert.equal(allowedTypos('keyboard'), 2);
  assert.equal(fuzzyThreshold('ram'), null);
  assert.ok(fuzzyThreshold('laptop') > fuzzyThreshold('keyboard'));
});
check('missing letter typo', () => {
  assert.equal(isTypoMatch('laptop', 'laptp'), true);
  assert.equal(isTypoMatch('iphone', 'iphne'), true);
});
check('extra letter typo', () => {
  assert.equal(isTypoMatch('laptop', 'laptoop'), true);
  assert.equal(isTypoMatch('sneakers', 'sneekers'), true);
});
check('swapped letters typo', () => {
  // A swap is 2 edits; allowed for 8+ letter words.
  assert.equal(editDistance('keyboard', 'keybaord'), 2);
  assert.equal(isTypoMatch('keyboard', 'keybaord'), true);
});
check('wrong letter typo', () => {
  assert.equal(isTypoMatch('laptop', 'laptip'), true);
});
check('first character anchored', () => {
  assert.equal(isTypoMatch('laptop', 'xaptop'), false);
});
check('short words get no typos', () => {
  assert.equal(isTypoMatch('ram', 'rom'), false);
  assert.equal(isTypoMatch('tv', 'tx'), false);
});
check('too many typos rejected', () => {
  assert.equal(isTypoMatch('laptop', 'lapxyz'), false);
});

// --- Synonyms --------------------------------------------------------------
check('synonyms expand both ways', () => {
  assert.ok(synonymsFor('gpu').includes('graphics card'));
  assert.ok(synonymsFor('graphics card').includes('gpu'));
  assert.ok(synonymsFor('tv').includes('television'));
  assert.ok(synonymsFor('television').includes('tv'));
});
check('expandTokens keeps token first', () => {
  const [variants] = expandTokens(['mobo']);
  assert.equal(variants[0], 'mobo');
  assert.ok(variants.includes('motherboard'));
});
check('multi-word query expansion', () => {
  const expanded = expandTokens(tokenizeQuery('gaming notebook'));
  assert.equal(expanded.length, 2);
  assert.ok(expanded[1].includes('laptop'));
});

// --- Ranking ---------------------------------------------------------------
const base = {
  nameSimilarity: 0, brandSimilarity: 0, categorySimilarity: 0,
  skuModelMatch: false, specMatch: false, namePhraseMatch: false,
  fullTextRank: 0, matchedTokens: 0, totalTokens: 1,
  inStock: false, featured: false, hot: false, isNew: false,
  viewsCount: 0, salesCount: 0, ratingAvg: 5, ratingCount: 0,
};
check('name beats category beats spec', () => {
  const name = computeScore({ ...base, nameSimilarity: 1, matchedTokens: 1 });
  const cat = computeScore({ ...base, categorySimilarity: 1, matchedTokens: 1 });
  const spec = computeScore({ ...base, specMatch: true, matchedTokens: 1 });
  assert.ok(name > cat && cat > spec);
});
check('all tokens matched beats partial', () => {
  const all = computeScore({ ...base, nameSimilarity: 0.8, matchedTokens: 2, totalTokens: 2 });
  const partial = computeScore({ ...base, nameSimilarity: 0.8, matchedTokens: 1, totalTokens: 2 });
  assert.ok(all > partial);
});
check('in stock beats out of stock, all else equal', () => {
  const inStock = computeScore({ ...base, nameSimilarity: 0.8, matchedTokens: 1, inStock: true });
  const out = computeScore({ ...base, nameSimilarity: 0.8, matchedTokens: 1 });
  assert.ok(inStock > out);
});
check('rating has zero weight until real reviews exist', () => {
  const rated = computeScore({ ...base, nameSimilarity: 0.8, matchedTokens: 1, ratingAvg: 5, ratingCount: 100 });
  const unrated = computeScore({ ...base, nameSimilarity: 0.8, matchedTokens: 1, ratingAvg: 1, ratingCount: 100 });
  assert.equal(rated, unrated);
});
check('popularity is capped', () => {
  const huge = computeScore({ ...base, viewsCount: 10_000_000, salesCount: 10_000 });
  const big = computeScore({ ...base, viewsCount: 100_000, salesCount: 1_000 });
  assert.ok(huge - big < 1);
});

console.log(`\nAll ${passed} search tests passed.`);
