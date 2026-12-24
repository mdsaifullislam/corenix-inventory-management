/**
 * Unit tests for src/lib/inventory-sync-shared.ts (Sync with website:
 * website status/quantity; purchase always updates internal stock).
 * Run: node src/lib/__tests__/run-inventory-sync-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-sync-tests-'));
execSync(
  `npx tsc ${join(libDir, 'inventory-sync-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { isInventorySynced, purchaseUpdatesInventory, effectiveStockStatus, websiteStockQty, parseCustomStockQty, EFFECTIVE_STOCK_STATUS_SQL, SELLABLE_STOCK_SQL } =
  require(join(outDir, 'inventory-sync-shared.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

check('default not synced (undefined/null/false/0)', () => {
  for (const v of [undefined, null, false, 0, '0', 'f']) assert.equal(isInventorySynced(v), false);
});
check('synced flag forms', () => {
  for (const v of [true, 1, '1', 't', 'true']) assert.equal(isInventorySynced(v), true);
});
check('not synced: manual In Stock governs at 0 inventory', () =>
  assert.equal(effectiveStockStatus({ stock_status: 'In Stock', sync_with_inventory: false, total_stock: 0 }), 'In Stock'));
check('not synced: manual Out Of Stock governs with inventory', () =>
  assert.equal(effectiveStockStatus({ stock_status: 'Out Of Stock', total_stock: 10 }), 'Out Of Stock'));
check('not synced: Pre-Order / Call for Price kept', () => {
  assert.equal(effectiveStockStatus({ stock_status: 'Pre-Order', total_stock: 0 }), 'Pre-Order');
  assert.equal(effectiveStockStatus({ stock_status: 'Call for Price', total_stock: 5 }), 'Call for Price');
});
check('synced: 0 inventory = Out Of Stock', () =>
  assert.equal(effectiveStockStatus({ stock_status: 'In Stock', sync_with_inventory: true, total_stock: 0 }), 'Out Of Stock'));
check('synced: negative/missing inventory = Out Of Stock', () => {
  assert.equal(effectiveStockStatus({ stock_status: 'In Stock', sync_with_inventory: true, total_stock: -2 }), 'Out Of Stock');
  assert.equal(effectiveStockStatus({ stock_status: 'In Stock', sync_with_inventory: true }), 'Out Of Stock');
});
check('synced: >0 inventory = In Stock (overrides manual Out/Pre-Order)', () => {
  assert.equal(effectiveStockStatus({ stock_status: 'Out Of Stock', sync_with_inventory: true, total_stock: 3 }), 'In Stock');
  assert.equal(effectiveStockStatus({ stock_status: 'Pre-Order', sync_with_inventory: true, availableQty: 1 }), 'In Stock');
});
check('turning sync off restores manual status', () => {
  const p = { stock_status: 'Pre-Order', total_stock: 0 };
  assert.equal(effectiveStockStatus({ ...p, sync_with_inventory: true }), 'Out Of Stock');
  assert.equal(effectiveStockStatus({ ...p, sync_with_inventory: false }), 'Pre-Order');
});
check('purchase ALWAYS updates internal inventory, synced or not', () => {
  for (const v of [true, 1, 't', undefined, null, false, 0, '0', 'f'])
    assert.equal(purchaseUpdatesInventory(v), true);
});
check('websiteStockQty synced: real inventory quantity', () => {
  assert.equal(websiteStockQty({ sync_with_inventory: true, total_stock: 7, custom_stock_qty: 99 }), 7);
  assert.equal(websiteStockQty({ sync_with_inventory: true, availableQty: 3, total_stock: 7 }), 3);
  assert.equal(websiteStockQty({ sync_with_inventory: true, total_stock: 0 }), 0);
  assert.equal(websiteStockQty({ sync_with_inventory: true, total_stock: -2 }), 0);
  assert.equal(websiteStockQty({ sync_with_inventory: true }), 0);
});
check('websiteStockQty not synced: custom number when set (0 counts)', () => {
  assert.equal(websiteStockQty({ sync_with_inventory: false, total_stock: 50, custom_stock_qty: 5 }), 5);
  assert.equal(websiteStockQty({ total_stock: 50, custom_stock_qty: 0 }), 0);
  assert.equal(websiteStockQty({ total_stock: 50, custom_stock_qty: '12' }), 12);
});
check('websiteStockQty not synced, no custom: null (status only, no fake number)', () => {
  assert.equal(websiteStockQty({ sync_with_inventory: false, total_stock: 50 }), null);
  assert.equal(websiteStockQty({ sync_with_inventory: false, total_stock: 50, custom_stock_qty: null }), null);
  assert.equal(websiteStockQty({ sync_with_inventory: false, total_stock: 50, custom_stock_qty: '' }), null);
});
check('parseCustomStockQty validation', () => {
  assert.equal(parseCustomStockQty(null), null);
  assert.equal(parseCustomStockQty(undefined), null);
  assert.equal(parseCustomStockQty(''), null);
  assert.equal(parseCustomStockQty('  '), null);
  assert.equal(parseCustomStockQty(0), 0);
  assert.equal(parseCustomStockQty('42'), 42);
  for (const v of [-1, 1.5, '1.5', '-3', 'abc', true, {}, 2147483648])
    assert.equal(parseCustomStockQty(v), undefined);
});
check('SQL mirror references sync flag, sellable stock, RMA exclusion', () => {
  assert.ok(EFFECTIVE_STOCK_STATUS_SQL.includes('p.sync_with_inventory'));
  assert.ok(SELLABLE_STOCK_SQL.includes('branch_id <> 4'));
  assert.ok(SELLABLE_STOCK_SQL.includes('reserved_qty'));
});

console.log(`\n${passed} inventory-sync tests passed`);
