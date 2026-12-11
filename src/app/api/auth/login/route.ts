import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { queryOne } from '@/lib/db';
import { signToken } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import {
  reserveUnknownIdentifierAttempt,
  reserveAccountAttempts,
  settleAttemptFailure,
  settleAttemptSuccess,
  refundAttempt,
  clientIpFromHeaders,
  type LoginAttemptReservation,
} from '@/lib/login-throttle';

// Bcrypt hash of a random throwaway value, compared against when no account
// matches so response timing does not reveal whether an account exists.
const DUMMY_PASSWORD_HASH =
  '$2a$10$bxPzIdUokbYl2XlH5GheI.OhfafdZcPJMh2UMO6YXNOWXFLRXAaRe';

export async function POST(req: NextRequest) {
  // Throttle reservations, settled exactly once on every path (the settle
  // helpers are idempotent, so the catch block can settle blindly).
  let unknownReservation: LoginAttemptReservation | null = null;
  let staffReservation: LoginAttemptReservation | null = null;
  let customerReservation: LoginAttemptReservation | null = null;
  try {
    const body = await req.json();
    const identifier = (body.identifier || body.email || body.emailOrPhone || '').toString().trim();
    const password = (body.password || '').toString();

    // 254 chars is the maximum email length; anything longer cannot be a
    // real identifier and must not reach the throttle store or the DB.
    if (!identifier || identifier.length > 254 || !password) {
      return NextResponse.json(
        { success: false, error: 'Please enter your email or phone number and password.' },
        { status: 400 }
      );
    }

    const ip = clientIpFromHeaders(req.headers);
    // Reserve the attempt synchronously, before any await, against the
    // submitted identifier. This throttles unknown identifiers and stops
    // parallel bursts at the gate; once an account resolves the
    // reservation is refunded and account-keyed counters govern instead
    // (see login-throttle.ts).
    unknownReservation = reserveUnknownIdentifierAttempt(identifier, ip);
    if (!unknownReservation.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'Too many failed login attempts. Please try again later.',
        },
        { status: 429, headers: { 'Retry-After': String(unknownReservation.retryAfterSeconds) } }
      );
    }
    let passwordCompared = false;

    // 1. First, check if this is an Admin / Staff user in the `users` table
    const staffUser = await queryOne<any>(
      `SELECT u.id, u.name, u.email, u.phone, u.password_hash, u.role_id, u.branch_id, u.status, u.avatar,
              r.name as role_name, r.slug as role_slug,
              b.name as branch_name, b.code as branch_code
       FROM users u
       JOIN roles r ON u.role_id = r.id
       LEFT JOIN branches b ON u.branch_id = b.id
       WHERE (LOWER(u.email) = LOWER(?) OR u.phone = ?) AND u.status = 'active'`,
      [identifier, identifier]
    );

    // Resolve the customer account up front as well: both accounts are
    // reserved against their own counters before any password comparison,
    // so a shared identifier can never let one account's success clear
    // the other account's failures.
    const customer = await queryOne<any>(
      `SELECT id, name, email, phone, password_hash, is_verified, reward_points, status
       FROM customers
       WHERE (LOWER(email) = LOWER(?) OR phone = ?) AND status = 'active'`,
      [identifier, identifier]
    );

    const resolvedAccounts = [
      ...(staffUser ? [{ type: 'staff' as const, id: staffUser.id }] : []),
      ...(customer ? [{ type: 'customer' as const, id: customer.id }] : []),
    ];

    if (resolvedAccounts.length === 0) {
      // Unknown identifier: dummy compare for timing, then the identifier
      // reservation becomes a recorded failure.
      await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
      settleAttemptFailure(unknownReservation);
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid credentials. Please verify your email/phone and password.',
        },
        { status: 401 }
      );
    }

    // Account(s) resolved: identifier reservation no longer applies.
    refundAttempt(unknownReservation);
    // Synchronous check-and-count per account, before bcrypt: a parallel
    // burst gets at most the per-account limit of password comparisons,
    // whichever identifier (email or phone) each attempt used.
    for (const { account, reservation } of reserveAccountAttempts(resolvedAccounts, ip)) {
      if (account.type === 'staff') staffReservation = reservation;
      else customerReservation = reservation;
    }
    const anyAllowed =
      (staffReservation?.allowed ?? false) || (customerReservation?.allowed ?? false);
    if (!anyAllowed) {
      const retryAfterSeconds = Math.min(
        ...[staffReservation, customerReservation]
          .filter((r): r is LoginAttemptReservation => r !== null)
          .map((r) => r.retryAfterSeconds)
      );
      return NextResponse.json(
        {
          success: false,
          error: 'Too many failed login attempts. Please try again later.',
        },
        { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } }
      );
    }

    if (staffUser && staffReservation?.allowed) {
      passwordCompared = true;
      let isMatch = false;
      try {
        isMatch = await bcrypt.compare(password, staffUser.password_hash);
      } catch (err) {
        // Malformed stored hash: count as a failed guess for this account
        // and still fall through to the customer check.
        console.error('Staff password compare error:', err);
      }
      if (isMatch) {
        settleAttemptSuccess(staffReservation);
        // Customer account was reserved but never compared.
        if (customerReservation) refundAttempt(customerReservation);
        const token = signToken({
          userId: staffUser.id,
          email: staffUser.email,
          roleId: staffUser.role_id,
          roleSlug: staffUser.role_slug,
          branchId: staffUser.branch_id,
          type: 'staff',
        });

        const response = NextResponse.json({
          success: true,
          message: `Welcome back, ${staffUser.name}! Directing to Admin Dashboard...`,
          userType: 'staff',
          redirect: '/admin',
          user: {
            id: staffUser.id,
            name: staffUser.name,
            email: staffUser.email,
            phone: staffUser.phone,
            role_slug: staffUser.role_slug,
            role_name: staffUser.role_name,
            branch_code: staffUser.branch_code,
            branch_name: staffUser.branch_name,
          },
        });

        // Set staff auth cookie (7 days)
        response.cookies.set('corenix_token', token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: 7 * 24 * 60 * 60,
        });

        // Clear any old customer cookie
        response.cookies.set('corenix_cust_token', '', {
          httpOnly: true,
          path: '/',
          maxAge: 0,
        });

        await logAudit({
          userId: staffUser.id,
          userName: staffUser.name,
          roleName: staffUser.role_name,
          module: 'auth',
          action: 'login_staff',
          newData: { email: staffUser.email, role: staffUser.role_slug },
        });

        return response;
      }
    }

    // Staff compare failed (or staff account is locked/absent): the staff
    // reservation stands as a failure regardless of the customer outcome.
    if (staffReservation) settleAttemptFailure(staffReservation);

    // 2. Second, check if this is a Customer in the `customers` table
    if (customer && customerReservation?.allowed) {
      passwordCompared = true;
      let isMatch = false;
      try {
        isMatch = await bcrypt.compare(password, customer.password_hash);
      } catch (err) {
        console.error('Customer password compare error:', err);
      }
      if (isMatch) {
        // Clears only the customer account's counters — never staff's.
        settleAttemptSuccess(customerReservation);
        const token = signToken({
          userId: customer.id,
          email: customer.email,
          roleId: 0,
          roleSlug: 'customer',
          branchId: null,
          type: 'customer',
        });

        const response = NextResponse.json({
          success: true,
          message: `Welcome back, ${customer.name}! Directing to CORENIX Storefront...`,
          userType: 'customer',
          redirect: '/',
          user: {
            id: customer.id,
            name: customer.name,
            email: customer.email,
            phone: customer.phone,
            reward_points: customer.reward_points,
          },
        });

        const cookieOptions = {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax' as const,
          path: '/',
          maxAge: 7 * 24 * 60 * 60,
        };

        // Set customer cookie only
        response.cookies.set('corenix_cust_token', token, cookieOptions);

        // Clear any old staff cookie so customers can never access admin routes
        response.cookies.set('corenix_token', '', {
          httpOnly: true,
          path: '/',
          maxAge: 0,
        });

        return response;
      }
    }

    // 3. Neither staff nor customer matched credentials. Run a dummy bcrypt
    // compare when no real one happened so timing does not reveal which
    // account type (if any) was locked, then settle every reservation as
    // a failure (idempotent; compared accounts are already settled).
    if (!passwordCompared) {
      await bcrypt.compare(password, DUMMY_PASSWORD_HASH);
    }
    if (staffReservation) settleAttemptFailure(staffReservation);
    if (customerReservation) settleAttemptFailure(customerReservation);
    return NextResponse.json(
      {
        success: false,
        error: 'Invalid credentials. Please verify your email/phone and password.',
      },
      { status: 401 }
    );
  } catch (error: any) {
    // Exception path is throttled too: unsettled reservations count as
    // failures, so DB/compare errors cannot be used to guess unthrottled.
    if (unknownReservation) settleAttemptFailure(unknownReservation);
    if (staffReservation) settleAttemptFailure(staffReservation);
    if (customerReservation) settleAttemptFailure(customerReservation);
    console.error('Unified login error:', error);
    return NextResponse.json(
      { success: false, error: 'An unexpected error occurred during login. Please try again.' },
      { status: 500 }
    );
  }
}
