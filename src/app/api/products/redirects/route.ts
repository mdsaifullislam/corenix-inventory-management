import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { listRedirects, deleteRedirectById } from '@/lib/redirects';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

// GET /api/products/redirects — list all product URL redirects
// DELETE /api/products/redirects?id=<id> — remove one redirect
export async function GET() {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const redirects = await listRedirects();
    return NextResponse.json({ redirects });
  } catch (error: any) {
    console.error('List redirects error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const id = parseInt(req.nextUrl.searchParams.get('id') || '', 10);
    if (isNaN(id)) {
      return NextResponse.json({ error: 'Invalid redirect ID' }, { status: 400 });
    }
    await deleteRedirectById(id);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Delete redirect error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
