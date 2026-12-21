import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { query } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { ensureSitePagesTable, getAllSitePages, SITE_PAGE_SLUGS } from '@/lib/site-pages';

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

export async function GET() {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    return NextResponse.json({ pages: await getAllSitePages() });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    const slug = String(body.slug || '');
    const title = String(body.title || '').trim();
    const content = String(body.content ?? '');
    if (!(SITE_PAGE_SLUGS as readonly string[]).includes(slug) || !title) {
      return NextResponse.json({ error: 'Valid slug and title are required.' }, { status: 400 });
    }
    await ensureSitePagesTable();
    await query(
      `INSERT INTO site_pages (slug, title, content, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT (slug) DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content, updated_at = CURRENT_TIMESTAMP`,
      [slug, title, content]
    );
    await logAudit({ module: 'site_pages', action: 'update_site_page', newData: { slug, title } });
    revalidatePath(`/${slug}`);
    return NextResponse.json({ pages: await getAllSitePages() });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}
