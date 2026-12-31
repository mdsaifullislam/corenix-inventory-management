import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { invalidateMenuCache } from '@/lib/menu';
import {
  getCategoryBrandSeparation,
  invalidateCategoryBrandSeparation,
  normalizeTaxonomyKey,
  trueCategoryNamed,
  trueCategoryOf,
  type CategoryBrandSeparation,
} from '@/lib/category-brand-separation';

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

/**
 * A brand name must never collide with a true category name (or with
 * another brand's normalized name). Brand tombstones in `categories`
 * have stable identity (is_brand_tombstone/tombstone_brand_id), so a
 * rename/delete cannot resurrect them; this guard stops the opposite
 * failure — a brand renamed onto a category name hiding that category
 * in name-based fallbacks, pickers and search. Fails closed (503)
 * when the separation cannot be loaded: guessing here is how
 * tombstones resurrect.
 */
async function brandNameGuard(
  cleanName: string,
  selfId: number | null
): Promise<{ error: NextResponse } | { sep: CategoryBrandSeparation }> {
  const sep = await getCategoryBrandSeparation();
  if (sep.degraded) {
    return {
      error: NextResponse.json(
        { error: 'Category/brand separation is temporarily unavailable; please retry.' },
        { status: 503 }
      ),
    };
  }
  const category = trueCategoryNamed(sep, cleanName);
  if (category) {
    return {
      error: NextResponse.json(
        {
          error: `'${category.name}' is a category, not a brand. A brand cannot take a category's name; choose a distinct brand name.`,
        },
        { status: 409 }
      ),
    };
  }
  const key = normalizeTaxonomyKey(cleanName);
  const duplicate = sep.brands.find(
    (b: any) => Number(b.id) !== selfId && normalizeTaxonomyKey(b.name) === key
  );
  if (duplicate) {
    return {
      error: NextResponse.json(
        { error: `A brand named '${duplicate.name}' already exists. Please use a distinct name.` },
        { status: 409 }
      ),
    };
  }
  return { sep };
}

/**
 * Keep stored tombstone redirect URLs in step with a brand slug
 * change (or clear the brand filter after brand deletion). Dynamic
 * redirects already resolve through tombstone_brand_id, but link_url
 * is also read directly (quick-explore/banner repoints, pre-script
 * fingerprint identity), so a stale ?brand=<old-slug> must not linger.
 * Best-effort: identity never depends on this succeeding.
 */
async function refreshTombstoneLinks(
  sep: CategoryBrandSeparation,
  brandId: number,
  oldSlug: string,
  newSlug: string | null
) {
  try {
    for (const c of sep.categories) {
      const isTombstone = sep.brandCategoryIds.has(Number(c.id));
      if (!isTombstone) continue;
      const pointsAtBrand =
        Number(c.tombstone_brand_id) === brandId ||
        new RegExp(`[?&]brand=${oldSlug.replace(/[^a-z0-9-]/gi, '')}(&|$)`).test(
          String(c.link_url || '')
        );
      if (!pointsAtBrand) continue;
      const parent = trueCategoryOf(sep, Number(c.id));
      if (!parent) continue;
      const linkUrl = newSlug ? `/${parent.slug}?brand=${newSlug}` : `/${parent.slug}`;
      if (linkUrl === c.link_url) continue;
      await query(`UPDATE categories SET link_url = ?, updated_at = NOW() WHERE id = ?`, [
        linkUrl,
        c.id,
      ]);
    }
  } catch (error: any) {
    console.error('Refreshing brand tombstone links failed:', error?.message || error);
  }
}

