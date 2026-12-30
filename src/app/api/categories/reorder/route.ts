import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { query } from '@/lib/db';
import { invalidateMenuCache } from '@/lib/menu';
import { getCategoryBrandSeparation, invalidateCategoryBrandSeparation } from '@/lib/category-brand-separation';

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

export async function PUT(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    const categoryIds = body?.categoryIds;

    if (!Array.isArray(categoryIds) || categoryIds.length === 0) {
      return NextResponse.json({ error: 'A non-empty category order is required.' }, { status: 400 });
    }

    const ids = categoryIds.map((id: unknown) => Number(id));
    if (ids.some((id) => !Number.isInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
      return NextResponse.json({ error: 'Category order contains invalid IDs.' }, { status: 400 });
    }

    invalidateMenuCache(); invalidateCategoryBrandSeparation();
    const sep = await getCategoryBrandSeparation().catch(() => null);
    for (const [index, categoryId] of ids.entries()) {
      if (sep?.brandCategoryIds.has(categoryId)) continue;
      await query(
        'UPDATE categories SET order_index = ? WHERE id = ? AND is_featured = 1',
        [index, categoryId]
      );
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error reordering categories:', error);
    return NextResponse.json({ error: error.message || 'Error saving category order.' }, { status: 500 });
  }
}
