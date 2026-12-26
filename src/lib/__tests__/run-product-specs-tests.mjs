/**
 * Unit tests for src/lib/product-specs-shared.ts (template/custom spec
 * mapping: real labels, canonical keys, no duplicate custom rows).
 * Run: node src/lib/__tests__/run-product-specs-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-product-specs-tests-'));
execSync(
  `npx tsc ${join(libDir, 'product-specs-shared.ts')} ${join(libDir, 'official-spec-templates.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { buildSpecPayload, splitSavedSpecs, normalizeSpecPayload } = require(
  join(outDir, 'product-specs-shared.js')
);
const { PROCESSOR_SPEC_TEMPLATE, MOTHERBOARD_SPEC_TEMPLATE } = require(
  join(outDir, 'official-spec-templates.js')
);
const processorFields = PROCESSOR_SPEC_TEMPLATE.sections.flatMap((s) => s.fields);

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

check('template payload keeps field key + real label (screenshot fields)', () => {
  const payload = buildSpecPayload({
    templateFields: processorFields,
    specs: {
      cpu_socket: 'AMD Socket AM5',
      architecture: 'Zen 4 (Raphael)',
      lithography: 'TSMC 5nm FinFET (CPU cores), 6nm FinFET (I/O die)',
      launch_date: 'AMD Ryzen 7000 Series',
    },
    customSpecs: [],
  });
  assert.deepEqual(payload, [
    { key: 'cpu_socket', custom_label: 'CPU Socket', attribute_value: 'AMD Socket AM5' },
    { key: 'architecture', custom_label: 'Architecture & Core Family', attribute_value: 'Zen 4 (Raphael)' },
    { key: 'lithography', custom_label: 'Manufacturing Process (Lithography)', attribute_value: 'TSMC 5nm FinFET (CPU cores), 6nm FinFET (I/O die)' },
    { key: 'launch_date', custom_label: 'Platform & Launch Generation', attribute_value: 'AMD Ryzen 7000 Series' },
  ]);
});

check('custom row naming a filled template field is dropped, not duplicated', () => {
  const payload = buildSpecPayload({
    templateFields: processorFields,
    specs: { cpu_socket: 'AM5' },
    customSpecs: [
      { id: 'a', label: 'CPU Socket', value: 'AM5' },
      { id: 'b', label: 'cpu_socket', value: 'AM5' },
      { id: 'c', label: 'RGB Sync', value: 'Yes' },
      { id: 'd', label: 'rgb sync', value: 'Yes' },
    ],
  });
  assert.deepEqual(payload.map((p) => p.key), ['cpu_socket', 'rgb_sync']);
});

check('custom row naming an empty template field folds into that field', () => {
  const payload = buildSpecPayload({
    templateFields: processorFields,
    specs: {},
    customSpecs: [{ id: 'a', label: 'Architecture & Core Family', value: 'Zen 5', attribute_id: 30108 }],
  });
  assert.deepEqual(payload, [
    { key: 'architecture', custom_label: 'Architecture & Core Family', attribute_value: 'Zen 5', attribute_id: 30108 },
  ]);
});

check('saved template rows reopen in template inputs, incl. legacy duplicates', () => {
  const { specs, customSpecs } = splitSavedSpecs(
    [
      { id: 1, attribute_id: 1, attr_code: 'cpu_socket', attr_name: 'CPU Socket', custom_label: 'Cpu Socket', attribute_value: 'AMD Socket AM5' },
      // Legacy duplicate attribute minted from the label by the old update API
      { id: 2, attribute_id: 30108, attr_code: 'architecture_core_family', attr_name: 'Architecture & Core Family', custom_label: 'Architecture & Core Family', attribute_value: 'Zen 4 (Raphael)' },
      { id: 3, attribute_id: 30003, attr_code: 'lithography', attr_name: 'Manufacturing Process (Lithography)', custom_label: 'Lithography', attribute_value: 'TSMC 5nm' },
      { id: 4, attribute_id: 30004, attr_code: 'launch_date', attr_name: 'Platform & Launch Generation', custom_label: 'Launch Date', attribute_value: 'AMD Ryzen 7000 Series' },
      // Duplicate of an already-filled field: dropped, not Custom
      { id: 5, attribute_id: 30539, attr_code: 'sockets', attr_name: 'Sockets', custom_label: 'Sockets', attribute_value: 'AM5' },
      { id: 6, attribute_id: 999, attr_code: 'rgb_sync', attr_name: 'RGB Sync', custom_label: 'RGB Sync', attribute_value: 'Yes' },
      { id: 7, attribute_id: 998, attr_code: 'rgb-sync', attr_name: 'RGB Sync', custom_label: 'RGB Sync', attribute_value: 'Yes' },
    ],
    [PROCESSOR_SPEC_TEMPLATE, MOTHERBOARD_SPEC_TEMPLATE]
  );
  assert.equal(specs.cpu_socket, 'AMD Socket AM5');
  assert.equal(specs.architecture, 'Zen 4 (Raphael)');
  assert.equal(specs.lithography, 'TSMC 5nm');
  assert.equal(specs.launch_date, 'AMD Ryzen 7000 Series');
  assert.deepEqual(customSpecs.map((c) => c.label), ['RGB Sync']);
  assert.equal(customSpecs[0].attribute_id, 999);
});

check('own-category template wins shared keys', () => {
  const { specs } = splitSavedSpecs(
    [{ id: 1, attr_code: 'memory_type', custom_label: 'Memory Type', attribute_value: 'DDR5' }],
    [PROCESSOR_SPEC_TEMPLATE, MOTHERBOARD_SPEC_TEMPLATE]
  );
  // Processor template has memory_types (not memory_type); motherboard's
  // memory_type still resolves instead of going Custom.
  assert.equal(specs.memory_type, 'DDR5');
});

check('normalizeSpecPayload: key wins over label, deduped by canonical key', () => {
  const items = normalizeSpecPayload([
    { key: 'architecture', custom_label: 'Architecture & Core Family', attribute_value: 'Zen 5' },
    { custom_label: 'Architecture & Core Family', attribute_value: 'Zen 4' },
    { key: 'cpu_cores', custom_label: 'Total Cores', attribute_value: '16' },
    { attribute_id: 7, attribute_value: '12GB' },
    { key: 'blank', attribute_value: '  ' },
  ]);
  assert.deepEqual(items.map((i) => i.key), ['architecture', 'cores', 'attribute_7']);
  assert.equal(items[0].label, 'Architecture & Core Family');
  assert.equal(items[2].attribute_id, 7);
});

console.log(`\n${passed} product-specs tests passed`);
