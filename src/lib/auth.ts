import jwt from 'jsonwebtoken';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { queryOne } from './db';
import { User } from './types';
import { isSuperAdmin } from './permissions';
import { cartIdentityFromDecoded, type CartIdentity } from './cart-tracking-shared';
import { ensureRoleMenuAccessColumn } from './menu-access';
import { canAccessApiMenu, canAccessMenuHrefs } from './menu-api-access';

/**
 * No fallback secret: this repo is public, so a hardcoded fallback would
 * let anyone forge staff tokens (including super-admin). Fail closed
 * when JWT_SECRET is unset. Read lazily so importing this module (e.g.
 * during `next build`) never throws — only signing/verifying does.
 */
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error(
      'JWT_SECRET is not set. Add JWT_SECRET=<long random string> to .env.local and restart the server. Auth is disabled until then.'
    );
  }
  return secret;
}

export interface TokenPayload {
  userId: number;
  email: string;
  roleId: number;
  roleSlug: string;
  branchId?: number | null;
  type: 'staff' | 'customer';
}

export function signToken(payload: TokenPayload): string {
  // Throws a clear error if JWT_SECRET is unset (fail closed).
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '7d' });
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    // Pin HS256 so alg=none / algorithm-confusion tokens never verify.
    return jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
    }) as TokenPayload;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('JWT_SECRET is not set')) {
      // Fail closed, but don't crash every page render — log loudly.
      console.error(`[auth] ${err.message}`);
    }
    return null;
  }
}

/**
 * Staff row incl. the role's RBAC menu selection (roles.menu_access).
 * The column is ensured first; if the app DB user cannot add it
 * (postgres-owned roles table, script not run yet) we select without
 * it and menu_access comes back undefined = unrestricted, so nobody
 * is locked out by a missing column.
 */
// Per-request memoised: the server admin layout gate, the page and
// its API guard may all resolve the same staff row in one request.
const fetchStaffUser = cache(async (userId: number): Promise<any | null> => {
  const hasMenuAccess = await ensureRoleMenuAccessColumn().catch(() => false);
  const user = await queryOne<any>(
    `SELECT u.id, u.name, u.email, u.phone, u.role_id, r.name as role_name, r.slug as role_slug,
            ${hasMenuAccess ? 'r.menu_access,' : 'NULL as menu_access,'}
            u.branch_id, b.name as branch_name, b.code as branch_code, u.status, u.avatar
     FROM users u
     JOIN roles r ON u.role_id = r.id
     LEFT JOIN branches b ON u.branch_id = b.id
     WHERE u.id = ? AND u.status = 'active'`,
    [userId]
  );
  return user || null;
});

export async function getCurrentUser(): Promise<User | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get('corenix_token')?.value;
  if (!token) return null;

  const decoded = verifyToken(token);
  if (!decoded) return null;

  if (decoded.type === 'staff') {
    const user = await fetchStaffUser(decoded.userId);
    if (!user) return null;
    // RBAC menu-tick enforcement for API routes: middleware stamps
    // the real pathname + method on every admin/staff-API request
    // (overwriting any client-supplied value), and the map in
    // menu-api-access.ts says which ticked menu governs it. NULL
    // selection = unrestricted, [] = none, Super Admin bypasses
    // (Admin: approvals/edit only). Without this, an empty-selection
    // role could call products / finance / expenses / transfers /
    // customer APIs directly even though every menu is hidden —
    // most routes only checked "is staff". Admin PAGE paths and
    // public APIs have no rule and return the user unchanged (the
    // server admin layout gates pages; /api/auth/me uses
    // getAuthSession, so a no-menu role still gets its session and
    // the no-access screen). Denied staff resolve as null, so each
    // route's existing 401/403 guard fires.
    try {
      const headerStore = await headers();
      const pathname = headerStore.get('x-corenix-pathname');
      if (
        pathname &&
        pathname.startsWith('/api/') &&
        !canAccessApiMenu(user, pathname, headerStore.get('x-corenix-method'))
      ) {
        return null;
      }
    } catch {
      // No request headers (internal call): session check above stands.
    }
    return user;
  }

  return null;
}

/**
 * Route guard for API routes: returns the signed-in staff user, or null
 * if there is no valid staff session (missing/forged/expired token,
 * customer token, or the staff account is no longer active — the DB is
 * re-checked via getCurrentUser, so revoked staff lose access even
 * with an unexpired token).
 *
 * Usage:
 *   const user = await requireStaff();
 *   if (!user) {
 *     return NextResponse.json(
 *       { success: false, error: 'Unauthorized: staff sign-in required.' },
 *       { status: 401 }
 *     );
 *   }
 */
export async function requireStaff(): Promise<User | null> {
  try {
    // getCurrentUser() already applies the RBAC menu-tick map for
    // API paths (see above), so a role without the governing menu
    // tick resolves as null here exactly like an anonymous caller.
    return await getCurrentUser();
  } catch {
    return null;
  }
}

/** Menu-tick check against an explicit href list (see menu-api-access). */
export { canAccessMenuHrefs };

/**
 * Like requireStaff(), but additionally requires the Super Admin role
 * (same definition as isSuperAdmin in src/lib/permissions.ts).
 * Returns null for both unauthenticated and non-super-admin staff;
 * use requireStaff() + isSuperAdmin(user) if a route needs to tell
 * 401 apart from 403.
 */
