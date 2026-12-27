import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import {
  createPasswordResetToken,
  deliverPasswordResetLink,
  findResetAccount,
  passwordResetLink,
} from '@/lib/password-reset';
import { checkRateLimit, clientIp, recordFailure } from '@/lib/rate-limit';

/**
 * Request a password reset link.
 *
 * The response is deliberately identical whether the email belongs to
 * an account, belongs to a deactivated account, or does not exist at
 * all, so this endpoint cannot be used to enumerate registered
 * emails. Rate limits are recorded for every request (existing
 * account or not) for the same reason. The raw token is never
 * returned in production; see src/lib/password-reset.ts for the
 * dev-only return flag and the SMTP delivery seam.
 */

const GENERIC_MESSAGE =
  'If an account exists for that email address, a password reset link has been sent. ' +
  'The link expires in 1 hour. If you do not receive it, check your spam folder or contact the shop.';

// At most 10 requests per IP per hour, and 5 per email address per
// hour (stops reset-link spam aimed at one inbox from many IPs).
const IP_MAX_PER_HOUR = 10;
const EMAIL_MAX_PER_HOUR = 5;
const WINDOW_MS = 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const email = (body.email || '').toString().trim().toLowerCase();

    // Malformed input gets the same generic answer: distinguishing
    // "not an email" from "not registered" is unnecessary surface.
    if (!email || email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ success: true, message: GENERIC_MESSAGE });
    }

    const ipKey = `forgot-password:ip:${clientIp(req)}`;
    // Hash the email in the limiter key so raw addresses are not held
    // in the in-memory map longer than needed.
    const emailKey = `forgot-password:email:${createHash('sha256').update(email).digest('hex')}`;
    for (const key of [ipKey, emailKey]) {
      const limit = checkRateLimit(key);
      if (limit.limited) {
        return NextResponse.json(
          {
            success: false,
            error: 'Too many password reset requests. Please try again later.',
          },
          { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
        );
      }
    }
    recordFailure(ipKey, IP_MAX_PER_HOUR, WINDOW_MS);
    recordFailure(emailKey, EMAIL_MAX_PER_HOUR, WINDOW_MS);

    let devResetLink: string | undefined;
    try {
      const account = await findResetAccount(email);
      if (account) {
        const rawToken = await createPasswordResetToken(account);
        const resetLink = passwordResetLink(rawToken);
        await deliverPasswordResetLink(account.email, resetLink);
        // Local development only, and only when explicitly opted in:
        // lets the flow be tested without a mail server. Never in
        // production, whatever the flag says.
        if (
          process.env.NODE_ENV !== 'production' &&
          process.env.PASSWORD_RESET_DEV_RETURN_LINK === 'true'
        ) {
          devResetLink = resetLink;
        }
      }
    } catch (err) {
      // Storage/delivery failure must not change the response shape
      // (that would leak existence); log server-side only.
      console.error('Forgot-password request failed:', err);
    }

    return NextResponse.json({
      success: true,
      message: GENERIC_MESSAGE,
      ...(devResetLink ? { devResetLink } : {}),
    });
  } catch (error) {
    console.error('Forgot-password error:', error);
    return NextResponse.json({ success: true, message: GENERIC_MESSAGE });
  }
}
