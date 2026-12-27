import { User } from './types';
import { parseMenuAccess } from './menu-access-shared';

export function isSuperAdmin(user: User | null | undefined): boolean {
  if (!user) return false;
  const slug = (user.role_slug || '').toLowerCase().replace(/_/g, '-');
  const name = (user.role_name || '').toLowerCase();
  return (
    slug === 'super-admin' ||
    slug === 'superadmin' ||
    name.includes('super admin') ||
    user.role_id === 1
  );
}

// ---------------------------------------------------------------------------
// RBAC menu access -> API access.
//
// roles.menu_access is the admin's explicit tick-box selection of admin
// menu hrefs. Ticking a menu must grant the APIs behind that section,
// not just show the sidebar item — otherwise a new custom role given
// "Purchases" opens the page and every fetch comes back Forbidden
// because the routes only knew legacy role names (Accounts/Admin/HR).
//
// Decision order everywhere below:
//   Super Admin                     -> always allowed (unchanged)
//   explicit selection (JSON array) -> ticked href decides, grant AND deny
//   NULL / missing selection        -> legacy role-name rules (unchanged,
//                                      existing roles keep today's access)
// ---------------------------------------------------------------------------

/** Admin menu hrefs that govern each API route group. */
export const MENU_ACCESS_GROUPS = {
  purchases: ['/admin/purchases', '/admin/purchases/other-house', '/admin/reports/party-ledger'],
  suppliers: ['/admin/suppliers', '/admin/purchases', '/admin/purchases/other-house'],
  products: ['/admin/products', '/admin/products/create'],
  orders: ['/admin/orders'],
  pos: ['/admin/pos'],
  users: ['/admin/users'],
  media: ['/admin/media'],
  settings: ['/admin/settings'],
  quickExplore: ['/admin/quick-explore', '/admin/settings'],
  finance: ['/admin/expenses', '/admin/reports', '/admin/reports/staff', '/admin/reports/branch', '/admin/reports/product', '/admin/reports/other-house'],
  inventory: ['/admin/inventory', '/admin/inventory/transfer', '/admin/branches'],
  approvals: ['/admin/approvals/purchase', '/admin/approvals/transfer', '/admin/approvals/sales', '/admin/approvals/users', '/admin/approvals'],
  purchaseApprovals: ['/admin/approvals/purchase', '/admin/approvals'],
  transferApprovals: ['/admin/approvals/transfer', '/admin/approvals'],
  salesApprovals: ['/admin/approvals/sales'],
  usersApprovals: ['/admin/approvals/users'],
} as const;

export type MenuAccessGroup = keyof typeof MENU_ACCESS_GROUPS;

/**
 * Tri-state menu decision: true = ticked (grant), false = explicit
 * selection without the tick (deny), null = no explicit selection, so
 * the caller must fall back to its legacy role rules. Super Admin is
 * always true. This is the helper for APIs that legacy rules DENY to
 * most roles (purchases, suppliers, settings) — a plain boolean would
 * wrongly grant them to every NULL-selection role.
 */
export function menuAccessDecision(
  user: User | null | undefined,
  hrefs: string | readonly string[]
): boolean | null {
  if (!user) return false;
  if (isSuperAdmin(user)) return true;
  const access = parseMenuAccess(user.menu_access);
  if (access === null) return null;
  const wanted = Array.isArray(hrefs) ? hrefs : [hrefs as string];
  return wanted.some((href) => access.includes(href));
}

/**
 * Gate check for APIs any staff role could already use (POS, orders):
 * explicit selection without the tick denies, ticked or NULL-selection
 * (legacy) allows. Do NOT use this to grant legacy-denied APIs — use
 * menuAccessDecision there so NULL keeps the legacy denial.
 */
export function hasMenuAccess(
  user: User | null | undefined,
  hrefs: string | readonly string[]
): boolean {
  return menuAccessDecision(user, hrefs) !== false;
}

/** Menu-group decision with a legacy fallback for NULL selections. */
export function canAccessMenuGroup(
  user: User | null | undefined,
  group: MenuAccessGroup,
  legacyAllowed: boolean
): boolean {
  const decision = menuAccessDecision(user, MENU_ACCESS_GROUPS[group]);
  return decision === null ? legacyAllowed : decision;
}

