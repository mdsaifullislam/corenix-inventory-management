/**
 * Unit tests for src/lib/serial-sort-shared.ts
 * Run: node src/lib/__tests__/run-serial-sort-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-serial-sort-tests-'));
execSync(
  `npx tsc ${join(libDir, 'serial-sort-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { sortSerials, serialStatusRank } = require(join(outDir, 'serial-sort-shared.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

check('available first, sold last, serial asc within group', () => {
  const input = [
    { serial_number: 'SN-002', status: 'sold' },
    { serial_number: 'SN-007', status: 'available' },
    { serial_number: 'SN-003', status: 'sold' },
    { serial_number: 'SN-006', status: 'available' },
    { serial_number: 'SN-001', status: 'rma' },
    { serial_number: 'SN-004', status: 'reserved' },
    { serial_number: 'SN-005', status: 'in_transit' },
  ];
  assert.deepEqual(
    sortSerials(input).map((s) => s.serial_number),
    ['SN-006', 'SN-007', 'SN-004', 'SN-005', 'SN-001', 'SN-002', 'SN-003']
  );
});

check('history chip shape (serial field) and case-insensitive status', () => {
  const input = [
    { serial: 'B-2', status: 'SOLD' },
    { serial: 'B-1', status: 'Available' },
  ];
  assert.deepEqual(sortSerials(input).map((s) => s.serial), ['B-1', 'B-2']);
});

check('unknown status before sold, input not mutated', () => {
  const input = [
    { serial_number: 'X-1', status: 'sold' },
    { serial_number: 'X-2', status: 'damaged' },
  ];
  const out = sortSerials(input);
  assert.deepEqual(out.map((s) => s.serial_number), ['X-2', 'X-1']);
  assert.equal(input[0].serial_number, 'X-1');
  assert.ok(serialStatusRank('available') < serialStatusRank('sold'));
});

console.log(`\n${passed}/3 serial-sort tests passed`);
