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
const { PROCESSOR_SPEC_TEMPLATE, MOTHERBOARD_SPEC_TEMPLATE, HEADPHONE_SPEC_TEMPLATE, PSU_SPEC_TEMPLATE, GPU_SPEC_TEMPLATE, MONITOR_SPEC_TEMPLATE, getCategorySpecTemplate } = require(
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

check('headphone categories resolve to headphone template automatically', () => {
  for (const slug of ['headphone','gaming-headphone','bluetooth-headphone','earbuds','neckband','headset']) {
    assert.equal(getCategorySpecTemplate(null, slug, null), HEADPHONE_SPEC_TEMPLATE, slug);
  }
  assert.equal(getCategorySpecTemplate(null, null, 'Headphone'), HEADPHONE_SPEC_TEMPLATE);
  const keys = HEADPHONE_SPEC_TEMPLATE.sections.flatMap((s) => s.fields.map((fld) => fld.key));
  for (const k of ['driver_diameter','impedance','sensitivity','frequency_range','microphone','connectivity','battery_capacity','battery_life','charging_time','weight','color']) {
    assert.ok(keys.includes(k), k);
  }
});

check('saved headphone specs fold into template, not Custom', () => {
  const { specs, customSpecs } = splitSavedSpecs(
    [
      { id: 1, attr_code: 'driver-diameter', custom_label: 'Driver Diameter', attribute_value: '50 mm' },
      { id: 2, attr_code: 'connection-type', custom_label: 'Connection Type', attribute_value: 'Tri-mode' },
      { id: 3, attr_code: 'frequency', custom_label: 'Frequency', attribute_value: '20Hz-20kHz' },
      { id: 4, attr_code: 'battery-capacity', custom_label: 'Battery Capacity', attribute_value: '1000 mAh' },
      { id: 5, attr_code: 'colors', custom_label: 'Colors', attribute_value: 'Black' },
    ],
    [HEADPHONE_SPEC_TEMPLATE]
  );
  assert.equal(specs.driver_diameter, '50 mm');
  assert.equal(specs.connectivity, 'Tri-mode');
  assert.equal(specs.frequency_range, '20Hz-20kHz');
  assert.equal(specs.battery_capacity, '1000 mAh');
  assert.equal(specs.color, 'Black');
  assert.deepEqual(customSpecs, []);
});

check('other major categories resolve to templates', () => {
  const cases = { keyboard:'Keyboard', 'gaming-keyboard':'Keyboard', mouse:'Mouse', 'bluetooth-speaker':'Speaker', router:'Router / Networking', 'mini-ups':'UPS / IPS', 'portable-hard-disk-drive':'Hard Disk Drive (HDD)', smartphone:'Smartphone', tablet:'Tablet', 'gaming-chair':'Gaming Chair', webcam:'Webcam', microphone:'Microphone', printer:'Printer / Scanner', 'power-bank':'Power Bank', watch:'Smart Watch / Band', 'action-camera':'Camera' };
  for (const [slug, name] of Object.entries(cases)) {
    assert.equal(getCategorySpecTemplate(null, slug, null)?.categoryName, name, slug);
  }
  // Traps: memory card is storage, graphics tablet is not a tablet.
  assert.equal(getCategorySpecTemplate(null, 'memory-card', null)?.categoryName, 'Storage (SSD/M.2)');
  assert.notEqual(getCategorySpecTemplate(null, 'graphics-tablet', null)?.categoryName, 'Tablet');
});

check('legacy catalogue codes fold into template fields, not Custom', () => {
  const psu = splitSavedSpecs([
    { id: 1, attr_code: 'total-power', custom_label: 'Total Power', attribute_value: '650W' },
    { id: 2, attr_code: 'modular-type', custom_label: 'Modular Type', attribute_value: 'Full Modular' },
    { id: 3, attr_code: 'efficiency-approx', custom_label: 'Efficiency (Approx.)', attribute_value: '80 Plus Gold' },
  ], [PSU_SPEC_TEMPLATE]);
  assert.equal(psu.specs.wattage, '650W');
  assert.equal(psu.specs.modularity, 'Full Modular');
  assert.equal(psu.specs.efficiency_rating, '80 Plus Gold');
  assert.deepEqual(psu.customSpecs, []);
  const gpu = splitSavedSpecs([
    { id: 1, attr_code: 'consumption', custom_label: 'Consumption', attribute_value: '220 W' },
    { id: 2, attr_code: 'stream-processors', custom_label: 'Stream Processors', attribute_value: '3840' },
    { id: 3, attr_code: 'recommended-psu', custom_label: 'Recommended PSU', attribute_value: '650 W' },
  ], [GPU_SPEC_TEMPLATE]);
  assert.equal(gpu.specs.power_consumption, '220 W');
  assert.equal(gpu.specs.cuda_cores, '3840');
  assert.equal(gpu.specs.recommended_psu, '650 W');
  const mon = splitSavedSpecs([
    { id: 1, attr_code: 'display-size', custom_label: 'Display Size', attribute_value: '27 inch' },
    { id: 2, attr_code: 'panel-type', custom_label: 'Panel Type', attribute_value: 'IPS' },
    { id: 3, attr_code: 'refresh-rate', custom_label: 'Refresh Rate', attribute_value: '165Hz' },
  ], [MONITOR_SPEC_TEMPLATE]);
  assert.equal(mon.specs.panel_size, '27 inch');
  assert.equal(mon.specs.panel_type, 'IPS');
  assert.equal(mon.specs.refresh_rate, '165Hz');
  assert.deepEqual(mon.customSpecs, []);
});

check('iphone / pen-drive / star-pc resolve to templates', () => {
  assert.equal(getCategorySpecTemplate(null, 'apple-iphone', null)?.categoryName, 'Smartphone');
  assert.equal(getCategorySpecTemplate(null, 'pen-drive', null)?.categoryName, 'Storage (SSD/M.2)');
  assert.equal(getCategorySpecTemplate(null, 'star-pc', null)?.categoryName, 'Desktop / Brand PC');
});

console.log(`\n${passed} product-specs tests passed`);
