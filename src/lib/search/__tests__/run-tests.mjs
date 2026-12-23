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
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const searchDir = join(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-search-tests-'));

// CommonJS output so aliases.json can be require()d by synonyms.ts.
execSync(
  `npx tsc ${join(searchDir, 'normalize.ts')} ${join(searchDir, 'synonyms.ts')} ${join(searchDir, 'rank.ts')} ` +
    `${join(searchDir, 'phonetic.ts')} ${join(searchDir, 'keyboard.ts')} ${join(searchDir, 'correct.ts')} ` +
    `--outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --resolveJsonModule --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(searchDir, '..', '..', '..') }
);

const require = createRequire(import.meta.url);
const normalize = require(join(outDir, 'normalize.js'));
const synonyms = require(join(outDir, 'synonyms.js'));
const rank = require(join(outDir, 'rank.js'));
const correct = require(join(outDir, 'correct.js'));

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

// --- Typo fixtures (tests/search-typos.json) -------------------------------
// Every example from the 12 mistake categories, plus must-not-correct.
// Comparison is token-multiset based (word order does not matter) after
// canonicalizing both sides through alias groups, stemming and unit
// equivalence (1tb = 1000gb), mirroring how the SQL engine expands them.
const { correctQuery, preclean, parsePriceIntent } = correct;

// --- Price intent: model numbers are not prices ----------------------------
check('pro max storage is not a price ceiling', () => {
  const r = correctQuery('iphone 16 pro max 256');
  assert.equal(r.maxPrice, undefined);
  assert.equal(r.minPrice, undefined);
  assert.ok(r.correctedQuery.includes('max'));
  assert.ok(r.correctedQuery.includes('256'));
});
check('pro max 1024 and bare model numbers stay', () => {
  assert.equal(parsePriceIntent('iphone 16 pro max 1024').maxPrice, undefined);
  assert.equal(parsePriceIntent('rtx 4070').maxPrice, undefined);
  assert.equal(parsePriceIntent('i7-12700').maxPrice, undefined);
  assert.equal(parsePriceIntent('ssd 512gb').maxPrice, undefined);
});
check('explicit cues parse as price', () => {
  assert.equal(parsePriceIntent('laptop under 80000').maxPrice, 80000);
  assert.equal(parsePriceIntent('mouse below 500').maxPrice, 500);
  assert.equal(parsePriceIntent('laptop below 50k').maxPrice, 50000);
  assert.equal(parsePriceIntent('gpu over 60000').minPrice, 60000);
  assert.equal(parsePriceIntent('laptop max 80000').maxPrice, 80000);
  assert.equal(parsePriceIntent('laptop budget 1.5 lakh').maxPrice, 150000);
  assert.equal(parsePriceIntent('laptop under 80,000 taka').maxPrice, 80000);
});
check('currency-marked amount is a budget', () => {
  assert.equal(parsePriceIntent('laptop 80000tk').maxPrice, 80000);
  assert.equal(parsePriceIntent('laptop ৳80000').maxPrice, 80000);
  assert.equal(parsePriceIntent('mouse 500 taka').maxPrice, 500);
});
check('ranges parse both ends', () => {
  const r = parsePriceIntent('laptop 50000-80000');
  assert.equal(r.minPrice, 50000);
  assert.equal(r.maxPrice, 80000);
  const r2 = parsePriceIntent('laptop between 50k and 80k');
  assert.equal(r2.minPrice, 50000);
  assert.equal(r2.maxPrice, 80000);
  assert.equal(parsePriceIntent('iphone 16-256').maxPrice, undefined);
});
check('price phrase removed, product terms kept', () => {
  const r = correctQuery('gaming laptop under 80000');
  assert.equal(r.maxPrice, 80000);
  assert.ok(!r.correctedQuery.includes('80000'));
  assert.ok(r.correctedQuery.includes('laptop'));
});
const { SYNONYM_GROUPS } = synonyms;
const canonicalOf = new Map();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) canonicalOf.set(term, group[0]);
}
function canonicalTokens(text) {
  const toks = preclean(text).split(' ').filter(Boolean).map((t) => {
    const tb = t.match(/^(\d+(?:\.\d+)?)tb$/);
    if (tb) return `${Number(tb[1]) * 1000}gb`;
    return stemWord(t);
  });
  // Phrase canonicalization: "graphics card" -> gpu, "mouse pad" -> mousepad.
  const joined = toks.join(' ');
  for (const [term, canon] of canonicalOf) {
    if (term.includes(' ') && joined === term) return [canon];
  }
  return toks.map((t) => canonicalOf.get(t) || t).sort();
}
const fixturesPath = join(searchDir, '..', '..', '..', 'tests', 'search-typos.json');
const { fixtures, mustNotCorrect } = JSON.parse(readFileSync(fixturesPath, 'utf8'));
const perCategory = new Map();
const failures = [];
for (const fx of fixtures) {
  const result = correctQuery(fx.input);
  let ok = JSON.stringify(canonicalTokens(result.correctedQuery)) ===
           JSON.stringify(canonicalTokens(fx.expected));
  if (fx.maxPrice !== undefined) ok = ok && result.maxPrice === fx.maxPrice;
  if (fx.sortHint !== undefined) ok = ok && result.sortHint === fx.sortHint;
  if (fx.suggestion !== undefined) ok = ok && result.suggestions.includes(fx.suggestion);
  const cat = perCategory.get(fx.category) || { pass: 0, total: 0 };
  cat.total++;
  if (ok) cat.pass++;
  else failures.push(`${fx.category}: "${fx.input}" -> "${result.correctedQuery}" (expected "${fx.expected}")`);
  perCategory.set(fx.category, cat);
}
let mustPass = 0;
for (const word of mustNotCorrect) {
  const result = correctQuery(word);
  if (result.correctedQuery === preclean(word)) mustPass++;
  else failures.push(`must-not-correct: "${word}" -> "${result.correctedQuery}"`);
}
console.log('\nTypo fixture pass rate by category:');
let fxPass = 0, fxTotal = 0;
for (const [cat, { pass, total }] of [...perCategory.entries()].sort()) {
  console.log(`  ${cat}: ${pass}/${total}`);
  fxPass += pass; fxTotal += total;
}
console.log(`  must-not-correct: ${mustPass}/${mustNotCorrect.length}`);
console.log(`  TOTAL fixtures: ${fxPass}/${fxTotal}`);
if (failures.length) {
  console.error('\nFAILURES:');
  for (const f of failures) console.error('  ' + f);
  process.exit(1);
}

console.log(`\nAll ${passed} search tests passed.`);
