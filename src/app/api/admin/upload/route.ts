import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { ensureFolderPath, getFolderBySlug } from '@/lib/media';
import { ensureSchema, probeSchema, uploadOne } from '../media/_shared';
import { query } from '@/lib/db';
import { normalizeProductCategoryBrand } from '@/lib/category-brand-separation';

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

    // Resolve the target folder in the Image Manager. uploadOne owns
    // allocation: product context (including a draft's current
    // category/brand) -> Products/<category chain>/<brand>/<product>,
    // category -> Categories/<chain>, brand -> Brands/<brand>. This
    // route only translates the legacy `folder` field into that
    // context; it must not pre-create a category-only folder and pass
    // it as an explicit folder, which used to lose brand/product.
    const folderRaw = ((formData.get('folder') as string) || 'products').trim();
    const mapped = LEGACY_FOLDERS[folderRaw] || folderRaw;
    const numField = (k: string) => {
      const n = Number(formData.get(k));
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const productId = numField('product_id') ?? numField('productId');
    const categoryExplicit = formData.has('category_id') || formData.has('categoryId');
    const brandExplicit = formData.has('brand_id') || formData.has('brandId');
    let rawCategoryId = numField('category_id') ?? numField('categoryId');
    let rawBrandId = numField('brand_id') ?? numField('brandId');
    const slugField = (keys: string[]) => {
      for (const key of keys) {
        const value = formData.get(key);
        if (typeof value === 'string' && value.trim()) return value.trim();
      }
      return null;
    };
    if (!rawCategoryId && !categoryExplicit) {
      const categorySlug = slugField(['category_slug', 'category']) ||
        (!LEGACY_FOLDERS[folderRaw] ? folderRaw : null);
      if (categorySlug) {
        const rows = await query<any[]>(
          `SELECT id FROM categories WHERE slug = ? LIMIT 1`,
          [categorySlug]
        ).catch(() => []);
        rawCategoryId = rows?.[0] ? Number(rows[0].id) : null;
      }
    }
    if (!rawBrandId && !brandExplicit) {
      const brandSlug = slugField(['brand_slug', 'brand']);
      if (brandSlug) {
        const rows = await query<any[]>(
          `SELECT id FROM brands WHERE slug = ? LIMIT 1`,
          [brandSlug]
        ).catch(() => []);
        rawBrandId = rows?.[0] ? Number(rows[0].id) : null;
      }
    }
    const normalized = await normalizeProductCategoryBrand(rawCategoryId, rawBrandId).catch(() => ({ categoryId: rawCategoryId, brandId: rawBrandId }));
    const categoryId = normalized.categoryId;
    const brandId = normalized.brandId;
    const sectionMap: Record<string, string> = {
      brands: 'brand', products: 'product', banners: 'banners',
      categories: 'category', general: 'general', uncategorized: 'general',
      sliders: 'sliders', logos: 'logos', blog: 'blog', offers: 'offers',
    };
    const section =
      slugField(['section']) ||
      sectionMap[mapped] ||
      sectionMap[folderRaw] ||
      (productId || categoryId || brandId ? 'product' : null);

    let folderId: number | null = numField('folder_id') ?? numField('folderId');
    let folderPath: string | null = slugField(['folder_path', 'folderPath']);
    const brandName = ((formData.get('brand_name') as string) || '').trim();
    if (!folderId && !folderPath && !brandId && brandName && section === 'brand') {
      // Brand not saved yet: file under the typed brand name.
      const ensured = await ensureFolderPath(['Brands', brandName]);
      folderId = ensured.folderId;
      folderPath = ensured.path.replace(/^\/+/, '');
    }
    if (!folderId && !folderPath && !productId && !categoryId && !brandId && !section) {
      const existing = await resolveFolder(mapped);
      if (existing) folderId = existing.id;
      else folderPath = mapped;
    }
    // Same pipeline as Image Manager uploads: original preserved,
    // thumb/listing/detail/full WebP (+AVIF) variants generated
    // automatically, bare /api/media/<id> serves the full WebP.
    const bytes = Buffer.from(await file.arrayBuffer());
    await ensureSchema();
    const schema = await probeSchema();
    const result: any = await uploadOne(schema, {
      buffer: bytes,
      filename: file.name || `upload-${Date.now()}`,
      mimeType: file.type,
      folderId,
      folderPath,
      productId,
      categoryId,
      brandId,
      categoryExplicit,
      brandExplicit,
      section,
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
      folder: result.folder_path || result.file?.folder_path || folderPath,
      folder_id: result.folder_id ?? result.file?.folder_id ?? folderId,
      folder_path: result.folder_path || result.file?.folder_path || (folderPath ? `/${folderPath}` : null),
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
