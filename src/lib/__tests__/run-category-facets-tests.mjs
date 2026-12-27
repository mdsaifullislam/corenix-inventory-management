/**
 * Unit tests for src/lib/category-facets-shared.ts (DB-driven dynamic
 * category facets: quality gates, numeric/unit options, variant merging,
 * category_attributes config).
 * Run: node src/lib/__tests__/run-category-facets-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-category-facets-tests-'));
execSync(
  `npx tsc ${join(libDir, 'category-facets-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { buildCategoryFacets } = require(join(outDir, 'category-facets-shared.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}
const row = (code, name, value, n, extra = {}) => ({ code, name, value, n, isFilterable: 1, orderIndex: 0, ...extra });

check('capacity TB/GB scale onto one axis, no first-digit collision', () => {
  const groups = buildCategoryFacets([
    row('capacity', 'Capacity', '1TB', 5),
    row('capacity', 'Capacity', '960GB', 3),
    row('capacity', 'Capacity', '8 TB', 2),
    row('capacity', 'Capacity', '8GB', 4),
  ], 14);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].options.map((o) => o.label), ['8GB', '960GB', '1TB', '8TB']);
  assert.deepEqual(groups[0].options.map((o) => o.count), [4, 3, 5, 2]);
});

check('case/spacing variants merge, raw values kept for SQL', () => {
  const groups = buildCategoryFacets([
    row('panel-type', 'Panel Type', 'IPS', 10),
    row('panel-type', 'Panel Type', 'ips', 2),
    row('panel-type', 'Panel Type', 'VA', 5),
  ], 17);
  assert.equal(groups[0].options.length, 2);
  const ips = groups[0].options.find((o) => o.label === 'IPS');
  assert.equal(ips.count, 12);
  assert.deepEqual(ips.rawValues.sort(), ['IPS', 'ips']);
});

check('long free-text and low-coverage attributes are excluded', () => {
  const groups = buildCategoryFacets([
    row('others', 'Others', 'A very long feature description that goes on and on and on here', 10),
    row('others', 'Others', 'Another long description with lots of words inside it too', 9),
    row('rare', 'Rare', 'Yes', 1),
    row('rare', 'Rare', 'No', 1),
    row('socket', 'Socket', 'AM5', 10),
    row('socket', 'Socket', 'AM4', 9),
  ], 20);
  assert.deepEqual(groups.map((g) => g.key), ['socket']);
});

check('is_filterable=0 attributes never become facets', () => {
  const groups = buildCategoryFacets([
    row('weight', 'Weight', '1kg', 10, { isFilterable: 0 }),
    row('weight', 'Weight', '2kg', 10, { isFilterable: 0 }),
  ], 20);
  assert.equal(groups.length, 0);
});

check('category_attributes config wins over is_filterable', () => {
  const groups = buildCategoryFacets([
    row('socket', 'Socket', 'AM5', 10, { catVisible: 1, catOrder: 10 }),
    row('socket', 'Socket', 'AM4', 10, { catVisible: 1, catOrder: 10 }),
    row('color', 'Color', 'Black', 10, { catVisible: null }),
    row('color', 'Color', 'White', 10, { catVisible: null }),
  ], 20);
  assert.deepEqual(groups.map((g) => g.key), ['socket']);
});

check('DB order_index decides group order', () => {
  const groups = buildCategoryFacets([
    row('color', 'Color', 'Black', 10, { orderIndex: 900 }),
    row('color', 'Color', 'White', 10, { orderIndex: 900 }),
    row('socket', 'Socket', 'AM5', 10, { orderIndex: 10 }),
    row('socket', 'Socket', 'AM4', 10, { orderIndex: 10 }),
  ], 20);
  assert.deepEqual(groups.map((g) => g.key), ['socket', 'color']);
});

check('duplicate option signatures keep only the first group', () => {
  const groups = buildCategoryFacets([
    row('memory_type', 'Memory Type', 'DDR4', 10, { orderIndex: 40 }),
    row('memory_type', 'Memory Type', 'DDR5', 10, { orderIndex: 40 }),
    row('type', 'Type', 'DDR4', 10, { orderIndex: 130 }),
    row('type', 'Type', 'DDR5', 10, { orderIndex: 130 }),
  ], 20);
  assert.deepEqual(groups.map((g) => g.key), ['memory_type']);
});

check('rpm commas and refresh-rate text parse numerically', () => {
  const groups = buildCategoryFacets([
    row('rpm-class', 'RPM', '7,200 rpm', 10),
    row('rpm-class', 'RPM', '5400 RPM', 5),
    row('refresh-rate', 'Refresh Rate', '100Hz (max)', 8),
    row('refresh-rate', 'Refresh Rate', '144 Hz', 7),
  ], 20);
  const rpm = groups.find((g) => g.key === 'rpm-class');
  assert.deepEqual(rpm.options.map((o) => o.label), ['5400RPM', '7200RPM']);
  const refresh = groups.find((g) => g.key === 'refresh-rate');
  assert.deepEqual(refresh.options.map((o) => o.label), ['100Hz', '144Hz']);
});

check('punctuation variants slugifying to one key merge into one option (usb-3-0)', () => {
  const groups = buildCategoryFacets([
    row('interface', 'Interface', 'USB 3.0', 6),
    row('interface', 'Interface', 'USB-3.0', 4),
    row('interface', 'Interface', 'USB 3 0', 2),
    row('interface', 'Interface', 'USB 2.0', 5),
    row('interface', 'Interface', 'Type-C', 3),
    row('interface', 'Interface', 'Type C', 3),
  ], 23);
  assert.equal(groups.length, 1);
  const keys = groups[0].options.map((o) => o.key);
  assert.equal(new Set(keys).size, keys.length, 'option keys must be unique');
  const usb3 = groups[0].options.find((o) => o.key === 'usb-3-0');
  assert.equal(usb3.count, 12);
  assert.equal(usb3.label, 'USB 3.0');
  assert.deepEqual(usb3.rawValues.sort(), ['USB 3 0', 'USB 3.0', 'USB-3.0']);
  const typeC = groups[0].options.find((o) => o.key === 'type-c');
  assert.equal(typeC.count, 6);
  assert.deepEqual(typeC.rawValues.sort(), ['Type C', 'Type-C']);
});

console.log(`\n${passed} passed`);
