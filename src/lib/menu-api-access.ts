import { expandMenuAccess, isAdminPathAllowed, parseMenuAccess } from './menu-access-shared';

/**
 * Server-side RBAC menu-access enforcement map (pure, edge/server safe).
 *
 * roles.menu_access is the admin's tick-box selection of admin menu
 * hrefs. The sidebar/AdminShell only hide unticked sections — without
 * this map a role with an empty selection ([]) could still call the
 * APIs directly (products incl. purchase_cost, finance reports,
 * expenses, stock transfers, POS customers, …) because most routes
 * only checked "is staff".
 *
 * Semantics everywhere:
 *   Super Admin          -> always allowed (bypass)
 *   Admin (slug/name)    -> bypass for Approvals + Edit only, matching
 *                           AdminShell/filterMenuByRole; an explicit
 *                           selection still restricts every other menu
 *   menu_access NULL     -> unrestricted (legacy roles, no lockout;
 *                           route-level legacy role checks still apply)
 *   menu_access []       -> no admin menu/API access at all
 *   menu_access [hrefs]  -> only APIs governed by a ticked href
 *
 * Each API rule lists every menu href whose page legitimately calls
 * that API (pickers/shared lookups included), so ticking one section
 * keeps that section working without granting the whole admin.
 * Sensitive data stays narrow: finance reports, expenses, transfers,
 * customer/order data and purchase_cost-bearing product lists are
 * governed only by their own sections.
 */

export interface MenuAccessUser {
  role_id?: number | null;
  role_name?: string | null;
  role_slug?: string | null;
  menu_access?: string | string[] | null;
}

function slugOf(user: MenuAccessUser | null | undefined): string {
  return (user?.role_slug || '').toLowerCase().replace(/_/g, '-');
}
function nameOf(user: MenuAccessUser | null | undefined): string {
  return (user?.role_name || '').toLowerCase();
}

export function isSuperAdminRole(user: MenuAccessUser | null | undefined): boolean {
  if (!user) return false;
  return (
    slugOf(user) === 'super-admin' ||
    slugOf(user) === 'superadmin' ||
    nameOf(user) === 'super admin' ||
    user.role_id === 1
  );
}

/** Plain Admin role (not Super Admin) — approvals/edit bypass only. */
export function isAdminRole(user: MenuAccessUser | null | undefined): boolean {
  if (!user || isSuperAdminRole(user)) return false;
  return slugOf(user) === 'admin' || nameOf(user).trim() === 'admin';
}

const APPROVAL_HREFS = [
  '/admin/approvals/purchase',
  '/admin/approvals/transfer',
  '/admin/approvals/sales',
  '/admin/approvals/users',
  '/admin/approvals',
];
const EDIT_HREFS = [
  '/admin/edit/purchases',
  '/admin/edit/sales',
  '/admin/edit/transfers',
  '/admin/edit/users',
  '/admin/edit/products',
];
const REPORT_HREFS = [
  '/admin/reports',
  '/admin/reports/staff',
  '/admin/reports/branch',
  '/admin/reports/product',
  '/admin/reports/other-house',
];
const PURCHASE_HREFS = [
  '/admin/purchases',
  '/admin/purchases/other-house',
  '/admin/reports/party-ledger',
];
const PRODUCT_HREFS = ['/admin/products', '/admin/products/create'];
/** Pages whose forms embed the media picker / upload control. */
const MEDIA_HREFS = [
  '/admin/media',
  ...PRODUCT_HREFS,
  '/admin/categories',
  '/admin/brands',
  '/admin/options',
  '/admin/attributes',
  '/admin/banners',
  '/admin/landing-products',
  '/admin/offers',
  '/admin/quick-explore',
  '/admin/site-pages',
  '/admin/seo',
  '/admin/pc-builder',
  '/admin/settings',
];
/** Staff product list (fields=list) carries purchase_cost + drafts. */
export const STAFF_PRODUCT_LIST_HREFS = [
  ...PRODUCT_HREFS,
  '/admin/purchases',
  '/admin/purchases/other-house',
  '/admin/edit/products',
  '/admin/edit/purchases',
  '/admin/edit/sales',
  '/admin/edit/transfers',
];
/** Staff product detail view carries cost fields + draft/archived rows. */
export const STAFF_PRODUCT_DETAIL_HREFS = [...PRODUCT_HREFS, '/admin/edit/products'];

