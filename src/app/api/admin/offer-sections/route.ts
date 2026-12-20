import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { query, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { ensureOfferTables } from '@/lib/offer-sections';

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
    `SELECT id, title, subtitle, order_index, is_active,
            to_char(starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS starts_at,
            to_char(ends_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS ends_at, priority
     FROM offer_sections
     ORDER BY order_index ASC, id ASC`
  );
  const placements = await query<any[]>(
    `SELECT osp.section_id, osp.product_id, osp.order_index, osp.special_price,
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
  try {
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
  try {
    await ensureOfferTables();
    const body = await req.json();
    const title = String(body.title || '').trim();
    if (!title) {
      return NextResponse.json({ success: false, error: 'Section title is required.' }, { status: 400 });
    }
    const subtitle = String(body.subtitle || '').trim() || null;
    const rows = await query<any[]>(
      `INSERT INTO offer_sections (title, subtitle, order_index, is_active, starts_at, ends_at, priority)
       VALUES (?, ?, COALESCE((SELECT MAX(order_index) + 1 FROM offer_sections), 0), 1, ?, ?, ?)
       RETURNING id`,
      [title, subtitle, parseDateTime(body.starts_at), parseDateTime(body.ends_at), Number(body.priority) || 0]
    );
    await logAudit({ module: 'offers', action: 'create_offer_section', newData: { title } });
    revalidatePath('/offer', 'page');
    return NextResponse.json(
      { success: true, id: Number(rows[0].id), sections: await loadSections() },
      noStore
    );
  } catch (error) {
    console.error('Create offer section error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create offer section.' },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    await ensureOfferTables();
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
    const productEntries: { id: number; specialPrice: number | null }[] = [];
    const seen = new Set<number>();
    const rawEntries = Array.isArray(body.products)
      ? body.products
      : Array.isArray(body.productIds)
        ? body.productIds.map((id: unknown) => ({ id }))
        : [];
    for (const entry of rawEntries) {
      const pid = Number(entry?.id);
      if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid)) continue;
      seen.add(pid);
      const sp = Number(entry?.special_price);
      productEntries.push({
        id: pid,
        specialPrice: Number.isFinite(sp) && sp > 0 ? sp : null,
      });
    }
    const productIds = productEntries.map((entry) => entry.id);

    await withTransaction(async (connection) => {
      await connection.query(
        `UPDATE offer_sections
         SET title = ?, subtitle = ?, is_active = ?, order_index = ?,
             starts_at = ?, ends_at = ?, priority = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [title, subtitle, isActive, orderIndex, parseDateTime(body.starts_at), parseDateTime(body.ends_at), Number(body.priority) || 0, id]
      );
      await connection.query(`DELETE FROM offer_section_products WHERE section_id = ?`, [id]);
      for (const [index, entry] of productEntries.entries()) {
        await connection.query(
          `INSERT INTO offer_section_products (section_id, product_id, order_index, special_price)
           SELECT ?, id, ?, ? FROM products WHERE id = ? AND status = 'published'`,
          [id, index, entry.specialPrice, entry.id]
        );
      }
    });

    await logAudit({
      module: 'offers',
      action: 'update_offer_section',
      newData: { id, title, productIds },
    });
    revalidatePath('/offer', 'page');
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
  try {
    await ensureOfferTables();
    const id = Number(new URL(req.url).searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ success: false, error: 'Section id is required.' }, { status: 400 });
    }
    await query(`DELETE FROM offer_sections WHERE id = ?`, [id]);
    await logAudit({ module: 'offers', action: 'delete_offer_section', newData: { id } });
    revalidatePath('/offer', 'page');
    return NextResponse.json({ success: true, sections: await loadSections() }, noStore);
  } catch (error) {
    console.error('Delete offer section error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to delete offer section.' },
      { status: 500 }
    );
  }
}
