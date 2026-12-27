/**
 * Unit tests for feature toggles: parseFeatureToggles defaults
 * (src/lib/format.ts) + featureForPath routing map
 * (src/lib/feature-routes.ts).
 * Run: node src/lib/__tests__/run-feature-toggle-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-feature-toggle-tests-'));
execSync(
  `npx tsc ${join(libDir, 'feature-routes.ts')} ${join(libDir, 'format.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { featureForPath, FEATURE_LABELS } = require(join(outDir, 'feature-routes.js'));
const { parseFeatureToggles, FEATURE_KEYS } = require(join(outDir, 'format.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

// Defaults: everything ON unless explicitly false.
check('empty/missing/invalid toggles = all on', () => {
  for (const raw of [undefined, null, '', '{}', 'not json', '{"pos":"no"}']) {
    const t = parseFeatureToggles(raw);
    for (const k of FEATURE_KEYS) assert.strictEqual(t[k], true, `${raw} ${k}`);
  }
});
check('explicit false disables only that feature', () => {
  const t = parseFeatureToggles('{"pos":false,"emi":false}');
  assert.strictEqual(t.pos, false);
  assert.strictEqual(t.emi, false);
  assert.strictEqual(t.pc_builder, true);
});
check('every feature key has a label', () => {
  for (const k of FEATURE_KEYS) assert.ok(FEATURE_LABELS[k], k);
});

// Routing map: pages + APIs per module.
const cases = [
  ['/pc-builder', 'pc_builder'], ['/admin/pc-builder', 'pc_builder'],
  ['/api/pc-builder', 'pc_builder'], ['/api/quote/pdf', 'pc_builder'],
  ['/compare', 'compare'], ['/api/products/compare', 'compare'],
  ['/wishlist', 'wishlist'], ['/api/products/wishlist', 'wishlist'],
  ['/admin/reviews', 'reviews'], ['/api/products/42/reviews', 'reviews'],
  ['/rma', 'rma'], ['/admin/rma', 'rma'], ['/api/admin/rma/7', 'rma'],
  ['/api/pdf/rma-receipt', 'rma'],
  ['/complaint', 'complaint'], ['/admin/complaints', 'complaint'],
  ['/api/complaints', 'complaint'],
  ['/emi-calculator', 'emi'], ['/admin/emi-calculator', 'emi'],
  ['/api/emi-config', 'emi'], ['/api/admin/emi-config', 'emi'],
  ['/admin/newsletter', 'newsletter'], ['/api/newsletter', 'newsletter'],
  ['/admin/visitors', 'visitor_analytics'],
  ['/admin/product-views', 'visitor_analytics'],
  ['/api/analytics/pageview', 'visitor_analytics'],
  ['/api/products/42/view', 'visitor_analytics'],
  ['/admin/purchases/other-house', 'partner_purchasing'],
  ['/api/admin/purchases/other-house/sales', 'partner_purchasing'],
  ['/api/admin/partner-houses', 'partner_purchasing'],
  ['/admin/reports/other-house', 'partner_purchasing'],
  ['/admin/reports/party-ledger', 'partner_purchasing'],
  ['/admin/approvals/purchase', 'approvals'],
  ['/api/admin/approvals', 'approvals'],
  ['/offer', 'offers'], ['/offer/dealcember', 'offers'],
  ['/admin/offers', 'offers'], ['/api/admin/offer-sections', 'offers'],
  ['/admin/pos', 'pos'], ['/api/admin/pos/sale', 'pos'],
];
check('module paths map to their feature', () => {
  for (const [path, feat] of cases) assert.strictEqual(featureForPath(path), feat, path);
});

// Never gated: re-enable path + unrelated routes.
check('settings and unrelated paths are never gated', () => {
  for (const path of [
    '/admin/settings', '/api/admin/site-settings', '/api/site-settings',
    '/', '/products', '/admin', '/admin/products', '/admin/purchases',
    '/api/admin/purchases', '/api/admin/reports', '/admin/orders',
    '/api/orders', '/checkout', '/cart', '/admin/edit/sales',
    // Admin full-edit API lives under approvals/ but is not approvals.
    '/api/admin/approvals/edit',
    // Segment-prefix: lookalike paths must not match.
    '/offerings', '/rma-center', '/api/rma2', '/comparison',
  ]) assert.strictEqual(featureForPath(path), null, path);
});

console.log(`\n${passed} feature-toggle tests passed`);
