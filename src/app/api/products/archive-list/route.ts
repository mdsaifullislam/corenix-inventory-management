import { NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { query } from '@/lib/db';
import { ensureRedirectsTable, ensureDeletedLogTable } from '@/lib/redirects';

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

// GET /api/products/archive-list
// Powers the admin "Archived & Deleted" viewer:
// - archived: products still in the catalogue with status = 'archived',
//   each with the redirect target saved for its URL (if any).
// - deleted: permanently deleted products from the deletion log, plus any
//   redirect whose source product no longer exists (deletions made before
//   the log existed), each with its redirect target.
export async function GET() {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    await ensureRedirectsTable();
    await ensureDeletedLogTable();

    const archived = await query<any[]>(
      `SELECT p.id, p.name, p.sku, p.slug, p.updated_at, r.target_url AS redirect_target
       FROM products p
       LEFT JOIN product_redirects r ON r.source_slug = p.slug
       WHERE p.status = 'archived'
       ORDER BY p.updated_at DESC NULLS LAST, p.id DESC`
    );

    const logged = await query<any[]>(
      `SELECT l.product_id, l.name, l.sku, l.slug, l.deleted_at,
              COALESCE(r.target_url, l.redirect_target) AS redirect_target
       FROM deleted_products_log l
       LEFT JOIN product_redirects r ON r.source_slug = l.slug
       ORDER BY l.deleted_at DESC, l.id DESC`
    );

    const orphanRedirects = await query<any[]>(
      `SELECT r.source_slug AS slug, r.target_url AS redirect_target, r.created_at AS deleted_at
       FROM product_redirects r
       WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.slug = r.source_slug)
         AND NOT EXISTS (SELECT 1 FROM deleted_products_log l WHERE l.slug = r.source_slug)
       ORDER BY r.created_at DESC`
    );

    const deleted = [
      ...logged.map((row) => ({ ...row, source: 'log' })),
      ...orphanRedirects.map((row) => ({
        product_id: null,
        name: null,
        sku: null,
        slug: row.slug,
        deleted_at: row.deleted_at,
        redirect_target: row.redirect_target,
        source: 'redirect',
      })),
    ].sort((a, b) => String(b.deleted_at || '').localeCompare(String(a.deleted_at || '')));

    return NextResponse.json({ archived, deleted });
  } catch (error: any) {
    console.error('Archive list error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
