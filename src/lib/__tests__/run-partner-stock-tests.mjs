/**
 * Unit tests for src/lib/partner-stock-shared.ts (partner purchase stock:
 * remaining units, line-sold flip, reconciliation quantity).
 * Run: node src/lib/__tests__/run-partner-stock-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-partner-stock-tests-'));
execSync(
  `npx tsc ${join(libDir, 'partner-stock-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { remainingSerials, isLineFullySold, reconcileAddQty } =
  require(join(outDir, 'partner-stock-shared.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

check('partial sale keeps remaining units', () => {
  assert.deepEqual(remainingSerials(['A1', 'A2', 'A3'], ['a2']), ['A1', 'A3']);
  assert.equal(isLineFullySold(['A1', 'A2'], ['A1']), false);
});

check('last unit sold flips line fully sold (case-insensitive)', () => {
  assert.equal(isLineFullySold(['A1', 'A2'], ['a1', 'A2']), true);
  assert.equal(isLineFullySold([], []), false);
});

check('reconcile adds unsold units for old purchase (stock 0 -> qty)', () => {
  assert.equal(reconcileAddQty(5, 0, 0), 5);
  assert.equal(reconcileAddQty(1, 0, 0), 1);
});

check('reconcile is idempotent once counted', () => {
  assert.equal(reconcileAddQty(5, 0, 5), 0);
  assert.equal(reconcileAddQty(5, 2, 3), 0);
});

check('reconcile excludes already-sold units', () => {
  assert.equal(reconcileAddQty(5, 2, 0), 3);
  assert.equal(reconcileAddQty(5, 5, 0), 0);
  assert.equal(reconcileAddQty(5, 9, 0), 0);
});

check('reconcile synced product adds unsold uncounted units', () => {
  assert.equal(reconcileAddQty(5, 1, 0, true), 4);
  assert.equal(reconcileAddQty(5, 1, 4, true), 0);
});

check('reconcile not-synced product untouched (custom stock number)', () => {
  assert.equal(reconcileAddQty(5, 0, 0, false), 0);
  assert.equal(reconcileAddQty(1, 0, 0, false), 0);
});

console.log(`\n${passed} partner-stock tests passed`);
