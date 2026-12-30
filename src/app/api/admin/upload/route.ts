import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { ensureFolderPath, getFolderBySlug, autoFolderForProduct } from '@/lib/media';
import { ensureSchema, probeSchema, uploadOne } from '../media/_shared';
import { query } from '@/lib/db';
import { getCategoryBrandSeparation, normalizeProductCategoryBrand } from '@/lib/category-brand-separation';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<{ user: any; error: NextResponse | null }> {
  const user = await requireStaff();
  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }),
    };
  }
  return { user, error: null };
}

// If the requested folder is a category slug without its own media folder
// (e.g. a level-3 brand category), walk up the category tree until a
// folder exists, so the photo still lands in the right department folder.
async function resolveFolder(slug: string) {
  const direct = await getFolderBySlug(slug);
  if (direct) return direct;
  try {
    const rows = await query<any[]>(
      `WITH RECURSIVE chain AS (
         SELECT id, slug, parent_id FROM categories WHERE slug = ?
         UNION ALL
         SELECT c.id, c.slug, c.parent_id FROM categories c JOIN chain ON c.id = chain.parent_id
       ) SELECT slug FROM chain`,
      [slug]
    );
    for (const r of rows || []) {
      const f = await getFolderBySlug(r.slug);
      if (f) return f;
    }
  } catch {
    /* fall through */
  }
  return null;
}

// Uploads are stored in the Image Manager (database-backed media library),
// organized into folders. The form field "folder" may be:
//  - a media folder slug (e.g. the product's category slug like "ram"),
//  - or a legacy bucket: brands | products | banners | categories | general.
const LEGACY_FOLDERS: Record<string, string> = {
  brands: 'brands',
  products: 'products',
  banners: 'banners',
  categories: 'categories',
  general: 'uncategorized',
};

export async function POST(req: NextRequest) {
  try {
    const { user, error: authError } = await staffAuthError();
    if (authError) return authError;
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file) {
      return NextResponse.json({ success: false, error: 'No file uploaded.' }, { status: 400 });
    }

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/svg+xml'];
    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json(
        { success: false, error: 'Only JPEG, PNG, WebP, SVG, AVIF, and GIF images are accepted.' },
        { status: 400 }
      );
    }
    const maxSize = 8 * 1024 * 1024;
    if (file.size > maxSize) {
      return NextResponse.json({ success: false, error: 'File too large. Maximum allowed size is 8 MB.' }, { status: 400 });
    }

    // Resolve the target folder in the Image Manager: every image is
    // allocated to its own folder — product/category/brand context wins,
    // then the legacy bucket, then a category slug's full chain.
    const folderRaw = ((formData.get('folder') as string) || 'products').trim();
    const mapped = LEGACY_FOLDERS[folderRaw] || folderRaw;
    const numField = (k: string) => {
      const n = Number(formData.get(k));
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const productId = numField('product_id') ?? numField('productId');
    const rawCategoryId = numField('category_id') ?? numField('categoryId');
    const rawBrandId = numField('brand_id') ?? numField('brandId');
    const normalized = await normalizeProductCategoryBrand(rawCategoryId, rawBrandId).catch(() => ({ categoryId: rawCategoryId, brandId: rawBrandId }));
    const categoryId = normalized.categoryId;
    const brandId = normalized.brandId;
    let folder: { id: number; slug: string } | null = null;
    if (productId) {
      const auto = await autoFolderForProduct(productId).catch(() => null);
      if (auto) folder = { id: auto.folderId, slug: auto.path.replace(/^\/+/, '') };
    }
    if (!folder && (categoryId || (!LEGACY_FOLDERS[folderRaw] && folderRaw))) {
      const chain = await query<any[]>(
        `WITH RECURSIVE chain AS (
           SELECT id, name, parent_id, 0 AS depth FROM categories
            WHERE ${categoryId ? 'id = ?' : 'slug = ?'}
           UNION ALL
           SELECT c.id, c.name, c.parent_id, chain.depth + 1
             FROM categories c JOIN chain ON c.id = chain.parent_id
         ) SELECT id, name FROM chain ORDER BY depth DESC`,
        [categoryId ?? folderRaw]
      ).catch(() => []);
      if (chain?.length) {
        const sep = await getCategoryBrandSeparation().catch(() => null);
        const ensured = await ensureFolderPath([folderRaw === 'categories' ? 'Categories' : 'Products', ...chain.filter((c: any) => !sep?.brandCategoryIds.has(Number(c.id))).map((c: any) => c.name)]);
        folder = { id: ensured.folderId, slug: ensured.path.replace(/^\/+/, '') };
      }
    }
    const brandName = ((formData.get('brand_name') as string) || '').trim();
    if (!folder && (brandId || brandName)) {
      const rows = brandId
        ? await query<any[]>(`SELECT name FROM brands WHERE id = ?`, [brandId]).catch(() => [])
        : [];
      const name = rows?.[0]?.name || brandName;
      if (name) {
        const ensured = await ensureFolderPath(['Brands', String(name)]);
        folder = { id: ensured.folderId, slug: ensured.path.replace(/^\/+/, '') };
      }
    }
    if (!folder) {
      const bucket: Record<string, string[]> = {
        brands: ['Brands'], products: ['Products'], banners: ['Banners'],
        categories: ['Categories'], uncategorized: ['General'], general: ['General'],
        sliders: ['Sliders'], logos: ['Logos'], blog: ['Blog'],
      };
      const segments = bucket[mapped] || bucket[folderRaw];
      if (segments) {
        const ensured = await ensureFolderPath(segments);
        folder = { id: ensured.folderId, slug: ensured.path.replace(/^\/+/, '') };
      }
    }
    if (!folder) folder = (await resolveFolder(mapped)) || (await getFolderBySlug('products'));
    // Same pipeline as Image Manager uploads: original preserved,
    // thumb/listing/detail/full WebP (+AVIF) variants generated
    // automatically, bare /api/media/<id> serves the full WebP.
    const bytes = Buffer.from(await file.arrayBuffer());
    await ensureSchema();
    const schema = await probeSchema();
    const sectionMap: Record<string, string> = {
      brands: 'brand', products: 'product', banners: 'banners',
      categories: 'category', general: 'general', uncategorized: 'general',
    };
    const result: any = await uploadOne(schema, {
      buffer: bytes,
      filename: file.name || `upload-${Date.now()}`,
      mimeType: file.type,
      folderId: folder ? folder.id : null,
      productId,
      categoryId,
      brandId,
      section: sectionMap[mapped] || sectionMap[folderRaw] || null,
      uploadedBy: user?.id ? Number(user.id) : null,
    });

    return NextResponse.json({
      success: true,
      url: result.url,
      webp_url: result.webp_url,
      original_url: result.original_url,
      webp_ready: result.webp_ready,
      served_format: result.served_format,
      processing_status: result.processing_status,
      duplicate: Boolean(result.duplicate),
      id: result.id,
      folder: folder?.slug,
      filename: result.filename || file.name,
      size: result.file?.optimized_size_bytes ?? result.file?.size_bytes ?? bytes.length,
      type: result.served_format === 'webp' ? 'image/webp' : file.type,
      file: result.file ?? null,
    });
  } catch (error: any) {
    console.error('Upload error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Upload failed' }, { status: 500 });
  }
}
