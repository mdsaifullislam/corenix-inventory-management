import { NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { requireStaff } from '@/lib/auth';
import { query } from '@/lib/db';
import { ensureNewsletterTable } from '@/lib/newsletter';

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

export const dynamic = 'force-dynamic';

// CSV export of newsletter subscribers for mailing tools.
export async function GET() {
  const featureBlocked = await guardFeatureApi('newsletter');
  if (featureBlocked) return featureBlocked;
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    await ensureNewsletterTable();
    const rows = await query<any[]>(
      `SELECT email, to_char(created_at, 'YYYY-MM-DD HH24:MI') AS subscribed_at
       FROM newsletter_subscribers ORDER BY created_at DESC`
    );
    const csv = ['email,subscribed_at', ...rows.map((r) => `${r.email},${r.subscribed_at}`)].join('\n');
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="newsletter-subscribers.csv"',
      },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}
