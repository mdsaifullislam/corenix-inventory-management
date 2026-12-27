import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { requireStaff } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { query, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { ensureOfferTables, slugifyOffer, uniqueOfferSlug } from '@/lib/offer-sections';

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

const noStore = { headers: { 'Cache-Control': 'no-store' } };

// Campaign times are local wall-clock times (admin datetime-local input),
// stored and returned as naive 'YYYY-MM-DDTHH:mm:ss' strings.
const parseDateTime = (value: unknown): string | null => {
  if (!value) return null;
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?/);
  return match ? `${match[1]}T${match[2]}${match[3] || ':00'}` : null;
};

async function loadSections() {
  const sections = await query<any[]>(
    `SELECT id, title, slug, subtitle, order_index, is_active,
            to_char(starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS starts_at,
            to_char(ends_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS ends_at, image_url, cover_image_url, outlet
     FROM offer_sections
     ORDER BY order_index ASC, id ASC`
  );
  const placements = await query<any[]>(
    `SELECT osp.section_id, osp.product_id, osp.order_index,
            p.name, p.sku, p.selling_price, p.discount_price,
            (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) as primary_image
     FROM offer_section_products osp
     JOIN products p ON p.id = osp.product_id
     ORDER BY osp.section_id ASC, osp.order_index ASC, osp.id ASC`
  );
  return sections.map((section) => ({
    ...section,
    id: Number(section.id),
    products: placements
      .filter((row) => Number(row.section_id) === Number(section.id))
      .map((row) => ({ ...row, product_id: Number(row.product_id) })),
  }));
}

export async function GET() {
  const featureBlocked = await guardFeatureApi('offers');
  if (featureBlocked) return featureBlocked;
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    await ensureOfferTables();
    return NextResponse.json({ success: true, sections: await loadSections() }, noStore);
  } catch (error) {
    console.error('Fetch offer sections error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to load offer sections.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('offers');
  if (featureBlocked) return featureBlocked;
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    await ensureOfferTables(true);
    const body = await req.json();
    const title = String(body.title || '').trim();
    if (!title) {
      return NextResponse.json({ success: false, error: 'Section title is required.' }, { status: 400 });
    }
    const subtitle = String(body.subtitle || '').trim() || null;
    const slug = await uniqueOfferSlug(String(body.slug || '').trim() || title);
    const inserted: any = await query(
      `INSERT INTO offer_sections (title, slug, subtitle, order_index, is_active, starts_at, ends_at, image_url, cover_image_url, outlet)
       VALUES (?, ?, ?, COALESCE((SELECT MAX(order_index) + 1 FROM offer_sections), 0), 1, ?, ?, ?, ?, ?)
       RETURNING id`,
      [
        title,
        slug,
        subtitle,
        parseDateTime(body.starts_at),
        parseDateTime(body.ends_at),
        typeof body.image_url === 'string' && body.image_url.trim() ? body.image_url.trim() : null,
        typeof body.cover_image_url === 'string' && body.cover_image_url.trim() ? body.cover_image_url.trim() : null,
        typeof body.outlet === 'string' && body.outlet.trim() ? body.outlet.trim() : null,
      ]
    );
    await logAudit({ module: 'offers', action: 'create_offer_section', newData: { title } });
    revalidatePath('/offer', 'page');
    revalidatePath('/offer/[slug]', 'page');
    return NextResponse.json(
      { success: true, id: Number(inserted?.insertId || 0), sections: await loadSections() },
      noStore
    );
  } catch (error) {
    console.error('Create offer section error:', error);
    return NextResponse.json(
      { success: false, error: `Failed to create offer section: ${(error as any)?.message || error}` },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('offers');
  if (featureBlocked) return featureBlocked;
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    await ensureOfferTables(true);
    const body = await req.json();
    const id = Number(body.id);
    const title = String(body.title || '').trim();
    if (!Number.isInteger(id) || id <= 0 || !title) {
      return NextResponse.json(
        { success: false, error: 'Section id and title are required.' },
        { status: 400 }
      );
    }
    const subtitle = String(body.subtitle || '').trim() || null;
    const isActive = body.is_active === 0 || body.is_active === false ? 0 : 1;
    const orderIndex = Number.isInteger(Number(body.order_index)) ? Number(body.order_index) : 0;
    const productIds = Array.isArray(body.productIds)
      ? [...new Set(body.productIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))]
      : [];

    const slug = await uniqueOfferSlug(String(body.slug || '').trim() || title, id);
    // Previous effective slug, so a rename can redirect the old URL.
    const existing = await query<any[]>(
      `SELECT title, slug FROM offer_sections WHERE id = ? LIMIT 1`,
      [id]
    );
    const oldSlug = existing?.length
      ? slugifyOffer(existing[0].slug || '') || slugifyOffer(existing[0].title || '')
      : '';
    await withTransaction(async (connection) => {
      if (oldSlug && oldSlug !== slug) {
        // Keep the old URL alive: /offer/<old-slug> redirects to the new one.
        await connection.query(
          `INSERT INTO offer_slug_redirects (old_slug, section_id)
           VALUES (?, ?)
           ON CONFLICT (old_slug) DO UPDATE SET section_id = EXCLUDED.section_id`,
          [oldSlug, id]
        );
      }
      // Taking back one of its own old slugs: it is the live URL again,
      // so it must no longer be a redirect.
      await connection.query(
        `DELETE FROM offer_slug_redirects WHERE old_slug = ? AND section_id = ?`,
        [slug, id]
      );
      await connection.query(
        `UPDATE offer_sections
         SET title = ?, slug = ?, subtitle = ?, is_active = ?, order_index = ?,
             starts_at = ?, ends_at = ?, image_url = ?, cover_image_url = ?, outlet = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
          title,
          slug,
          subtitle,
          isActive,
          orderIndex,
          parseDateTime(body.starts_at),
          parseDateTime(body.ends_at),
          typeof body.image_url === 'string' && body.image_url.trim() ? body.image_url.trim() : null,
          typeof body.cover_image_url === 'string' && body.cover_image_url.trim() ? body.cover_image_url.trim() : null,
          typeof body.outlet === 'string' && body.outlet.trim() ? body.outlet.trim() : null,
          id,
        ]
      );
      await connection.query(`DELETE FROM offer_section_products WHERE section_id = ?`, [id]);
      for (const [index, productId] of productIds.entries()) {
        await connection.query(
          `INSERT INTO offer_section_products (section_id, product_id, order_index)
           SELECT ?, id, ? FROM products WHERE id = ? AND status = 'published'`,
          [id, index, productId]
        );
      }
    });

    await logAudit({
      module: 'offers',
      action: 'update_offer_section',
      newData: { id, title, productIds },
    });
    revalidatePath('/offer', 'page');
    revalidatePath('/offer/[slug]', 'page');
    return NextResponse.json({ success: true, sections: await loadSections() }, noStore);
  } catch (error) {
    console.error('Update offer section error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to save offer section.' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('offers');
  if (featureBlocked) return featureBlocked;
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    await ensureOfferTables();
    const id = Number(new URL(req.url).searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ success: false, error: 'Section id is required.' }, { status: 400 });
    }
    await query(`DELETE FROM offer_sections WHERE id = ?`, [id]);
    await logAudit({ module: 'offers', action: 'delete_offer_section', newData: { id } });
    revalidatePath('/offer', 'page');
    revalidatePath('/offer/[slug]', 'page');
    return NextResponse.json({ success: true, sections: await loadSections() }, noStore);
  } catch (error) {
    console.error('Delete offer section error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to delete offer section.' },
      { status: 500 }
    );
  }
}
