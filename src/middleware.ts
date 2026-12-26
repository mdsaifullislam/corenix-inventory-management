import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import productSlugs from './product-slugs';
import { verifyJwtHs256 } from './lib/jwt-edge';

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


const productSlugSet = new Set(productSlugs);

// Single-segment app routes that must never be treated as product slugs.
const RESERVED_SLUGS = new Set([
  'products', 'cart', 'checkout', 'search', 'login', 'register', 'account',
  'pc-builder', 'ups-calculator', 'emi-calculator', 'rma', 'stores',
  'complaint', 'categories', 'category', 'product', 'brand', 'brands', 'admin', 'offer',
  'api', 'uploads', 'p', 'compare', 'wishlist',
]);

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Only protect /admin and /api/admin routes
  const isAdminPage = pathname.startsWith('/admin');
  const isAdminApi = pathname.startsWith('/api/admin');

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
    return NextResponse.next();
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

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/admin/:path*',
    '/api/admin/:path*',
    // Storefront pages (for the product rewrite above); skips API routes,
    // Next internals and any path containing a dot (files, sitemap, robots).
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)',
  ],
};
