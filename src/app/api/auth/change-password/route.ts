import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { queryOrThrow } from '@/lib/db';
import { getAuthSession } from '@/lib/auth';
import { validateNewPassword } from '@/lib/password';
import { invalidatePasswordResetTokens } from '@/lib/password-reset';
import { checkRateLimit, clearFailures, clientIp, recordFailure } from '@/lib/rate-limit';

/**
 * Self-service password change for the signed-in staff/customer
 * account. Requires the current password (a stolen session cookie
 * alone cannot lock the owner out), enforces the new-password policy
 * (minimum 10 characters — see src/lib/password.ts), and invalidates
 * any outstanding password-reset links.
 *
 * Known limit: sessions are stateless 7-day JWTs with no token
 * version, so other already-issued sessions stay valid until they
 * expire; changing the password does not revoke them.
 */

const MAX_FAILS = 10;
const LOCKOUT_MS = 15 * 60 * 1000;

export async function POST(req: NextRequest) {
  try {
    const session = await getAuthSession();
    if (!session.authenticated || !session.user || !session.userType) {
      return NextResponse.json(
        { success: false, error: 'Please sign in to change your password.' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const currentPassword = (body.currentPassword || '').toString();
    const newPassword = (body.newPassword || body.password || '').toString();
    const confirmPassword = (body.confirmPassword || '').toString();

    const rateLimitKey = `change-password:${session.userType}:${session.user.id}:${clientIp(req)}`;
    const limit = checkRateLimit(rateLimitKey);
    if (limit.limited) {
      return NextResponse.json(
        { success: false, error: 'Too many attempts. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    if (!currentPassword) {
      return NextResponse.json(
        { success: false, error: 'Please enter your current password.' },
        { status: 400 }
      );
    }
    const policyError = validateNewPassword(newPassword);
    if (policyError) {
      return NextResponse.json({ success: false, error: policyError }, { status: 400 });
    }
    if (confirmPassword && newPassword !== confirmPassword) {
      return NextResponse.json(
        { success: false, error: 'Passwords do not match. Please re-enter.' },
        { status: 400 }
      );
    }
    if (newPassword === currentPassword) {
      return NextResponse.json(
        { success: false, error: 'New password must be different from your current password.' },
        { status: 400 }
      );
    }

    const table = session.userType === 'staff' ? 'users' : 'customers';
    const rows = await queryOrThrow<any[]>(
      `SELECT id, password_hash FROM ${table} WHERE id = ? AND status = 'active' LIMIT 1`,
      [session.user.id]
    );
    const account = rows?.[0];
    if (!account) {
      return NextResponse.json(
        { success: false, error: 'Please sign in to change your password.' },
        { status: 401 }
      );
    }

    const isMatch = await bcrypt.compare(currentPassword, account.password_hash);
    if (!isMatch) {
      recordFailure(rateLimitKey, MAX_FAILS, LOCKOUT_MS);
      return NextResponse.json(
        { success: false, error: 'Current password is incorrect.' },
        { status: 401 }
      );
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await queryOrThrow(`UPDATE ${table} SET password_hash = ? WHERE id = ?`, [
      passwordHash,
      account.id,
    ]);
    await invalidatePasswordResetTokens(session.userType, account.id);
    clearFailures(rateLimitKey);

    return NextResponse.json({
      success: true,
      message: 'Your password has been changed.',
    });
  } catch (error) {
    console.error('Change-password error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to change password. Please try again later.' },
      { status: 500 }
    );
  }
}
