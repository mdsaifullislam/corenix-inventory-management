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
  `npx tsc ${join(libDir, 'menu-access-shared.ts')} ${join(libDir, 'menu-api-access.ts')} ${join(libDir, 'permissions.ts')} ${join(libDir, 'media-permissions.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const {
  parseMenuAccess,
  expandMenuAccess,
  serializeMenuAccess,
  governingMenuHref,
  isAdminPathAllowed,
  firstAllowedHref,
  toggleMenuSubtree,
  subtreeCheckState,
} = require(join(outDir, 'menu-access-shared.js'));
const {
  menuAccessDecision,
  hasMenuAccess,
  canManagePurchases,
  canPurchaseProducts,
  canManageSuppliers,
  canManageUsers,
  canChangeSiteSettings,
  isStoreManagerOnly,
  MENU_ACCESS_GROUPS,
} = require(join(outDir, 'permissions.js'));
const { canUploadMedia, canPermanentDelete } = require(join(outDir, 'media-permissions.js'));
const {
  canAccessApiMenu,
  canAccessMenuHrefs,
  canAccessAdminPage,
  menuHrefsForApi,
  STAFF_PRODUCT_LIST_HREFS,
} = require(join(outDir, 'menu-api-access.js'));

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

// --- Menu tick grants the API behind the section (screenshot bug) ---

const customRole = (menus) => ({
  role_id: 99, role_slug: 'warehouse-supervisor', role_name: 'Warehouse Supervisor',
  menu_access: JSON.stringify(menus),
});

check('ticked Purchases grants purchases APIs to a new custom role', () => {
  const u = customRole(['/admin/purchases']);
  assert.equal(canPurchaseProducts(u), true); // partner-houses/purchases/sales/PO list+create
  assert.equal(canManagePurchases(u), true); // ledger, settle, house-payment, PO manage
  assert.equal(canManageSuppliers(u), true);
  assert.equal(isStoreManagerOnly(u), false);
});

check('ticked Other House alone also grants purchases APIs', () => {
  const u = customRole(['/admin/purchases/other-house']);
  assert.equal(canManagePurchases(u), true);
  assert.equal(canPurchaseProducts(u), true);
});

check('explicit selection without Purchases denies, even for legacy manager slug', () => {
  const u = { role_id: 5, role_slug: 'accounts-manager', role_name: 'Accounts Manager', menu_access: '["/admin/pos"]' };
  assert.equal(canManagePurchases(u), false);
  assert.equal(canPurchaseProducts(u), false);
  assert.equal(hasMenuAccess(u, MENU_ACCESS_GROUPS.pos), true);
  assert.equal(hasMenuAccess(u, MENU_ACCESS_GROUPS.orders), false);
});

check('NULL selection keeps legacy rules exactly', () => {
  const acct = { role_id: 5, role_slug: 'accounts-manager', role_name: 'Accounts Manager', menu_access: null };
  const shop = { role_id: 6, role_slug: 'shop-manager', role_name: 'Shop Manager', menu_access: null };
  const staff = { role_id: 7, role_slug: 'shop-staff', role_name: 'Shop Staff', menu_access: null };
  assert.equal(canManagePurchases(acct), true);
  assert.equal(canPurchaseProducts(shop), true);
  assert.equal(canManagePurchases(shop), false);
  assert.equal(isStoreManagerOnly(shop), true);
  assert.equal(canPurchaseProducts(staff), false);
  assert.equal(menuAccessDecision(staff, MENU_ACCESS_GROUPS.purchases), null);
  assert.equal(hasMenuAccess(staff, MENU_ACCESS_GROUPS.pos), true); // legacy staff API unchanged
});

check('super admin unchanged even with empty selection', () => {
  const u = { role_id: 1, role_slug: 'super-admin', role_name: 'Super Admin', menu_access: '[]' };
  assert.equal(canManagePurchases(u), true);
  assert.equal(canManageUsers(u), true);
  assert.equal(hasMenuAccess(u, MENU_ACCESS_GROUPS.orders), true);
});

check('ticked Users/Settings/Media grant their APIs; unticked do not', () => {
  assert.equal(canManageUsers(customRole(['/admin/users'])), true);
  assert.equal(canManageUsers(customRole(['/admin/pos'])), false);
  assert.equal(canManageUsers({ role_id: 7, role_slug: 'shop-staff', role_name: 'Shop Staff', menu_access: null }), false);
  assert.equal(canChangeSiteSettings(customRole(['/admin/settings'])), true);
  assert.equal(canChangeSiteSettings(customRole(['/admin/pos'])), false);
  assert.equal(canChangeSiteSettings({ role_id: 2, role_slug: 'admin', role_name: 'Admin', menu_access: null }), true);
  assert.equal(canUploadMedia(customRole(['/admin/media'])), true);
  assert.equal(canPermanentDelete(customRole(['/admin/media'])), false);
  assert.equal(canUploadMedia(customRole(['/admin/pos'])), false);
});


check('legacy Approvals tick expands to both split sections', () => {
  assert.deepEqual(
    expandMenuAccess(['/admin/pos', '/admin/approvals']).sort(),
    ['/admin/approvals/purchase', '/admin/approvals/transfer', '/admin/pos']
  );
  assert.equal(expandMenuAccess(null), null);
  const hrefs = ['/admin', '/admin/approvals/purchase', '/admin/approvals/transfer'];
  assert.equal(isAdminPathAllowed(JSON.stringify(['/admin/approvals']), '/admin/approvals/purchase', hrefs), true);
  assert.equal(isAdminPathAllowed(JSON.stringify(['/admin/approvals']), '/admin/approvals/transfer', hrefs), true);
  assert.equal(isAdminPathAllowed(JSON.stringify(['/admin/approvals/purchase']), '/admin/approvals/transfer', hrefs), false);
});

check('Edit section paths are governed by their own menu hrefs', () => {
  const hrefs = ['/admin', '/admin/edit/purchases', '/admin/edit/sales', '/admin/edit/transfers', '/admin/edit/users', '/admin/edit/products'];
  // Restricted role without an Edit tick cannot open an edit page.
  assert.equal(isAdminPathAllowed(JSON.stringify(['/admin/pos']), '/admin/edit/purchases', hrefs), false);
  assert.equal(governingMenuHref('/admin/edit/sales', hrefs), '/admin/edit/sales');
  // (Admin-only enforcement itself lives in filterMenuByRole/AdminShell/API;
  // a stored Edit tick is stripped by the roles API and never grants access.)
});

// --- Server API menu-tick enforcement (direct-API bypass fix) ---

const noMenu = { role_id: 42, role_slug: 'empty-role', role_name: 'Empty Role', menu_access: '[]' };
const nullMenu = { role_id: 43, role_slug: 'legacy-staff', role_name: 'Legacy Staff', menu_access: null };
const adminEmpty = { role_id: 2, role_slug: 'admin', role_name: 'Admin', menu_access: '[]' };

check('empty selection [] gets no direct API access (products/finance/expenses/transfers/customer)', () => {
  for (const [path, method] of [
    ['/api/products', 'POST'],
    ['/api/products/123', 'PUT'],
    ['/api/products/bulk', 'POST'],
    ['/api/admin/product-special-prices', 'GET'],
    ['/api/admin/reports', 'GET'],
    ['/api/pdf/report', 'POST'],
    ['/api/admin/expenses', 'GET'],
    ['/api/admin/expenses', 'POST'],
    ['/api/admin/transfers', 'GET'],
    ['/api/admin/transfers/5', 'PATCH'],
    ['/api/admin/transfers/products', 'GET'],
    ['/api/pdf/transfer', 'POST'],
    ['/api/admin/pos/customers', 'GET'],
    ['/api/admin/orders', 'GET'],
    ['/api/admin/notifications', 'GET'],
    ['/api/admin/users', 'GET'],
    ['/api/admin/roles', 'GET'],
    ['/api/admin/media', 'GET'],
    ['/api/admin/upload', 'POST'],
    ['/api/brands', 'POST'],
    ['/api/categories', 'DELETE'],
    ['/api/admin/branches', 'POST'],
  ]) {
    assert.equal(canAccessApiMenu(noMenu, path, method), false, `${method} ${path}`);
  }
  // Staff product list (purchase_cost) hrefs likewise deny [].
  assert.equal(canAccessMenuHrefs(noMenu, STAFF_PRODUCT_LIST_HREFS), false);
});

check('NULL selection keeps full legacy API access', () => {
  for (const [path, method] of [
    ['/api/products', 'POST'],
    ['/api/admin/reports', 'GET'],
    ['/api/admin/expenses', 'GET'],
    ['/api/admin/transfers', 'GET'],
    ['/api/admin/pos/customers', 'GET'],
  ]) {
    assert.equal(canAccessApiMenu(nullMenu, path, method), true, `${method} ${path}`);
  }
});

check('super admin bypasses even with [] stored', () => {
  const u = { role_id: 1, role_slug: 'super-admin', role_name: 'Super Admin', menu_access: '[]' };
  assert.equal(canAccessApiMenu(u, '/api/admin/expenses', 'GET'), true);
  assert.equal(canAccessAdminPage(u, '/admin/expenses', HREFS), true);
});

check('admin bypass is approvals/edit only; explicit [] still restricts the rest', () => {
  assert.equal(canAccessApiMenu(adminEmpty, '/api/admin/approvals', 'GET'), true);
  assert.equal(canAccessApiMenu(adminEmpty, '/api/admin/approvals/edit', 'POST'), true);
  assert.equal(canAccessApiMenu(adminEmpty, '/api/admin/expenses', 'GET'), false);
  assert.equal(canAccessApiMenu(adminEmpty, '/api/admin/reports', 'GET'), false);
  assert.equal(canAccessAdminPage(adminEmpty, '/admin/edit/sales', [...HREFS, '/admin/edit/sales']), true);
  assert.equal(canAccessAdminPage(noMenu, '/admin/edit/sales', [...HREFS, '/admin/edit/sales']), false);
  assert.equal(canAccessAdminPage(nullMenu, '/admin/edit/sales', [...HREFS, '/admin/edit/sales']), false);
});

check('ticked section grants its API, unticked sections stay closed', () => {
  const expensesOnly = customRole(['/admin/expenses']);
  assert.equal(canAccessApiMenu(expensesOnly, '/api/admin/expenses', 'POST'), true);
  assert.equal(canAccessApiMenu(expensesOnly, '/api/admin/reports', 'GET'), false);
  assert.equal(canAccessApiMenu(expensesOnly, '/api/admin/transfers', 'GET'), false);
  const posOnly = customRole(['/admin/pos']);
  assert.equal(canAccessApiMenu(posOnly, '/api/admin/pos/customers', 'GET'), true);
  assert.equal(canAccessApiMenu(posOnly, '/api/admin/orders', 'GET'), false);
  assert.equal(canAccessApiMenu(posOnly, '/api/admin/branches', 'GET'), true); // dropdown lookup
  assert.equal(canAccessApiMenu(posOnly, '/api/admin/branches', 'POST'), false); // create stays Branches-only
  const transferOnly = customRole(['/admin/inventory/transfer']);
  assert.equal(canAccessApiMenu(transferOnly, '/api/admin/transfers', 'POST'), true);
  assert.equal(canAccessApiMenu(transferOnly, '/api/pdf/transfer', 'POST'), true);
  const productsOnly = customRole(['/admin/products']);
  assert.equal(canAccessApiMenu(productsOnly, '/api/products/123', 'PUT'), true);
  assert.equal(canAccessMenuHrefs(productsOnly, STAFF_PRODUCT_LIST_HREFS), true);
  assert.equal(canAccessApiMenu(productsOnly, '/api/admin/expenses', 'GET'), false);
});

check('public catalogue GETs are not menu-gated; mutations are', () => {
  assert.equal(menuHrefsForApi('/api/products', 'GET'), null);
  assert.equal(menuHrefsForApi('/api/products/123', 'GET'), null);
  assert.equal(menuHrefsForApi('/api/brands', 'GET'), null);
  assert.equal(menuHrefsForApi('/api/categories', 'GET'), null);
  assert.equal(canAccessApiMenu(noMenu, '/api/products', 'GET'), true);
  assert.notEqual(menuHrefsForApi('/api/products', 'POST'), null);
  assert.notEqual(menuHrefsForApi('/api/products/123/options', 'PUT'), null);
});

check('server admin page gate: NULL all, [] none, ticked only', () => {
  assert.equal(canAccessAdminPage(nullMenu, '/admin/expenses', [...HREFS, '/admin/expenses']), true);
  assert.equal(canAccessAdminPage(noMenu, '/admin/expenses', [...HREFS, '/admin/expenses']), false);
  assert.equal(canAccessAdminPage(customRole(['/admin/expenses']), '/admin/expenses', [...HREFS, '/admin/expenses']), true);
  assert.equal(canAccessAdminPage(customRole(['/admin/expenses']), '/admin', HREFS), false);
});


console.log(`\n${passed} menu-access tests passed`);
