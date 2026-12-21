import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { getOptionLibrary, replaceOptionLibrary, validateOptionLibrary } from '@/lib/product-options';
import { logAudit } from '@/lib/audit';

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

export async function GET() {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const library = await getOptionLibrary();
    return NextResponse.json({ success: true, library });
  } catch (error: any) {
    console.error('Get option library error:', error);
    return NextResponse.json({ error: error.message || 'Failed to load option library' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json().catch(() => ({}));
    const validated = validateOptionLibrary(body?.library);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    await replaceOptionLibrary(validated.groups);
    try {
      await logAudit({
        module: 'Catalogue',
        action: 'Edit Option Library',
        newData: { groups: validated.groups.map((g) => ({ name: g.name, values: g.values.length })) },
      });
    } catch (e) {}
    const library = await getOptionLibrary();
    return NextResponse.json({ success: true, library });
  } catch (error: any) {
    console.error('Save option library error:', error);
    return NextResponse.json({ error: error.message || 'Failed to save option library' }, { status: 500 });
  }
}
