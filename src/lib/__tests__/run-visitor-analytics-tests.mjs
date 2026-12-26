/**
 * Unit tests for src/lib/visitor-analytics-shared.ts.
 * Run: node src/lib/__tests__/run-visitor-analytics-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-visitor-tests-'));
execSync(
  `npx tsc ${join(libDir, 'visitor-analytics-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const {
  isTrackablePath,
  normalizePagePath,
  isValidAnalyticsId,
  parseVisitorPeriod,
  visitorPeriodDays,
  pagePathLabel,
} = require(join(outDir, 'visitor-analytics-shared.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

check('storefront paths trackable', () => {
  assert.equal(isTrackablePath('/'), true);
  assert.equal(isTrackablePath('/motherboard'), true);
  assert.equal(isTrackablePath('/msi-b650m-project-zero'), true);
  assert.equal(isTrackablePath('/cart'), true);
});
check('admin/api paths never trackable', () => {
  assert.equal(isTrackablePath('/admin'), false);
  assert.equal(isTrackablePath('/admin/visitors'), false);
  assert.equal(isTrackablePath('/api/products'), false);
  assert.equal(isTrackablePath('/_next/static/x.js'), false);
  assert.equal(isTrackablePath('motherboard'), false);
  assert.equal(isTrackablePath('//evil.example'), false);
  assert.equal(isTrackablePath(null), false);
});

check('normalize drops query and hash', () => {
  assert.equal(normalizePagePath('/search?q=rtx+5060'), '/search');
  assert.equal(normalizePagePath('/offer#deals'), '/offer');
  assert.equal(normalizePagePath('/account?token=secret'), '/account');
});
check('normalize trailing slash and root', () => {
  assert.equal(normalizePagePath('/motherboard/'), '/motherboard');
  assert.equal(normalizePagePath('/'), '/');
});
check('normalize rejects junk', () => {
  assert.equal(normalizePagePath('/admin'), null);
  assert.equal(normalizePagePath(''), null);
  assert.equal(normalizePagePath(null), null);
  assert.equal(normalizePagePath(42), null);
  assert.equal(normalizePagePath('/has space'), null);
  assert.equal(normalizePagePath('/' + 'a'.repeat(400)), null);
});

check('analytics id validation', () => {
  assert.equal(isValidAnalyticsId('123e4567-e89b-12d3-a456-426614174000'), true);
  assert.equal(isValidAnalyticsId('vabc123def456ghi789'), true);
  assert.equal(isValidAnalyticsId('short'), false);
  assert.equal(isValidAnalyticsId('has spaces in it ok?'), false);
  assert.equal(isValidAnalyticsId('x'.repeat(100)), false);
  assert.equal(isValidAnalyticsId(null), false);
});

check('period parsing', () => {
  assert.equal(parseVisitorPeriod('today'), 'today');
  assert.equal(parseVisitorPeriod('7d'), '7d');
  assert.equal(parseVisitorPeriod('30d'), '30d');
  assert.equal(parseVisitorPeriod('junk'), '30d');
  assert.equal(parseVisitorPeriod(null), '30d');
  assert.equal(visitorPeriodDays('today'), 1);
  assert.equal(visitorPeriodDays('7d'), 7);
  assert.equal(visitorPeriodDays('30d'), 30);
});

check('page label', () => {
  assert.equal(pagePathLabel('/'), 'Home');
  assert.equal(pagePathLabel('/motherboard'), '/motherboard');
});

console.log(`\n${passed} visitor-analytics tests passed`);
