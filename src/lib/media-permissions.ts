import type { User } from './types';
import { isSuperAdmin, menuAccessDecision, MENU_ACCESS_GROUPS } from './permissions';

// ---------------------------------------------------------------------------
// Media (Image Manager) RBAC — pure, testable role checks.
//
// Same fuzzy-matching style as src/lib/permissions.ts: roles are matched on
// role_slug (lowercased, "_" / spaces normalised to "-") and role_name
// (lowercased), because role rows are admin-editable data, not an enum.
//
// Canonical media tiers (see MEDIA_SYSTEM.md § RBAC matrix):
//   super-admin      everything, including permanent delete
//   admin            everything except permanent delete
//   product-manager  view / upload / edit / delete (soft) / manage folders
//   content-manager  view / upload / edit / delete (soft) / manage folders
//   viewer           view only
//
// The Dec-2026 database has no product-manager / content-manager / viewer
// role rows yet — those tiers activate automatically if/when such roles are
// created in Admin → Roles, with no code change. Existing roles that are
// media-adjacent map onto a tier (seo-manager → content-manager,
// inventory-manager → product-manager, web developer → content-manager);
// every other signed-in staff role (shop-manager, shop-staff,
// purchase-manager, rma-manager, technician, accounts-manager, hr-manager,
// operator, …) falls through to view-only. That is a deliberate tightening:
// today any staff session can upload/delete media (requireStaff only), so
// wiring these checks into the media routes can only remove access, never
// grant new access to a role that did not already have it.
//
// These functions only decide; they do no I/O and never throw. Callers
// (API routes) still authenticate first (requireStaff → 401) and then use
// these for authorisation (→ 403). Hiding buttons in the UI is cosmetic —
// the route check is the enforcement.
// ---------------------------------------------------------------------------

/** The slice of a staff user these checks need. Partial so tests and
 *  session-shaped objects can pass just the role fields. */
export type MediaPermissionUser =
  | Partial<Pick<User, 'role_id' | 'role_name' | 'role_slug' | 'menu_access'>>
  | null
  | undefined;

export type MediaRoleTier =
  | 'super-admin'
  | 'admin'
  | 'product-manager'
  | 'content-manager'
  | 'viewer'
  | 'other-staff';

export interface MediaPermissions {
  view: boolean;
  upload: boolean;
  edit: boolean;
  /** Soft delete (move to trash / detach). Reversible. */
  delete: boolean;
  /** Permanent delete (purge bytes). Irreversible. Super Admin only. */
  permanentDelete: boolean;
  manageFolders: boolean;
}

function normalisedSlug(user: MediaPermissionUser): string {
  return (user?.role_slug || '').toLowerCase().trim().replace(/[_\s]+/g, '-');
}

function normalisedName(user: MediaPermissionUser): string {
  return (user?.role_name || '').toLowerCase().trim();
}

/**
 * Resolve a staff user to their media tier, or null when there is no
 * usable role signal at all (anonymous / customer / malformed session).
 * Order matters: super-admin and admin are checked before the manager
 * tiers so e.g. "Product Admin" is an admin, not a product-manager.
 */
