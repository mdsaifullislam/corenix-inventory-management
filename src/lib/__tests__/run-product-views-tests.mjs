/**
 * Unit tests for src/lib/product-views-shared.ts (dedupe + bot rules).
 * Run: node src/lib/__tests__/run-product-views-tests.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const libDir = join(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-view-tests-'));
execSync(
  `npx tsc ${join(libDir, 'product-views-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { VIEW_DEDUPE_MINUTES, isBotUserAgent, shouldCountView, parseProductId,
  parseProductViewPeriod, productViewSortAlias, clampViewPage, clampViewLimit } =
  require(join(outDir, 'product-views-shared.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

const now = 1_700_000_000_000;
check('first view counts', () => assert.equal(shouldCountView(null, now), true));
check('refresh inside window does not count', () =>
  assert.equal(shouldCountView(now - 5 * 60_000, now), false));
check('view after dedupe window counts again', () =>
  assert.equal(shouldCountView(now - VIEW_DEDUPE_MINUTES * 60_000, now), true));
check('garbage timestamp counts', () => assert.equal(shouldCountView(NaN, now), true));

check('real browser UA is not bot', () =>
  assert.equal(isBotUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36'), false));
check('googlebot is bot', () =>
  assert.equal(isBotUserAgent('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), true));
check('missing UA is bot', () => assert.equal(isBotUserAgent(null), true));
check('curl is bot', () => assert.equal(isBotUserAgent('curl/8.0'), true));

check('parseProductId valid', () => assert.equal(parseProductId('42'), 42));
check('parseProductId rejects junk', () => {
  assert.equal(parseProductId('abc'), null);
  assert.equal(parseProductId('0'), null);
  assert.equal(parseProductId('-3'), null);
  assert.equal(parseProductId(null), null);
});


check('period defaults to 7d', () => {
  assert.equal(parseProductViewPeriod(null), '7d');
  assert.equal(parseProductViewPeriod('junk'), '7d');
  assert.equal(parseProductViewPeriod('today'), 'today');
  assert.equal(parseProductViewPeriod('all'), 'all');
});
check('sort alias whitelist', () => {
  assert.equal(productViewSortAlias('today'), 'views_today');
  assert.equal(productViewSortAlias('7d'), 'views_7d');
  assert.equal(productViewSortAlias('30d'), 'views_30d');
  assert.equal(productViewSortAlias('all'), 'views_total');
});
check('page/limit clamps', () => {
  assert.equal(clampViewPage('3'), 3);
  assert.equal(clampViewPage('0'), 1);
  assert.equal(clampViewPage('x'), 1);
  assert.equal(clampViewLimit('50'), 50);
  assert.equal(clampViewLimit('9999'), 100);
  assert.equal(clampViewLimit(null), 25);
});

console.log(`\n${passed}/${passed} product-view tests pass`);
