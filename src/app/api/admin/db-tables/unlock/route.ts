import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import {
  DB_TABLES_COOKIE,
  DB_TABLES_UNLOCK_TTL_SECONDS,
  createDbTablesUnlockToken,
  isDbTablesUnlocked,
  verifyDbTablesPassword,
} from '@/lib/db-tables-lock';

export const dynamic = 'force-dynamic';

/**
 * Password gate for Database Tables (Super Admin + password).
 *   GET  -> { unlocked: boolean }
 *   POST { password } -> sets httpOnly unlock cookie (2 hours)
 *   POST { lock: true } -> clears the cookie
 * Change the password by replacing the SHA-256 hash in
 * src/lib/db-tables-lock.ts (see comment there).
 */

const MAX_FAILS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
const attempts = new Map<string, { fails: number; lockedUntil: number }>();

async function requireSuperAdmin(): Promise<NextResponse | null> {
  const user: any = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: staff sign-in required.' },
      { status: 401 }
    );
  }
  const slug = String(user.role_slug || '').toLowerCase().replace(/_/g, '-');
  const isSuperAdmin =
    slug === 'super-admin' ||
    slug === 'superadmin' ||
    String(user.role_name || '').toLowerCase().includes('super admin') ||
    user.role_id === 1;
  if (!isSuperAdmin) {
    return NextResponse.json(
      { success: false, error: 'Forbidden: Super Admin only.' },
      { status: 403 }
    );
  }
  return null;
}

export async function GET(req: NextRequest) {
  const denied = await requireSuperAdmin();
  if (denied) return denied;
  return NextResponse.json({
    unlocked: isDbTablesUnlocked(req.cookies.get(DB_TABLES_COOKIE)?.value),
  });
}

export async function POST(req: NextRequest) {
  const denied = await requireSuperAdmin();
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));

  if (body.lock) {
    const res = NextResponse.json({ unlocked: false });
    res.cookies.set(DB_TABLES_COOKIE, '', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    return res;
  }

  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'local';
  const now = Date.now();
  const entry = attempts.get(ip);
  if (entry && entry.lockedUntil > now) {
    const mins = Math.ceil((entry.lockedUntil - now) / 60000);
    return NextResponse.json(
      { success: false, error: `Too many wrong attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.` },
      { status: 429 }
    );
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || !verifyDbTablesPassword(password)) {
    const fails = (entry?.fails || 0) + 1;
    attempts.set(ip, {
      fails,
      lockedUntil: fails >= MAX_FAILS ? now + LOCKOUT_MS : 0,
    });
    return NextResponse.json(
      {
        success: false,
        error:
          fails >= MAX_FAILS
            ? 'Too many wrong attempts. Locked for 5 minutes.'
            : 'Wrong password.',
      },
      { status: fails >= MAX_FAILS ? 429 : 401 }
    );
  }

  attempts.delete(ip);
  const res = NextResponse.json({ unlocked: true });
  res.cookies.set(DB_TABLES_COOKIE, createDbTablesUnlockToken(), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: DB_TABLES_UNLOCK_TTL_SECONDS,
  });
  return res;
}
