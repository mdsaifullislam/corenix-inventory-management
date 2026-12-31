import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import productSlugs from './product-slugs';
import { verifyJwtHs256 } from './lib/jwt-edge';
import { parseFeatureToggles, type FeatureKey } from './lib/format';
import { featureForPath, FEATURE_LABELS } from './lib/feature-routes';

interface JwtPayload extends Record<string, unknown> {
  userId: number;
  email: string;
  roleId: number;
  roleSlug: string;
  type: 'staff' | 'customer';
  exp?: number;
}

let warnedMissingSecret = false;

/**
 * Verify the staff token's HMAC-SHA256 signature + expiry (edge-safe
 * WebCrypto — see src/lib/jwt-edge.ts). Previously this only
 * base64-decoded the payload, so a hand-forged "super-admin" cookie
 * opened /admin. Fails closed when JWT_SECRET is not configured.
 */
async function verifyStaffToken(token: string): Promise<JwtPayload | null> {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    if (!warnedMissingSecret) {
      warnedMissingSecret = true;
      console.error(
        '[middleware] JWT_SECRET is not set — admin access is disabled (fail closed). Set JWT_SECRET in .env.local and restart.'
      );
    }
    return null;
  }
  return verifyJwtHs256<JwtPayload>(token, secret);
}


// ---------------------------------------------------------------------------
// Feature toggles (Admin → Site Settings → feature_toggles JSON).
// Middleware cannot query the DB (edge), so it reads the public
// site-settings endpoint with a 30s module cache and fails OPEN on
// any error/timeout: the authoritative blocks are the server-side
// layout guards (pages: 404 / plain message) and API guards
// (feature-guard.ts), which run regardless. Middleware only adds an
// early 403 for mapped API routes. /admin/settings and the
// site-settings APIs are never gated (featureForPath returns null),
// so an admin can always re-enable a module. All-on default = no
// behaviour change.
// ---------------------------------------------------------------------------
let featureCache: { toggles: Record<FeatureKey, boolean>; at: number } | null = null;
let featureInFlight: Promise<Record<FeatureKey, boolean> | null> | null = null;
const FEATURE_CACHE_MS = 30_000;

async function fetchFeatureToggles(origin: string): Promise<Record<FeatureKey, boolean> | null> {
  if (featureCache && Date.now() - featureCache.at < FEATURE_CACHE_MS) {
    return featureCache.toggles;
  }
  if (featureInFlight) return featureInFlight;
  featureInFlight = (async () => {
    try {
      const res = await fetch(`${origin}/api/site-settings`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) return featureCache?.toggles || null;
      const data = await res.json().catch(() => null);
      const toggles = parseFeatureToggles(data?.settings?.feature_toggles);
      featureCache = { toggles, at: Date.now() };
      return toggles;
    } catch {
      return featureCache?.toggles || null; // fail open; server guards still block
    } finally {
      featureInFlight = null;
    }
  })();
  return featureInFlight;
}

async function featureApiBlock(request: NextRequest): Promise<NextResponse | null> {
  const { pathname } = request.nextUrl;
  if (!pathname.startsWith('/api/')) return null;
  const feature = featureForPath(pathname);
  if (!feature) return null;
  const toggles = await fetchFeatureToggles(request.nextUrl.origin);
  if (!toggles || toggles[feature]) return null;
  return NextResponse.json(
    {
      success: false,
      error: `${FEATURE_LABELS[feature]} is disabled. An admin can re-enable it in Admin → Site Settings.`,
      feature,
    },
    { status: 403 }
  );
}

const productSlugSet = new Set(productSlugs);

// Single-segment app routes that must never be treated as product slugs.
const RESERVED_SLUGS = new Set([
  'products', 'cart', 'checkout', 'search', 'login', 'register', 'account',
  'pc-builder', 'ups-calculator', 'emi-calculator', 'rma', 'stores',
  'complaint', 'categories', 'category', 'product', 'brand', 'brands', 'admin', 'offer',
  'api', 'uploads', 'p', 'compare', 'wishlist', 'forgot-password', 'reset-password',
]);

/**
 * Stamp the real pathname + method for server-side RBAC menu-access
 * enforcement (requireStaff + the server admin layout gate read
 * these; see src/lib/menu-api-access.ts). Always overwritten here so
 * a client cannot spoof a ticked section's path while calling an
 * unticked section's API. Only admin pages and staff APIs are
 * stamped; everywhere else the headers are stripped.
 */