export function mediaRoleTier(user: MediaPermissionUser): MediaRoleTier | null {
  if (!user) return null;
  // isSuperAdmin also covers role_id === 1, matching permissions.ts.
  if (isSuperAdmin(user as User)) return 'super-admin';

  // RBAC menu grant: ticking Image Manager gives full media management
  // (upload/edit/delete/folders; permanent delete stays Super Admin).
  // Grant-only — unticked keeps the legacy tier, because the media
  // picker is embedded in product/banner/offer forms whose roles may
  // not have the Image Manager menu ticked separately.
  if (menuAccessDecision(user as User, MENU_ACCESS_GROUPS.media) === true) {
    return 'product-manager';
  }

  const slug = normalisedSlug(user);
  const name = normalisedName(user);
  if (!slug && !name && !user.role_id) return null;

  const slugHas = (...parts: string[]) => parts.some((p) => slug.includes(p));
  const nameHas = (...parts: string[]) => parts.some((p) => name.includes(p));

  if (
    slug === 'admin' ||
    slug === 'administrator' ||
    slug.endsWith('-admin') ||
    name === 'admin' ||
    nameHas('administrator')
  ) {
    return 'admin';
  }

  if (
    (slugHas('product') && slugHas('manager', 'editor', 'admin')) ||
    nameHas('product manager', 'product editor') ||
    // Existing Dec-2026 role: warehouse/stock owner, product-adjacent.
    slug === 'inventory-manager' ||
    nameHas('inventory manager')
  ) {
    return 'product-manager';
  }

  if (
    (slugHas('content') && slugHas('manager', 'editor', 'admin', 'writer')) ||
    nameHas('content manager', 'content editor') ||
    // Existing Dec-2026 roles that own storefront content / imagery.
    slug === 'seo-manager' ||
    nameHas('seo manager') ||
    slugHas('web-developer', 'developer') ||
    nameHas('web developer')
  ) {
    return 'content-manager';
  }

  if (slug === 'viewer' || slug === 'view-only' || slug === 'read-only' || name === 'viewer' || nameHas('view only', 'read only')) {
    return 'viewer';
  }

  // Any other authenticated staff role: view-only (see header note).
  return 'other-staff';
}

const TIER_PERMISSIONS: Record<MediaRoleTier, MediaPermissions> = {
  'super-admin': { view: true, upload: true, edit: true, delete: true, permanentDelete: true, manageFolders: true },
  admin: { view: true, upload: true, edit: true, delete: true, permanentDelete: false, manageFolders: true },
  'product-manager': { view: true, upload: true, edit: true, delete: true, permanentDelete: false, manageFolders: true },
  'content-manager': { view: true, upload: true, edit: true, delete: true, permanentDelete: false, manageFolders: true },
  viewer: { view: true, upload: false, edit: false, delete: false, permanentDelete: false, manageFolders: false },
  'other-staff': { view: true, upload: false, edit: false, delete: false, permanentDelete: false, manageFolders: false },
};

/** Full permission set for a user — handy for shaping UI affordances. */
export function getMediaPermissions(user: MediaPermissionUser): MediaPermissions {
  const tier = mediaRoleTier(user);
  if (!tier) {
    return { view: false, upload: false, edit: false, delete: false, permanentDelete: false, manageFolders: false };
  }
  return { ...TIER_PERMISSIONS[tier] };
}

/** Browse the Image Manager / media picker (read-only listing + search). */
export function canViewMedia(user: MediaPermissionUser): boolean {
  return getMediaPermissions(user).view;
}

/** Upload new images (Image Manager, product form, picker, rich text). */
export function canUploadMedia(user: MediaPermissionUser): boolean {
  return getMediaPermissions(user).upload;
}

/** Rename, move between folders, edit alt text / title / metadata. */
export function canEditMedia(user: MediaPermissionUser): boolean {
  return getMediaPermissions(user).edit;
}

/** Soft-delete an image (trash / detach). Reversible; not a purge. */
export function canDeleteMedia(user: MediaPermissionUser): boolean {
  return getMediaPermissions(user).delete;
}

/**
 * Permanently purge an image's stored bytes. Super Admin only — this is
 * the one irreversible media action, and product/category/banner rows may
 * still reference the URL, so it stays with the platform owner.
 */
export function canPermanentDelete(user: MediaPermissionUser): boolean {
  return getMediaPermissions(user).permanentDelete;
}

/**
 * Create / rename / move / delete (empty, non-system) media folders.
 * Note: system folders (media_folders.is_system = 1 — Products, Banners,
 * Brands, Categories, the category tree, …) must additionally be refused
 * by the API regardless of this check; folder structure is load-bearing
 * for the auto-filing rules in MEDIA_SYSTEM.md.
 */
export function canManageFolders(user: MediaPermissionUser): boolean {
  return getMediaPermissions(user).manageFolders;
}
