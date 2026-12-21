import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { queryOne } from '@/lib/db';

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

// GET /api/products/check-unique?type=slug|sku&value=...&exclude=<productId>
// Used by the admin create/edit product forms to warn immediately when a
// product URL (slug) or SKU is already used by another product.
export async function GET(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const type = req.nextUrl.searchParams.get('type');
    const rawValue = (req.nextUrl.searchParams.get('value') || '').trim();
    const excludeRaw = parseInt(req.nextUrl.searchParams.get('exclude') || '', 10);
    const excludeId = isNaN(excludeRaw) ? null : excludeRaw;

    if ((type !== 'slug' && type !== 'sku') || !rawValue) {
      return NextResponse.json({ error: 'Invalid check request' }, { status: 400 });
    }

    const value =
      type === 'slug'
        ? rawValue.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '')
        : rawValue;
    if (!value) {
      return NextResponse.json({ available: true, usedBy: null });
    }

    const column = type === 'slug' ? 'slug' : 'sku';
    const row = excludeId
      ? await queryOne<any>(
          `SELECT id, name FROM products WHERE ${column} = ? AND id != ? LIMIT 1`,
          [value, excludeId]
        )
      : await queryOne<any>(`SELECT id, name FROM products WHERE ${column} = ? LIMIT 1`, [value]);

    return NextResponse.json({
      available: !row,
      usedBy: row ? { id: row.id, name: row.name } : null,
    });
  } catch (error: any) {
    console.error('Check unique error:', error);
    return NextResponse.json({ error: error.message || 'Server error' }, { status: 500 });
  }
}
