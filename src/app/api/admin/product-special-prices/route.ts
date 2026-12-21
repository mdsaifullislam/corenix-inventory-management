import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { revalidatePath } from 'next/cache';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { ensureSpecialPriceTable } from '@/lib/special-prices';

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

function parseDateTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  return `${match[1]} ${match[2]}:${match[3] || '00'}`;
}

function parseEntry(body: any) {
  const price = Number(body.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  const startsAt = parseDateTime(body.starts_at);
  const endsAt = parseDateTime(body.ends_at);
  if (startsAt && endsAt && endsAt <= startsAt) return null;
  return {
    price,
    startsAt,
    endsAt,
    priority: Number(body.priority) || 0,
    isActive: body.is_active === false || body.is_active === 0 ? 0 : 1,
  };
}

async function loadEntries(productId: number) {
  return query<any[]>(
    `SELECT id, product_id, price, priority, is_active,
            to_char(starts_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS starts_at,
            to_char(ends_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS ends_at,
            CASE
              WHEN is_active = 0 THEN 'off'
              WHEN starts_at IS NOT NULL AND starts_at > CURRENT_TIMESTAMP THEN 'upcoming'
              WHEN ends_at IS NOT NULL AND ends_at <= CURRENT_TIMESTAMP THEN 'ended'
              ELSE 'live'
            END AS status
     FROM product_special_prices
     WHERE product_id = ?
     ORDER BY priority ASC, price ASC, id ASC`,
    [productId]
  );
}


async function priorityTaken(productId: number, priority: number, excludeId?: number) {
  const row = await queryOne<any>(
    `SELECT id FROM product_special_prices
     WHERE product_id = ? AND priority = ? AND (?::int IS NULL OR id != ?)
     LIMIT 1`,
    [productId, priority, excludeId ?? null, excludeId ?? null]
  );
  return !!row;
}

export async function GET(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const productId = Number(new URL(req.url).searchParams.get('product_id'));
    if (!Number.isInteger(productId) || productId <= 0) {
      return NextResponse.json({ error: 'product_id is required' }, { status: 400 });
    }
    await ensureSpecialPriceTable();
    return NextResponse.json({ entries: await loadEntries(productId) });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    const productId = Number(body.product_id);
    const entry = parseEntry(body);
    if (!Number.isInteger(productId) || productId <= 0 || !entry) {
      return NextResponse.json(
        { error: 'A valid product and special price are required, and the end must be after the start.' },
        { status: 400 }
      );
    }
    await ensureSpecialPriceTable();
    const product = await queryOne<any>(`SELECT id, selling_price FROM products WHERE id = ?`, [productId]);
    if (!product) return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    if (entry.price >= Number(product.selling_price)) {
      return NextResponse.json(
        { error: `Special price must be below the selling price (৳${Number(product.selling_price).toLocaleString()}).` },
        { status: 400 }
      );
    }
    if (await priorityTaken(productId, entry.priority)) {
      return NextResponse.json(
        { error: `Priority ${entry.priority} is already used by another special price on this product. Each priority number can be used only once.` },
        { status: 400 }
      );
    }
    await query(
      `INSERT INTO product_special_prices (product_id, price, starts_at, ends_at, priority, is_active)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [productId, entry.price, entry.startsAt, entry.endsAt, entry.priority, entry.isActive]
    );
    await logAudit({ module: 'products', action: 'create_special_price', recordId: productId, newData: { price: entry.price, priority: entry.priority } });
    revalidatePath('/offer');
    return NextResponse.json({ entries: await loadEntries(productId) });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    const id = Number(body.id);
    const entry = parseEntry(body);
    if (!Number.isInteger(id) || id <= 0 || !entry) {
      return NextResponse.json(
        { error: 'A valid special price is required, and the end must be after the start.' },
        { status: 400 }
      );
    }
    await ensureSpecialPriceTable();
    const existing = await queryOne<any>(
      `SELECT sp.product_id, p.selling_price
       FROM product_special_prices sp
       JOIN products p ON p.id = sp.product_id
       WHERE sp.id = ?`,
      [id]
    );
    if (!existing) return NextResponse.json({ error: 'Special price not found' }, { status: 404 });
    if (entry.price >= Number(existing.selling_price)) {
      return NextResponse.json(
        { error: `Special price must be below the selling price (৳${Number(existing.selling_price).toLocaleString()}).` },
        { status: 400 }
      );
    }
    if (await priorityTaken(existing.product_id, entry.priority, id)) {
      return NextResponse.json(
        { error: `Priority ${entry.priority} is already used by another special price on this product. Each priority number can be used only once.` },
        { status: 400 }
      );
    }
    await query(
      `UPDATE product_special_prices
       SET price = ?, starts_at = ?, ends_at = ?, priority = ?, is_active = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [entry.price, entry.startsAt, entry.endsAt, entry.priority, entry.isActive, id]
    );
    await logAudit({ module: 'products', action: 'update_special_price', recordId: existing.product_id, newData: { price: entry.price, priority: entry.priority } });
    revalidatePath('/offer');
    return NextResponse.json({ entries: await loadEntries(existing.product_id) });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const id = Number(new URL(req.url).searchParams.get('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }
    await ensureSpecialPriceTable();
    const existing = await queryOne<any>(
      `SELECT product_id FROM product_special_prices WHERE id = ?`,
      [id]
    );
    if (!existing) return NextResponse.json({ error: 'Special price not found' }, { status: 404 });
    await query(`DELETE FROM product_special_prices WHERE id = ?`, [id]);
    await logAudit({ module: 'products', action: 'delete_special_price', recordId: existing.product_id, oldData: { entry: id } });
    revalidatePath('/offer');
    return NextResponse.json({ entries: await loadEntries(existing.product_id) });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}
