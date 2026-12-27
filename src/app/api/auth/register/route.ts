import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { query, queryOne } from '@/lib/db';
import { signToken } from '@/lib/auth';
import { validateNewPassword } from '@/lib/password';
import { checkRateLimit, clientIp, recordFailure } from '@/lib/rate-limit';

// Basic abuse guard: at most 10 accounts created per IP per hour.
const REGISTER_MAX_PER_HOUR = 10;
const REGISTER_WINDOW_MS = 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const name = (body.name || '').trim();
    const email = (body.email || '').trim().toLowerCase();
    const phone = (body.phone || '').trim();
    const password = (body.password || '').toString();
    const confirmPassword = (body.confirmPassword || '').toString();

    const rateLimitKey = `register:${clientIp(req)}`;
    const limit = checkRateLimit(rateLimitKey);
    if (limit.limited) {
      return NextResponse.json(
        {
          success: false,
          error: 'Too many accounts created from this connection. Please try again later.',
        },
        { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } }
      );
    }

    // 1. Validations
    if (!name || name.length < 2) {
      return NextResponse.json(
        { success: false, error: 'Please provide your full name (minimum 2 characters).' },
        { status: 400 }
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || !emailRegex.test(email)) {
      return NextResponse.json(
        { success: false, error: 'Please provide a valid email address.' },
        { status: 400 }
      );
    }

    // Digits with an optional leading '+' only (no spaces, dashes or LIKE
    // wildcards such as %/_), 11-15 characters total: covers local
    // 01XXXXXXXXX (11) and international +8801XXXXXXXXX (14).
    if (!/^\+?\d+$/.test(phone) || phone.length < 11 || phone.length > 15) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid contact phone number (e.g. 01XXXXXXXXX or +8801XXXXXXXXX).' },
        { status: 400 }
      );
    }

    const passwordError = validateNewPassword(password);
    if (passwordError) {
      return NextResponse.json(
        { success: false, error: passwordError },
        { status: 400 }
      );
    }

    if (password !== confirmPassword) {
      return NextResponse.json(
        { success: false, error: 'Passwords do not match. Please re-enter.' },
        { status: 400 }
      );
    }

    // 2. Check if email exists in customers or users
    const existingCustEmail = await queryOne<any>(
      `SELECT id FROM customers WHERE LOWER(email) = ?`,
      [email]
    );
    if (existingCustEmail) {
      return NextResponse.json(
        { success: false, error: 'An account with this email address already exists. Please sign in.' },
        { status: 409 }
      );
    }

    const existingUserEmail = await queryOne<any>(
      `SELECT id FROM users WHERE LOWER(email) = ?`,
      [email]
    );
    if (existingUserEmail) {
      return NextResponse.json(
        { success: false, error: 'This email is already registered in the system. Please sign in.' },
        { status: 409 }
      );
    }

    // 3. Check if phone exists in customers, comparing normalized digits so
    // the same number cannot be registered twice as 01XXXXXXXXX and
    // +8801XXXXXXXXX.
    const phoneDigits = phone.replace(/\D/g, '');
    const localDigits =
      phoneDigits.startsWith('880') && phoneDigits.length === 13
        ? `0${phoneDigits.slice(3)}`
        : phoneDigits;
    const intlDigits =
      localDigits.startsWith('0') && localDigits.length === 11
        ? `880${localDigits.slice(1)}`
        : phoneDigits;
    const existingCustPhone = await queryOne<any>(
      `SELECT id FROM customers
       WHERE regexp_replace(phone, '[^0-9]', '', 'g') IN (?, ?, ?)`,
      [phoneDigits, localDigits, intlDigits]
    );
    if (existingCustPhone) {
      return NextResponse.json(
        { success: false, error: 'An account with this phone number already exists.' },
        { status: 409 }
      );
    }

    // 4. Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    // 5. Insert new Customer
    const insertResult = await query<any>(
      `INSERT INTO customers (
        name, email, phone, password_hash, is_verified, reward_points, status
      ) VALUES (?, ?, ?, ?, 1, 50, 'active')`,
      [name, email, phone, passwordHash]
    );

    const newCustomerId = (insertResult as any).insertId;

    // Count this creation toward the per-IP hourly cap.
    recordFailure(rateLimitKey, REGISTER_MAX_PER_HOUR, REGISTER_WINDOW_MS);

    // 6. Sign auth token & set cookies
    const token = signToken({
      userId: newCustomerId,
      email: email,
      roleId: 0,
      roleSlug: 'customer',
      branchId: null,
      type: 'customer',
    });

    const cookieOptions = {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    };

    const response = NextResponse.json({
      success: true,
      message: 'Account created successfully! Welcome to CORENIX (50 Welcome Points Added).',
      userType: 'customer',
      redirect: '/',
      user: {
        id: newCustomerId,
        name,
        email,
        phone,
        reward_points: 50,
      },
    });

    response.cookies.set('corenix_token', token, cookieOptions);
    response.cookies.set('corenix_cust_token', token, cookieOptions);

    return response;
  } catch (error: any) {
    console.error('Customer registration error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create account. Please try again later.' },
      { status: 500 }
    );
  }
}
