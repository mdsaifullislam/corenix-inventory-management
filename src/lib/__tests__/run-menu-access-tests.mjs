/**
 * Unit tests for src/lib/menu-access-shared.ts (RBAC menu access).
 * Run: node src/lib/__tests__/run-menu-access-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-menu-access-tests-'));
execSync(
  `npx tsc ${join(libDir, 'menu-access-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const {
  parseMenuAccess,
  serializeMenuAccess,
  governingMenuHref,
  isAdminPathAllowed,
  firstAllowedHref,
  toggleMenuSubtree,
  subtreeCheckState,
} = require(join(outDir, 'menu-access-shared.js'));

const HREFS = [
  '/admin',
  '/admin/products',
  '/admin/products/create',
  '/admin/inventory',
  '/admin/inventory/transfer',
  '/admin/purchases',
  '/admin/pos',
  '/admin/users',
  '/admin/db-tables',
];

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

check('null/undefined/blank/garbage = unrestricted (existing roles, no lockout)', () => {
  for (const v of [null, undefined, '', '  ', 'not json', '{"a":1}', 42]) {
    assert.equal(parseMenuAccess(v), null);
    assert.equal(isAdminPathAllowed(v, '/admin/purchases', HREFS), true);
  }
});

check('JSON array parses, non-admin entries dropped', () => {
  assert.deepEqual(parseMenuAccess('["/admin/pos","https://x","/shop"]'), ['/admin/pos']);
  assert.deepEqual(parseMenuAccess(['/admin/pos', 5]), ['/admin/pos']);
});

check('empty selection = no menus allowed', () => {
  assert.deepEqual(parseMenuAccess('[]'), []);
  assert.equal(isAdminPathAllowed('[]', '/admin', HREFS), false);
  assert.equal(isAdminPathAllowed([], '/admin/pos', HREFS), false);
  assert.equal(firstAllowedHref('[]', HREFS), null);
});

check('ticked menu allowed, unticked blocked', () => {
  const access = '["/admin/products","/admin/pos"]';
  assert.equal(isAdminPathAllowed(access, '/admin/products', HREFS), true);
  assert.equal(isAdminPathAllowed(access, '/admin/pos', HREFS), true);
  assert.equal(isAdminPathAllowed(access, '/admin/purchases', HREFS), false);
  assert.equal(isAdminPathAllowed(access, '/admin/users', HREFS), false);
});

check('sub-pages governed by longest menu href', () => {
  // Products ticked but Add New Product not: edit page ok, create blocked.
  assert.equal(isAdminPathAllowed('["/admin/products"]', '/admin/products/123/edit', HREFS), true);
  assert.equal(isAdminPathAllowed('["/admin/products"]', '/admin/products/create', HREFS), false);
  assert.equal(
    isAdminPathAllowed('["/admin/products","/admin/products/create"]', '/admin/products/create', HREFS),
    true
  );
  assert.equal(governingMenuHref('/admin/inventory/transfer', HREFS), '/admin/inventory/transfer');
  assert.equal(isAdminPathAllowed('["/admin/inventory"]', '/admin/inventory/transfer', HREFS), false);
});

check('dashboard href only governs /admin exactly', () => {
  assert.equal(governingMenuHref('/admin', HREFS), '/admin');
  assert.equal(governingMenuHref('/admin/pos', HREFS), '/admin/pos');
  assert.equal(isAdminPathAllowed('["/admin"]', '/admin/pos', HREFS), false);
});

check('path no menu covers is denied for restricted roles', () => {
  assert.equal(governingMenuHref('/admin/unknown-thing', HREFS), null);
  assert.equal(isAdminPathAllowed('["/admin/pos"]', '/admin/unknown-thing', HREFS), false);
  assert.equal(isAdminPathAllowed(null, '/admin/unknown-thing', HREFS), true);
});

check('super admin always allowed', () => {
  assert.equal(isAdminPathAllowed('[]', '/admin/db-tables', HREFS, true), true);
  assert.equal(isAdminPathAllowed('["/admin/pos"]', '/admin/users', HREFS, true), true);
});

check('query string and trailing slash ignored', () => {
  assert.equal(isAdminPathAllowed('["/admin/pos"]', '/admin/pos/?x=1', HREFS), true);
});

check('first allowed href follows menu order', () => {
  assert.equal(firstAllowedHref('["/admin/pos","/admin/products"]', HREFS), '/admin/products');
  assert.equal(firstAllowedHref(null, HREFS), '/admin');
});

check('serialize dedupes and sorts', () => {
  assert.equal(
    serializeMenuAccess(['/admin/pos', '/admin/products', '/admin/pos']),
    '["/admin/pos","/admin/products"]'
  );
});

check('parent toggle sets/clears whole subtree without mutating input', () => {
  const start = new Set(['/admin/pos']);
  const on = toggleMenuSubtree(start, ['/admin/products', '/admin/products/create'], true);
  assert.deepEqual([...on].sort(), ['/admin/pos', '/admin/products', '/admin/products/create']);
  assert.deepEqual([...start], ['/admin/pos']);
  const off = toggleMenuSubtree(on, ['/admin/products', '/admin/products/create'], false);
  assert.deepEqual([...off], ['/admin/pos']);
});

check('subtree check state all/some/none', () => {
  const sel = new Set(['/admin/products']);
  assert.equal(subtreeCheckState(sel, ['/admin/products', '/admin/products/create']), 'some');
  assert.equal(subtreeCheckState(sel, ['/admin/products']), 'all');
  assert.equal(subtreeCheckState(sel, ['/admin/pos']), 'none');
  assert.equal(subtreeCheckState(sel, []), 'none');
});

console.log(`\n${passed} menu-access tests passed`);