/**
 * Can this user use an API governed by `hrefs` (any one tick grants)?
 * NULL selection = unrestricted, [] = none, Super Admin bypass,
 * Admin bypass only when every governing href is Approvals/Edit.
 */
export function canAccessMenuHrefs(
  user: MenuAccessUser | null | undefined,
  hrefs: readonly string[]
): boolean {
  if (!user) return false;
  if (isSuperAdminRole(user)) return true;
  if (
    isAdminRole(user) &&
    hrefs.length > 0 &&
    hrefs.every((h) => APPROVAL_HREFS.includes(h) || EDIT_HREFS.includes(h))
  ) {
    return true;
  }
  const access = expandMenuAccess(parseMenuAccess(user.menu_access));
  if (access === null) return true;
  return hrefs.some((href) => access.includes(href));
}

/**
 * Can this user open this admin page path (server-side gate)?
 * Same semantics as canAccessMenuHrefs, plus: Edit pages are
 * Admin/Super-Admin only even for NULL-selection roles (they cannot
 * be ticked), matching AdminShell.
 */
export function canAccessAdminPage(
  user: MenuAccessUser | null | undefined,
  pathname: string,
  allHrefs: string[]
): boolean {
  if (!user) return false;
  if (isSuperAdminRole(user)) return true;
  const path = normalizePath(pathname) === '/' ? '/admin' : normalizePath(pathname);
  if (path === '/admin/edit' || path.startsWith('/admin/edit/')) {
    return isAdminRole(user);
  }
  if (isAdminRole(user) && (path === '/admin/approvals' || path.startsWith('/admin/approvals/'))) {
    return true;
  }
  // Legacy combined Approvals page: no menu href of its own, so any
  // ticked Approvals section opens it (the API returns only the
  // sections that approver is ticked for).
  if (path === '/admin/approvals') {
    return canAccessMenuHrefs(user, APPROVAL_HREFS);
  }
  return isAdminPathAllowed(user.menu_access, path, allHrefs, false);
}

interface MenuApiRule {
  /** Segment-prefix match (ignored when `pattern` is set). */
  prefix?: string;
  pattern?: RegExp;
  /** HTTP methods governed; omitted = all methods. */
  methods?: string[];
  hrefs: readonly string[];
}

const MUTATE = ['POST', 'PUT', 'PATCH', 'DELETE'];

/**
 * API path -> governing menu hrefs. Longest prefix / pattern wins;
 * a method-specific rule beats a generic rule for the same prefix.
 * Paths with no rule are public/customer APIs (or already guarded by
 * a stricter route check) and are not menu-gated here.
 */
