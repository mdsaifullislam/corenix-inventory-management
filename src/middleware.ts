import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import productSlugs from './product-slugs';

interface JwtPayload {
  userId: number;
  email: string;
  roleId: number;
  roleSlug: string;
  type: 'staff' | 'customer';
  exp?: number;
}

// Verify the HS256 signature with WebCrypto (Edge runtime has no
// jsonwebtoken/node:crypto). Secret resolution mirrors src/lib/auth.ts:
// production fails closed when JWT_SECRET is unset/short; the dev fallback
// must stay byte-identical to the one in lib/auth.ts.
function jwtSecret(): string | null {
  const secret = process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    return secret && secret.length >= 32 ? secret : null;
  }
  return secret && secret.length >= 32
    ? secret
    : 'dev-only-insecure-secret-do-not-use-in-production';
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function verifyJwtPayload(token: string): Promise<JwtPayload | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const secret = jwtSecret();
    if (!secret) return null; // fail closed in production
    const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(parts[0])));
    if (header.alg !== 'HS256') return null;
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlToBytes(parts[2]) as BufferSource,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;
    const payload = JSON.parse(
      new TextDecoder().decode(base64UrlToBytes(parts[1]))
    ) as JwtPayload;
    if (payload.exp && Date.now() >= payload.exp * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}


const productSlugSet = new Set(productSlugs);

// Single-segment app routes that must never be treated as product slugs.
const RESERVED_SLUGS = new Set([
  'products', 'cart', 'checkout', 'search', 'login', 'register', 'account',
  'pc-builder', 'ups-calculator', 'emi-calculator', 'rma', 'stores',
  'complaint', 'categories', 'category', 'product', 'brand', 'admin',
  'api', 'uploads', 'p',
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

  const payload = await verifyJwtPayload(token);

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