function nextWithMenuStamp(request: NextRequest, stamp: boolean): NextResponse {
  const requestHeaders = new Headers(request.headers);
  if (stamp) {
    requestHeaders.set('x-corenix-pathname', request.nextUrl.pathname);
    requestHeaders.set('x-corenix-method', request.method);
  } else {
    requestHeaders.delete('x-corenix-pathname');
    requestHeaders.delete('x-corenix-method');
  }
  return NextResponse.next({ request: { headers: requestHeaders } });
}

const STAFF_API_PREFIXES = ['/api/products', '/api/brands', '/api/categories', '/api/pdf'];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Only protect /admin and /api/admin routes
  const isAdminPage = pathname === '/admin' || pathname.startsWith('/admin/');
  const isAdminApi = pathname.startsWith('/api/admin');
  // Staff APIs outside /api/admin (product/brand/category mutations,
  // PDFs): public GETs stay public, so no token gate here — the stamp
  // lets requireStaff() apply the menu-tick map inside the route.
  const isStaffApi = STAFF_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix + '/')
  );

  // Storefront: published product pages live at /<slug> but are served by
  // the edge-cached static route /p/<slug> through a transparent rewrite
  // (the address bar keeps /<slug>). Anything not in the build's slug
  // manifest — categories, CMS pages, brand-new products — falls through
  // to the dynamic /[slug] route unchanged.
  if (request.method === 'GET' && !isAdminPage && !isAdminApi) {
    try {
      const seg = pathname.slice(1);
      if (
        seg &&
        !seg.includes('/') &&
        !seg.includes('.') &&
        !RESERVED_SLUGS.has(seg) &&
        productSlugSet.has(seg)
      ) {
        const url = request.nextUrl.clone();
        url.pathname = `/p/${seg}`;
        return NextResponse.rewrite(url);
      }
    } catch {
      // Never let the rewrite break the storefront.
    }
  }

  if (!isAdminPage && !isAdminApi) {
    // Public feature APIs (pc-builder, compare, rma, …): early 403
    // when the module is toggled off. Pages fall through to their
    // layout guards for a proper 404 / disabled message.
    const blocked = await featureApiBlock(request);
    if (blocked) return blocked;
    return nextWithMenuStamp(request, isStaffApi);
  }

  // Check staff token
  const token = request.cookies.get('corenix_token')?.value;

  if (!token) {
    if (isAdminApi) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Staff authentication required.' },
        { status: 401 }
      );
    }
    const loginUrl = new URL('/account', request.url);
    loginUrl.searchParams.set('mode', 'login');
    loginUrl.searchParams.set('redirect', pathname);
    loginUrl.searchParams.set('error', 'admin_access_required');
    return NextResponse.redirect(loginUrl);
  }

  const payload = await verifyStaffToken(token);

  // Validate payload: must be staff and not customer
  if (!payload || payload.type !== 'staff' || payload.roleSlug === 'customer' || !payload.userId) {
    if (isAdminApi) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Admin / Staff role privileges required.' },
        { status: 403 }
      );
    }
    const loginUrl = new URL('/account', request.url);
    loginUrl.searchParams.set('mode', 'login');
    loginUrl.searchParams.set('error', 'unauthorized_staff_only');
    return NextResponse.redirect(loginUrl);
  }

  // Authenticated staff: disabled-module admin APIs 403 here too
  // (after auth, so toggle state is not leaked to anonymous calls).
  if (isAdminApi) {
    const blocked = await featureApiBlock(request);
    if (blocked) return blocked;
  }

  return nextWithMenuStamp(request, true);
}

export const config = {
  matcher: [
    '/admin/:path*',
    '/api/admin/:path*',
    // Public feature-module APIs (early toggle block above).
    '/api/pc-builder',
    '/api/quote/pdf',
    '/api/products/compare',
    '/api/products/wishlist',
    '/api/products/:id/reviews',
    '/api/products/:id/view',
    '/api/rma',
    '/api/complaints',
    '/api/emi-config',
    '/api/newsletter',
    '/api/analytics/pageview',
    // Staff APIs outside /api/admin: menu-tick stamp for requireStaff
    // (public GETs on these prefixes stay public — no token gate).
    '/api/products/:path*',
    '/api/brands',
    '/api/categories/:path*',
    '/api/pdf/:path*',
    // Storefront pages (for the product rewrite above); skips API routes,
    // Next internals and any path containing a dot (files, sitemap, robots).
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)',
  ],
};