export async function requireSuperAdmin(): Promise<User | null> {
  const user = await requireStaff();
  return user && isSuperAdmin(user) ? user : null;
}

export async function getCurrentCustomer(): Promise<any | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get('corenix_cust_token')?.value || cookieStore.get('corenix_token')?.value;
  if (!token) return null;

  const decoded = verifyToken(token);
  if (!decoded || decoded.type !== 'customer') return null;

  const customer = await queryOne<any>(
    `SELECT id, name, email, phone, is_verified, reward_points, status, created_at
     FROM customers
     WHERE id = ? AND status = 'active'`,
    [decoded.userId]
  );
  return customer || null;
}

/**
 * Who is attached to a cart sync: a logged-in customer, a logged-in
 * staff/admin user, or neither (guest). Staff login clears the
 * customer cookie and issues a type 'staff' token, which
 * getCurrentCustomer() rightly rejects — so cart tracking must check
 * both cookies or a staff member's own cart shows as Guest in Admin.
 * Ids are re-checked against the DB (active accounts only).
 */
export async function getCartIdentity(): Promise<CartIdentity> {
  const cookieStore = await cookies();
  const decodedList = [
    cookieStore.get('corenix_cust_token')?.value,
    cookieStore.get('corenix_token')?.value,
  ].map((token) => (token ? verifyToken(token) : null));
  const identity = cartIdentityFromDecoded(decodedList);
  if (identity.customerId) {
    const customer = await queryOne<any>(
      `SELECT id FROM customers WHERE id = ? AND status = 'active'`,
      [identity.customerId]
    );
    if (!customer) identity.customerId = null;
  }
  if (identity.staffUserId) {
    const staff = await queryOne<any>(
      `SELECT id FROM users WHERE id = ? AND status = 'active'`,
      [identity.staffUserId]
    );
    if (!staff) identity.staffUserId = null;
  }
  return identity;
}

/**
 * Beacon guard (visitor/product-view analytics): is this request from
 * a signed-in, still-active staff account? Only the staff cookie is
 * checked — getCartIdentity() also verifies the customer cookie and
 * re-checks the customer row, which the beacons never use, and they
 * fire on every storefront page view. Guests and customers (no staff
 * cookie, or a customer-type token in it) cost zero DB queries; staff
 * cost one indexed lookup, same active-account rule as elsewhere.
 */
export async function hasActiveStaffSession(): Promise<boolean> {
  const cookieStore = await cookies();
  // Same cookie pair getCartIdentity() inspected, so a staff token is
  // recognised wherever it was presented; customer tokens are ignored.
  const decoded = [
    cookieStore.get('corenix_token')?.value,
    cookieStore.get('corenix_cust_token')?.value,
  ]
    .map((token) => (token ? verifyToken(token) : null))
    .find((d) => d?.type === 'staff');
  if (!decoded) return false;
  const staff = await queryOne<any>(
    `SELECT id FROM users WHERE id = ? AND status = 'active'`,
    [decoded.userId]
  );
  return Boolean(staff);
}

interface CachedSession {
  data: {
    authenticated: boolean;
    userType: 'staff' | 'customer' | null;
    user: any | null;
  };
  expiresAt: number;
}

const sessionCache = new Map<string, CachedSession>();

export async function getAuthSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get('corenix_token')?.value || cookieStore.get('corenix_cust_token')?.value;
  if (!token) {
    return {
      authenticated: false,
      userType: null,
      user: null,
    };
  }

  const now = Date.now();
  // Staff sessions are never cached: menu_access (and role/status) must
  // reflect an admin's permission edit on the very next request, not up
  // to 20s later. Only customer sessions use the cache below.
  const decodedEarly = verifyToken(token);
  const cached = decodedEarly?.type === 'staff' ? undefined : sessionCache.get(token);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  // Prune cache if it gets large
  if (sessionCache.size > 200) {
    for (const [k, v] of sessionCache.entries()) {
      if (v.expiresAt <= now) sessionCache.delete(k);
    }
  }

  const decoded = decodedEarly;
  let sessionResult: { authenticated: boolean; userType: 'staff' | 'customer' | null; user: any | null } = {
    authenticated: false,
    userType: null,
    user: null,
  };

  if (decoded?.type === 'staff') {
    const staff = await fetchStaffUser(decoded.userId);
    if (staff) {
      sessionResult = { authenticated: true, userType: 'staff', user: staff };
    }
  } else if (decoded?.type === 'customer') {
    const customer = await queryOne<any>(
      `SELECT id, name, email, phone, is_verified, reward_points, status, created_at
       FROM customers
       WHERE id = ? AND status = 'active'`,
      [decoded.userId]
    );
    if (customer) {
      sessionResult = { authenticated: true, userType: 'customer', user: customer };
    }
  }

  // Cache customer sessions for 20 seconds; staff always re-read from
  // the DB so role/menu_access edits apply immediately (see above).
  if (sessionResult.userType !== 'staff') {
    sessionCache.set(token, { data: sessionResult, expiresAt: now + 20000 });
  }
  return sessionResult;
}

export {
  hasPermission,
  hasMenuAccess,
  MENU_ACCESS_GROUPS,
  menuAccessDecision,
  canAccessMenuGroup,
  isSuperAdmin,
  canManagePurchases,
  canPurchaseProducts,
  canManageSuppliers,
  canManageUsers,
  canChangeSiteSettings,
  canManageQuickExplore,
  isStoreManagerOnly,
} from './permissions';



