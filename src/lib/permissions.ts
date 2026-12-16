import { User } from './types';

/**
 * Role checks are EXACT matches (after trimming, lower-casing and
 * normalising separators) against the seeded role slugs/names.
 *
 * Previously these helpers used substring matching on the role name
 * (name.includes('admin' | 'hr' | 'account')), so any custom role whose
 * name merely contained those letters — e.g. "HR Assistant", "Sub Admin",
 * "Accountant (Junior)" — silently inherited purchase/ledger rights, and
 * role_id 1 was super admin by position regardless of its slug. Both are
 * removed: a role now has exactly the rights its slug/name is listed for
 * below. Custom roles that relied on substring matching must be renamed to
 * (or re-slugged as) one of the exact roles to keep their access.
 */

export function normalizeRoleSlug(slug: string | null | undefined): string {
  // Collapse every separator run (including existing hyphens) so slug
  // 'super--admin' and name 'Super--Admin' normalise identically; the
  // previous version left '--' in slugs, so which field carried the
  // variant decided access.
  return (slug || '')
    .trim()
    .toLowerCase()
    .replace(/[-_\s]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Canonical identity keys for a role's name and slug, in one namespace.
 * Role creation must reject a new role whose canonical keys intersect an
 * existing role's: name 'Super-Admin' with slug 'super-admin-readonly'
 * differs from the seeded role in both raw fields, yet normalises to
 * the same 'super-admin' key and would pass isSuperAdmin(). Comparing
 * raw LOWER(name)/LOWER(slug) misses exactly that collision.
 */
export function roleCanonicalKeys(
  name: string | null | undefined,
  slug: string | null | undefined
): string[] {
  const keys = new Set<string>();
  const fromName = normalizeRoleName(name).replace(/ /g, '-');
  const fromSlug = normalizeRoleSlug(slug);
  if (fromName) keys.add(fromName);
  if (fromSlug) keys.add(fromSlug);
  return [...keys];
}

export function normalizeRoleName(name: string | null | undefined): string {
  return (name || '').trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
}

type RoleCarrier = Pick<User, 'role_slug' | 'role_name'> | null | undefined;

export function roleMatches(
  user: RoleCarrier,
  slugs: readonly string[],
  names: readonly string[]
): boolean {
  if (!user) return false;
  const slug = normalizeRoleSlug(user.role_slug);
  const name = normalizeRoleName(user.role_name);
  return (
    (slug !== '' && slugs.includes(slug)) || (name !== '' && names.includes(name))
  );
}

const SUPER_ADMIN_SLUGS = ['super-admin', 'superadmin'] as const;
const SUPER_ADMIN_NAMES = ['super admin', 'superadmin'] as const;

export function isSuperAdmin(user: RoleCarrier): boolean {
  return roleMatches(user, SUPER_ADMIN_SLUGS, SUPER_ADMIN_NAMES);
}

const ADMIN_SLUGS = ['admin'] as const;
const ADMIN_NAMES = ['admin'] as const;

/** Super Admin or Admin (exact match on slug or name, as above). */
export function isAdminOrSuperAdmin(user: RoleCarrier): boolean {
  if (!user) return false;
  if (isSuperAdmin(user)) return true;
  return roleMatches(user, ADMIN_SLUGS, ADMIN_NAMES);
}

/**
 * Full Management Authorization for Purchases & Procurement / Other House / Suppliers:
 * Allowed: Accounts Manager, Admin, HR Manager, Super Admin, Purchase Manager
 */
const PURCHASE_MANAGER_SLUGS = [
  'admin',
  'accounts-manager',
  'account-manager',
  'hr',
  'hr-manager',
  'purchase-manager',
] as const;
const PURCHASE_MANAGER_NAMES = [
  'admin',
  'accounts manager',
  'account manager',
  'hr',
  'hr manager',
  'purchase manager',
] as const;

export function canManagePurchases(user: RoleCarrier): boolean {
  if (!user) return false;
  if (isSuperAdmin(user)) return true;
  return roleMatches(user, PURCHASE_MANAGER_SLUGS, PURCHASE_MANAGER_NAMES);
}

/**
 * Purchase Access Authorization:
 * Allowed to purchase/procure products: Accounts Manager, Admin, HR, Super Admin, Purchase Manager, and Store/Shop Managers.
 */
const STORE_MANAGER_SLUGS = ['shop-manager', 'store-manager'] as const;
const STORE_MANAGER_NAMES = ['shop manager', 'store manager'] as const;

export function canPurchaseProducts(user: RoleCarrier): boolean {
  if (!user) return false;
  if (canManagePurchases(user)) return true;
  return roleMatches(user, STORE_MANAGER_SLUGS, STORE_MANAGER_NAMES);
}

/**
 * Returns true if the user is strictly a Store/Shop Manager (can only purchase products, cannot manage company ledgers/settlements)
 */
export function isStoreManagerOnly(user: RoleCarrier): boolean {
  if (!user) return false;
  return canPurchaseProducts(user) && !canManagePurchases(user);
}

const HR_OR_ADMIN_SLUGS = ['admin', 'hr', 'hr-manager'] as const;
const HR_OR_ADMIN_NAMES = ['admin', 'hr', 'hr manager'] as const;

export function isHrOrAdmin(user: RoleCarrier): boolean {
  if (!user) return false;
  if (isSuperAdmin(user)) return true;
  return roleMatches(user, HR_OR_ADMIN_SLUGS, HR_OR_ADMIN_NAMES);
}

export function hasPermission(userRole: string, allowedRoles: string[]): boolean {
  const role = normalizeRoleSlug(userRole);
  if (role === '') return false;
  if ((SUPER_ADMIN_SLUGS as readonly string[]).includes(role)) return true;
  return allowedRoles.some((allowed) => normalizeRoleSlug(allowed) === role);
}
