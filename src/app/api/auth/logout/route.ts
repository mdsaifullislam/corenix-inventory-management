import { NextResponse } from 'next/server';
import { DB_TABLES_COOKIE } from '@/lib/db-tables-lock';

export async function POST() {
  const response = NextResponse.json({
    success: true,
    message: 'Signed out successfully.',
    redirect: '/account',
  });

  // Clear all auth cookies
  response.cookies.set('corenix_token', '', {
    httpOnly: true,
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });

  response.cookies.set('corenix_cust_token', '', {
    httpOnly: true,
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });

  // Re-lock Database Tables: next login must enter its password again.
  response.cookies.set(DB_TABLES_COOKIE, '', {
    httpOnly: true,
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });

  return response;
}

export async function GET() {
  return POST();
}
