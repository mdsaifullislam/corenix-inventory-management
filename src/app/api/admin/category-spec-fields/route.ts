import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { query, queryOne } from '@/lib/db';
import { getCategoryBrandSeparation, trueCategoryOf } from '@/lib/category-brand-separation';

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

// Returns the spec field labels most used by products in a category, so the
// product form can offer proper input fields for categories that have no
// official spec template. Falls back to sibling categories (same parent)
// when the category itself has few products with specifications yet.
export async function GET(req: NextRequest) {
  const authError = await staffAuthError();
  if (authError) return authError;
  const rawCategoryId = Number(req.nextUrl.searchParams.get('category_id'));
  const sep = await getCategoryBrandSeparation().catch(() => null);
  const categoryId = sep ? trueCategoryOf(sep, rawCategoryId)?.id ?? rawCategoryId : rawCategoryId;
  if (!categoryId) return NextResponse.json({ fields: [] });

  const fromCats = async (ids: number[]) => {
    if (!ids.length) return [] as any[];
    return query<any[]>(
      `SELECT ps.custom_label AS label, COUNT(*) AS uses
       FROM product_specifications ps
       JOIN products p ON p.id = ps.product_id
       WHERE p.category_id IN (${ids.map(() => '?').join(',')})
         AND ps.custom_label IS NOT NULL AND ps.custom_label <> ''
       GROUP BY ps.custom_label
       ORDER BY uses DESC
       LIMIT 30`,
      ids
    );
  };

  let rows = await fromCats([categoryId]);
  if (rows.length < 5) {
    const cat = await queryOne<any>('SELECT parent_id FROM categories WHERE id = ?', [categoryId]);
    if (cat?.parent_id) {
      const sibs = await query<any[]>('SELECT id FROM categories WHERE parent_id = ?', [cat.parent_id]);
      const ids = sibs.map((r: any) => Number(r.id)).filter((id: number) => !sep?.brandCategoryIds.has(id));
      const more = await fromCats(ids);
      if (more.length > rows.length) rows = more;
    }
  }
  return NextResponse.json({ fields: rows.map((r: any) => String(r.label)) });
}
