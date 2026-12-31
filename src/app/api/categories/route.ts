import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { invalidateMenuCache } from '@/lib/menu';
import { categoryNameIsBrand, filterTrueCategories, getCategoryBrandSeparation, invalidateCategoryBrandSeparation } from '@/lib/category-brand-separation';
import { sanitizeHtml } from '@/lib/sanitize-html';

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

export async function GET() {
  try {
    const categories = await query<any[]>(
      `SELECT c.*, p.name as parent_name,
              (SELECT COUNT(*) FROM products WHERE category_id = c.id) as product_count
       FROM categories c
       LEFT JOIN categories p ON c.parent_id = p.id
       ORDER BY c.order_index ASC, c.name ASC`
    );
    // Short browser/shared cache: catalogue structure changes rarely.
    // Admin also reads this — 30s max-age bounds staleness after edits made
    // elsewhere (same-URL writes invalidate the cached GET in browsers).
    // Fail closed: without a trustworthy separation the raw table
    // would resurrect every brand tombstone as a category.
    const sep = await getCategoryBrandSeparation().catch(() => null);
    return NextResponse.json(
      { categories: filterTrueCategories(sep, categories || []) },
      { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=30, stale-while-revalidate=120' } }
    );
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error fetching categories' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const authError = await staffAuthError();
  if (authError) return authError;
  invalidateMenuCache(); invalidateCategoryBrandSeparation();
  try {
    const body = await req.json();
    const {
      name,
      slug,
      image,
      link_url,
      parent_id,
      h1,
      short_desc,
      long_desc,
      meta_title,
      meta_desc,
      focus_keyword,
      is_featured,
    } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ error: 'Category name is required.' }, { status: 400 });
    }

    const cleanName = name.trim();
    {
      const sep = await getCategoryBrandSeparation();
      if (sep.degraded) return NextResponse.json({ error: 'Category/brand separation is temporarily unavailable; please retry.' }, { status: 503 });
      const brand = categoryNameIsBrand(sep, cleanName);
      if (brand) return NextResponse.json({ error: `'${brand.name}' is a brand, not a category. Manage it in Admin > Brands and assign it with Brand on products.` }, { status: 400 });
      if (parent_id && sep.brandCategoryIds.has(Number(parent_id))) return NextResponse.json({ error: 'Parent is a brand, not a category. Choose a true category.' }, { status: 400 });
    }
    const finalSlug = (slug?.trim() || cleanName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');

    if (!finalSlug) {
      return NextResponse.json({ error: 'Invalid category slug generated.' }, { status: 400 });
    }

    // Check slug collision
    const existing = await queryOne<any>(`SELECT id, name FROM categories WHERE slug = ?`, [finalSlug]);
    if (existing) {
      return NextResponse.json(
        { error: `A category with slug '${finalSlug}' already exists (${existing.name}).` },
        { status: 409 }
      );
    }

    const res = await query<any>(
      `INSERT INTO categories (
        parent_id, name, slug, image, link_url, h1, short_desc, long_desc, meta_title, meta_desc, focus_keyword, is_featured, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        parent_id ? parseInt(parent_id) : null,
        cleanName,
        finalSlug,
        image?.trim() || null,
        link_url?.trim() || `/${finalSlug}`,
        h1?.trim() || `${cleanName} Price in Bangladesh`,
        short_desc?.trim() || `Browse authentic ${cleanName} products at CORENIX with official manufacturer warranty.`,
        // long_desc is rendered as HTML: allowlist-sanitize on save.
        sanitizeHtml(long_desc?.trim() || ''),
        meta_title?.trim() || `${cleanName} Price in Bangladesh | Official CORENIX`,
        meta_desc?.trim() || `Buy genuine ${cleanName} in Bangladesh with official manufacturer warranty and fast delivery.`,
        focus_keyword?.trim() || cleanName.toLowerCase(),
        is_featured ? 1 : 0,
      ]
    );

    const categoryId = (res as any).insertId;

    await logAudit({
      module: 'Categories',
      action: 'Create Category',
      recordId: categoryId,
      newData: { name: cleanName, slug: finalSlug, parent_id },
    });

    const newCategory = await queryOne<any>(
      `SELECT c.*, p.name as parent_name, 0 as product_count
       FROM categories c
       LEFT JOIN categories p ON c.parent_id = p.id
       WHERE c.id = ?`,
      [categoryId]
    );

    return NextResponse.json({ success: true, category: newCategory });
  } catch (error: any) {
    console.error('Error creating category:', error);
    return NextResponse.json({ error: error.message || 'Error creating category' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const authError = await staffAuthError();
  if (authError) return authError;
  invalidateMenuCache(); invalidateCategoryBrandSeparation();
  try {
    const body = await req.json();
    const {
      id,
      name,
      slug,
      image,
      link_url,
      parent_id,
      h1,
      short_desc,
      long_desc,
      meta_title,
      meta_desc,
      is_active,
      is_featured,
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'Category ID is required for updating.' }, { status: 400 });
    }

    const existing = await queryOne<any>(`SELECT * FROM categories WHERE id = ?`, [id]);
    if (!existing) {
      return NextResponse.json({ error: 'Category not found.' }, { status: 404 });
    }

    const cleanName = (name !== undefined ? name : existing.name).trim();
    {
      const sep = await getCategoryBrandSeparation();
      if (sep.degraded) return NextResponse.json({ error: 'Category/brand separation is temporarily unavailable; please retry.' }, { status: 503 });
      if (sep.brandCategoryIds.has(Number(id)) || Number(existing.is_brand_tombstone ?? 0) === 1) return NextResponse.json({ error: 'This is a brand, not a category. Manage it in Admin > Brands.' }, { status: 400 });
      const brand = categoryNameIsBrand(sep, cleanName);
      if (brand) return NextResponse.json({ error: `'${brand.name}' is a brand, not a category. Manage it in Admin > Brands.` }, { status: 400 });
      const nextParent = parent_id !== undefined ? parent_id : existing.parent_id;
      if (nextParent && sep.brandCategoryIds.has(Number(nextParent))) return NextResponse.json({ error: 'Parent is a brand, not a category. Choose a true category.' }, { status: 400 });
    }
    const finalSlug = (slug !== undefined ? slug : existing.slug)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');

    if (finalSlug !== existing.slug) {
      const slugCollision = await queryOne<any>(`SELECT id FROM categories WHERE slug = ? AND id != ?`, [finalSlug, id]);
      if (slugCollision) {
        return NextResponse.json({ error: `Slug '${finalSlug}' is already used by another category.` }, { status: 409 });
      }
    }

    await query(
      `UPDATE categories SET
        name = ?,
        slug = ?,
        image = ?,
        link_url = ?,
        parent_id = ?,
        h1 = ?,
        short_desc = ?,
        long_desc = ?,
        meta_title = ?,
        meta_desc = ?,
        is_featured = ?,
        is_active = ?
      WHERE id = ?`,
      [
        cleanName,
        finalSlug,
        image !== undefined ? image : existing.image,
        link_url !== undefined ? (link_url.trim() || `/${finalSlug}`) : (existing.link_url || `/${finalSlug}`),
        parent_id !== undefined ? (parent_id ? parseInt(parent_id) : null) : existing.parent_id,
        h1 !== undefined ? h1 : existing.h1,
        short_desc !== undefined ? short_desc : existing.short_desc,
        // long_desc is rendered as HTML: allowlist-sanitize on save.
        long_desc !== undefined ? sanitizeHtml(long_desc) : existing.long_desc,
        meta_title !== undefined ? meta_title : existing.meta_title,
        meta_desc !== undefined ? meta_desc : existing.meta_desc,
        is_featured !== undefined ? (is_featured ? 1 : 0) : existing.is_featured,
        is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active,
        id,
      ]
    );

    await logAudit({
      module: 'Categories',
      action: 'Update Category',
      recordId: id,
      oldData: existing,
      newData: { id, name: cleanName, slug: finalSlug },
    });

    const updated = await queryOne<any>(
      `SELECT c.*, p.name as parent_name,
              (SELECT COUNT(*) FROM products WHERE category_id = c.id) as product_count
       FROM categories c
       LEFT JOIN categories p ON c.parent_id = p.id
       WHERE c.id = ?`,
      [id]
    );

    return NextResponse.json({ success: true, category: updated });
  } catch (error: any) {
    console.error('Error updating category:', error);
    return NextResponse.json({ error: error.message || 'Error updating category' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const authError = await staffAuthError();
  if (authError) return authError;
  invalidateMenuCache(); invalidateCategoryBrandSeparation();
  try {
    const { searchParams } = new URL(req.url);
    const idParam = searchParams.get('id');
    const id = idParam ? parseInt(idParam) : null;

    if (!id) {
      return NextResponse.json({ error: 'Category ID is required.' }, { status: 400 });
    }

    const existing = await queryOne<any>(`SELECT * FROM categories WHERE id = ?`, [id]);
    if (!existing) {
      return NextResponse.json({ error: 'Category not found.' }, { status: 404 });
    }
    const sep = await getCategoryBrandSeparation().catch(() => null);
    if (!sep || sep.degraded) {
      // Fail closed: deleting without knowing whether this row is a
      // brand tombstone could destroy a permanent redirect.
      return NextResponse.json(
        { error: 'Category/brand separation is temporarily unavailable; please retry.' },
        { status: 503 }
      );
    }
    if (sep.brandCategoryIds.has(id) || Number(existing.is_brand_tombstone ?? 0) === 1) {
      return NextResponse.json(
        { error: `'${existing.name}' is a brand, not a category. Its row is kept only so the old URL redirects to the true category filtered by brand; manage it under Brands.` },
        { status: 400 }
      );
    }

    // Check if products exist in category
    const [prodCount] = await query<any[]>(
      `SELECT COUNT(*) as count FROM products WHERE category_id = ?`,
      [id]
    );
    if (prodCount && prodCount.count > 0) {
      return NextResponse.json(
        { error: `Cannot delete '${existing.name}' because ${prodCount.count} product(s) belong to this category.` },
        { status: 400 }
      );
    }

    // Check if subcategories exist under this category
    const [subCount] = await query<any[]>(
      `SELECT COUNT(*) as count FROM categories WHERE parent_id = ?`,
      [id]
    );
    if (subCount && subCount.count > 0) {
      return NextResponse.json(
        { error: `Cannot delete '${existing.name}' because it contains ${subCount.count} subcategory/subcategories. Please delete or reassign them first.` },
        { status: 400 }
      );
    }

    await query(`DELETE FROM categories WHERE id = ?`, [id]);

    await logAudit({
      module: 'Categories',
      action: 'Delete Category',
      recordId: id,
      oldData: existing,
    });

    return NextResponse.json({ success: true, deletedId: id });
  } catch (error: any) {
    console.error('Error deleting category:', error);
    return NextResponse.json({ error: error.message || 'Error deleting category' }, { status: 500 });
  }
}