function legacyCanManagePurchases(user: User): boolean {
  const slug = (user.role_slug || '').toLowerCase().replace(/_/g, '-');
  const name = (user.role_name || '').toLowerCase();
  return (
    slug === 'admin' ||
    slug === 'accounts-manager' ||
    slug === 'account-manager' ||
    slug === 'hr' ||
    slug === 'hr-manager' ||
    slug === 'purchase-manager' ||
    name.includes('account') ||
    name.includes('admin') ||
    name.includes('hr') ||
    name.includes('purchase manager')
  );
}

/**
 * Full Management Authorization for Purchases & Procurement / Other House:
 * ticked Purchases (or Other House) menu, or legacy Accounts Manager,
 * Admin, HR Manager, Super Admin, Purchase Manager. The Purchases page
 * contains the ledger/settle tabs, so the tick grants manage level —
 * view-only would leave half the page Forbidden.
 */
export function canManagePurchases(user: User | null | undefined): boolean {
  if (!user) return false;
  return canAccessMenuGroup(user, 'purchases', legacyCanManagePurchases(user));
}

/**
 * Purchase Access Authorization: ticked Purchases menu, or legacy
 * managers plus Store/Shop Managers.
 */
export function canPurchaseProducts(user: User | null | undefined): boolean {
  if (!user) return false;
  const slug = (user.role_slug || '').toLowerCase().replace(/_/g, '-');
  const name = (user.role_name || '').toLowerCase();
  const legacy =
    legacyCanManagePurchases(user) ||
    slug === 'shop-manager' ||
    slug === 'store-manager' ||
    name.includes('shop manager') ||
    name.includes('store manager');
  return canAccessMenuGroup(user, 'purchases', legacy);
}

/** Suppliers: ticked Suppliers (or Purchases) menu, or legacy managers. */
export function canManageSuppliers(user: User | null | undefined): boolean {
  if (!user) return false;
  return canAccessMenuGroup(user, 'suppliers', legacyCanManagePurchases(user));
}

/**
 * Staff-user management (create staff, change status): Super Admin, or
 * a role explicitly ticked Users & Staff RBAC. Creating/editing ROLES
 * (the permission grant itself) stays Super-Admin-only in the roles
 * route, and menu-granted managers may not assign the Super Admin role
 * (guarded in the users route) — no privilege escalation.
 */
export function canManageUsers(user: User | null | undefined): boolean {
  if (!user) return false;
  if (isSuperAdmin(user)) return true;
  return menuAccessDecision(user, MENU_ACCESS_GROUPS.users) === true;
}

/** Site settings: ticked Site Settings menu, or legacy Super Admin/Admin. */
export function canChangeSiteSettings(user: User | null | undefined): boolean {
  if (!user) return false;
  const slug = (user.role_slug || '').toLowerCase().replace(/_/g, '-');
  return canAccessMenuGroup(user, 'settings', slug === 'super-admin' || slug === 'admin');
}

/** Quick Explore: its own menu tick (or Site Settings), legacy Admin/Super Admin. */
export function canManageQuickExplore(user: User | null | undefined): boolean {
  if (!user) return false;
  const slug = (user.role_slug || '').toLowerCase().replace(/_/g, '-');
  return canAccessMenuGroup(user, 'quickExplore', slug === 'super-admin' || slug === 'admin');
}

/**
 * Returns true if the user is strictly a Store/Shop Manager (can only purchase products, cannot manage company ledgers/settlements)
 */
export function isStoreManagerOnly(user: User | null | undefined): boolean {
  if (!user) return false;
  return canPurchaseProducts(user) && !canManagePurchases(user);
}

export function hasPermission(userRole: string, allowedRoles: string[]): boolean {
  if (userRole === 'super-admin') return true;
  return allowedRoles.includes(userRole);
}

export {
  isApprovalExemptAdmin,
  canApproveRequests,
  canApproveSection,
  approvalSectionForKind,
  APPROVAL_HREFS,
  needsApproval,
  canReviewRequest,
  type ApprovalSection,
} from './approvals-shared';
