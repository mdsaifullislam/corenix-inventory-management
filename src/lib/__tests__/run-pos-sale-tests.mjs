/**
 * Unit tests for src/lib/pos-sale-shared.ts — regression for the
 * 2026-12-24 POS failure: sale to a new phone number died on
 * customers.email/password_hash NOT NULL with a generic error.
 * Run: node src/lib/__tests__/run-pos-sale-tests.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const libDir = join(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-pos-tests-'));
execSync(
  `npx tsc ${join(libDir, 'pos-sale-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { posPlaceholderEmail, isPosPlaceholderEmail, clip, serialSaleProblem, describePosDbError } =
  require(join(outDir, 'pos-sale-shared.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

check('placeholder email is unique-shaped, valid and detectable', () => {
  const e = posPlaceholderEmail('01700000001', 'a1b2c3d4');
  assert.equal(e, 'pos-01700000001-a1b2c3d4@counter.local');
  assert.equal(isPosPlaceholderEmail(e), true);
  assert.equal(isPosPlaceholderEmail('raihan@gmail.com'), false);
  assert.equal(isPosPlaceholderEmail(null), false);
  assert.notEqual(posPlaceholderEmail('01700000001', 'x1'), posPlaceholderEmail('01700000001', 'x2'));
});

check('clip truncates to varchar limits', () => {
  assert.equal(clip('abcdef', 3), 'abc');
  assert.equal(clip(null, 10), '');
  assert.equal(clip(12345, 3), '123');
});

const base = { serialNumber: 'SN-ST-25425-003', productId: 31157, productName: 'Adapter', branchId: 1, branchName: 'Central Main Warehouse' };
check('sellable serial passes', () => {
  assert.equal(serialSaleProblem(
    { product_id: 31157, branch_id: 1, serial_number: 'SN-ST-25425-003', status: 'available' }, base), null);
});
check('unknown serial named', () => {
  assert.match(serialSaleProblem(null, base), /SN-ST-25425-003.*not registered/);
});
check('other-branch serial names serial and both branches', () => {
  const msg = serialSaleProblem(
    { product_id: 31157, branch_id: 2, serial_number: 'SN-ST-25425-003', status: 'available', branch_name: 'Shop 1 Uttara Flagship' }, base);
  assert.match(msg, /SN-ST-25425-003" is at Shop 1 Uttara Flagship, not Central Main Warehouse/);
});
check('wrong-product and sold serials named', () => {
  assert.match(serialSaleProblem(
    { product_id: 9, branch_id: 1, serial_number: 'SN-1', status: 'available', product_name: 'Mouse' }, base),
    /belongs to "Mouse"/);
  assert.match(serialSaleProblem(
    { product_id: 31157, branch_id: 1, serial_number: 'SN-ST-25425-003', status: 'sold' }, base),
    /already sold/);
});

check('DB errors surface safely without row values', () => {
  const msg = describePosDbError({ code: '23502', table: 'customers', column: 'email', detail: 'Failing row contains (secret)' });
  assert.match(msg, /customers\.email/);
  assert.doesNotMatch(msg, /secret/);
  assert.match(describePosDbError({ code: '42501' }), /fix-all-table-permissions/);
  assert.match(describePosDbError({ code: '23505', constraint: 'customers_phone' }), /customers_phone/);
  assert.equal(describePosDbError(new Error('boom')), null);
});

check('sale route inserts password_hash and placeholder email for new customers', () => {
  const route = readFileSync(join(libDir, '..', 'app/api/admin/pos/sale/route.ts'), 'utf8');
  assert.match(route, /INSERT INTO customers \(name, phone, email, address, password_hash,/);
  assert.match(route, /posPlaceholderEmail\(cleanPhone/);
  assert.match(route, /bcrypt\.hash\(randomBytes\(32\)/);
  // Same product, two serial lines: quantities aggregate per product.
  assert.match(route, /qtyByProduct\.set\(l\.productId!, \(qtyByProduct\.get\(l\.productId!\) \|\| 0\) \+ l\.quantity\)/);
});

console.log(`\n${passed} pos-sale tests passed`);
