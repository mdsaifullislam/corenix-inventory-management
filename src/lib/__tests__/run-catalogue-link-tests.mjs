/**
 * Unit tests for src/lib/catalogue-link-shared.ts — auto-linking an
 * unlinked other-house item (e.g. AMD Ryzen 7 7800X3D) to the catalogue
 * instead of blocking the POS sale.
 * Run: node src/lib/__tests__/run-catalogue-link-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-catalogue-link-tests-'));
execSync(
  `npx tsc ${join(libDir, 'catalogue-link-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { normalizeCatalogueName, catalogueSlug, catalogueSku, uniqueCatalogueValue } =
  require(join(outDir, 'catalogue-link-shared.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

check('exact-name match ignores case and extra spaces', () => {
  assert.equal(
    normalizeCatalogueName('  AMD Ryzen 7   7800X3D Gaming Processor Box '),
    normalizeCatalogueName('amd ryzen 7 7800x3d gaming processor box')
  );
  assert.notEqual(normalizeCatalogueName('Ryzen 7 7800X3D'), normalizeCatalogueName('Ryzen 7 7700X'));
});

check('slug from product name', () => {
  assert.equal(
    catalogueSlug('AMD Ryzen 7 7800X3D Gaming Processor Box'),
    'amd-ryzen-7-7800x3d-gaming-processor-box'
  );
  assert.equal(catalogueSlug('!!!'), 'product');
  assert.ok(catalogueSlug('x'.repeat(300)).length <= 110);
});

check('sku from line hint', () => {
  assert.equal(catalogueSku('OH-1234'), 'OH-1234');
  assert.equal(catalogueSku(''), 'OH-ITEM');
});

check('unique value suffixes on collision, case-insensitive', () => {
  assert.equal(uniqueCatalogueValue('amd-7800x3d', []), 'amd-7800x3d');
  assert.equal(uniqueCatalogueValue('amd-7800x3d', ['AMD-7800X3D']), 'amd-7800x3d-2');
  assert.equal(
    uniqueCatalogueValue('amd-7800x3d', ['amd-7800x3d', 'amd-7800x3d-2']),
    'amd-7800x3d-3'
  );
  assert.ok(uniqueCatalogueValue('a'.repeat(120), ['a'.repeat(120)], 120).length <= 120);
});

console.log(`\n${passed} catalogue-link tests passed`);
