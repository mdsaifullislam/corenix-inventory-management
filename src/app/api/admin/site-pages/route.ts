import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { query } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { ensureSitePagesTable, getAllSitePages, SITE_PAGE_SLUGS } from '@/lib/site-pages';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ pages: await getAllSitePages() });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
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