export const MENU_API_RULES: MenuApiRule[] = [
  // --- Admin APIs -------------------------------------------------------
  { prefix: '/api/admin/abandoned-carts', hrefs: ['/admin/abandoned-carts'] },
  { prefix: '/api/admin/approvals/edit', hrefs: EDIT_HREFS },
  { prefix: '/api/admin/approvals', hrefs: APPROVAL_HREFS },
  { prefix: '/api/admin/attributes', hrefs: ['/admin/attributes', ...PRODUCT_HREFS] },
  { prefix: '/api/admin/banners', hrefs: ['/admin/banners'] },
  {
    prefix: '/api/admin/branches',
    methods: ['GET'],
    // Branch dropdown/lookup used across operational sections + topbar.
    hrefs: [
      '/admin', '/admin/branches', '/admin/inventory', '/admin/inventory/transfer',
      '/admin/orders', '/admin/pos', '/admin/expenses', '/admin/rma',
      '/admin/stock-report', '/admin/users', ...PURCHASE_HREFS, ...REPORT_HREFS,
      ...APPROVAL_HREFS, ...EDIT_HREFS,
    ],
  },
  { prefix: '/api/admin/branches', methods: MUTATE, hrefs: ['/admin/branches'] },
  {
    prefix: '/api/admin/category-spec-fields',
    hrefs: [...PRODUCT_HREFS, '/admin/attributes', '/admin/categories'],
  },
  { prefix: '/api/admin/complaints', hrefs: ['/admin/complaints'] },
  { prefix: '/api/admin/db-tables', hrefs: ['/admin/db-tables'] },
  { prefix: '/api/admin/emi-config', hrefs: ['/admin/emi-calculator'] },
  { prefix: '/api/admin/expenses', hrefs: ['/admin/expenses'] },
  {
    prefix: '/api/admin/inventory/serials',
    hrefs: [
      '/admin/inventory', '/admin/inventory/transfer', '/admin/pos',
      '/admin/orders', '/admin/rma', '/admin/product-history',
      ...PURCHASE_HREFS, ...EDIT_HREFS,
    ],
  },
  { prefix: '/api/admin/landing-products', hrefs: ['/admin/landing-products'] },
  { prefix: '/api/admin/media', hrefs: MEDIA_HREFS },
  { prefix: '/api/admin/newsletter', hrefs: ['/admin/newsletter'] },
  // Order/customer alerts: only dashboard, orders or POS roles.
  { prefix: '/api/admin/notifications', hrefs: ['/admin', '/admin/orders', '/admin/pos'] },
  { prefix: '/api/admin/offer-sections', hrefs: ['/admin/offers'] },
  { prefix: '/api/admin/options', hrefs: ['/admin/options', ...PRODUCT_HREFS] },
  { prefix: '/api/admin/orders', hrefs: ['/admin/orders', '/admin/edit/sales'] },
  { prefix: '/api/admin/partner-houses', hrefs: PURCHASE_HREFS },
  { prefix: '/api/admin/pc-builder', hrefs: ['/admin/pc-builder'] },
  { prefix: '/api/admin/pos', hrefs: ['/admin/pos'] },
  {
    prefix: '/api/admin/product-history',
    hrefs: ['/admin/product-history', '/admin/inventory', ...PRODUCT_HREFS],
  },
  {
    prefix: '/api/admin/product-special-prices',
    hrefs: [...PRODUCT_HREFS, '/admin/offers'],
  },
  { prefix: '/api/admin/product-views', hrefs: ['/admin/product-views', ...PRODUCT_HREFS] },
  {
    prefix: '/api/admin/products/inventory-sync',
    hrefs: [...PRODUCT_HREFS, '/admin/inventory'],
  },
  { prefix: '/api/admin/purchases', hrefs: PURCHASE_HREFS },
  { prefix: '/api/admin/quick-explore', hrefs: ['/admin/quick-explore', '/admin/settings'] },
  { prefix: '/api/admin/reports', hrefs: REPORT_HREFS },
  { prefix: '/api/admin/reviews', hrefs: ['/admin/reviews'] },
  { prefix: '/api/admin/rma', hrefs: ['/admin/rma'] },
  { prefix: '/api/admin/roles', hrefs: ['/admin/users', '/admin/edit/users'] },
  { prefix: '/api/admin/site-pages', hrefs: ['/admin/site-pages', '/admin/seo'] },
  { prefix: '/api/admin/site-settings', hrefs: ['/admin/settings'] },
  {
    prefix: '/api/admin/stock-notifications',
    hrefs: ['/admin/stock-notifications', ...PRODUCT_HREFS, '/admin/inventory'],
  },
  { prefix: '/api/admin/stock-report', hrefs: ['/admin/stock-report', '/admin/inventory'] },
  {
    prefix: '/api/admin/suppliers',
    hrefs: ['/admin/suppliers', '/admin/purchases', '/admin/purchases/other-house'],
  },
  {
    prefix: '/api/admin/transfers',
    hrefs: ['/admin/inventory/transfer', '/admin/edit/transfers'],
  },
  { prefix: '/api/admin/upload', hrefs: MEDIA_HREFS },
  { prefix: '/api/admin/users', hrefs: ['/admin/users', '/admin/edit/users'] },

  // --- Staff APIs outside /api/admin ------------------------------------
  // Public GETs (storefront catalogue) carry no rule; mutations do.
  { prefix: '/api/brands', methods: MUTATE, hrefs: ['/admin/brands', ...PRODUCT_HREFS] },
  {
    prefix: '/api/categories',
    methods: MUTATE,
    hrefs: ['/admin/categories', ...PRODUCT_HREFS],
  },
  { pattern: /^\/api\/products$/, methods: ['POST'], hrefs: PRODUCT_HREFS },
  {
    pattern: /^\/api\/products\/(bulk|archive-list|check-unique)$/,
    hrefs: [...PRODUCT_HREFS, '/admin/edit/products'],
  },
  {
    pattern: /^\/api\/products\/redirects$/,
    hrefs: [...PRODUCT_HREFS, '/admin/seo'],
  },
  {
    pattern: /^\/api\/products\/[^/]+\/options$/,
    hrefs: [...PRODUCT_HREFS, '/admin/options'],
  },
  {
    pattern: /^\/api\/products\/[^/]+$/,
    methods: MUTATE,
    hrefs: [...PRODUCT_HREFS, '/admin/edit/products'],
  },
  { prefix: '/api/pdf/invoice', hrefs: ['/admin/orders', '/admin/pos', '/admin/edit/sales'] },
  { prefix: '/api/pdf/purchase', hrefs: PURCHASE_HREFS },
  { prefix: '/api/pdf/report', hrefs: REPORT_HREFS },
  { prefix: '/api/pdf/rma-receipt', hrefs: ['/admin/rma'] },
  { prefix: '/api/pdf/stock-report', hrefs: ['/admin/stock-report', '/admin/inventory'] },
  {
    prefix: '/api/pdf/transfer',
    hrefs: ['/admin/inventory/transfer', '/admin/edit/transfers'],
  },
];

