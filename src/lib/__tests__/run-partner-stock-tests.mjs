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

check('reconcile adds unsold uncounted units regardless of sync toggle', () => {
  // Sync only controls website display; internal stock always updates,
  // so reconcileAddQty takes no sync flag at all.
  assert.equal(reconcileAddQty(5, 1, 0), 4);
  assert.equal(reconcileAddQty(5, 1, 4), 0);
  assert.equal(reconcileAddQty(1, 0, 0), 1);
});

check('legacy unlinked line: register remaining, then POS deduct nets to on-hand', () => {
  // 7800X3D case: qty 1, never counted -> register 1, deduct 1, net 0.
  assert.equal(reconcileAddQty(1, 0, 0), 1);
  // Qty 5, 2 already sold, never counted -> register 3, deduct 1, net 2 on hand.
  const add = reconcileAddQty(5, 2, 0);
  assert.equal(add, 3);
  assert.equal(add - 1, 2);
  // Second sale of same line: marker now 3, sold 3 -> register 0 more.
  assert.equal(reconcileAddQty(5, 3, 3), 0);
});

console.log(`\n${passed} partner-stock tests passed`);
