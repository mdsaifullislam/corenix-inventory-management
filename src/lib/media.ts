import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { readFile, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { query, queryOrThrow } from './db';
import { ensureMediaSchema } from './media-db';
import {
  getCategoryBrandSeparation,
  normalizeProductCategoryBrand,
} from './category-brand-separation';
import {
  buildFolderPath,
  parseFolderPath,
  sanitizeFolderSegment,
  uniqueSeoFilename,
} from './media-seo';

// Image Manager storage. Uploaded images live in the database (media_files)
// organized into folders (media_folders) that mirror the category tree —
// the OpenCart-style folder system. Files are served publicly through
// /api/media/<id>, so the URL works anywhere an image URL is accepted.
// That URL contract is unchanged by the media system: variants are an
// opt-in extra at /api/media/<id>?variant=thumb|listing|detail&format=webp|avif
// (see mediaVariantUrl), SEO/alt/trash metadata lives alongside.
//
// Schema: ensureMediaSchema() adds the new columns/table when the app
// user may; until scripts/add-media-system.sql has run, every function
// here falls back to the legacy column set so nothing breaks.

export { ensureMediaSchema } from './media-db';
export {
  seoFilename,
  uniqueSeoFilename,
  generateAltText,
  sanitizeFolderSegment,
  buildFolderPath,
  parseFolderPath,
} from './media-seo';
export type { AltTextInput, FolderPathInput } from './media-seo';

export interface MediaFolder {
  id: number;
  name: string;
  slug: string;
  parent_id: number | null;
  is_system: number;
  file_count?: number;
  child_count?: number;
}

export interface MediaFileMeta {
  id: number;
  folder_id: number | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  created_at: string;
  seo_filename: string | null;
  alt_text: string | null;
  optimization_status: string | null;
  processing_error: string | null;
  original_filename: string | null;
  original_size: number | null;
  content_hash: string | null;
  folder_path: string | null;
  storage_key: string | null;
  uploaded_by: number | null;
  deleted_at: string | null;
  updated_at: string | null;
  /** Canonical public URL, /api/media/<id>. */
  url: string;
}

export function mediaUrl(id: number): string {
  return `/api/media/${id}`;
}

/**
 * Variant URL convention for the serving route:
 * /api/media/<id>?variant=thumb&format=webp. The route should fall back
 * to the original bytes when the variant row does not exist yet.
 */
export function mediaVariantUrl(
  id: number,
  variant: 'thumb' | 'listing' | 'detail' | 'full',
  format: 'webp' | 'avif' = 'webp'
): string {
  return `/api/media/${id}?variant=${variant}&format=${format}`;
}

const META_COLUMNS =
  'id, folder_id, filename, mime_type, size_bytes, width, height, created_at';
const META_COLUMNS_NEW =
  'seo_filename, alt_text, optimization_status, processing_error, original_filename, ' +
  'original_size, content_hash, folder_path, storage_key, uploaded_by, deleted_at, updated_at';
const META_COLUMNS_LEGACY_NULL =
  'NULL AS seo_filename, NULL AS alt_text, NULL AS optimization_status, NULL AS processing_error, ' +
  'NULL AS original_filename, NULL AS original_size, NULL AS content_hash, NULL AS folder_path, ' +
  'NULL AS storage_key, NULL AS uploaded_by, NULL AS deleted_at, NULL AS updated_at';

function withUrl<T extends { id: number }>(row: T): T & { url: string } {
  return { ...row, url: mediaUrl(Number(row.id)) };
}

async function requireSchema(): Promise<void> {
  if (!(await ensureMediaSchema())) {
    throw new Error(
      'Media schema not ready. Run as postgres: .\\scripts\\run-sql.ps1 scripts\\add-media-system.sql'
    );
  }
}

export async function getFolderBySlug(slug: string): Promise<MediaFolder | null> {
  const rows = await query<any[]>(`SELECT * FROM media_folders WHERE slug = ?`, [slug]);
  return rows && rows.length ? rows[0] : null;
}

export async function getFolderById(id: number): Promise<MediaFolder | null> {
  const rows = await query<any[]>(`SELECT * FROM media_folders WHERE id = ?`, [id]);
  return rows && rows.length ? rows[0] : null;
}

export interface StoreMediaFileOptions {
  folderId: number | null;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  width?: number | null;
  height?: number | null;
  /** SEO filename; when given it becomes the stored filename too. */
  seoFilename?: string | null;
  altText?: string | null;
  uploadedBy?: number | null;
  originalFilename?: string | null;
  originalSize?: number | null;
  /** sha256 hex; computed from buffer when omitted. */
  contentHash?: string | null;
  folderPath?: string | null;
  storageKey?: string | null;
  optimizationStatus?: 'pending' | 'processing' | 'done' | 'failed' | 'completed';
  // Snake-case / alternate aliases accepted from API-layer callers.
  alt_text?: string | null;
  folder_path?: string | null;
  content_hash?: string | null;
  original_filename?: string | null;
  originalSizeBytes?: number | null;
  processingStatus?: string | null;
  seo_filename?: string | null;
  uploaded_by?: number | null;
  /**
   * Default true: identical bytes already in the same folder return the
   * existing row with duplicate: true instead of storing a second copy.
   * Pass false to force a separate row.
   */
  dedupe?: boolean;
}

export interface StoreMediaFileResult {
  id: number;
  url: string;
  filename: string;
  contentHash: string;
  duplicate: boolean;
}

export async function storeMediaFile(
  opts: StoreMediaFileOptions
): Promise<StoreMediaFileResult> {
  const hash =
    opts.contentHash ||
    opts.content_hash ||
    createHash('sha256').update(opts.buffer).digest('hex');
  const altText = opts.altText ?? opts.alt_text ?? null;
  const seoName = opts.seoFilename ?? opts.seo_filename ?? null;
  const originalFilename = opts.originalFilename ?? opts.original_filename ?? null;
  const originalSize = opts.originalSize ?? opts.originalSizeBytes ?? null;
  const uploadedBy = opts.uploadedBy ?? opts.uploaded_by ?? null;
  const rawStatus = opts.optimizationStatus || opts.processingStatus || 'pending';
  const optimizationStatus = rawStatus === 'completed' ? 'done' : rawStatus;
  const ready = await ensureMediaSchema();

  if (ready && opts.dedupe !== false) {
    const existing = await findMediaByHash(hash, opts.folderId);
    if (existing) {
      return {
        id: existing.id,
        url: mediaUrl(existing.id),
        filename: existing.filename,
        contentHash: hash,
        duplicate: true,
      };
    }
  }

  // Stored filename: the SEO name when provided, made unique within the
  // folder (-2, -3, ...) so listings never show two identical names.
  let filename = (seoName || opts.filename || 'image').slice(0, 255);
  if (ready) {
    filename = await uniqueFilenameInFolder(opts.folderId, filename);
  }

  if (!ready) {
    // Pre-migration fallback: legacy columns only, upload still works.
    const res: any = await query(
      `INSERT INTO media_files (folder_id, filename, mime_type, size_bytes, width, height, data_base64)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        opts.folderId,
        filename,
        opts.mimeType,
        opts.buffer.length,
        opts.width ?? null,
        opts.height ?? null,
        opts.buffer.toString('base64'),
      ]
    );
    const id = (res as any).insertId;
    return { id, url: mediaUrl(id), filename, contentHash: hash, duplicate: false };
  }

  const rawFolderPath =
    (opts.folderPath ?? opts.folder_path) ??
    (opts.folderId ? await folderPathForId(opts.folderId) : null);
  const folderPath = rawFolderPath
    ? rawFolderPath.startsWith('/')
      ? rawFolderPath
      : `/${rawFolderPath}`
    : null;
  const res: any = await queryOrThrow(
    `INSERT INTO media_files
       (folder_id, filename, mime_type, size_bytes, width, height, data_base64,
        seo_filename, alt_text, optimization_status, original_filename, original_size,
        content_hash, folder_path, storage_key, uploaded_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      opts.folderId,
      filename,
      opts.mimeType,
      opts.buffer.length,
      opts.width ?? null,
      opts.height ?? null,
      opts.buffer.toString('base64'),
      (seoName || filename).slice(0, 255),
      altText ? altText.slice(0, 500) : null,
      optimizationStatus,
      (originalFilename || opts.filename || filename).slice(0, 255),
      originalSize ?? opts.buffer.length,
      hash,
      folderPath,
      opts.storageKey ?? null,
      uploadedBy,
    ]
  );
  const id = (res as any).insertId;
  return { id, url: mediaUrl(id), filename, contentHash: hash, duplicate: false };
}

/** Existing non-trashed file with these exact bytes (optionally in one folder). */
export async function findMediaByHash(
  contentHash: string,
  folderId?: number | null
): Promise<MediaFileMeta | null> {
  if (!(await ensureMediaSchema())) return null;
  const folderClause =
    folderId === undefined ? '' : ' AND folder_id IS NOT DISTINCT FROM ?';
  const params: any[] = folderId === undefined ? [contentHash] : [contentHash, folderId];
  const rows = await queryOrThrow<any[]>(
    `SELECT ${META_COLUMNS}, ${META_COLUMNS_NEW} FROM media_files
      WHERE content_hash = ? AND deleted_at IS NULL${folderClause}
      ORDER BY id ASC LIMIT 1`,
    params
  );
  return rows?.length ? withUrl(rows[0]) : null;
}

/** filename made unique among non-trashed siblings in the folder. */
export async function uniqueFilenameInFolder(
  folderId: number | null,
  filename: string,
  excludeId?: number
): Promise<string> {
  const ready = await ensureMediaSchema();
  const dot = filename.lastIndexOf('.');
  const basePattern = `${escapeLike(dot > 0 ? filename.slice(0, dot) : filename)}%`;
  const rows = await queryOrThrow<any[]>(
    `SELECT filename FROM media_files
      WHERE folder_id IS NOT DISTINCT FROM ? AND filename ILIKE ? ESCAPE '\\'${
        ready ? ' AND deleted_at IS NULL' : ''
      }${excludeId ? ' AND id <> ?' : ''}`,
    excludeId ? [folderId, basePattern, excludeId] : [folderId, basePattern]
  );
  return uniqueSeoFilename(filename, (rows || []).map((r) => r.filename));
}

export async function getMediaFile(
  id: number,
  opts: { includeDeleted?: boolean } = {}
) {
  const ready = await ensureMediaSchema();
  const rows = await query<any[]>(
    ready
      ? `SELECT id, filename, mime_type, data_base64, ${META_COLUMNS_NEW}
           FROM media_files WHERE id = ?${opts.includeDeleted ? '' : ' AND deleted_at IS NULL'}`
      : `SELECT id, filename, mime_type, data_base64 FROM media_files WHERE id = ?`,
    [id]
  );
  return rows && rows.length ? rows[0] : null;
}

/** Metadata only (no base64 payload) for admin/detail views. */
export async function getMediaFileMeta(
  id: number,
  opts: { includeDeleted?: boolean } = {}
): Promise<MediaFileMeta | null> {
  const ready = await ensureMediaSchema();
  const rows = await queryOrThrow<any[]>(
    `SELECT ${META_COLUMNS}, ${ready ? META_COLUMNS_NEW : META_COLUMNS_LEGACY_NULL}
       FROM media_files WHERE id = ?${
         ready && !opts.includeDeleted ? ' AND deleted_at IS NULL' : ''
       }`,
    [id]
  );
  return rows?.length ? withUrl(rows[0]) : null;
}

export interface MediaVariantRow {
  id: number;
  media_id: number;
  variant: string;
  format: string;
  width: number | null;
  height: number | null;
  size_bytes: number;
  created_at: string;
  url: string;
}

/** Variant metadata (no payload) for one file, thumb -> detail. */
export async function listMediaVariants(mediaId: number): Promise<MediaVariantRow[]> {
  if (!(await ensureMediaSchema())) return [];
  const rows = await queryOrThrow<any[]>(
    `SELECT id, media_id, variant, format, width, height, size_bytes, created_at
       FROM media_variants WHERE media_id = ?
      ORDER BY CASE variant WHEN 'thumb' THEN 0 WHEN 'listing' THEN 1 WHEN 'detail' THEN 2 ELSE 3 END, format ASC`,
    [mediaId]
  );
  return (rows || []).map((r) => ({
    ...r,
    url: mediaVariantUrl(mediaId, r.variant, r.format),
  }));
}

/** One variant including its base64 payload, for the serving route. */
export async function getMediaVariant(
  mediaId: number,
  variant: string,
  format: string
): Promise<(MediaVariantRow & { data_base64: string }) | null> {
  if (!(await ensureMediaSchema())) return null;
  const rows = await query<any[]>(
    `SELECT v.id, v.media_id, v.variant, v.format, v.width, v.height,
            v.size_bytes, v.created_at, v.data_base64
       FROM media_variants v
       JOIN media_files f ON f.id = v.media_id AND f.deleted_at IS NULL
      WHERE v.media_id = ? AND v.variant = ? AND v.format = ?`,
    [mediaId, variant, format]
  );
  return rows?.length
    ? { ...rows[0], url: mediaVariantUrl(mediaId, variant as any, format as any) }
    : null;
}

export interface ListMediaOptions {
  includeDeleted?: boolean;
  /** Filter by optimization_status: pending|processing|done|failed */
  status?: string;
}

export async function listMedia(
  folderId: number | null,
  search: string,
  page: number,
  perPage = 24,
  opts: ListMediaOptions = {}
) {
  const ready = await ensureMediaSchema();
  const activeClause = ready && !opts.includeDeleted ? ' AND mf.deleted_at IS NULL' : '';
  const folders = await queryOrThrow<any[]>(
    `SELECT f.*,
            (SELECT COUNT(*) FROM media_files mf WHERE mf.folder_id = f.id${activeClause}) AS file_count,
            (SELECT COUNT(*) FROM media_folders cf WHERE cf.parent_id = f.id) AS child_count
     FROM media_folders f
     WHERE ${folderId === null ? 'f.parent_id IS NULL' : 'f.parent_id = ?'}
     ORDER BY f.name ASC`,
    folderId === null ? [] : [folderId]
  );

  const where = folderId === null ? 'folder_id IS NULL' : 'folder_id = ?';
  const params: any[] = folderId === null ? [] : [folderId];
  let extraClause = ready && !opts.includeDeleted ? ' AND deleted_at IS NULL' : '';
  if (ready && opts.status) {
    extraClause += ' AND optimization_status = ?';
    params.push(opts.status);
  }
  if (search) {
    extraClause += ready
      ? ' AND (filename ILIKE ? OR seo_filename ILIKE ? OR alt_text ILIKE ? OR original_filename ILIKE ?)'
      : ' AND filename ILIKE ?';
    const like = `%${search}%`;
    params.push(...(ready ? [like, like, like, like] : [like]));
  }
  const countRows = await queryOrThrow<any[]>(
    `SELECT COUNT(*) AS c FROM media_files WHERE ${where}${extraClause}`,
    params
  );
  const total = Number(countRows?.[0]?.c || 0);
  const pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(Math.max(1, page), pages);
  const files = await queryOrThrow<any[]>(
    `SELECT ${META_COLUMNS}, ${ready ? META_COLUMNS_NEW : META_COLUMNS_LEGACY_NULL}
     FROM media_files
     WHERE ${where}${extraClause}
     ORDER BY id DESC
     LIMIT ${perPage} OFFSET ${(safePage - 1) * perPage}`,
    params
  );
  return {
    folders: (folders || []).map((f) => ({
      ...f,
      file_count: Number(f.file_count),
      child_count: Number(f.child_count),
    })),
    files: (files || []).map(withUrl),
    total,
    page: safePage,
    pages,
  };
}

export async function folderBreadcrumb(folderId: number | null): Promise<MediaFolder[]> {
  const chain: MediaFolder[] = [];
  // Throwing lookup: a permission error must surface as an API 500,
  // not as an empty breadcrumb / empty Image Manager.
  const lookup = async (id: number): Promise<MediaFolder | null> => {
    const rows = await queryOrThrow<any[]>(`SELECT * FROM media_folders WHERE id = ?`, [id]);
    return rows && rows.length ? rows[0] : null;
  };
  let current = folderId ? await lookup(folderId) : null;
  while (current) {
    chain.unshift(current);
    current = current.parent_id ? await lookup(current.parent_id) : null;
  }
  return chain;
}

/** '/products/graphics-cards/asus/1234' for a folder id, null for root. */
export async function folderPathForId(folderId: number | null): Promise<string | null> {
  if (!folderId) return null;
  const chain = await folderBreadcrumb(folderId);
  if (!chain.length) return null;
  return `/${chain.map((f) => f.slug).join('/')}`;
}

export async function createMediaFolder(name: string, parentId: number | null) {
  const base = sanitizeFolderSegment(name, 'folder');
  let slug = base;
  let n = 2;
  while (await getFolderBySlug(slug)) {
    slug = `${base}-${n++}`;
  }
  const res: any = await query(
    `INSERT INTO media_folders (name, slug, parent_id, is_system) VALUES (?, ?, ?, 0)`,
    [name.slice(0, 150), slug, parentId]
  );
  return { id: (res as any).insertId, slug };
}

export interface EnsureFolderPathResult {
  folderId: number;
  /** Sanitized slug path, e.g. /products/graphics-cards/asus/1234 */
  path: string;
  segments: string[];
  folderIds: number[];
  created: boolean;
}

/**
 * Create (or reuse) a nested folder tree. Accepts a path string or
 * display-name segments (['Products', 'Graphics Cards', 'ASUS', '1234']);
 * slugs are derived per segment and traversal segments are dropped.
 * Existing folders match by parent + slug OR parent + name, so the
 * pre-existing category-mirrored folders are reused, not duplicated.
 */
export async function ensureFolderPath(
  path: string | Array<string | null | undefined>
): Promise<EnsureFolderPathResult> {
  const rawSegments = Array.isArray(path) ? path : String(path ?? '').split('/');
  const pairs = rawSegments
    .map((s) => {
      const name = String(s ?? '').trim();
      return { name, slug: sanitizeFolderSegment(name) };
    })
    .filter((p) => p.slug);
  if (!pairs.length) pairs.push({ name: 'Uncategorized', slug: 'uncategorized' });

  let parentId: number | null = null;
  const folderIds: number[] = [];
  let created = false;
  for (const { name, slug } of pairs) {
    const rows: any[] = await queryOrThrow<any[]>(
      `SELECT * FROM media_folders
        WHERE parent_id IS NOT DISTINCT FROM ?
          AND (slug = ? OR lower(name) = lower(?))
        ORDER BY id ASC LIMIT 1`,
      [parentId, slug, name]
    );
    if (rows?.length) {
      parentId = Number(rows[0].id);
    } else {
      // Slugs are globally unique in this library (createMediaFolder
      // suffixes on collision); keep that invariant here too. Lookup
      // above is by parent+slug/name, so a suffixed slug still re-finds
      // this folder next time via its name.
      let uniqueSlug = slug;
      let n = 2;
      while (await getFolderBySlug(uniqueSlug)) {
        uniqueSlug = `${slug}-${n++}`;
      }
      const res: any = await queryOrThrow(
        `INSERT INTO media_folders (name, slug, parent_id, is_system) VALUES (?, ?, ?, 0)`,
        [name.slice(0, 150), uniqueSlug, parentId]
      );
      parentId = Number((res as any).insertId);
      created = true;
    }
    folderIds.push(parentId);
  }
  return {
    folderId: parentId as number,
    path: `/${pairs.map((p) => p.slug).join('/')}`,
    segments: pairs.map((p) => p.slug),
    folderIds,
    created,
  };
}

export interface AutoFolderForProductResult {
  folderId: number;
  path: string;
  productId: number | null;
  productName: string | null;
  categoryId: number | null;
  brandId: number | null;
  brand: string | null;
  /** Category names root-first. */
  categoryPath: string[];
  created: boolean;
}

export interface ProductMediaContext {
  productId?: number | null;
  categoryId?: number | null;
  brandId?: number | null;
  /**
   * The caller explicitly supplied category/brand (including 0/null for
   * "cleared in the form"). Explicit values win over the saved product
   * row, so an upload made after changing category/brand but before
   * pressing Save still lands in the folder the form currently shows.
   */
  categoryExplicit?: boolean;
  brandExplicit?: boolean;
}

function positiveId(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

/**
 * The product media folder:
 *   saved product  /products/<category chain>/<brand>/<product id>
 *   draft product  /products/<category chain>/<brand>
 * created on demand. Explicit current-form category/brand values win
 * over the saved product row. Returns null only when a supplied
 * product id does not exist.
 */
export async function autoFolderForProductContext(
  context: ProductMediaContext = {}
): Promise<AutoFolderForProductResult | null> {
  const productId = positiveId(context.productId);
  let product: any = null;
  if (productId) {
    const productRows = await queryOrThrow<any[]>(
      `SELECT p.id, p.name, p.category_id, p.brand_id
         FROM products p
        WHERE p.id = ?`,
      [productId]
    );
    product = productRows?.[0];
    if (!product) return null;
  }

  const rawCategoryId = context.categoryExplicit
    ? positiveId(context.categoryId)
    : positiveId(context.categoryId) ?? positiveId(product?.category_id);
  const rawBrandId = context.brandExplicit
    ? positiveId(context.brandId)
    : positiveId(context.brandId) ?? positiveId(product?.brand_id);
  const normalized = await normalizeProductCategoryBrand(rawCategoryId, rawBrandId).catch(() => ({
    categoryId: rawCategoryId,
    brandId: rawBrandId,
  }));
  const categoryId = positiveId(normalized.categoryId);
  const brandId = positiveId(normalized.brandId);

  const categoryNames: string[] = [];
  const categorySlugs: string[] = [];
  if (categoryId) {
    const chain = await queryOrThrow<any[]>(
      `WITH RECURSIVE chain AS (
         SELECT id, name, slug, parent_id, 0 AS depth FROM categories WHERE id = ?
         UNION ALL
         SELECT c.id, c.name, c.slug, c.parent_id, chain.depth + 1
           FROM categories c JOIN chain ON c.id = chain.parent_id
       ) SELECT id, name, slug FROM chain ORDER BY depth DESC`,
      [categoryId]
    );
    const sep = await getCategoryBrandSeparation().catch(() => null);
    for (const c of chain || []) {
      if (sep?.brandCategoryIds.has(Number(c.id))) continue;
      categoryNames.push(c.name);
      categorySlugs.push(c.slug);
    }
  }

  let brandName: string | null = null;
  let brandSlug: string | null = null;
  if (brandId) {
    const brandRows = await queryOrThrow<any[]>(
      `SELECT name, slug FROM brands WHERE id = ?`,
      [brandId]
    );
    brandName = brandRows?.[0]?.name || null;
    brandSlug = brandRows?.[0]?.slug || null;
  }

  const ensured = await ensureFolderPath([
    'Products',
    ...categoryNames,
    brandName || '',
    productId ? String(productId) : '',
  ]);
  // Folder slugs are globally unique and may be suffixed on collision;
  // report the actual stored path, not the unsuffixed ideal path.
  const path =
    (await folderPathForId(ensured.folderId).catch(() => null)) ||
    buildFolderPath({
      categoryPath: categorySlugs,
      brand: brandSlug || brandName,
      productId,
    });
  return {
    folderId: ensured.folderId,
    path,
    productId,
    productName: product?.name || null,
    categoryId,
    brandId: brandName ? brandId : null,
    brand: brandName,
    categoryPath: categoryNames,
    created: ensured.created,
  };
}

/**
 * The saved product's media folder. Optional overrides carry the
 * form's current (possibly unsaved) category/brand.
 */
export async function autoFolderForProduct(
  productId: number,
  overrides: Omit<ProductMediaContext, 'productId'> = {}
): Promise<AutoFolderForProductResult | null> {
  return autoFolderForProductContext({ ...overrides, productId });
}

function mediaIdsFromValues(values: unknown[]): number[] {
  const ids = new Set<number>();
  const visit = (value: unknown) => {
    if (typeof value === 'number') {
      const id = positiveId(value);
      if (id) ids.add(id);
      return;
    }
    if (typeof value === 'string') {
      for (const match of value.matchAll(/\/api\/media\/(\d+)(?=[?#/)"'\s]|$)/g)) {
        const id = positiveId(match[1]);
        if (id) ids.add(id);
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      visit(record.image_url ?? record.url ?? record.primary_image ?? record.overview);
    }
  };
  values.forEach(visit);
  return [...ids];
}

export interface AllocateProductMediaResult {
  folderId: number;
  path: string;
  mediaIds: number[];
  moved: number;
  /** External/local URL images imported into media_files on this save. */
  imported: number;
  /** Product references rewritten from a raw URL to /api/media/<id>. */
  rewritten: number;
  warnings: string[];
}

interface ProductImageReference {
  table: 'product_images' | 'product_option_values' | 'product_descriptions' | 'product_seo';
  id: number;
  column: string;
  value: string;
  altText?: string | null;
}

const MAX_IMPORTED_IMAGE_BYTES = 8 * 1024 * 1024;

function sniffImportedImage(buffer: Buffer): { mimeType: string; extension: string } | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  if (buffer.length >= 6 && ['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6))) {
    return { mimeType: 'image/gif', extension: 'gif' };
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp' && ['avif', 'avis'].includes(buffer.toString('ascii', 8, 12))) {
    return { mimeType: 'image/avif', extension: 'avif' };
  }
  const text = buffer.subarray(0, 4096).toString('utf8').trimStart().toLowerCase();
  if (
    (text.startsWith('<svg') || (text.startsWith('<?xml') && text.includes('<svg'))) &&
    !/<script|javascript:|\son\w+\s*=/.test(buffer.toString('utf8').toLowerCase())
  ) {
    return { mimeType: 'image/svg+xml', extension: 'svg' };
  }
  return null;
}

function isPrivateIp(ip: string): boolean {
  const value = ip.toLowerCase().replace(/^\[|\]$/g, '');
  if (value.startsWith('::ffff:')) return isPrivateIp(value.slice(7));
  if (isIP(value) === 4) {
    const [a, b] = value.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  return (
    value === '::' || value === '::1' ||
    value.startsWith('fe8') || value.startsWith('fe9') ||
    value.startsWith('fea') || value.startsWith('feb') ||
    value.startsWith('fc') || value.startsWith('fd') ||
    value.startsWith('ff')
  );
}

async function assertPublicImageUrl(url: URL): Promise<void> {
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('only http(s) image URLs can be imported');
  if (url.username || url.password) throw new Error('image URL credentials are not allowed');
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('local image host is not allowed');
  }
  const addresses = isIP(hostname)
    ? [{ address: hostname }]
    : await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error('image host resolves to a private address');
  }
}

async function fetchExternalImage(rawUrl: string): Promise<Buffer> {
  let url = new URL(rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl);
  for (let redirect = 0; redirect <= 3; redirect++) {
    await assertPublicImageUrl(url);
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/svg+xml' },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location || redirect === 3) throw new Error('too many image redirects');
      url = new URL(location, url);
      continue;
    }
    if (!response.ok) throw new Error(`image download failed (${response.status})`);
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > MAX_IMPORTED_IMAGE_BYTES) throw new Error('image is larger than 8 MB');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_IMPORTED_IMAGE_BYTES) {
      throw new Error('image is empty or larger than 8 MB');
    }
    return buffer;
  }
  throw new Error('too many image redirects');
}

async function readLocalImage(rawUrl: string): Promise<Buffer | null> {
  let pathname = rawUrl.trim();
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//i.test(pathname)) {
    pathname = new URL(pathname).pathname;
  }
  if (!/^\/?(uploads|images)\//i.test(pathname)) return null;
  const decoded = decodeURIComponent(pathname.split(/[?#]/)[0]).replace(/^\/+/, '');
  const publicDir = path.resolve(process.cwd(), 'public');
  const filePath = path.resolve(publicDir, decoded);
  if (filePath !== publicDir && !filePath.startsWith(`${publicDir}${path.sep}`)) {
    throw new Error('local image path escapes public folder');
  }
  const info = await stat(filePath);
  if (!info.isFile() || info.size > MAX_IMPORTED_IMAGE_BYTES) {
    throw new Error('local image is missing or larger than 8 MB');
  }
  return readFile(filePath);
}

async function importProductImageUrl(
  rawUrl: string,
  folder: AutoFolderForProductResult,
  altText: string | null
): Promise<number> {
  const value = rawUrl.trim();
  let buffer: Buffer;
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(value)) {
    buffer = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');
    if (!buffer.length || buffer.length > MAX_IMPORTED_IMAGE_BYTES) {
      throw new Error('embedded image is empty or larger than 8 MB');
    }
  } else {
    buffer = (await readLocalImage(value).catch((error) => {
      if (/^\/?(uploads|images)\//i.test(value) || /localhost|127\.0\.0\.1/i.test(value)) throw error;
      return null;
    })) || (await fetchExternalImage(value));
  }
  const sniffed = sniffImportedImage(buffer);
  if (!sniffed) throw new Error('URL did not return a supported image');
  let filename = 'product-image';
  try {
    const pathname = value.startsWith('data:')
      ? ''
      : new URL(value.startsWith('//') ? `https:${value}` : value, 'https://local.invalid').pathname;
    filename = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || filename);
  } catch { /* keep fallback */ }
  filename = filename.replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 180) || 'product-image';
  const stored = await storeMediaFile({
    folderId: folder.folderId,
    filename: `${filename}.${sniffed.extension}`,
    mimeType: sniffed.mimeType,
    buffer,
    altText: altText || folder.productName,
    folderPath: folder.path,
    originalFilename: `${filename}.${sniffed.extension}`,
    optimizationStatus: 'done',
  });
  return Number(stored.id);
}

function imageUrlsFromReference(reference: ProductImageReference): string[] {
  if (reference.table !== 'product_descriptions') {
    const value = reference.value.trim();
    return value && !/\/api\/media\/\d+/.test(value) ? [value] : [];
  }
  const urls = new Set<string>();
  for (const match of reference.value.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
    if (!/\/api\/media\/\d+/.test(match[1])) urls.add(match[1].trim());
  }
  return [...urls];
}

/**
 * Re-file every media image belonging to a product into
 * Products/<category chain>/<brand>/<product id>.
 *
 * This is the save-time safety net for images uploaded before the
 * product existed, before category/brand were chosen, through the
 * picker, or while the form held unsaved category/brand changes.
 * References are read back from product_images, variation images and
 * description HTML, plus any values the caller passes explicitly.
 */
export async function allocateProductMedia(
  productId: number,
  values: unknown[] = []
): Promise<AllocateProductMediaResult | null> {
  const folder = await autoFolderForProduct(productId);
  if (!folder) return null;

  const ids = new Set(mediaIdsFromValues(values));
  const columns = await queryOrThrow<any[]>(
    `SELECT table_name, column_name
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('media_files', 'product_images', 'product_options',
                           'product_option_values', 'product_descriptions', 'product_seo')`
  );
  const hasColumn = (table: string, column: string) =>
    (columns || []).some((r) => r.table_name === table && r.column_name === column);
  const references: ProductImageReference[] = [];

  if (hasColumn('product_images', 'image_url')) {
    const rows = await query<any[]>(
      `SELECT id, image_url, ${hasColumn('product_images', 'alt_text') ? 'alt_text' : 'NULL AS alt_text'}
         FROM product_images WHERE product_id = ?`,
      [productId]
    );
    for (const row of rows || []) {
      if (row.image_url) {
        references.push({
          table: 'product_images', id: Number(row.id), column: 'image_url',
          value: String(row.image_url), altText: row.alt_text,
        });
      }
    }
  }
  if (
    hasColumn('product_option_values', 'image_url') &&
    hasColumn('product_options', 'product_id')
  ) {
    const rows = await query<any[]>(
      `SELECT v.id, v.image_url
         FROM product_option_values v
         JOIN product_options o ON o.id = v.option_id
        WHERE o.product_id = ?`,
      [productId]
    );
    for (const row of rows || []) {
      if (row.image_url) {
        references.push({
          table: 'product_option_values', id: Number(row.id), column: 'image_url',
          value: String(row.image_url),
        });
      }
    }
  }
  const descriptionColumns = ['overview', 'rich_content'].filter((column) =>
    hasColumn('product_descriptions', column)
  );
  if (descriptionColumns.length) {
    const rows = await query<any[]>(
      `SELECT id, ${descriptionColumns.join(', ')}
         FROM product_descriptions WHERE product_id = ?`,
      [productId]
    );
    for (const row of rows || []) {
      for (const column of descriptionColumns) {
        if (row[column]) {
          references.push({
            table: 'product_descriptions', id: Number(row.id), column,
            value: String(row[column]),
          });
        }
      }
    }
  }
  if (hasColumn('product_seo', 'og_image')) {
    const rows = await query<any[]>(
      `SELECT id, og_image FROM product_seo WHERE product_id = ?`,
      [productId]
    );
    for (const row of rows || []) {
      if (row.og_image) {
        references.push({
          table: 'product_seo', id: Number(row.id), column: 'og_image',
          value: String(row.og_image),
        });
      }
    }
  }
  mediaIdsFromValues(references.map((reference) => reference.value))
    .forEach((id) => ids.add(id));

  // A pasted external URL or a legacy /uploads path has no media_files
  // row, so it can never appear in Image Manager. Import the bytes
  // into the allocated folder and rewrite the product reference to
  // /api/media/<id>; after that, allocation/move works like an upload.
  const warnings: string[] = [];
  const importedByUrl = new Map<string, number>();
  let imported = 0;
  let rewritten = 0;
  for (const reference of references) {
    let nextValue = reference.value;
    for (const url of imageUrlsFromReference(reference)) {
      try {
        let mediaId = importedByUrl.get(url);
        if (!mediaId) {
          mediaId = await importProductImageUrl(url, folder, reference.altText || null);
          importedByUrl.set(url, mediaId);
          imported++;
        }
        ids.add(mediaId);
        nextValue = nextValue.split(url).join(`/api/media/${mediaId}`);
      } catch (error: any) {
        warnings.push(`Could not import product image ${url}: ${error?.message || error}`);
      }
    }
    if (nextValue !== reference.value) {
      const result: any = await queryOrThrow(
        `UPDATE ${reference.table} SET ${reference.column} = ? WHERE id = ? AND ${reference.column} = ?`,
        [nextValue, reference.id, reference.value]
      );
      rewritten += Number(result?.affectedRows || 0);
    }
  }

  const mediaIds = [...ids];
  if (!mediaIds.length) {
    return {
      folderId: folder.folderId, path: folder.path, mediaIds, moved: 0,
      imported, rewritten, warnings,
    };
  }

  const sets = ['folder_id = ?'];
  const params: any[] = [folder.folderId];
  const optionalFields: Array<[string, unknown]> = [
    ['folder_path', folder.path],
    ['product_id', productId],
    ['category_id', folder.categoryId],
    ['brand_id', folder.brandId],
    ['section', 'product'],
  ];
  for (const [column, value] of optionalFields) {
    if (!hasColumn('media_files', column)) continue;
    sets.push(`${column} = ?`);
    params.push(value);
  }
  if (hasColumn('media_files', 'updated_at')) sets.push('updated_at = CURRENT_TIMESTAMP');
  const liveClause = hasColumn('media_files', 'deleted_at') ? ' AND deleted_at IS NULL' : '';
  const placeholders = mediaIds.map(() => '?').join(', ');
  const result: any = await queryOrThrow(
    `UPDATE media_files SET ${sets.join(', ')}
      WHERE id IN (${placeholders})${liveClause}`,
    [...params, ...mediaIds]
  );
  return {
    folderId: folder.folderId,
    path: folder.path,
    mediaIds,
    moved: Number(result?.affectedRows || 0),
    imported,
    rewritten,
    warnings,
  };
}

/**
 * Permanent delete (legacy behavior). Prefer trashMediaFile for the
 * admin UI; permanentlyDeleteMediaFile adds a usage check.
 */
export async function deleteMediaFile(id: number) {
  await query(`DELETE FROM media_files WHERE id = ?`, [id]);
}

export async function deleteMediaFolder(
  id: number
): Promise<'deleted' | 'not_empty' | 'not_found'> {
  const folder = await getFolderById(id);
  if (!folder) return 'not_found';
  // Trashed files still count: deleting the folder would orphan them.
  const files = await query<any[]>(`SELECT COUNT(*) AS c FROM media_files WHERE folder_id = ?`, [id]);
  const children = await query<any[]>(`SELECT COUNT(*) AS c FROM media_folders WHERE parent_id = ?`, [id]);
  if (Number(files?.[0]?.c || 0) > 0 || Number(children?.[0]?.c || 0) > 0) return 'not_empty';
  await query(`DELETE FROM media_folders WHERE id = ?`, [id]);
  return 'deleted';
}

// Global jump search across the whole library: matching folders (with
// their full path) and matching files (with their folder path), regardless
// of the folder currently open.
export async function searchMedia(search: string, page: number, perPage = 24) {
  const ready = await ensureMediaSchema();
  const like = `%${search}%`;
  const folderRows = await queryOrThrow<any[]>(
    `SELECT * FROM media_folders WHERE name ILIKE ? ORDER BY name ASC LIMIT 60`,
    [like]
  );
  const allFolders = await queryOrThrow<any[]>(`SELECT id, name, parent_id FROM media_folders`);
  const byId = new Map<number, any>((allFolders || []).map((f) => [f.id, f]));
  const pathOf = (f: any): string => {
    const parts = [f.name];
    let cur = f;
    while (cur.parent_id && byId.get(cur.parent_id)) {
      cur = byId.get(cur.parent_id);
      parts.unshift(cur.name);
    }
    return parts.join(' / ');
  };
  const folders = (folderRows || []).map((f) => ({ ...f, path: pathOf(f) }));

  const matchClause = ready
    ? '(filename ILIKE ? OR seo_filename ILIKE ? OR alt_text ILIKE ? OR original_filename ILIKE ?)'
    : 'filename ILIKE ?';
  const matchParams = ready ? [like, like, like, like] : [like];
  const activeClause = ready ? ' AND deleted_at IS NULL' : '';
  const countRows = await queryOrThrow<any[]>(
    `SELECT COUNT(*) AS c FROM media_files WHERE ${matchClause}${activeClause}`,
    matchParams
  );
  const total = Number(countRows?.[0]?.c || 0);
  const pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(Math.max(1, page), pages);
  const fileRows = await queryOrThrow<any[]>(
    `SELECT ${META_COLUMNS}, ${ready ? META_COLUMNS_NEW : META_COLUMNS_LEGACY_NULL}
     FROM media_files WHERE ${matchClause}${activeClause}
     ORDER BY id DESC LIMIT ${perPage} OFFSET ${(safePage - 1) * perPage}`,
    matchParams
  );
  const files = (fileRows || []).map((f) => {
    const displayPath =
      f.folder_id && byId.get(f.folder_id) ? pathOf(byId.get(f.folder_id)) : 'Image Manager';
    return {
      ...withUrl(f),
      folder_name: f.folder_id ? byId.get(f.folder_id)?.name || '' : '',
      // folder_path is the stored slug path; fall back to the display
      // path for legacy rows/UI that read it as a label.
      folder_path: f.folder_path || displayPath,
      folder_path_display: displayPath,
    };
  });
  return { folders, files, total, page: safePage, pages };
}

export async function renameMediaFolder(id: number, name: string): Promise<boolean> {
  const folder = await getFolderById(id);
  if (!folder) return false;
  await query(`UPDATE media_folders SET name = ? WHERE id = ?`, [name.slice(0, 150), id]);
  return true;
}

export async function renameMediaFile(id: number, filename: string): Promise<boolean> {
  const file = await getMediaFileMeta(id, { includeDeleted: true });
  if (!file) return false;
  if (await ensureMediaSchema()) {
    const unique = await uniqueFilenameInFolder(file.folder_id, filename.slice(0, 255), id);
    await queryOrThrow(
      `UPDATE media_files SET filename = ?, seo_filename = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [unique, unique, id]
    );
  } else {
    await query(`UPDATE media_files SET filename = ? WHERE id = ?`, [filename.slice(0, 255), id]);
  }
  return true;
}

export interface UpdateMediaMetaPatch {
  altText?: string | null;
  seoFilename?: string | null;
  filename?: string;
  folderId?: number | null;
}

/** Edit alt text / SEO filename / folder from the admin UI. */
export async function updateMediaMeta(
  id: number,
  patch: UpdateMediaMetaPatch
): Promise<MediaFileMeta | null> {
  await requireSchema();
  const file = await getMediaFileMeta(id, { includeDeleted: true });
  if (!file) return null;
  const sets: string[] = ['updated_at = CURRENT_TIMESTAMP'];
  const params: any[] = [];
  const targetFolder = patch.folderId !== undefined ? patch.folderId : file.folder_id;
  if (patch.altText !== undefined) {
    sets.push('alt_text = ?');
    params.push(patch.altText ? patch.altText.slice(0, 500) : null);
  }
  const newName = patch.seoFilename ?? patch.filename;
  if (newName) {
    const unique = await uniqueFilenameInFolder(targetFolder, newName.slice(0, 255), id);
    sets.push('filename = ?', 'seo_filename = ?');
    params.push(unique, unique);
  }
  if (patch.folderId !== undefined) {
    sets.push('folder_id = ?', 'folder_path = ?');
    params.push(patch.folderId, await folderPathForId(patch.folderId));
  }
  params.push(id);
  await queryOrThrow(`UPDATE media_files SET ${sets.join(', ')} WHERE id = ?`, params);
  return getMediaFileMeta(id, { includeDeleted: true });
}

// ---------------------------------------------------------------------------
// Usage detection. Columns verified against the 2026-12-03 dump (note:
// products has NO image_url — product photos live in product_images) plus
// offer_sections/site_pages which the app creates itself. Only columns
// that actually exist in the live DB are queried.
// ---------------------------------------------------------------------------

const USAGE_CANDIDATES: Array<[table: string, column: string]> = [
  ['product_images', 'image_url'],
  ['banners', 'image_url'],
  ['categories', 'image'],
  ['categories', 'banner'],
  ['categories', 'og_image'],
  ['brands', 'logo'],
  ['brands', 'banner'],
  ['brands', 'og_image'],
  ['blog_posts', 'featured_image'],
  ['campaigns', 'banner'],
  ['offer_sections', 'image_url'],
  ['offer_sections', 'cover_image_url'],
  ['option_library_values', 'image_url'],
  ['product_option_values', 'image_url'],
  ['pc_builder_category_selections', 'image_url'],
  ['product_seo', 'og_image'],
  ['seo_landing_pages', 'og_image'],
  ['users', 'avatar'],
  ['expenses', 'receipt_image'],
  ['cms_pages', 'content'],
  ['site_pages', 'content'],
  ['product_descriptions', 'rich_content'],
  ['site_settings', 'value'],
  ['business_settings', 'setting_value'],
];

export interface MediaUsage {
  id: number | null;
  url: string;
  total: number;
  inUse: boolean;
  /** Rows referencing the file, keyed 'table.column', zero counts omitted. */
  bySource: Record<string, number>;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Count references to a media file across the shop. Accepts an id, a
 * /api/media/<id> URL (query string ok), or any other URL string matched
 * literally. The id patterns require a terminator after the id so
 * /api/media/12 never matches /api/media/123, and embedded references
 * (HTML/JSON in settings and page content) are caught too.
 */
export async function countMediaUsage(idOrUrl: number | string): Promise<MediaUsage> {
  let id: number | null = null;
  let patterns: string[];
  if (typeof idOrUrl === 'number') {
    id = idOrUrl;
  } else {
    const m = String(idOrUrl).match(/\/api\/media\/(\d+)(?:[?#/]|$)/);
    if (m) id = Number(m[1]);
  }
  if (id !== null) {
    const base = `%/api/media/${id}`;
    patterns = [
      base,
      `${base}?%`,
      `${base}/%`,
      `${base}#%`,
      `${base}"%`,
      `${base}'%`,
      `${base} %`,
      `${base})%`,
      `${base}]%`,
      `${base}}%`,
    ];
  } else {
    const literal = escapeLike(String(idOrUrl));
    patterns = [literal, `%${literal}%`];
  }

  const existing = await queryOrThrow<any[]>(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public'`
  );
  const existingSet = new Set(
    (existing || []).map((r) => `${r.table_name}.${r.column_name}`)
  );
  const candidates = USAGE_CANDIDATES.filter(([t, c]) => existingSet.has(`${t}.${c}`));
  const url = id !== null ? mediaUrl(id) : String(idOrUrl);
  if (!candidates.length) return { id, url, total: 0, inUse: false, bySource: {} };

  const likeClause = patterns.map(() => `CAST(COL AS TEXT) LIKE ? ESCAPE '\\'`).join(' OR ');
  const params: any[] = [];
  const unions = candidates.map(([table, column]) => {
    params.push(...patterns);
    return `SELECT '${table}.${column}' AS source, COUNT(*)::int AS c
              FROM "${table}"
             WHERE "${column}" IS NOT NULL
               AND (${likeClause.replaceAll('COL', `"${column}"`)})`;
  });
  const rows = await queryOrThrow<any[]>(unions.join(' UNION ALL '), params);
  const bySource: Record<string, number> = {};
  let total = 0;
  for (const row of rows || []) {
    const c = Number(row.c || 0);
    if (c > 0) bySource[row.source] = c;
    total += c;
  }
  return { id, url, total, inUse: total > 0, bySource };
}

// ---------------------------------------------------------------------------
// Trash / restore / permanent delete
// ---------------------------------------------------------------------------

/** Soft-delete: hidden from listing/search/serving, restorable. */
export async function trashMediaFile(id: number): Promise<boolean> {
  await requireSchema();
  const res: any = await queryOrThrow(
    `UPDATE media_files SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NULL`,
    [id]
  );
  return Number(res?.affectedRows || 0) > 0;
}

export async function restoreMediaFile(id: number): Promise<boolean> {
  await requireSchema();
  const res: any = await queryOrThrow(
    `UPDATE media_files SET deleted_at = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NOT NULL`,
    [id]
  );
  return Number(res?.affectedRows || 0) > 0;
}

export async function listTrashedMedia(page: number, perPage = 24) {
  await requireSchema();
  const countRows = await queryOrThrow<any[]>(
    `SELECT COUNT(*) AS c FROM media_files WHERE deleted_at IS NOT NULL`
  );
  const total = Number(countRows?.[0]?.c || 0);
  const pages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(Math.max(1, page), pages);
  const files = await queryOrThrow<any[]>(
    `SELECT ${META_COLUMNS}, ${META_COLUMNS_NEW} FROM media_files
      WHERE deleted_at IS NOT NULL
      ORDER BY deleted_at DESC, id DESC
      LIMIT ${perPage} OFFSET ${(safePage - 1) * perPage}`
  );
  return { files: (files || []).map(withUrl), total, page: safePage, pages };
}

/**
 * Hard delete including variants (FK cascade). Refuses while the file is
 * referenced anywhere countMediaUsage can see, unless opts.force.
 */
export async function permanentlyDeleteMediaFile(
  id: number,
  opts: { force?: boolean } = {}
): Promise<{ deleted: boolean; usage: MediaUsage }> {
  const usage = await countMediaUsage(id);
  if (usage.inUse && !opts.force) return { deleted: false, usage };
  await queryOrThrow(`DELETE FROM media_files WHERE id = ?`, [id]);
  return { deleted: true, usage };
}

/** Permanently delete trash older than `olderThanDays` (default 30). */
export async function purgeTrashedMedia(olderThanDays = 30): Promise<number> {
  await requireSchema();
  const days = Math.max(0, Math.floor(olderThanDays) || 0);
  const res: any = await queryOrThrow(
    `DELETE FROM media_files
      WHERE deleted_at IS NOT NULL
        AND deleted_at < CURRENT_TIMESTAMP - (? * INTERVAL '1 day')`,
    [days]
  );
  return Number(res?.affectedRows || 0);
}

// ---------------------------------------------------------------------------
// Stats for the admin dashboard / storage overview
// ---------------------------------------------------------------------------

export interface MediaStats {
  schemaReady: boolean;
  totalFiles: number;
  trashedFiles: number;
  totalFolders: number;
  /** Stored original bytes, active files. */
  totalBytes: number;
  /** Sum of original_size (pre-optimization uploads), active files. */
  originalBytes: number;
  variantCount: number;
  variantBytes: number;
  byStatus: Record<string, number>;
  byMimeType: Record<string, number>;
  missingAltText: number;
  missingSeoFilename: number;
}

export async function getMediaStats(): Promise<MediaStats> {
  const ready = await ensureMediaSchema();
  const folderRows = await queryOrThrow<any[]>(
    `SELECT COUNT(*)::int AS c FROM media_folders`
  );
  const totalFolders = Number(folderRows?.[0]?.c || 0);
  if (!ready) {
    const rows = await queryOrThrow<any[]>(
      `SELECT COUNT(*)::int AS total, COALESCE(SUM(size_bytes), 0)::bigint AS bytes
         FROM media_files`
    );
    return {
      schemaReady: false,
      totalFiles: Number(rows?.[0]?.total || 0),
      trashedFiles: 0,
      totalFolders,
      totalBytes: Number(rows?.[0]?.bytes || 0),
      originalBytes: Number(rows?.[0]?.bytes || 0),
      variantCount: 0,
      variantBytes: 0,
      byStatus: {},
      byMimeType: {},
      missingAltText: 0,
      missingSeoFilename: 0,
    };
  }
  const [summary, statusRows, mimeRows, variantRows] = await Promise.all([
    queryOrThrow<any[]>(
      `SELECT
         COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS total,
         COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS trashed,
         COALESCE(SUM(size_bytes) FILTER (WHERE deleted_at IS NULL), 0)::bigint AS bytes,
         COALESCE(SUM(COALESCE(original_size, size_bytes)) FILTER (WHERE deleted_at IS NULL), 0)::bigint AS original_bytes,
         COUNT(*) FILTER (WHERE deleted_at IS NULL AND (alt_text IS NULL OR alt_text = ''))::int AS missing_alt,
         COUNT(*) FILTER (WHERE deleted_at IS NULL AND (seo_filename IS NULL OR seo_filename = ''))::int AS missing_seo
       FROM media_files`
    ),
    queryOrThrow<any[]>(
      `SELECT COALESCE(optimization_status, 'pending') AS status, COUNT(*)::int AS c
         FROM media_files WHERE deleted_at IS NULL GROUP BY 1`
    ),
    queryOrThrow<any[]>(
      `SELECT mime_type, COUNT(*)::int AS c
         FROM media_files WHERE deleted_at IS NULL GROUP BY 1 ORDER BY c DESC`
    ),
    queryOrThrow<any[]>(
      `SELECT COUNT(*)::int AS c, COALESCE(SUM(size_bytes), 0)::bigint AS bytes
         FROM media_variants`
    ),
  ]);
  const s = summary?.[0] || {};
  return {
    schemaReady: true,
    totalFiles: Number(s.total || 0),
    trashedFiles: Number(s.trashed || 0),
    totalFolders,
    totalBytes: Number(s.bytes || 0),
    originalBytes: Number(s.original_bytes || 0),
    variantCount: Number(variantRows?.[0]?.c || 0),
    variantBytes: Number(variantRows?.[0]?.bytes || 0),
    byStatus: Object.fromEntries((statusRows || []).map((r) => [r.status, Number(r.c)])),
    byMimeType: Object.fromEntries((mimeRows || []).map((r) => [r.mime_type, Number(r.c)])),
    missingAltText: Number(s.missing_alt || 0),
    missingSeoFilename: Number(s.missing_seo || 0),
  };
}
