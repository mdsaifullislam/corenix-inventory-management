import { NextRequest, NextResponse } from 'next/server';
import { consumePasswordResetToken } from '@/lib/password-reset';
import { validateNewPassword } from '@/lib/password';
import { checkRateLimit, clientIp, recordFailure } from '@/lib/rate-limit';

/**
 * Redeem a password reset token (single-use, 1-hour expiry; see
 * src/lib/password-reset.ts). Failed attempts are rate-limited per
 * IP so token guessing is throttled on top of the token's 256-bit
 * entropy. A policy failure (password too short) does NOT consume
 * the token — the user can fix the password and resubmit the link.
 */

const MAX_FAILS = 10;
const LOCKOUT_MS = 15 * 60 * 1000;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const token = (body.token || '').toString();
    const password = (body.password || '').toString();
    const confirmPassword = (body.confirmPassword || '').toString();

    const rateLimitKey = `reset-password:${clientIp(req)}`;
    const limit = checkRateLimit(rateLimitKey);
    if (limit.limited) {
      return NextResponse.json(
        { success: false, error: 'Too many attempts. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    const policyError = validateNewPassword(password);
    if (policyError) {
      return NextResponse.json({ success: false, error: policyError }, { status: 400 });
    }
    if (confirmPassword && password !== confirmPassword) {
      return NextResponse.json(
        { success: false, error: 'Passwords do not match. Please re-enter.' },
        { status: 400 }
      );
    }

    const result = await consumePasswordResetToken(token, password);
    if (!result.ok) {
      if (result.status === 400) recordFailure(rateLimitKey, MAX_FAILS, LOCKOUT_MS);
      return NextResponse.json(
        { success: false, error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Your password has been reset. Please sign in with your new password.',
      redirect: '/account',
    });
  } catch (error) {
    console.error('Reset-password error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to reset password. Please try again later.' },
      { status: 500 }
    );
  }
}