export async function GET() {
  try {
    const brands = await query<any[]>(
      `SELECT b.*,
              (SELECT COUNT(*) FROM products WHERE brand_id = b.id) as product_count
       FROM brands b
       ORDER BY b.is_featured DESC, b.name ASC`
    );
    // Short browser/shared cache: catalogue structure changes rarely.
    // Admin also reads this — 30s max-age bounds staleness after edits made
    // elsewhere (same-URL writes invalidate the cached GET in browsers).
    return NextResponse.json(
      { brands },
      { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=30, stale-while-revalidate=120' } }
    );
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error fetching brands' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    const {
      name,
      slug,
      logo,
      banner,
      country,
      website,
      description,
      short_desc,
      is_featured,
      meta_title,
      meta_desc,
    } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ error: 'Brand name is required.' }, { status: 400 });
    }

    const cleanName = name.trim();
    const finalSlug = (slug?.trim() || cleanName)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');

    if (!finalSlug) {
      return NextResponse.json({ error: 'Invalid brand slug generated.' }, { status: 400 });
    }

    const guard = await brandNameGuard(cleanName, null);
    if ('error' in guard) return guard.error;

    // Check slug collision
    const existing = await queryOne<any>(`SELECT id, name FROM brands WHERE slug = ?`, [finalSlug]);
    if (existing) {
      return NextResponse.json(
        { error: `A brand with slug '${finalSlug}' already exists (${existing.name}). Please use a distinct name or slug.` },
        { status: 409 }
      );
    }

    const res = await query<any>(
      `INSERT INTO brands (
        name, slug, logo, banner, country, website, description, short_desc,
        is_featured, is_active, meta_title, meta_desc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        cleanName,
        finalSlug,
        logo?.trim() || null,
        banner?.trim() || null,
        country?.trim() || 'Global',
        website?.trim() || null,
        description?.trim() || '',
        short_desc?.trim() || '',
        is_featured ? 1 : 0,
        meta_title?.trim() || `${cleanName} Price in Bangladesh | Official CORENIX`,
        meta_desc?.trim() || `Buy genuine ${cleanName} products in Bangladesh with official manufacturer warranty at CORENIX.`,
      ]
    );

    const brandId = (res as any).insertId;

    invalidateMenuCache(); invalidateCategoryBrandSeparation();
    await logAudit({
      module: 'Brands',
      action: 'Create Brand',
      recordId: brandId,
      newData: { name: cleanName, slug: finalSlug, country: country || 'Global', is_featured: !!is_featured },
    });

    const newBrand = await queryOne<any>(
      `SELECT b.*, 0 as product_count FROM brands b WHERE b.id = ?`,
      [brandId]
    );

    return NextResponse.json({ success: true, brand: newBrand });
  } catch (error: any) {
    console.error('Error creating brand:', error);
    return NextResponse.json({ error: error.message || 'Error creating brand' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    const {
      id,
      name,
      slug,
      logo,
      banner,
      country,
      website,
      description,
      short_desc,
      is_featured,
      is_active,
      meta_title,
      meta_desc,
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'Brand ID is required for updating.' }, { status: 400 });
    }

    const existing = await queryOne<any>(`SELECT * FROM brands WHERE id = ?`, [id]);
    if (!existing) {
      return NextResponse.json({ error: 'Brand not found.' }, { status: 404 });
    }

    const cleanName = (name !== undefined ? name : existing.name).trim();
    const finalSlug = (slug !== undefined ? slug : existing.slug)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');

    let guardSep: CategoryBrandSeparation | null = null;
    if (normalizeTaxonomyKey(cleanName) !== normalizeTaxonomyKey(existing.name)) {
      const guard = await brandNameGuard(cleanName, Number(id));
      if ('error' in guard) return guard.error;
      guardSep = guard.sep;
    }

    // Check if new slug collides with another brand
    if (finalSlug !== existing.slug) {
      const slugCollision = await queryOne<any>(`SELECT id FROM brands WHERE slug = ? AND id != ?`, [finalSlug, id]);
      if (slugCollision) {
        return NextResponse.json({ error: `Slug '${finalSlug}' is already used by another brand.` }, { status: 409 });
      }
    }

    await query(
      `UPDATE brands SET
        name = ?,
        slug = ?,
        logo = ?,
        banner = ?,
        country = ?,
        website = ?,
        description = ?,
        short_desc = ?,
        is_featured = ?,
        is_active = ?,
        meta_title = ?,
        meta_desc = ?
      WHERE id = ?`,
      [
        cleanName,
        finalSlug,
        logo !== undefined ? (logo?.trim() || null) : existing.logo,
        banner !== undefined ? (banner?.trim() || null) : existing.banner,
        country !== undefined ? (country?.trim() || 'Global') : existing.country,
        website !== undefined ? (website?.trim() || null) : existing.website,
        description !== undefined ? description : existing.description,
        short_desc !== undefined ? short_desc : existing.short_desc,
        is_featured !== undefined ? (is_featured ? 1 : 0) : existing.is_featured,
        is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active,
        meta_title !== undefined ? meta_title : existing.meta_title,
        meta_desc !== undefined ? meta_desc : existing.meta_desc,
        id,
      ]
    );

    invalidateMenuCache(); invalidateCategoryBrandSeparation();
    if (finalSlug !== existing.slug) {
      const sep = guardSep || (await getCategoryBrandSeparation());
      if (!sep.degraded) {
        await refreshTombstoneLinks(sep, Number(id), existing.slug, finalSlug);
        invalidateCategoryBrandSeparation();
      }
    }
    await logAudit({
      module: 'Brands',
      action: 'Update Brand',
      recordId: id,
      oldData: existing,
      newData: { id, name: cleanName, slug: finalSlug },
    });

    const updated = await queryOne<any>(
      `SELECT b.*,
              (SELECT COUNT(*) FROM products WHERE brand_id = b.id) as product_count
       FROM brands b WHERE b.id = ?`,
      [id]
    );

    return NextResponse.json({ success: true, brand: updated });
  } catch (error: any) {
    console.error('Error updating brand:', error);
    return NextResponse.json({ error: error.message || 'Error updating brand' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { searchParams } = new URL(req.url);
    const idParam = searchParams.get('id');
    const id = idParam ? parseInt(idParam) : null;

    if (!id) {
      return NextResponse.json({ error: 'Brand ID is required.' }, { status: 400 });
    }

    const existing = await queryOne<any>(`SELECT * FROM brands WHERE id = ?`, [id]);
    if (!existing) {
      return NextResponse.json({ error: 'Brand not found.' }, { status: 404 });
    }

    // Check if any products are assigned to this brand
    const [prodCount] = await query<any[]>(
      `SELECT COUNT(*) as count FROM products WHERE brand_id = ?`,
      [id]
    );

    if (prodCount && prodCount.count > 0) {
      return NextResponse.json(
        {
          error: `Cannot delete '${existing.name}' because ${prodCount.count} product(s) are currently assigned to it. Reassign or delete these products first.`,
        },
        { status: 400 }
      );
    }

    // Tombstones keep is_brand_tombstone=1 and their brand pointer
    // nulls via ON DELETE SET NULL, so deletion cannot resurrect them
    // as categories. Load the separation first (fail closed) so the
    // stored redirect URLs can drop the dead ?brand=<slug> filter.
    const sep = await getCategoryBrandSeparation();
    if (sep.degraded) {
      return NextResponse.json(
        { error: 'Category/brand separation is temporarily unavailable; please retry.' },
        { status: 503 }
      );
    }

    await query(`DELETE FROM brands WHERE id = ?`, [id]);

    invalidateMenuCache(); invalidateCategoryBrandSeparation();
    await refreshTombstoneLinks(sep, Number(id), existing.slug, null);
    invalidateCategoryBrandSeparation();
    await logAudit({
      module: 'Brands',
      action: 'Delete Brand',
      recordId: id,
      oldData: existing,
    });

    return NextResponse.json({ success: true, deletedId: id });
  } catch (error: any) {
    console.error('Error deleting brand:', error);
    return NextResponse.json({ error: error.message || 'Error deleting brand' }, { status: 500 });
  }
}