function normalizePath(pathname: string): string {
  let path = pathname.split('?')[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // Malformed encoding: match on the raw path (routes 404 anyway).
  }
  return path.replace(/\/+$/, '') || '/';
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix + '/');
}

/** Governing menu hrefs for an API path+method, or null if not menu-gated. */
export function menuHrefsForApi(
  pathname: string,
  method?: string | null
): readonly string[] | null {
  const path = normalizePath(pathname);
  const verb = (method || 'GET').toUpperCase();
  let best: { rule: MenuApiRule; score: number } | null = null;
  for (const rule of MENU_API_RULES) {
    const hit = rule.pattern
      ? rule.pattern.test(path)
      : rule.prefix
        ? matchesPrefix(path, rule.prefix)
        : false;
    if (!hit) continue;
    if (rule.methods && !rule.methods.includes(verb)) continue;
    // Longer prefix wins; method-specific beats generic at same length.
    const score = (rule.prefix?.length ?? path.length) * 2 + (rule.methods ? 1 : 0);
    if (!best || score > best.score) best = { rule, score };
  }
  return best ? best.rule.hrefs : null;
}

/**
 * Full API decision: true when the path is not menu-gated, the
 * selection is NULL (unrestricted), a governing menu is ticked, or
 * the user is Super Admin (Admin: approvals/edit APIs only).
 */
export function canAccessApiMenu(
  user: MenuAccessUser | null | undefined,
  pathname: string,
  method?: string | null
): boolean {
  const hrefs = menuHrefsForApi(pathname, method);
  if (!hrefs) return true;
  return canAccessMenuHrefs(user, hrefs);
}
