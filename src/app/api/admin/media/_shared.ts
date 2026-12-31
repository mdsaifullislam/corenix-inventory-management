import { NextResponse } from 'next/server';
import { createHash } from 'crypto';
import sharp from 'sharp';
import { requireStaff } from '@/lib/auth';
import { query, queryOrThrow } from '@/lib/db';
import * as mediaLib from '@/lib/media';
import { generateMissingAltText } from '@/lib/media-seo';
import { getCategoryBrandSeparation, normalizeProductCategoryBrand, trueCategoryOf, withTrueCategory } from '@/lib/category-brand-separation';
import {
  canViewMedia,
  canUploadMedia,
  canEditMedia,
  canDeleteMedia,
  canPermanentDelete,
  canManageFolders,
  getMediaPermissions,
  mediaRoleTier,
} from '@/lib/media-permissions';

// ---------------------------------------------------------------------------
// Shared core for the admin media API (src/app/api/admin/media/**).
//
// The lib layer (src/lib/media*.ts) is being extended in parallel:
//   media-db.ts       ensureMediaSchema()
//   media-optimize.ts validateImage / optimizeImage / processMediaFile(id)
//   media-seo.ts      seoFilename / generateAltText / buildFolderPath
//   media.ts          storeMediaFile (extended), ensureFolderPath,
//                     autoFolderForProduct, countMediaUsage, trash/restore,
//                     stats
// Those modules may not exist yet when this code is type-checked, and the
// new media_files columns (alt_text, folder_path, content hash, trash,
// processing status, variants, …) may not exist yet in a given database.
// So: optional lib functions are loaded dynamically and used when present,
// and every SQL statement is built from a probed column list
// (information_schema) instead of assuming the new schema. Anything the
// schema cannot store yet is reported back in `skipped_fields` / notes
// rather than failing the request, and real DB errors surface as 500 +
// message (+ the add-media-system.sql hint on permission errors).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic';

const media: any = mediaLib as any;

// --- Optional parallel-lib loading -----------------------------------------

const optionalLibCache = new Map<string, Promise<any | null>>();

export function loadOptionalLib(name: 'media-db' | 'media-optimize' | 'media-seo'): Promise<any | null> {
  let cached = optionalLibCache.get(name);
  if (!cached) {
    cached = (async () => {
      try {
        if (name === 'media-db') return await import('@/lib/media-db' as any);
        if (name === 'media-optimize') return await import('@/lib/media-optimize' as any);
        return await import('@/lib/media-seo' as any);
      } catch {
        return null;
      }
    })();
    optionalLibCache.set(name, cached);
  }
  return cached;
}

let schemaEnsured: Promise<void> | null = null;

/** Run ensureMediaSchema() once per process when the lib provides it. */
export function ensureSchema(): Promise<void> {
  if (!schemaEnsured) {
    schemaEnsured = (async () => {
      const db = await loadOptionalLib('media-db');
      const fn = db?.ensureMediaSchema || media.ensureMediaSchema;
      if (typeof fn === 'function') {
        try {
          await fn();
        } catch (error: any) {
          // DDL may be denied for the app user while the tables are still
          // readable; let the actual query surface the real error + hint.
          console.error('[media] ensureMediaSchema failed:', error?.message || error);
        }
      }
      schemaCache = null; // columns may have just been added
    })();
  }
  return schemaEnsured;
}

// --- Auth / RBAC ------------------------------------------------------------

export type MediaAction = 'view' | 'upload' | 'edit' | 'delete' | 'permanentDelete' | 'manageFolders';

const ACTION_CHECK: Record<MediaAction, (user: any) => boolean> = {
  view: canViewMedia,
  upload: canUploadMedia,
  edit: canEditMedia,
  delete: canDeleteMedia,
  permanentDelete: canPermanentDelete,
  manageFolders: canManageFolders,
};

const ACTION_LABEL: Record<MediaAction, string> = {
  view: 'view media',
  upload: 'upload media',
  edit: 'edit media',
  delete: 'delete media',
  permanentDelete: 'permanently delete media (Super Admin only)',
  manageFolders: 'manage media folders',
};

export async function authorize(
  action: MediaAction
): Promise<{ user: any; error: null } | { user: null; error: NextResponse }> {
  const user = await requireStaff();
  if (!user) {
    return {
      user: null,
      error: NextResponse.json(
        { success: false, error: 'Unauthorized: staff sign-in required.' },
        { status: 401 }
      ),
    };
  }
  if (!ACTION_CHECK[action](user)) {
    return {
      user: null,
      error: NextResponse.json(
        {
          success: false,
          error: `Forbidden: your role (${(user as any).role_name || (user as any).role_slug || 'staff'}) cannot ${ACTION_LABEL[action]}.`,
          role_tier: mediaRoleTier(user as any),
          permissions: getMediaPermissions(user as any),
        },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}

export function permissionsPayload(user: any) {
  return { role_tier: mediaRoleTier(user), permissions: getMediaPermissions(user) };
}

// --- Errors -----------------------------------------------------------------

export function mediaError(error: any, fallback: string, status = 500): NextResponse {
  const message = error?.message || fallback;
  const isPermission = error?.code === '42501' || /permission denied/i.test(message);
  const isMissing = error?.code === '42P01' || error?.code === '42703' || /does not exist/i.test(message);
  return NextResponse.json(
    {
      success: false,
      error: message,
      ...(isPermission || isMissing
        ? {
            hint:
              'The media tables/columns are missing or the app database user has no permission on them. ' +
              'Run scripts/add-media-system.sql (e.g. .\\scripts\\run-sql.ps1 scripts\\add-media-system.sql), ' +
              'then scripts/fix-all-table-permissions.sql if permission is still denied, and refresh.',
          }
        : {}),
    },
    { status }
  );
}

export function badRequest(message: string, extra: Record<string, any> = {}): NextResponse {
  return NextResponse.json({ success: false, error: message, ...extra }, { status: 400 });
}

// --- Schema probing ----------------------------------------------------------

export interface RefColumn {
  table: string;
  column: string;
  label: string;
  hasId?: boolean;
}

export interface MediaSchema {
  fileCols: Set<string>;
  folderCols: Set<string>;
  variantCols: Set<string>;
  tables: Set<string>;
  tableCols: Map<string, Set<string>>;
  refCols: RefColumn[];
  // Resolved optional column names (null when the schema lacks them).
  altCol: string | null;
  folderPathCol: string | null;
  hashCol: string | null;
  statusCol: string | null;
  deletedAtCol: string | null;
  trashedFlagCol: string | null;
  originalSizeCol: string | null;
  optimizedSizeCol: string | null;
  productCol: string | null;
  categoryCol: string | null;
  brandCol: string | null;
  sectionCol: string | null;
  updatedAtCol: string | null;
  variantMediaCol: string | null;
  variantNameCol: string | null;
  variantDataCol: string | null;
}

const REF_CANDIDATES: RefColumn[] = [
  { table: 'product_images', column: 'image_url', label: 'Product image' },
  { table: 'categories', column: 'image', label: 'Category image' },
  { table: 'categories', column: 'banner', label: 'Category banner' },
  { table: 'categories', column: 'og_image', label: 'Category OG image' },
  { table: 'brands', column: 'logo', label: 'Brand logo' },
  { table: 'brands', column: 'banner', label: 'Brand banner' },
  { table: 'brands', column: 'og_image', label: 'Brand OG image' },
  { table: 'banners', column: 'image_url', label: 'Banner' },
  { table: 'quick_explore_cards', column: 'image_url', label: 'Quick Explore card' },
  { table: 'blog_posts', column: 'featured_image', label: 'Blog featured image' },
  { table: 'blog_posts', column: 'content', label: 'Blog content' },
  { table: 'offer_sections', column: 'image_url', label: 'Offer section image' },
  { table: 'offer_sections', column: 'cover_image_url', label: 'Offer section cover' },
  { table: 'seo_landing_pages', column: 'og_image', label: 'SEO landing OG image' },
  { table: 'seo_landing_pages', column: 'dynamic_content', label: 'SEO landing content' },
  { table: 'change_requests', column: 'old_value_json', label: 'Pending change request' },
  { table: 'change_requests', column: 'new_value_json', label: 'Pending change request' },
  { table: 'approval_requests', column: 'payload', label: 'Pending approval request' },
  { table: 'site_settings', column: 'value', label: 'Site setting' },
  { table: 'campaigns', column: 'banner', label: 'Campaign banner' },
  { table: 'option_library_values', column: 'image_url', label: 'Option image' },
  { table: 'product_option_values', column: 'image_url', label: 'Product option image' },
  { table: 'pc_builder_category_selections', column: 'image_url', label: 'PC Builder image' },
  { table: 'product_seo', column: 'og_image', label: 'Product OG image' },
  { table: 'users', column: 'avatar', label: 'User avatar' },
  { table: 'expenses', column: 'receipt_image', label: 'Expense receipt' },
  { table: 'cms_pages', column: 'content', label: 'CMS page content' },
  { table: 'site_pages', column: 'content', label: 'Site page content' },
  { table: 'product_descriptions', column: 'rich_content', label: 'Product description' },
  { table: 'product_descriptions', column: 'overview', label: 'Product description' },
  { table: 'business_settings', column: 'setting_value', label: 'Business setting' },
];

let schemaCache: { at: number; schema: MediaSchema } | null = null;
let schemaProbeInFlight: Promise<MediaSchema> | null = null;
const SCHEMA_TTL_MS = 60_000;

function pick(cols: Set<string>, names: string[]): string | null {
  for (const n of names) if (cols.has(n)) return n;
  return null;
}

export function probeSchema(force = false): Promise<MediaSchema> {
  if (!force && schemaCache && Date.now() - schemaCache.at < SCHEMA_TTL_MS) {
    return Promise.resolve(schemaCache.schema);
  }
  // Concurrent cold/expired probes share one information_schema scan
  // instead of stampeding it once per simultaneous request.
  if (!force && schemaProbeInFlight) return schemaProbeInFlight;
  const promise = probeSchemaUncached();
  if (!force) {
    schemaProbeInFlight = promise;
    promise
      .catch(() => {})
      .finally(() => {
        if (schemaProbeInFlight === promise) schemaProbeInFlight = null;
      });
  }
  return promise;
}

async function probeSchemaUncached(): Promise<MediaSchema> {
  const probeTables = [
    'media_files', 'media_folders', 'media_variants', 'products', 'brands', 'categories',
    'product_options',
    ...REF_CANDIDATES.map((c) => c.table),
  ];
  const rows = await queryOrThrow<any[]>(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name IN (${[...new Set(probeTables)].map((t) => `'${t}'`).join(',')})`
  );
  const byTable = new Map<string, Set<string>>();
  for (const r of rows || []) {
    if (!byTable.has(r.table_name)) byTable.set(r.table_name, new Set());
    byTable.get(r.table_name)!.add(r.column_name);
  }
  const fileCols = byTable.get('media_files') || new Set<string>();
  const variantCols = byTable.get('media_variants') || new Set<string>();
  const schema: MediaSchema = {
    fileCols,
    folderCols: byTable.get('media_folders') || new Set<string>(),
    variantCols,
    tables: new Set(byTable.keys()),
    tableCols: byTable,
    refCols: REF_CANDIDATES.filter((c) => byTable.get(c.table)?.has(c.column)).map((c) => ({ ...c, hasId: byTable.get(c.table)?.has('id') })),
    altCol: pick(fileCols, ['alt_text', 'alt']),
    folderPathCol: pick(fileCols, ['folder_path', 'path']),
    hashCol: pick(fileCols, ['content_hash', 'sha256', 'file_hash', 'hash']),
    statusCol: pick(fileCols, ['optimization_status', 'processing_status', 'status']),
    deletedAtCol: pick(fileCols, ['deleted_at', 'trashed_at']),
    trashedFlagCol: pick(fileCols, ['is_trashed', 'is_deleted', 'trashed']),
    originalSizeCol: pick(fileCols, ['original_size_bytes', 'original_size', 'source_size_bytes']),
    optimizedSizeCol: pick(fileCols, ['optimized_size_bytes', 'optimized_size']),
    productCol: pick(fileCols, ['product_id']),
    categoryCol: pick(fileCols, ['category_id']),
    brandCol: pick(fileCols, ['brand_id']),
    sectionCol: pick(fileCols, ['section']),
    updatedAtCol: pick(fileCols, ['updated_at']),
    variantMediaCol: pick(variantCols, ['media_id', 'media_file_id', 'file_id']),
    variantNameCol: pick(variantCols, ['variant', 'name', 'type', 'variant_name']),
    variantDataCol: pick(variantCols, ['data_base64', 'data']),
  };
  schemaCache = { at: Date.now(), schema };
  return schema;
}

export function hasTrash(schema: MediaSchema): boolean {
  return Boolean(schema.deletedAtCol || schema.trashedFlagCol || schema.statusCol === 'status');
}

/** SQL predicate (alias mf) for "row is trashed" / "row is live". */
export function trashedPredicate(schema: MediaSchema, alias = 'mf'): string {
  const parts: string[] = [];
  if (schema.deletedAtCol) parts.push(`${alias}.${schema.deletedAtCol} IS NOT NULL`);
  if (schema.trashedFlagCol) parts.push(`${alias}.${schema.trashedFlagCol} IN (1, true)`);
  if (schema.statusCol === 'status') parts.push(`${alias}.status = 'trashed'`);
  return parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
}

export function livePredicate(schema: MediaSchema, alias = 'mf'): string {
  return `NOT ${trashedPredicate(schema, alias)}`;
}

// --- Usage -------------------------------------------------------------------

/**
 * Referenced-media counts, computed in ONE pass per reference column
 * (extract every /api/media/<id> once) and cached 60s. The old shape ran
 * ~24 regex COUNT subqueries PER FILE ROW: the Unused section / stats
 * evaluated them for all ~1,800 files (tens of millions of regex scans
 * over product_images/descriptions/settings), which is what made the
 * Image Manager hang and the fetch fail. Never reintroduce per-row
 * usage subqueries in list/count SQL.
 */
let refCountsCache: { at: number; promise: Promise<Map<number, number>> } | null = null;
const REF_CACHE_TTL_MS = 300_000;

export function referencedMediaCounts(schema: MediaSchema): Promise<Map<number, number>> {
  if (refCountsCache && Date.now() - refCountsCache.at < REF_CACHE_TTL_MS) {
    return refCountsCache.promise;
  }
  const promise = (async () => {
    const counts = new Map<number, number>();
    // Batches of 4: 24 parallel regexp scans saturated the pool (max 15)
    // and the laptop CPU, starving the list request itself.
    for (let i = 0; i < schema.refCols.length; i += 4) {
      await Promise.all(schema.refCols.slice(i, i + 4).map(async (c) => {
        // query() swallows errors: one unreadable reference table must
        // not break the whole library (its refs just don't count).
        const rows = await query<any[]>(
          `SELECT (regexp_matches(CAST(${c.column} AS TEXT), '/api/media/([0-9]+)', 'g'))[1]::int AS media_id,
                  COUNT(*)::int AS c
             FROM ${c.table}
            WHERE CAST(${c.column} AS TEXT) LIKE '%/api/media/%'
            GROUP BY 1`
        );
        for (const r of rows || []) {
          const id = Number(r.media_id);
          if (Number.isFinite(id)) counts.set(id, (counts.get(id) || 0) + Number(r.c || 0));
        }
      }));
    }
    return counts;
  })();
  refCountsCache = { at: Date.now(), promise };
  promise.catch(() => { if (refCountsCache?.promise === promise) refCountsCache = null; });
  return promise;
}

/** Inline int list for IN (...) — ids come from our own DB scan, coerced. */
export function idListSql(ids: Iterable<number>): string {
  const list = [...ids].map((n) => Math.trunc(Number(n))).filter((n) => Number.isFinite(n) && n > 0);
  return list.length ? list.join(',') : 'NULL';
}

export interface UsageReference {
  source: string;
  table: string;
  column: string;
  count: number;
  ids: number[];
}

export async function usageDetails(
  schema: MediaSchema,
  id: number
): Promise<{ count: number; references: UsageReference[] }> {
  const [counts, perSource] = await Promise.all([
    referencedMediaCounts(schema),
    Promise.all(
      schema.refCols.map(async (c) => {
        const hasId = c.hasId !== false; // e.g. site_settings is keyed by `key`, no id
        const rows = await query<any[]>(
          `SELECT ${hasId ? 'id' : 'NULL AS id'} FROM ${c.table}
           WHERE CAST(${c.column} AS TEXT) LIKE '%/api/media/' || ? || '%'
             AND CAST(${c.column} AS TEXT) ~ ('/api/media/' || ? || '([^0-9]|$)') LIMIT 50`,
          [id, id]
        );
        return { c, rows: rows || [] };
      })
    ),
  ]);
  const references: UsageReference[] = [];
  for (const { c, rows } of perSource) {
    if (rows.length) {
      references.push({
        source: c.label,
        table: c.table,
        column: c.column,
        count: rows.length,
        ids: rows.map((r) => Number(r.id)).filter((n) => Number.isFinite(n)),
      });
    }
  }
  return { count: counts.get(id) || 0, references };
}

// --- Folders / sections -------------------------------------------------------

export interface FolderRow {
  id: number;
  name: string;
  slug: string;
  parent_id: number | null;
  is_system?: number;
  [k: string]: any;
}

let foldersInFlight: { key: string; promise: Promise<FolderRow[]> } | null = null;

export function allFolders(schema: MediaSchema): Promise<FolderRow[]> {
  if (!schema.tables.has('media_folders')) return Promise.resolve([]);
  const key = schema.folderCols.has('is_system') ? 'sys' : 'plain';
  if (foldersInFlight?.key === key) return foldersInFlight.promise;
  const promise = (async (): Promise<FolderRow[]> => {
    const rows = await queryOrThrow<any[]>(
      `SELECT id, name, slug, parent_id${schema.folderCols.has('is_system') ? ', is_system' : ''}
       FROM media_folders ORDER BY name ASC`
    );
    return rows || [];
  })();
  foldersInFlight = { key, promise };
  promise
    .catch(() => {})
    .finally(() => {
      if (foldersInFlight?.promise === promise) foldersInFlight = null;
    });
  return promise;
}

export function folderPathMap(folders: FolderRow[]): Map<number, string> {
  const byId = new Map(folders.map((f) => [Number(f.id), f]));
  const cache = new Map<number, string>();
  const pathOf = (id: number, seen = new Set<number>()): string => {
    if (cache.has(id)) return cache.get(id)!;
    const folder = byId.get(id);
    if (!folder || seen.has(id)) return '';
    seen.add(id);
    const own = String(folder.slug || folder.name || '').toLowerCase();
    const parent = folder.parent_id ? pathOf(Number(folder.parent_id), seen) : '';
    const path = parent ? `${parent}/${own}` : own;
    cache.set(id, path);
    return path;
  };
  for (const f of folders) pathOf(Number(f.id));
  return cache;
}

/**
 * Folder ids whose files belong in a folder view: the folder itself,
 * every descendant, and the equivalent category subtree in the other
 * allocation trees.
 *
 * Product images are filed at
 *   Products/<category chain>/<brand>/<product id>
 * while older libraries also contain a bare category-mirrored tree
 * (<category chain>) and category images live under
 * Categories/<category chain>. Opening "Accessories > Bluetooth
 * Adapter" therefore used to show 0 images even though the product
 * photo sat two levels deeper under Products. A folder view is a
 * subtree view, and the three category trees are aliases of each
 * other below their root segment.
 *
 * Folder slugs are globally unique, so the same segment in another
 * tree is often stored suffixed (accessories-2); alias matching
 * ignores that numeric suffix per segment.
 */
export function folderViewIds(
  folders: FolderRow[],
  pathMap: Map<number, string>,
  selectedPath: string
): number[] {
  const clean = String(selectedPath || '').toLowerCase().replace(/^\/+|\/+$/g, '');
  if (!clean) return [];
  const normalize = (path: string) =>
    path.split('/').map((seg) => seg.replace(/-\d+$/, '')).join('/');
  const segments = clean.split('/');
  const variants = new Set<string>([normalize(clean)]);
  if (['products', 'categories'].includes(segments[0]) && segments.length > 1) {
    const rest = segments.slice(1).join('/');
    variants.add(normalize(rest));
    variants.add(normalize(`products/${rest}`));
    variants.add(normalize(`categories/${rest}`));
  } else if (
    !['products', 'categories', 'brands', 'banners', 'sliders', 'logos', 'blog',
      'general', 'offers', 'options', 'uncategorized', 'uploads'].includes(segments[0])
  ) {
    variants.add(normalize(`products/${clean}`));
    variants.add(normalize(`categories/${clean}`));
  }
  const roots = folders
    .filter((f) => variants.has(normalize(pathMap.get(Number(f.id)) || '')))
    .map((f) => Number(f.id));
  const children = new Map<number, number[]>();
  for (const f of folders) {
    if (!f.parent_id) continue;
    const parent = Number(f.parent_id);
    children.set(parent, [...(children.get(parent) || []), Number(f.id)]);
  }
  const ids = new Set<number>();
  const queue = [...roots];
  while (queue.length) {
    const id = queue.pop() as number;
    if (ids.has(id)) continue;
    ids.add(id);
    queue.push(...(children.get(id) || []));
  }
  return [...ids];
}

export const MEDIA_SECTIONS = [
  'all',
  'product',
  'category',
  'brand',
  'banners',
  'sliders',
  'logos',
  'blog',
  'general',
  'recent',
  'unused',
  'trash',
] as const;
export type MediaSection = (typeof MEDIA_SECTIONS)[number];

const SECTION_PATTERNS: Record<string, RegExp> = {
  product: /(^|\/)(products?|product-images?|gallery)(\/|$)/,
  category: /(^|\/)categor(y|ies)(\/|$)/,
  brand: /(^|\/)brands?(\/|$)/,
  banners: /(^|\/)banners?(\/|$)/,
  sliders: /(^|\/)(sliders?|carousel|hero|slides?)(\/|$)/,
  logos: /(^|\/)logos?(\/|$)/,
  blog: /(^|\/)(blog|articles?|posts?)(\/|$)/,
  general: /(^|\/)(general|misc|other|uploads?)(\/|$)/,
};

/** Derive the library section for one file from its folder path/metadata. */
export function deriveSection(input: {
  folderPath?: string | null;
  folderId?: number | null;
  productId?: number | null;
  categoryId?: number | null;
  brandId?: number | null;
  section?: string | null;
  trashed?: boolean;
}): string {
  if (input.trashed) return 'trash';
  const declared = String(input.section || '').toLowerCase();
  if (declared && (MEDIA_SECTIONS as readonly string[]).includes(declared)) return declared;
  const path = `/${String(input.folderPath || '').toLowerCase().replace(/^\/+|\/+$/g, '')}/`;
  // Most specific first: a brand logo is a logo, a category banner a banner.
  if (SECTION_PATTERNS.logos.test(path)) return 'logos';
  if (SECTION_PATTERNS.banners.test(path)) return 'banners';
  if (SECTION_PATTERNS.sliders.test(path)) return 'sliders';
  if (SECTION_PATTERNS.blog.test(path)) return 'blog';
  if (input.productId || SECTION_PATTERNS.product.test(path)) return 'product';
  if (input.brandId || SECTION_PATTERNS.brand.test(path)) return 'brand';
  if (input.categoryId || SECTION_PATTERNS.category.test(path)) return 'category';
  return 'general';
}

function sectionCondition(
  schema: MediaSchema,
  section: string,
  folders: FolderRow[],
  pathMap: Map<number, string>,
  params: any[],
  referencedIds?: Set<number>,
  productMediaIds?: Set<number>
): string | null {
  if (!section || section === 'all' || section === 'recent') {
    return livePredicate(schema);
  }
  if (section === 'trash') return trashedPredicate(schema);
  if (section === 'unused') {
    return `${livePredicate(schema)} AND mf.id NOT IN (${idListSql(referencedIds || [])})`;
  }
  const pattern = SECTION_PATTERNS[section];
  const folderIds = folders
    .filter((f) => pattern && pattern.test(`/${pathMap.get(Number(f.id)) || ''}/`))
    .map((f) => Number(f.id));
  const parts: string[] = [];
  if (folderIds.length) parts.push(`mf.folder_id IN (${folderIds.join(',')})`);
  if (schema.folderPathCol && pattern) {
    // folder_path heuristics for rows filed by path rather than folder row.
    const likeMap: Record<string, string[]> = {
      product: ['%product%'],
      category: ['%categor%'],
      brand: ['%brand%'],
      banners: ['%banner%'],
      sliders: ['%slider%', '%carousel%', '%hero%'],
      logos: ['%logo%'],
      blog: ['%blog%', '%article%'],
      general: ['%general%', '%misc%', '%uploads%'],
    };
    for (const like of likeMap[section] || []) {
      parts.push(`mf.${schema.folderPathCol} ILIKE ?`);
      params.push(like);
    }
  }
  if (schema.sectionCol) {
    parts.push(`mf.${schema.sectionCol} = ?`);
    params.push(section);
  }
  if (section === 'product') {
    if (schema.productCol) parts.push(`mf.${schema.productCol} IS NOT NULL`);
    if (productMediaIds?.size) parts.push(`mf.id IN (${idListSql(productMediaIds)})`);
  }
  if (section === 'brand' && schema.brandCol) parts.push(`mf.${schema.brandCol} IS NOT NULL`);
  if (section === 'category' && schema.categoryCol) parts.push(`mf.${schema.categoryCol} IS NOT NULL`);
  if (section === 'general') parts.push('mf.folder_id IS NULL');
  const scoped = parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
  return `${livePredicate(schema)} AND ${scoped}`;
}

// --- File row selection / serialisation --------------------------------------

const OPTIONAL_FILE_COLS = [
  'alt_text', 'alt', 'folder_path', 'path', 'content_hash', 'sha256', 'file_hash', 'hash',
  'processing_status', 'status', 'deleted_at', 'trashed_at', 'is_trashed', 'is_deleted',
  'original_size_bytes', 'original_size', 'source_size_bytes', 'optimized_size_bytes',
  'optimized_size', 'product_id', 'category_id', 'brand_id', 'section', 'updated_at',
  'title', 'uploaded_by', 'created_by',
  'seo_filename', 'original_filename', 'optimization_status', 'processing_error', 'storage_key',
];

/**
 * Metadata-only select: NEVER data_base64, and no per-row usage/assoc
 * subqueries (see referencedMediaCounts). usage_count/assoc_* are
 * placeholders filled by enrichFileRows() for the page being returned.
 */
export function fileSelect(schema: MediaSchema, alias = 'mf'): string {
  const base = ['id', 'folder_id', 'filename', 'mime_type', 'size_bytes', 'width', 'height', 'created_at'];
  const cols = [...base, ...OPTIONAL_FILE_COLS.filter((c) => schema.fileCols.has(c))];
  const parts = cols.map((c) => `${alias}.${c}`);
  parts.push(
    'NULL AS usage_count',
    'NULL AS assoc_product_id', 'NULL AS assoc_product_name', 'NULL AS assoc_product_sku',
    'NULL AS assoc_brand_id', 'NULL AS assoc_brand_name',
    'NULL AS assoc_category_id', 'NULL AS assoc_category_name'
  );
  return parts.join(', ');
}

interface AssocInfo {
  productId: number; productName: string | null; sku: string | null;
  brandId: number | null; brandName: string | null;
  categoryId: number | null; categoryName: string | null;
}
let assocCache: { at: number; promise: Promise<Map<number, AssocInfo>> } | null = null;

/** media id -> product/brand/category, one product_images scan, cached 60s. */
export function productAssocMap(schema: MediaSchema): Promise<Map<number, AssocInfo>> {
  if (assocCache && Date.now() - assocCache.at < REF_CACHE_TTL_MS) return assocCache.promise;
  const promise = (async () => {
    const map = new Map<number, AssocInfo>();
    if (!schema.tables.has('product_images') || !schema.tables.has('products')) return map;
    const rows = await query<any[]>(
      `SELECT pi.image_url, p.id AS product_id, p.name AS product_name, p.sku,
              p.brand_id, b.name AS brand_name, p.category_id, c.name AS category_name
         FROM product_images pi
         JOIN products p ON p.id = pi.product_id
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE pi.image_url LIKE '%/api/media/%'
        ORDER BY p.id ASC`
    );
    const sep = await getCategoryBrandSeparation().catch(() => null);
    for (const r of withTrueCategory(sep, rows || [])) {
      const m = String(r.image_url || '').match(/\/api\/media\/(\d+)(?:[^0-9]|$)/);
      if (!m) continue;
      const mediaId = Number(m[1]);
      if (map.has(mediaId)) continue;
      map.set(mediaId, {
        productId: Number(r.product_id), productName: r.product_name ?? null, sku: r.sku ?? null,
        brandId: r.brand_id ? Number(r.brand_id) : null, brandName: r.brand_name ?? null,
        categoryId: r.category_id ? Number(r.category_id) : null, categoryName: r.category_name ?? null,
      });
    }
    return map;
  })();
  assocCache = { at: Date.now(), promise };
  promise.catch(() => { if (assocCache?.promise === promise) assocCache = null; });
  return promise;
}

/** Fill usage_count + assoc_* on already-fetched metadata rows (one page). */
export async function enrichFileRows(
  schema: MediaSchema,
  rows: any[],
  opts: { usage?: boolean } = {}
): Promise<any[]> {
  if (!rows?.length) return rows || [];
  // List pages: association for THIS page only (targeted product_images
  // lookup), usage left null unless the request already needed the full
  // reference scan (unused/usage filter/sort). The old shape ran the
  // 24-table reference scan + full association scan on every list load.
  const ids = rows.map((r) => Number(r.id)).filter((n) => Number.isFinite(n) && n > 0);
  const assoc = new Map<number, AssocInfo>();
  if (ids.length && schema.tables.has('product_images') && schema.tables.has('products')) {
    const likeAny = ids.map(() => `pi.image_url LIKE ?`).join(' OR ');
    const assocRows = await query<any[]>(
      `SELECT pi.image_url, p.id AS product_id, p.name AS product_name, p.sku,
              p.brand_id, b.name AS brand_name, p.category_id, c.name AS category_name
         FROM product_images pi
         JOIN products p ON p.id = pi.product_id
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE pi.image_url LIKE '%/api/media/%' AND (${likeAny})
        ORDER BY p.id ASC`,
      ids.map((id) => `%/api/media/${id}%`)
    );
    for (const r of assocRows || []) {
      const m = String(r.image_url || '').match(/\/api\/media\/(\d+)(?:[^0-9]|$)/);
      if (!m || assoc.has(Number(m[1]))) continue;
      assoc.set(Number(m[1]), {
        productId: Number(r.product_id), productName: r.product_name ?? null, sku: r.sku ?? null,
        brandId: r.brand_id ? Number(r.brand_id) : null, brandName: r.brand_name ?? null,
        categoryId: r.category_id ? Number(r.category_id) : null, categoryName: r.category_name ?? null,
      });
    }
  }
  const counts = opts.usage ? await referencedMediaCounts(schema) : null;
  const sep = await getCategoryBrandSeparation().catch(() => null);
  for (const row of rows) {
    const id = Number(row.id);
    if (counts) row.usage_count = counts.get(id) || 0;
    const a = assoc.get(id);
    if (a) {
      row.assoc_product_id = a.productId;
      row.assoc_product_name = a.productName;
      row.assoc_product_sku = a.sku;
      row.assoc_brand_id = a.brandId;
      row.assoc_brand_name = a.brandName;
      const trueCat = sep && a.categoryId ? trueCategoryOf(sep, a.categoryId) : null;
      row.assoc_category_id = trueCat?.id ?? a.categoryId;
      row.assoc_category_name = trueCat?.name ?? a.categoryName;
    }
  }
  return rows;
}

export function isTrashedRow(schema: MediaSchema, row: any): boolean {
  if (schema.deletedAtCol && row[schema.deletedAtCol]) return true;
  if (schema.trashedFlagCol && (row[schema.trashedFlagCol] === 1 || row[schema.trashedFlagCol] === true)) return true;
  if (row.status === 'trashed') return true;
  return false;
}

export function variantUrls(id: number) {
  return {
    // Canonical stored URL (what the picker hands to product_images etc.):
    // the bare URL auto-serves the full WebP variant (original bytes only
    // for clients that rule WebP out; SVG/GIF served as stored). It must
    // NEVER be the ?format=original URL — storing that pinned every picked
    // image to its un-optimised original forever, bypassing auto-WebP.
    canonical: `/api/media/${id}`,
    thumb: `/api/media/${id}?variant=thumb&format=webp`,
    listing: `/api/media/${id}?variant=listing&format=webp`,
    detail: `/api/media/${id}?variant=detail&format=webp`,
    full: `/api/media/${id}?variant=full&format=webp`,
    webp: `/api/media/${id}?variant=full&format=webp`,
    // Original bytes need the explicit flag; for download/inspect only.
    original: `/api/media/${id}?format=original`,
  };
}

export function serializeFile(
  schema: MediaSchema,
  row: any,
  opts: { folderPath?: string | null; folderName?: string | null; variants?: any[] } = {}
): Record<string, any> {
  const id = Number(row.id);
  const size = Number(row.size_bytes || 0);
  const originalSize = schema.originalSizeCol ? Number(row[schema.originalSizeCol] || 0) || null : null;
  const detailVariant =
    (opts.variants || []).find(
      (v: any) => v.variant === 'full' && (v.format === 'webp' || !v.format)
    ) ||
    (opts.variants || []).find(
      (v: any) => v.variant === 'detail' && (v.format === 'webp' || !v.format)
    );
  const optimizedSize = schema.optimizedSizeCol
    ? Number(row[schema.optimizedSizeCol] || 0) || size
    : detailVariant?.size_bytes
      ? Number(detailVariant.size_bytes)
      : size;
  const saved = originalSize && originalSize > optimizedSize ? originalSize - optimizedSize : 0;
  const mime = String(row.mime_type || '');
  const extFromName = String(row.filename || '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const folderPath =
    (schema.folderPathCol ? row[schema.folderPathCol] : null) || opts.folderPath || null;
  const trashed = isTrashedRow(schema, row);
  const urls = variantUrls(id);
  let storedVariants: any = row.variants ?? null;
  if (typeof storedVariants === 'string') {
    try { storedVariants = JSON.parse(storedVariants); } catch { storedVariants = null; }
  }
  return {
    id,
    url: urls.canonical,
    thumb_url: urls.thumb,
    listing_url: urls.listing,
    detail_url: urls.detail,
    full_url: urls.full,
    webp_url: urls.webp,
    original_url: urls.original,
    // Auto-WebP indicator for admin: stored full WebP, already-WebP
    // original, or SVG/GIF which are intentionally served as stored.
    webp_ready: Boolean(
      detailVariant ||
        mime === 'image/webp' ||
        mime === 'image/svg+xml' ||
        mime === 'image/gif'
    ),
    served_format:
      mime === 'image/svg+xml' ? 'svg' : mime === 'image/gif' ? 'gif' : 'webp',
    variant_urls: urls,
    filename: row.filename,
    alt_text: schema.altCol ? row[schema.altCol] ?? null : null,
    alt: schema.altCol ? row[schema.altCol] ?? null : null,
    title: row.title ?? null,
    mime_type: mime || null,
    format: (mime.split('/')[1] || extFromName || '').replace('jpeg', 'jpg') || null,
    size_bytes: size,
    original_size_bytes: originalSize,
    optimized_size_bytes: optimizedSize,
    compression: {
      original_size_bytes: originalSize,
      optimized_size_bytes: optimizedSize,
      saved_bytes: saved,
      saved_percent: originalSize ? Math.round((saved / originalSize) * 1000) / 10 : null,
      ratio: originalSize && optimizedSize ? Math.round((originalSize / optimizedSize) * 100) / 100 : null,
    },
    width: row.width ?? null,
    height: row.height ?? null,
    dimensions:
      row.width && row.height ? { width: Number(row.width), height: Number(row.height) } : null,
    folder_id: row.folder_id ?? null,
    folder_path: folderPath,
    folder_name: opts.folderName ?? null,
    section: deriveSection({
      folderPath,
      folderId: row.folder_id,
      productId: row.assoc_product_id ?? (schema.productCol ? row[schema.productCol] : null),
      categoryId: row.assoc_category_id ?? (schema.categoryCol ? row[schema.categoryCol] : null),
      brandId: row.assoc_brand_id ?? (schema.brandCol ? row[schema.brandCol] : null),
      section: schema.sectionCol ? row[schema.sectionCol] : null,
      trashed,
    }),
    status: schema.statusCol ? row[schema.statusCol] ?? 'pending' : 'completed',
    processing_status: schema.statusCol ? row[schema.statusCol] ?? 'pending' : 'completed',
    optimization_status: schema.statusCol ? row[schema.statusCol] ?? 'pending' : null,
    processing_error: row.processing_error ?? null,
    seo_filename: row.seo_filename ?? null,
    original_filename: row.original_filename ?? null,
    content_hash: schema.hashCol ? row[schema.hashCol] ?? null : null,
    product_id: row.assoc_product_id ?? (schema.productCol ? row[schema.productCol] ?? null : null),
    product: row.assoc_product_id
      ? { id: Number(row.assoc_product_id), name: row.assoc_product_name ?? null, sku: row.assoc_product_sku ?? null }
      : null,
    brand_id: row.assoc_brand_id ?? (schema.brandCol ? row[schema.brandCol] ?? null : null),
    brand: row.assoc_brand_id
      ? { id: Number(row.assoc_brand_id), name: row.assoc_brand_name ?? null }
      : null,
    category_id: row.assoc_category_id ?? (schema.categoryCol ? row[schema.categoryCol] ?? null : null),
    category: row.assoc_category_id
      ? { id: Number(row.assoc_category_id), name: row.assoc_category_name ?? null }
      : null,
    product_name: row.assoc_product_name ?? null,
    sku: row.assoc_product_sku ?? null,
    category_name: row.assoc_category_name ?? null,
    brand_name: row.assoc_brand_name ?? null,
    compression_percent:
      originalSize && optimizedSize && originalSize > optimizedSize
        ? Math.round((1 - optimizedSize / originalSize) * 100)
        : null,
    usage_count: row.usage_count === null || row.usage_count === undefined ? null : Number(row.usage_count),
    usage: row.usage_count === null || row.usage_count === undefined ? null : { count: Number(row.usage_count), used: Number(row.usage_count) > 0 },
    variants: opts.variants ?? storedVariants ?? [
      { variant: 'thumb', url: urls.thumb },
      { variant: 'listing', url: urls.listing },
      { variant: 'detail', url: urls.detail },
      { variant: 'full', format: 'webp', url: urls.full },
      { variant: 'original', url: urls.original },
    ],
    is_trashed: trashed,
    deleted_at: schema.deletedAtCol ? row[schema.deletedAtCol] ?? null : null,
    created_at: row.created_at ?? null,
    updated_at: schema.updatedAtCol ? row[schema.updatedAtCol] ?? null : null,
  };
}

export async function fetchVariants(schema: MediaSchema, ids: number[]): Promise<Map<number, any[]>> {
  const out = new Map<number, any[]>();
  if (!ids.length || !schema.tables.has('media_variants') || !schema.variantMediaCol) return out;
  const cols = ['id', schema.variantMediaCol, schema.variantNameCol, 'format', 'mime_type',
    'width', 'height', 'size_bytes', 'url', 'path'].filter(
    (c): c is string => Boolean(c) && schema.variantCols.has(c as string)
  );
  try {
    const rows = await queryOrThrow<any[]>(
      `SELECT ${[...new Set(cols)].join(', ')} FROM media_variants
       WHERE ${schema.variantMediaCol} IN (${ids.map((n) => Number(n)).join(',')})`
    );
    for (const r of rows || []) {
      const mediaId = Number(r[schema.variantMediaCol]);
      const name = schema.variantNameCol ? String(r[schema.variantNameCol]) : 'variant';
      const entry = {
        ...r,
        variant: name,
        url: r.url || `/api/media/${mediaId}?variant=${encodeURIComponent(name)}${r.format ? `&format=${encodeURIComponent(r.format)}` : ''}`,
      };
      if (!out.has(mediaId)) out.set(mediaId, []);
      out.get(mediaId)!.push(entry);
    }
  } catch {
    /* variants are an enhancement; synthesized URLs still work */
  }
  return out;
}

export async function fetchFileRow(schema: MediaSchema, id: number): Promise<any | null> {
  const rows = await queryOrThrow<any[]>(
    `SELECT ${fileSelect(schema)} FROM media_files mf WHERE mf.id = ?`,
    [id]
  );
  if (!rows?.[0]) return null;
  await enrichFileRows(schema, rows, { usage: true });
  return rows[0];
}

export async function fetchFileDetails(schema: MediaSchema, id: number) {
  const row = await fetchFileRow(schema, id);
  if (!row) return null;
  const folders = await allFolders(schema);
  const pathMap = folderPathMap(folders);
  const folder = folders.find((f) => Number(f.id) === Number(row.folder_id));
  const variants = await fetchVariants(schema, [id]);
  const usage = await usageDetails(schema, id);
  const file = serializeFile(schema, row, {
    folderPath: row.folder_id ? pathMap.get(Number(row.folder_id)) : null,
    folderName: folder?.name ?? null,
    variants: variants.get(id),
  });
  file.usage = { count: usage.count, used: usage.count > 0, references: usage.references };
  file.usage_count = usage.count;
  return file;
}

// --- Listing ------------------------------------------------------------------

export interface ListParams {
  section: string;
  /** True when ?section= was sent. Plain browse (section=all, no folder,
   * no search/filter) is the root folder either way; search, filters and
   * the recent/section views span the library. */
  sectionExplicit: boolean;
  search: string;
  folderId: number | null;
  folderPath: string;
  page: number;
  perPage: number;
  sort: string;
  format: string;
  status: string;
  usage: string;
  minSize: number | null;
  maxSize: number | null;
  minWidth: number | null;
  maxWidth: number | null;
  minHeight: number | null;
  maxHeight: number | null;
  dateFrom: string;
  dateTo: string;
  productId: number | null;
  brandId: number | null;
  categoryId: number | null;
}

export function parseListParams(sp: URLSearchParams, defaults: Partial<ListParams> = {}): ListParams {
  const num = (...keys: string[]): number | null => {
    for (const k of keys) {
      const v = sp.get(k);
      if (v !== null && v !== '' && Number.isFinite(Number(v))) return Number(v);
    }
    return null;
  };
  const sectionRaw = (sp.get('section') || defaults.section || 'all').toLowerCase();
  const statusRaw = (sp.get('status') || sp.get('processing_status') || '').toLowerCase();
  return {
    section:
      statusRaw === 'trashed'
        ? 'trash'
        : (MEDIA_SECTIONS as readonly string[]).includes(sectionRaw)
          ? sectionRaw
          : 'all',
    sectionExplicit: sp.has('section') || Boolean(defaults.section),
    search: (sp.get('search') || sp.get('q') || '').trim(),
    folderId: num('folder_id', 'folderId'),
    folderPath: (sp.get('folder_path') || sp.get('folder') || '').trim().replace(/^\/+|\/+$/g, ''),
    page: Math.max(1, num('page') || 1),
    perPage: Math.min(100, Math.max(1, num('per_page', 'perPage', 'limit') || defaults.perPage || 48)),
    sort: (sp.get('sort') || (sectionRaw === 'recent' ? 'newest' : 'newest')).toLowerCase(),
    format: (sp.get('format') || '').toLowerCase().replace(/^\./, ''),
    status: (sp.get('status') || sp.get('processing_status') || '').toLowerCase(),
    usage: (sp.get('usage') || '').toLowerCase(),
    minSize: num('min_size', 'size_min', 'min_size_bytes'),
    maxSize: num('max_size', 'size_max', 'max_size_bytes'),
    minWidth: num('min_width', 'width_min'),
    maxWidth: num('max_width', 'width_max'),
    minHeight: num('min_height', 'height_min'),
    maxHeight: num('max_height', 'height_max'),
    dateFrom: sp.get('date_from') || sp.get('from') || '',
    dateTo: sp.get('date_to') || sp.get('to') || '',
    productId: num('product_id', 'productId'),
    brandId: num('brand_id', 'brandId'),
    categoryId: num('category_id', 'categoryId'),
  };
}

const SORTS: Record<string, string> = {
  newest: 'mf.created_at DESC NULLS LAST, mf.id DESC',
  recent: 'mf.created_at DESC NULLS LAST, mf.id DESC',
  oldest: 'mf.created_at ASC NULLS LAST, mf.id ASC',
  name: 'mf.filename ASC, mf.id DESC',
  name_asc: 'mf.filename ASC, mf.id DESC',
  name_desc: 'mf.filename DESC, mf.id DESC',
  size: 'mf.size_bytes DESC, mf.id DESC',
  size_desc: 'mf.size_bytes DESC, mf.id DESC',
  size_asc: 'mf.size_bytes ASC, mf.id DESC',
  largest: 'mf.size_bytes DESC, mf.id DESC',
  smallest: 'mf.size_bytes ASC, mf.id DESC',
  width: 'mf.width DESC NULLS LAST, mf.id DESC',
  height: 'mf.height DESC NULLS LAST, mf.id DESC',
  dimensions: '(COALESCE(mf.width,0) * COALESCE(mf.height,0)) DESC, mf.id DESC',
  usage: 'usage_count DESC, mf.id DESC',
  most_used: 'usage_count DESC, mf.id DESC',
  unused: 'usage_count ASC, mf.id DESC',
};

export async function listFiles(schema: MediaSchema, p: ListParams) {
  const folders = await allFolders(schema);
  const pathMap = folderPathMap(folders);
  const params: any[] = [];
  const where: string[] = [];
  // One cached reference scan, only when the request needs it.
  const needsRefs = p.section === 'unused' || p.usage === 'used' || p.usage === 'unused' ||
    ['usage', 'most_used', 'unused'].includes(p.sort);
  const [refCounts, assoc] = await Promise.all([
    needsRefs ? referencedMediaCounts(schema) : Promise.resolve(null),
    p.section === 'product' || p.search ? productAssocMap(schema) : Promise.resolve(null),
  ]);
  const referencedIds = refCounts ? new Set(refCounts.keys()) : undefined;

  const sectionSql = sectionCondition(
    schema, p.section, folders, pathMap, params, referencedIds,
    assoc ? new Set(assoc.keys()) : undefined
  );
  if (sectionSql) where.push(sectionSql);

  // Folder navigation scopes the listing only in the plain browse view
  // (section=all/recent/general without a search), matching the legacy
  // Image Manager; a section/search view spans the whole library.
  const browseMode = !p.search && ['all', 'recent', 'general'].includes(p.section);
  // A folder view includes descendants and the equivalent category
  // subtree in the Products/Categories/legacy trees (folderViewIds):
  // product photos live at Products/<chain>/<brand>/<id>, so the
  // category folder itself holds no direct files.
  const folderClause = (): string | null => {
    const selectedPath =
      p.folderId !== null ? pathMap.get(p.folderId) || '' : p.folderPath.toLowerCase();
    if (!selectedPath) return null;
    const ids = folderViewIds(folders, pathMap, selectedPath);
    const parts: string[] = [];
    if (ids.length) parts.push(`mf.folder_id IN (${ids.map((id) => Math.trunc(id)).join(',')})`);
    if (schema.folderPathCol) {
      // Rows filed by path only (folder_id null / stale): match the
      // selected path and its Products/Categories aliases as prefixes.
      const segments = selectedPath.split('/');
      const rest = ['products', 'categories'].includes(segments[0])
        ? segments.slice(1).join('/')
        : selectedPath;
      const aliasable =
        rest &&
        (['products', 'categories'].includes(segments[0]) ||
          !['brands', 'banners', 'sliders', 'logos', 'blog', 'general',
            'offers', 'options', 'uncategorized', 'uploads'].includes(segments[0]));
      const prefixes = new Set(
        (aliasable
          ? [selectedPath, rest, `products/${rest}`, `categories/${rest}`]
          : [selectedPath]
        ).filter(Boolean)
      );
      for (const prefix of prefixes) {
        parts.push(`mf.${schema.folderPathCol} ILIKE ?`);
        params.push(`/${prefix}/%`);
        parts.push(`mf.${schema.folderPathCol} ILIKE ?`);
        params.push(`/${prefix}`);
      }
    }
    return parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
  };
  if (browseMode && p.section !== 'recent') {
    if (p.folderId !== null || p.folderPath) {
      where.push(folderClause() || 'FALSE');
    } else if (p.section === 'all' && !p.search) {
      // Root view: files with no folder. The UI always sends section=all
      // explicitly, so gating this on !sectionExplicit dumped the whole
      // library into the root grid — a moved image still showed at root
      // and the move looked broken. Search/filters still span the library.
      const hasFilters = Boolean(
        p.format || p.status || p.usage || p.minSize || p.maxSize || p.dateFrom || p.dateTo ||
        p.productId || p.brandId || p.categoryId
      );
      if (!hasFilters) where.push('mf.folder_id IS NULL');
    }
  } else if (p.folderId !== null || p.folderPath) {
    where.push(folderClause() || 'FALSE');
  }

  if (p.search) {
    const like = `%${p.search}%`;
    const parts = ['mf.filename ILIKE ?', 'mf.id::text = ?'];
    params.push(like, p.search);
    if (schema.altCol) { parts.push(`mf.${schema.altCol} ILIKE ?`); params.push(like); }
    if (schema.fileCols.has('seo_filename')) { parts.push('mf.seo_filename ILIKE ?'); params.push(like); }
    if (schema.fileCols.has('original_filename')) { parts.push('mf.original_filename ILIKE ?'); params.push(like); }
    if (schema.folderPathCol) { parts.push(`mf.${schema.folderPathCol} ILIKE ?`); params.push(like); }
    const folderIds = folders
      .filter((f) => (pathMap.get(Number(f.id)) || '').includes(p.search.toLowerCase()) ||
        String(f.name).toLowerCase().includes(p.search.toLowerCase()))
      .map((f) => Number(f.id));
    if (folderIds.length) parts.push(`mf.folder_id IN (${folderIds.join(',')})`);
    if (assoc?.size) {
      const q = p.search.toLowerCase();
      const hitIds = [...assoc.entries()]
        .filter(([, a]) =>
          [a.productName, a.sku, a.brandName, a.categoryName]
            .some((v) => v && String(v).toLowerCase().includes(q)))
        .map(([id]) => id);
      if (hitIds.length) parts.push(`mf.id IN (${idListSql(hitIds)})`);
    }
    where.push(`(${parts.join(' OR ')})`);
  }

  if (p.format) {
    const mime = p.format === 'jpg' ? 'image/jpeg' : `image/${p.format}`;
    where.push('(mf.mime_type = ? OR mf.filename ILIKE ?)');
    params.push(mime, `%.${p.format}`);
  }
  if (p.status && schema.statusCol) {
    const statusValue = ['completed', 'ready', 'complete'].includes(p.status) ? 'done' : p.status;
    where.push(`mf.${schema.statusCol} = ?`);
    params.push(statusValue);
  }
  if (p.usage === 'used') where.push(`mf.id IN (${idListSql(referencedIds || [])})`);
  if (p.usage === 'unused') where.push(`mf.id NOT IN (${idListSql(referencedIds || [])})`);
  if (p.usage === 'no_alt' && schema.altCol) {
    where.push(`(mf.${schema.altCol} IS NULL OR mf.${schema.altCol} = '')`);
  }
  if (p.minSize !== null) { where.push('mf.size_bytes >= ?'); params.push(p.minSize); }
  if (p.maxSize !== null) { where.push('mf.size_bytes <= ?'); params.push(p.maxSize); }
  if (p.minWidth !== null) { where.push('mf.width >= ?'); params.push(p.minWidth); }
  if (p.maxWidth !== null) { where.push('mf.width <= ?'); params.push(p.maxWidth); }
  if (p.minHeight !== null) { where.push('mf.height >= ?'); params.push(p.minHeight); }
  if (p.maxHeight !== null) { where.push('mf.height <= ?'); params.push(p.maxHeight); }
  if (p.dateFrom) { where.push('mf.created_at >= ?'); params.push(p.dateFrom); }
  if (p.dateTo) { where.push('mf.created_at <= ?'); params.push(p.dateTo); }
  if (p.productId !== null && schema.productCol) { where.push(`mf.${schema.productCol} = ?`); params.push(p.productId); }
  if (p.brandId !== null && schema.brandCol) { where.push(`mf.${schema.brandCol} = ?`); params.push(p.brandId); }
  if (p.categoryId !== null && schema.categoryCol) { where.push(`mf.${schema.categoryCol} = ?`); params.push(p.categoryId); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  let orderBy = SORTS[p.sort] || SORTS.newest;
  let usageJoin = '';
  if (refCounts && ['usage', 'most_used', 'unused'].includes(p.sort) && refCounts.size) {
    const values = [...refCounts.entries()]
      .map(([id, c]) => `(${Math.trunc(id)},${Math.trunc(c)})`).join(',');
    usageJoin = `LEFT JOIN (VALUES ${values}) AS uc(media_id, c) ON uc.media_id = mf.id`;
    orderBy = p.sort === 'unused'
      ? 'COALESCE(uc.c, 0) ASC, mf.id DESC'
      : 'COALESCE(uc.c, 0) DESC, mf.id DESC';
  }
  const fetchPageRows = (pageNo: number) =>
    queryOrThrow<any[]>(
      `SELECT ${fileSelect(schema)} FROM media_files mf ${usageJoin} ${whereSql}
       ORDER BY ${orderBy} LIMIT ${p.perPage} OFFSET ${(pageNo - 1) * p.perPage}`,
      params
    );
  // Count and the requested page are independent — run together instead
  // of waiting for the count first. Only an out-of-range page (clamped
  // to the last page) pays a second rows query, as before.
  const [countRows, requestedRows] = await Promise.all([
    queryOrThrow<any[]>(
      `SELECT COUNT(*) AS c, COALESCE(SUM(mf.size_bytes),0) AS bytes FROM media_files mf ${whereSql}`,
      params
    ),
    fetchPageRows(p.page),
  ]);
  const total = Number(countRows?.[0]?.c || 0);
  const totalBytes = Number(countRows?.[0]?.bytes || 0);
  const pages = Math.max(1, Math.ceil(total / p.perPage));
  const page = Math.min(p.page, pages);
  const rows = page === p.page ? requestedRows : await fetchPageRows(page);
  // Enrichment (assoc/usage) and variant lookup touch different tables
  // and only read the page's ids — parallel, not sequential.
  const [, variants] = await Promise.all([
    enrichFileRows(schema, rows || [], { usage: Boolean(refCounts) }),
    fetchVariants(schema, (rows || []).map((r) => Number(r.id))),
  ]);
  const folderById = new Map(folders.map((f) => [Number(f.id), f]));
  const files = (rows || []).map((row) =>
    serializeFile(schema, row, {
      folderPath: row.folder_id ? pathMap.get(Number(row.folder_id)) : null,
      folderName: row.folder_id ? folderById.get(Number(row.folder_id))?.name ?? null : null,
      variants: variants.get(Number(row.id)),
    })
  );
  return { files, total, total_bytes: totalBytes, page, pages, per_page: p.perPage, folders, pathMap };
}

export async function folderNav(schema: MediaSchema, folderId: number | null, search = '') {
  const folders = await allFolders(schema);
  const pathMap = folderPathMap(folders);
  const byId = new Map(folders.map((f) => [Number(f.id), f]));

  // Breadcrumb: root → … → current folder.
  const breadcrumb: any[] = [];
  let cursor = folderId ? byId.get(folderId) : undefined;
  const seen = new Set<number>();
  while (cursor && !seen.has(Number(cursor.id))) {
    seen.add(Number(cursor.id));
    breadcrumb.unshift({
      id: Number(cursor.id),
      name: cursor.name,
      slug: cursor.slug,
      parent_id: cursor.parent_id ?? null,
      path: pathMap.get(Number(cursor.id)) || cursor.slug,
    });
    cursor = cursor.parent_id ? byId.get(Number(cursor.parent_id)) : undefined;
  }

  // File counts per folder (live files only) in one grouped query.
  const countRows = schema.tables.has('media_files')
    ? await queryOrThrow<any[]>(
        `SELECT mf.folder_id, COUNT(*) AS c FROM media_files mf
         WHERE ${livePredicate(schema)} GROUP BY mf.folder_id`
      )
    : [];
  const fileCounts = new Map<number, number>();
  let rootCount = 0;
  for (const r of countRows || []) {
    if (r.folder_id === null) rootCount = Number(r.c);
    else fileCounts.set(Number(r.folder_id), Number(r.c));
  }
  const childCounts = new Map<number, number>();
  for (const f of folders) {
    if (f.parent_id) childCounts.set(Number(f.parent_id), (childCounts.get(Number(f.parent_id)) || 0) + 1);
  }
  const decorate = (f: FolderRow) => ({
    id: Number(f.id),
    name: f.name,
    slug: f.slug,
    parent_id: f.parent_id ?? null,
    is_system: f.is_system ?? 0,
    path: pathMap.get(Number(f.id)) || f.slug,
    // Subtree + alias-tree total, matching listFiles folder view:
    // a category folder whose photos sit under
    // Products/<chain>/<brand>/<id> must not read 0.
    file_count: folderViewIds(folders, pathMap, pathMap.get(Number(f.id)) || '')
      .reduce((sum, id) => sum + (fileCounts.get(id) || 0), 0),
    child_count: childCounts.get(Number(f.id)) || 0,
  });

  let navFolders: any[];
  if (search) {
    const q = search.toLowerCase();
    navFolders = folders
      .filter((f) => String(f.name).toLowerCase().includes(q) || (pathMap.get(Number(f.id)) || '').includes(q))
      .slice(0, 60)
      .map(decorate);
  } else {
    navFolders = folders
      .filter((f) => (folderId === null ? !f.parent_id : Number(f.parent_id) === folderId))
      .map(decorate);
  }
  return { folders: navFolders, breadcrumb, root_file_count: rootCount, allFolders: folders, pathMap };
}

export async function sectionCounts(schema: MediaSchema) {
  const folders = await allFolders(schema);
  const pathMap = folderPathMap(folders);
  const counts: Record<string, number> = Object.fromEntries(MEDIA_SECTIONS.map((s) => [s, 0]));
  if (!schema.tables.has('media_files')) return counts;
  const extraCols = [
    schema.folderPathCol ? `mf.${schema.folderPathCol} AS folder_path` : 'NULL AS folder_path',
    schema.productCol ? `mf.${schema.productCol} AS product_id` : 'NULL AS product_id',
    schema.categoryCol ? `mf.${schema.categoryCol} AS category_id` : 'NULL AS category_id',
    schema.brandCol ? `mf.${schema.brandCol} AS brand_id` : 'NULL AS brand_id',
    schema.sectionCol ? `mf.${schema.sectionCol} AS section` : 'NULL AS section',
    schema.deletedAtCol ? `mf.${schema.deletedAtCol} AS deleted_at` : 'NULL AS deleted_at',
    schema.trashedFlagCol ? `mf.${schema.trashedFlagCol} AS trashed_flag` : 'NULL AS trashed_flag',
    schema.statusCol === 'status' ? 'mf.status AS status' : 'NULL AS status',
  ].join(', ');
  const rows = await queryOrThrow<any[]>(
    `SELECT mf.folder_id, COUNT(*) AS c, ${extraCols.replaceAll('mf.', 'mf.')}
     FROM media_files mf
     GROUP BY mf.folder_id${schema.folderPathCol ? `, mf.${schema.folderPathCol}` : ''}${
       schema.productCol ? `, mf.${schema.productCol}` : ''
     }${schema.categoryCol ? `, mf.${schema.categoryCol}` : ''}${
       schema.brandCol ? `, mf.${schema.brandCol}` : ''
     }${schema.sectionCol ? `, mf.${schema.sectionCol}` : ''}${
       schema.deletedAtCol ? `, mf.${schema.deletedAtCol}` : ''
     }${schema.trashedFlagCol ? `, mf.${schema.trashedFlagCol}` : ''}${
       schema.statusCol === 'status' ? ', mf.status' : ''
     }`
  );
  for (const r of rows || []) {
    const c = Number(r.c || 0);
    const trashed = Boolean(r.deleted_at) || r.trashed_flag === 1 || r.trashed_flag === true || r.status === 'trashed';
    if (trashed) {
      counts.trash += c;
      continue;
    }
    counts.all += c;
    counts.recent += c;
    const section = deriveSection({
      folderPath: r.folder_path || (r.folder_id ? pathMap.get(Number(r.folder_id)) : null),
      folderId: r.folder_id,
      productId: r.product_id,
      categoryId: r.category_id,
      brandId: r.brand_id,
      section: r.section,
    });
    counts[section] = (counts[section] || 0) + c;
  }
  const refCounts = await referencedMediaCounts(schema);
  const unusedRows = await queryOrThrow<any[]>(
    `SELECT COUNT(*) AS c FROM media_files mf
      WHERE ${livePredicate(schema)} AND mf.id NOT IN (${idListSql(refCounts.keys())})`
  );
  counts.unused = Number(unusedRows?.[0]?.c || 0);
  return counts;
}

// --- Folder creation / path resolution ----------------------------------------

export function slugify(value: string): string {
  return (
    String(value || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || 'untitled'
  );
}

export function humanize(value: string): string {
  return String(value || '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/** Ensure a folder chain for a slash path; returns the leaf folder id. */
export async function ensureFolderChain(path: string): Promise<number | null> {
  const clean = String(path || '').replace(/^\/+|\/+$/g, '');
  if (!clean) return null;
  if (typeof media.ensureFolderPath === 'function') {
    try {
      const raw = await media.ensureFolderPath(clean);
      const id = typeof raw === 'number' ? raw : Number(raw?.id ?? raw?.folder_id ?? raw?.folderId);
      if (Number.isFinite(id) && id > 0) return id;
    } catch {
      /* fall through to local chain creation */
    }
  }
  const segments = clean.split('/').map((s) => s.trim()).filter(Boolean);
  let parentId: number | null = null;
  for (const segment of segments) {
    const slug = slugify(segment);
    const existing: any[] = await queryOrThrow<any[]>(
      `SELECT id FROM media_folders
       WHERE ${parentId === null ? 'parent_id IS NULL' : 'parent_id = ?'} AND (slug = ? OR lower(name) = lower(?))
       LIMIT 1`,
      parentId === null ? [slug, segment] : [parentId, slug, segment]
    );
    if (existing?.[0]) {
      parentId = Number(existing[0].id);
      continue;
    }
    // media_folders.slug is globally unique in the legacy schema: suffix
    // the slug when another branch already owns it.
    let uniqueSlug = slug;
    let n = 2;
    while (true) {
      const clash = await query<any[]>(`SELECT id FROM media_folders WHERE slug = ? LIMIT 1`, [uniqueSlug]);
      if (!clash?.length) break;
      uniqueSlug = `${slug}-${n++}`;
    }
    const res: any = await queryOrThrow(
      `INSERT INTO media_folders (name, slug, parent_id, is_system) VALUES (?, ?, ?, 0)`,
      [humanize(segment).slice(0, 150) || segment, uniqueSlug, parentId]
    );
    parentId = Number(res.insertId);
  }
  return parentId;
}

export interface AssociationContext {
  productId: number | null;
  categoryId: number | null;
  brandId: number | null;
  categoryExplicit?: boolean;
  brandExplicit?: boolean;
  section: string | null;
  product: { id: number; name: string; sku: string; slug?: string } | null;
  category: { id: number; name: string; slug?: string } | null;
  brand: { id: number; name: string; slug?: string } | null;
}

export async function associationContext(
  schema: MediaSchema,
  input: {
    productId?: number | null;
    categoryId?: number | null;
    brandId?: number | null;
    categoryExplicit?: boolean;
    brandExplicit?: boolean;
    section?: string | null;
  }
): Promise<AssociationContext> {
  const ctx: AssociationContext = {
    productId: input.productId ?? null,
    categoryId: input.categoryId ?? null,
    brandId: input.brandId ?? null,
    categoryExplicit: Boolean(input.categoryExplicit),
    brandExplicit: Boolean(input.brandExplicit),
    section: input.section ?? null,
    product: null,
    category: null,
    brand: null,
  };
  if (ctx.productId && schema.tables.has('products')) {
    const rows = await query<any[]>(
      `SELECT id, name, sku, slug, brand_id, category_id FROM products WHERE id = ?`,
      [ctx.productId]
    );
    if (rows?.[0]) {
      ctx.product = rows[0];
      // Current-form values win. An explicitly cleared category/brand
      // (sent as 0) must not silently fall back to the saved row.
      if (!ctx.brandExplicit && !ctx.brandId && rows[0].brand_id) ctx.brandId = Number(rows[0].brand_id);
      if (!ctx.categoryExplicit && !ctx.categoryId && rows[0].category_id) ctx.categoryId = Number(rows[0].category_id);
    }
  }
  {
    const normalized = await normalizeProductCategoryBrand(ctx.categoryId, ctx.brandId).catch(() => null);
    if (normalized) { ctx.categoryId = normalized.categoryId; ctx.brandId = normalized.brandId; }
  }
  if (ctx.categoryId && schema.tables.has('categories')) {
    const rows = await query<any[]>(`SELECT id, name, slug FROM categories WHERE id = ?`, [ctx.categoryId]);
    if (rows?.[0]) ctx.category = rows[0];
  }
  if (ctx.brandId && schema.tables.has('brands')) {
    const rows = await query<any[]>(`SELECT id, name, slug FROM brands WHERE id = ?`, [ctx.brandId]);
    if (rows?.[0]) ctx.brand = rows[0];
  }
  return ctx;
}

export async function resolveFolderPath(ctx: AssociationContext): Promise<string> {
  const section = (ctx.section || '').toLowerCase();
  const productContext =
    Boolean(ctx.productId) ||
    section === 'product' ||
    section === 'products' ||
    // Legacy product uploads may carry category+brand without a section.
    // Category/brand managers declare their own section, so this pair is
    // product context rather than a category or brand image.
    (!section && Boolean(ctx.categoryId && ctx.brandId));

  if (productContext && typeof media.autoFolderForProductContext === 'function') {
    const allocated = await media.autoFolderForProductContext({
      productId: ctx.productId,
      categoryId: ctx.categoryId,
      brandId: ctx.brandId,
      categoryExplicit: ctx.categoryExplicit,
      brandExplicit: ctx.brandExplicit,
    });
    if (allocated?.path) return String(allocated.path).replace(/^\/+|\/+$/g, '');
    if (ctx.productId) throw new Error(`Product ${ctx.productId} not found`);
  }

  if (section === 'options' || section === 'option') return 'products/options';
  if ((section === 'category' || section === 'categories') && ctx.categoryId) {
    const chain = await categoryChainNames(ctx.categoryId);
    return ['categories', ...(chain.length ? chain : [ctx.category?.name || String(ctx.categoryId)])]
      .map((segment) => slugify(segment))
      .join('/');
  }
  if ((section === 'brand' || section === 'brands') && ctx.brand) {
    return `brands/${slugify(ctx.brand.slug || ctx.brand.name)}`;
  }
  if (section && !['all', 'recent', 'unused', 'trash'].includes(section)) {
    return section === 'product' ? 'products' : section;
  }
  if (ctx.categoryId) {
    const chain = await categoryChainNames(ctx.categoryId);
    return ['categories', ...(chain.length ? chain : [ctx.category?.name || String(ctx.categoryId)])]
      .map((segment) => slugify(segment))
      .join('/');
  }
  if (ctx.brand) return `brands/${slugify(ctx.brand.slug || ctx.brand.name)}`;
  return 'general';
}

// --- Writes -------------------------------------------------------------------

/** Update only columns that exist; report what was skipped. */
export async function updateFileFields(
  schema: MediaSchema,
  id: number,
  fields: Record<string, any>
): Promise<{ applied: string[]; skipped: string[] }> {
  const applied: string[] = [];
  const skipped: string[] = [];
  const sets: string[] = [];
  const params: any[] = [];
  for (const [col, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (!schema.fileCols.has(col)) {
      skipped.push(col);
      continue;
    }
    sets.push(`${col} = ?`);
    params.push(value);
    applied.push(col);
  }
  if (schema.updatedAtCol && sets.length && !applied.includes(schema.updatedAtCol)) {
    sets.push(`${schema.updatedAtCol} = NOW()`);
  }
  if (sets.length) {
    params.push(id);
    await queryOrThrow(`UPDATE media_files SET ${sets.join(', ')} WHERE id = ?`, params);
  }
  return { applied, skipped };
}

export async function trashFile(
  schema: MediaSchema,
  id: number
): Promise<{ ok: boolean; error?: string; already?: boolean }> {
  const row = await fetchFileRow(schema, id);
  if (!row) return { ok: false, error: 'Media file not found' };
  if (isTrashedRow(schema, row)) return { ok: true, already: true };
  if (typeof media.trashMediaFile === 'function') {
    try {
      await media.trashMediaFile(id);
      return { ok: true };
    } catch {
      /* fall through to SQL */
    }
  }
  if (!hasTrash(schema)) {
    return {
      ok: false,
      error:
        'Trash is not available: media_files has no deleted_at/is_trashed column yet. Run scripts/add-media-system.sql first.',
    };
  }
  const fields: Record<string, any> = {};
  if (schema.deletedAtCol) fields[schema.deletedAtCol] = new Date();
  if (schema.trashedFlagCol) fields[schema.trashedFlagCol] = 1;
  if (schema.statusCol === 'status') fields.status = 'trashed';
  await updateFileFields(schema, id, fields);
  return { ok: true };
}

export async function restoreFile(
  schema: MediaSchema,
  id: number
): Promise<{ ok: boolean; error?: string; already?: boolean }> {
  const row = await fetchFileRow(schema, id);
  if (!row) return { ok: false, error: 'Media file not found' };
  if (!isTrashedRow(schema, row)) return { ok: true, already: true };
  if (typeof media.restoreMediaFile === 'function') {
    try {
      await media.restoreMediaFile(id);
      return { ok: true };
    } catch {
      /* fall through to SQL */
    }
  }
  const fields: Record<string, any> = {};
  if (schema.deletedAtCol) fields[schema.deletedAtCol] = null;
  if (schema.trashedFlagCol) fields[schema.trashedFlagCol] = 0;
  if (schema.statusCol === 'status') fields.status = 'completed';
  await updateFileFields(schema, id, fields);
  return { ok: true };
}

export async function permanentDeleteFile(
  schema: MediaSchema,
  id: number
): Promise<
  | { ok: true }
  | { ok: false; error: string; status: number; usage?: { count: number; references: UsageReference[] } }
> {
  const row = await fetchFileRow(schema, id);
  if (!row) return { ok: false, error: 'Media file not found', status: 404 };
  const usage = await usageDetails(schema, id);
  if (usage.count > 0) {
    return {
      ok: false,
      status: 409,
      error: `Cannot permanently delete: this image is still referenced in ${usage.count} place(s). Remove those references first.`,
      usage,
    };
  }
  if (schema.tables.has('media_variants') && schema.variantMediaCol) {
    try {
      await queryOrThrow(`DELETE FROM media_variants WHERE ${schema.variantMediaCol} = ?`, [id]);
    } catch {
      /* FK cascade may handle it; the file delete below is authoritative */
    }
  }
  if (typeof media.permanentlyDeleteMediaFile === 'function') {
    try {
      const raw = await media.permanentlyDeleteMediaFile(id);
      if (raw?.deleted) return { ok: true };
      if (raw && raw.deleted === false) {
        return {
          ok: false,
          status: 409,
          error: `Cannot permanently delete: this image is still referenced in ${raw.usage?.total ?? usage.count} place(s).`,
          usage,
        };
      }
      return { ok: true };
    } catch {
      /* fall through to SQL */
    }
  }
  await queryOrThrow(`DELETE FROM media_files WHERE id = ?`, [id]);
  return { ok: true };
}

// --- Optimisation -------------------------------------------------------------

export async function processFile(
  schema: MediaSchema,
  id: number,
  opts: { force?: boolean } = {}
): Promise<{ status: string; ok: boolean; result?: any; error?: string }> {
  const optimize = await loadOptionalLib('media-optimize');
  const fn = optimize?.processMediaFile || media.processMediaFile;
  if (typeof fn === 'function') {
    try {
      const result = await fn(id, { force: Boolean(opts.force) });
      // ProcessMediaResult: {ok, status: done|skipped|failed|not_found|schema_not_ready}
      const status = String(result?.status || result?.processing_status || 'done');
      const ok = result?.ok !== false;
      return { status, ok, result, ...(ok ? {} : { error: result?.error || 'Optimisation failed' }) };
    } catch (error: any) {
      if (schema.statusCol) {
        await updateFileFields(schema, id, { [schema.statusCol]: 'failed' }).catch(() => undefined);
      }
      return { status: 'failed', ok: false, error: error?.message || 'Optimisation failed' };
    }
  }
  // Fallback until media-optimize lands: re-encode the stored bytes to a
  // max-1600px WebP in place (SVG/GIF left untouched). Public variant
  // serving generates thumb/listing/detail on the fly either way.
  const rows = await queryOrThrow<any[]>(
    `SELECT id, mime_type, size_bytes, data_base64 FROM media_files WHERE id = ?`,
    [id]
  );
  const row = rows?.[0];
  if (!row) return { status: 'failed', ok: false, error: 'Media file not found' };
  const mime = String(row.mime_type || '');
  if (mime === 'image/svg+xml' || mime === 'image/gif') {
    if (schema.statusCol) await updateFileFields(schema, id, { [schema.statusCol]: 'done' });
    return { status: 'done', ok: true, result: { skipped: mime } };
  }
  try {
    const original = Buffer.from(row.data_base64, 'base64');
    const out = await sharp(original, { animated: false })
      .rotate()
      .resize({ width: 1600, withoutEnlargement: true, fit: 'inside' })
      .webp({ quality: 82 })
      .toBuffer();
    const meta = await sharp(out).metadata();
    const fields: Record<string, any> = {
      data_base64: out.toString('base64'),
      mime_type: 'image/webp',
      size_bytes: out.length,
      width: meta.width ?? null,
      height: meta.height ?? null,
    };
    if (schema.originalSizeCol) fields[schema.originalSizeCol] = original.length;
    if (schema.optimizedSizeCol) fields[schema.optimizedSizeCol] = out.length;
    if (schema.statusCol) fields[schema.statusCol] = 'done';
    await updateFileFields(schema, id, fields);
    return {
      status: 'done',
      ok: true,
      result: { original_size_bytes: original.length, optimized_size_bytes: out.length },
    };
  } catch (error: any) {
    if (schema.statusCol) {
      await updateFileFields(schema, id, { [schema.statusCol]: 'failed' }).catch(() => undefined);
    }
    return { status: 'failed', ok: false, error: error?.message || 'Optimisation failed' };
  }
}

// --- Upload -------------------------------------------------------------------

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // media-optimize MAX_IMAGE_BYTES
export const MAX_UPLOAD_FILES = 20;
const ALLOWED_MIME = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/svg+xml',
]);
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp', 'image/tiff': 'tiff',
};

export interface UploadInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
  altText?: string | null;
  folderId?: number | null;
  folderPath?: string | null;
  productId?: number | null;
  categoryId?: number | null;
  brandId?: number | null;
  categoryExplicit?: boolean;
  brandExplicit?: boolean;
  section?: string | null;
  allowDuplicate?: boolean;
  uploadedBy?: number | null;
}

export async function validateUpload(
  input: UploadInput
): Promise<{ width: number | null; height: number | null; mimeType: string; extension: string; warnings: string[] }> {
  if (!input.buffer.length) throw new Error('Empty file');
  if (input.buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`File too large. Maximum allowed size is ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`);
  }
  const mime = String(input.mimeType || '').toLowerCase();
  if (!ALLOWED_MIME.has(mime)) {
    throw new Error(`Only image files are accepted (got ${mime || 'unknown type'}).`);
  }
  // Lib validator: validateImage(buffer, filename, mimeType) ->
  // {ok:true, format, mimeType, extension, width, height, warnings} |
  // {ok:false, code, error}. Magic bytes win over the declared mime.
  const optimize = await loadOptionalLib('media-optimize');
  if (typeof optimize?.validateImage === 'function') {
    const raw = await optimize.validateImage(input.buffer, input.filename, mime);
    if (!raw?.ok) throw new Error(raw?.error || 'Image validation failed');
    return {
      width: raw.width ?? null,
      height: raw.height ?? null,
      mimeType: raw.mimeType,
      extension: raw.extension,
      warnings: raw.warnings || [],
    };
  }
  if (mime === 'image/svg+xml') {
    const text = input.buffer.toString('utf8');
    if (!/<svg[\s>]/i.test(text)) throw new Error('Invalid SVG image');
    if (/<script[\s>]/i.test(text) || /\son\w+\s*=/i.test(text)) {
      throw new Error('SVG contains script/event handlers and was rejected');
    }
    const w = text.match(/\bwidth=["']?(\d+(?:\.\d+)?)/i)?.[1];
    const h = text.match(/\bheight=["']?(\d+(?:\.\d+)?)/i)?.[1];
    return {
      width: w ? Math.round(Number(w)) : null,
      height: h ? Math.round(Number(h)) : null,
      mimeType: mime,
      extension: 'svg',
      warnings: [],
    };
  }
  let meta: any;
  try {
    meta = await sharp(input.buffer, { animated: false }).metadata();
  } catch {
    throw new Error('File is not a readable image');
  }
  if (!meta.format || !meta.width || !meta.height) throw new Error('File is not a readable image');
  return {
    width: meta.width,
    height: meta.height,
    mimeType: mime,
    extension: MIME_EXT[mime] || meta.format,
    warnings: [],
  };
}

async function seoNameAndAlt(
  input: UploadInput,
  ctx: AssociationContext,
  ext: string
): Promise<{ filename: string; altText: string }> {
  const base = input.filename.replace(/\.[a-z0-9]+$/i, '');
  let filename: string | null = null;
  let altText: string | null = input.altText?.trim() || null;
  const seo = await loadOptionalLib('media-seo');
  if (typeof seo?.seoFilename === 'function') {
    try {
      const baseName = ctx.product
        ? `${ctx.product.name}${ctx.product.sku ? ` ${ctx.product.sku}` : ''}`
        : base;
      const raw = seo.seoFilename(baseName, ext);
      if (raw) filename = String(raw);
    } catch { /* local fallback below */ }
  }
  if (!altText && typeof seo?.generateAltText === 'function') {
    try {
      const raw = seo.generateAltText({
        productName: ctx.product?.name || null,
        brand: ctx.brand?.name || null,
        category: ctx.category?.name || null,
        section: ctx.product ? null : humanize(base) || ctx.section || null,
      });
      if (raw) altText = String(raw);
    } catch { /* local fallback below */ }
  }
  if (!filename) {
    const stem = ctx.product
      ? slugify(`${ctx.product.name}${ctx.product.sku ? `-${ctx.product.sku}` : ''}`)
      : slugify(base);
    filename = `${stem}.${ext}`;
  } else if (!/\.[a-z0-9]+$/i.test(filename)) {
    filename = `${slugify(filename)}.${ext}`;
  } else {
    const stem = filename.replace(/\.[a-z0-9]+$/i, '');
    filename = `${slugify(stem)}.${ext}`;
  }
  if (!altText) {
    altText = ctx.product
      ? `${ctx.product.name}${ctx.brand ? ` by ${ctx.brand.name}` : ''}${ctx.category ? ` - ${ctx.category.name}` : ''}`
      : humanize(base) || 'Product image';
  }
  return { filename: filename.slice(0, 255), altText: altText.slice(0, 500) };
}

export async function uploadOne(schema: MediaSchema, input: UploadInput): Promise<Record<string, any>> {
  const validated = await validateUpload(input);
  const { width, height } = validated;
  const mime = validated.mimeType;
  const hash = createHash('sha256').update(input.buffer).digest('hex');

  const ctx = await associationContext(schema, {
    productId: input.productId ?? null,
    categoryId: input.categoryId ?? null,
    brandId: input.brandId ?? null,
    categoryExplicit: input.categoryExplicit,
    brandExplicit: input.brandExplicit,
    section: input.section ?? null,
  });
  if (input.productId && !ctx.product) throw new Error(`Product ${input.productId} not found`);

  // Auto-allocation: a product/category/brand context files the image
  // under its own folder (Products/<category chain>/<brand>/<id>,
  // Categories/<chain>, Brands/…) even when the picker was browsing
  // another folder. An explicit folderPath still wins; a bare section
  // does not override a folder the user deliberately opened.
  const hasContext = Boolean(
    ctx.productId || ctx.categoryId || ctx.brandId ||
    ctx.categoryExplicit || ctx.brandExplicit ||
    (['product', 'products'].includes((ctx.section || '').toLowerCase()) && !input.folderId)
  );
  const intendedFolderPath = input.folderPath
    ? String(input.folderPath).replace(/^\/+|\/+$/g, '')
    : input.folderId && !hasContext
      ? null
      : await resolveFolderPath(ctx);
  const folderId = intendedFolderPath
    ? await ensureFolderChain(intendedFolderPath)
    : input.folderId ?? null;
  // Folder slugs can be suffixed on collision; store the actual path.
  const folderPath = folderId
    ? String((await media.folderPathForId(folderId).catch(() => null)) || intendedFolderPath || '')
        .replace(/^\/+|\/+$/g, '') || null
    : intendedFolderPath;

  if (schema.hashCol && !input.allowDuplicate) {
    const dupRows = await queryOrThrow<any[]>(
      `SELECT ${fileSelect(schema)} FROM media_files mf
       WHERE mf.${schema.hashCol} = ? AND ${livePredicate(schema)} ORDER BY mf.id ASC`,
      [hash]
    );
    // Identical bytes only count as a duplicate when they already live
    // in the allocated folder. Returning a copy filed under General /
    // another product made a fresh product upload look unallocated.
    // With an intended folder and no copy there, fall through and store
    // a copy in the right folder; with no intended folder, reuse any.
    const duplicateRow = (dupRows || []).find(
      (row) => !folderId || Number(row.folder_id || 0) === Number(folderId)
    );
    if (duplicateRow) {
      const associationFields: Record<string, any> = {};
      if (schema.folderPathCol && folderPath) associationFields[schema.folderPathCol] = `/${folderPath}`;
      if (schema.productCol && ctx.productId) associationFields[schema.productCol] = ctx.productId;
      if (schema.categoryCol && ctx.categoryId) associationFields[schema.categoryCol] = ctx.categoryId;
      if (schema.brandCol && ctx.brandId) associationFields[schema.brandCol] = ctx.brandId;
      if (schema.sectionCol && ctx.section) associationFields[schema.sectionCol] = ctx.section;
      if (Object.keys(associationFields).length) {
        await updateFileFields(schema, Number(duplicateRow.id), associationFields);
      }
      const existing = serializeFile(schema, (await enrichFileRows(schema, [duplicateRow]))[0]);
      return {
        success: true,
        duplicate: true,
        id: existing.id,
        url: existing.url,
        filename: existing.filename,
        folder_id: existing.folder_id ?? folderId,
        folder_path: existing.folder_path ?? (folderPath ? `/${folderPath}` : null),
        content_hash: hash,
        processing_status: existing.processing_status,
        webp_url: existing.webp_url ?? `/api/media/${existing.id}?variant=full&format=webp`,
        original_url: `/api/media/${existing.id}?format=original`,
        webp_ready: existing.webp_ready ?? null,
        existing,
        message: 'Identical image already in the allocated folder; existing file returned.',
      };
    }
  }

  const optimize = await loadOptionalLib('media-optimize');
  const hasProcessor = typeof (optimize?.processMediaFile || media.processMediaFile) === 'function';
  const isSvgOrGif = mime === 'image/svg+xml' || mime === 'image/gif';

  // With a lib processor, store the original and let processMediaFile(id)
  // build variants/compression. Without one, optimise inline first so the
  // stored bytes are already the web-optimised WebP (legacy behaviour).
  let storeBuffer = input.buffer;
  let storeMime = mime;
  let storeWidth = width;
  let storeHeight = height;
  if (!hasProcessor && !isSvgOrGif) {
    storeBuffer = await sharp(input.buffer, { animated: false })
      .rotate()
      .resize({ width: 1600, withoutEnlargement: true, fit: 'inside' })
      .webp({ quality: 82 })
      .toBuffer();
    storeMime = 'image/webp';
    const meta = await sharp(storeBuffer).metadata();
    storeWidth = meta.width ?? width;
    storeHeight = meta.height ?? height;
  }
  const ext = MIME_EXT[storeMime] || 'webp';
  const { filename, altText } = await seoNameAndAlt(input, ctx, ext);

  const stored = await media.storeMediaFile({
    folderId,
    filename,
    mimeType: storeMime,
    buffer: storeBuffer,
    width: storeWidth,
    height: storeHeight,
    // StoreMediaFileOptions (extended lib): SEO name becomes the stored
    // filename (uniquified in-folder), hash/folder_path/alt persisted.
    seoFilename: filename,
    altText,
    folderPath: folderPath ? `/${folderPath}` : null,
    contentHash: hash,
    originalFilename: input.filename,
    originalSize: input.buffer.length,
    uploadedBy: input.uploadedBy ?? null,
    optimizationStatus: hasProcessor ? 'processing' : 'done',
    dedupe: !input.allowDuplicate,
  });
  const id = Number(stored.id);
  if (!id) throw new Error('Upload failed: no media id returned');
  if (stored.duplicate) {
    const existing: any = await fetchFileDetails(schema, id);
    return {
      success: true,
      duplicate: true,
      id,
      url: `/api/media/${id}`,
      filename: existing?.filename ?? stored.filename,
      content_hash: hash,
      processing_status: existing?.processing_status ?? 'done',
      webp_url: `/api/media/${id}?variant=full&format=webp`,
      original_url: `/api/media/${id}?format=original`,
      webp_ready: existing?.webp_ready ?? null,
      existing,
      message: 'Identical image already in this folder; existing file returned.',
    };
  }

  const fields: Record<string, any> = {};
  if (schema.altCol) fields[schema.altCol] = altText;
  if (schema.folderPathCol && folderPath) fields[schema.folderPathCol] = `/${folderPath}`;
  if (schema.hashCol) fields[schema.hashCol] = hash;
  if (schema.productCol) fields[schema.productCol] = ctx.productId;
  if (schema.categoryCol) fields[schema.categoryCol] = ctx.categoryId;
  if (schema.brandCol) fields[schema.brandCol] = ctx.brandId;
  if (schema.sectionCol && ctx.section) fields[schema.sectionCol] = ctx.section;
  if (schema.originalSizeCol) fields[schema.originalSizeCol] = input.buffer.length;
  if (schema.optimizedSizeCol && !hasProcessor) fields[schema.optimizedSizeCol] = storeBuffer.length;
  if (schema.statusCol) fields[schema.statusCol] = hasProcessor ? 'processing' : 'done';
  const { skipped } = await updateFileFields(schema, id, fields);

  let processing: { status: string; ok?: boolean; result?: any; error?: string } = {
    status: hasProcessor ? 'processing' : 'done',
    ok: true,
  };
  if (hasProcessor) {
    processing = await processFile(schema, id);
  }

  const details = await fetchFileDetails(schema, id);
  return {
    success: true,
    duplicate: false,
    id,
    url: `/api/media/${id}`,
    filename: details?.filename ?? filename,
    alt_text: details?.alt_text ?? altText,
    folder_id: folderId,
    folder_path: details?.folder_path ?? folderPath,
    content_hash: hash,
    processing_status: processing.status,
    webp_url: `/api/media/${id}?variant=full&format=webp`,
    original_url: `/api/media/${id}?format=original`,
    webp_ready: details?.webp_ready ?? processing.ok,
    served_format: details?.served_format ?? 'webp',
    ...(validated.warnings.length ? { warnings: validated.warnings } : {}),
    ...(processing.error ? { processing_error: processing.error } : {}),
    ...(skipped.length ? { skipped_fields: skipped } : {}),
    file: details,
  };
}

// --- Missing alt text ----------------------------------------------------------

export interface MissingAltFillResult {
  missing: number;
  updated: number;
  productImagesUpdated: number;
  remaining: number;
  samples: Array<{ id: number; filename: string; alt_text: string; source: string }>;
}

/**
 * Write alt text for every live media file whose alt is null/blank.
 * Source priority (generateMissingAltText): linked product + brand/
 * category, else cleaned filename, else folder. Existing alt is never
 * overwritten — the UPDATE re-checks blankness, so a concurrent edit
 * wins. Blank product_images.alt_text rows are filled from their own
 * product name in the same run. dryRun returns the count + samples
 * without writing (the Image Manager preview/confirm step).
 */
export async function fillMissingAltText(
  schema: MediaSchema,
  opts: { dryRun?: boolean } = {}
): Promise<MissingAltFillResult> {
  if (!schema.altCol) {
    const err: any = new Error(
      'Alt text cannot be stored yet: media_files has no alt_text column. ' +
        'Run scripts/add-media-system.sql first, then restart.'
    );
    err.code = '42703';
    throw err;
  }
  const altCol = schema.altCol;
  const live = livePredicate(schema);
  const missingPredicate = `(${altCol} IS NULL OR BTRIM(${altCol}) = '')`;
  const optional = ['original_filename', 'seo_filename']
    .filter((c) => schema.fileCols.has(c))
    .map((c) => `mf.${c}`);
  const rows = await queryOrThrow<any[]>(
    `SELECT mf.id, mf.filename, mf.folder_id
       ${optional.length ? `, ${optional.join(', ')}` : ''}
       ${schema.folderPathCol ? `, mf.${schema.folderPathCol} AS folder_path` : ', NULL AS folder_path'}
       ${schema.sectionCol ? `, mf.${schema.sectionCol} AS section` : ', NULL AS section'}
     FROM media_files mf
     WHERE ${live} AND ${missingPredicate}
     ORDER BY mf.id ASC`
  );
  const [assoc, folders] = await Promise.all([productAssocMap(schema), allFolders(schema)]);
  const pathMap = folderPathMap(folders);
  const folderName = new Map(folders.map((f) => [Number(f.id), f.name]));
  const planned = (rows || []).map((row) => {
    const a = assoc.get(Number(row.id));
    const alt = generateMissingAltText({
      productName: a?.productName || null,
      brandName: a?.brandName || null,
      categoryName: a?.categoryName || null,
      filename: row.filename,
      originalFilename: row.original_filename || null,
      seoFilename: row.seo_filename || null,
      folderPath: row.folder_path || (row.folder_id ? pathMap.get(Number(row.folder_id)) : null),
      folderName: row.folder_id ? folderName.get(Number(row.folder_id)) : null,
      section: row.section || null,
    });
    return {
      id: Number(row.id),
      filename: String(row.filename || ''),
      alt_text: alt.slice(0, 500),
      source: a?.productName ? 'product' : 'filename/folder',
    };
  });
  const samples = planned.slice(0, 5);
  if (opts.dryRun || !planned.length) {
    return {
      missing: planned.length,
      updated: 0,
      productImagesUpdated: 0,
      remaining: planned.length,
      samples,
    };
  }

  let updated = 0;
  // Chunked VALUES update: one statement per 500 files, blankness
  // re-checked so existing/concurrent alt text is never overwritten.
  for (let i = 0; i < planned.length; i += 500) {
    const chunk = planned.slice(i, i + 500);
    const values = chunk.map(() => '(?::int, ?::text)').join(', ');
    const params: any[] = [];
    for (const item of chunk) params.push(item.id, item.alt_text);
    const res: any = await queryOrThrow(
      `UPDATE media_files mf
          SET ${altCol} = v.alt_text
              ${schema.updatedAtCol ? `, ${schema.updatedAtCol} = NOW()` : ''}
         FROM (VALUES ${values}) AS v(id, alt_text)
        WHERE mf.id = v.id AND ${live} AND (mf.${altCol} IS NULL OR BTRIM(mf.${altCol}) = '')`,
      params
    );
    updated += Number(res?.affectedRows || 0);
  }

  // Product gallery rows carry their own alt_text; fill blanks from the
  // owning product (brand/category only when not already in the name is
  // approximated by prefix/suffix guards in SQL).
  let productImagesUpdated = 0;
  if (schema.tables.has('product_images') && schema.tables.has('products')) {
    const res: any = await queryOrThrow(
      `UPDATE product_images pi
          SET alt_text = LEFT(BTRIM(
            CASE
              WHEN b.name IS NOT NULL AND p.name NOT ILIKE b.name || ' %'
                THEN b.name || ' '
              ELSE ''
            END || p.name ||
            CASE
              WHEN c.name IS NOT NULL AND p.name NOT ILIKE '%' || c.name || '%'
                THEN ' ' || c.name
              ELSE ''
            END
          ), 255)
         FROM products p
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN categories c ON c.id = p.category_id
        WHERE pi.product_id = p.id
          AND (pi.alt_text IS NULL OR BTRIM(pi.alt_text) = '')`
    ).catch(() => null);
    productImagesUpdated = Number(res?.affectedRows || 0);
  }

  const remainingRows = await queryOrThrow<any[]>(
    `SELECT COUNT(*)::int AS c FROM media_files mf WHERE ${live} AND ${missingPredicate}`
  );
  return {
    missing: planned.length,
    updated,
    productImagesUpdated,
    remaining: Number(remainingRows?.[0]?.c || 0),
    samples,
  };
}


// --- Folder allocation / organize ---------------------------------------------
//
// Every image is allocated to the folder it belongs to:
//   product image   Products/<category chain>/<brand>/<product id>
//   category image  Categories/<category chain>
//   brand image     Brands/<brand>
//   banner / offer  Banners, Sliders (section), Offers
//   blog            Blog
//   logo / setting  Logos
//   anything else   its section folder, else General
// Uploads already resolve this via resolveFolderPath(); organizeMediaFolders
// re-files the existing library the same way, deriving ownership from the
// rows that reference each /api/media/<id> (product_images, categories,
// brands, banners, …) plus the file's own product/category/brand/section
// columns. A manually filed image with no known owner keeps its folder;
// only root / General / Uncategorized strays move to General.

export interface OrganizeResult {
  total: number;
  toMove: number;
  moved: number;
  alreadyFiled: number;
  keptManual: number;
  byTarget: Record<string, number>;
  samples: Array<{ id: number; filename: string; from: string; to: string }>;
}

/** Category names root-first for a category id (empty when unknown). */
export async function categoryChainNames(categoryId: number | null): Promise<string[]> {
  if (!categoryId) return [];
  const rows = await query<any[]>(
    `WITH RECURSIVE chain AS (
       SELECT id, name, parent_id, 0 AS depth FROM categories WHERE id = ?
       UNION ALL
       SELECT c.id, c.name, c.parent_id, chain.depth + 1
         FROM categories c JOIN chain ON c.id = chain.parent_id
     ) SELECT id, name FROM chain ORDER BY depth DESC`,
    [categoryId]
  );
  const sep = await getCategoryBrandSeparation().catch(() => null);
  return (rows || []).filter((r) => !sep?.brandCategoryIds.has(Number(r.id))).map((r) => String(r.name)).filter(Boolean);
}

interface Allocation {
  /** Display-name segments, e.g. ['Products','Component','Motherboard','MSI','123'] */
  segments: string[];
  productId?: number | null;
  categoryId?: number | null;
  brandId?: number | null;
  section?: string | null;
  priority: number;
}

const SECTION_FOLDER: Record<string, string[]> = {
  product: ['Products'], products: ['Products'],
  category: ['Categories'], categories: ['Categories'],
  brand: ['Brands'], brands: ['Brands'],
  banners: ['Banners'], banner: ['Banners'],
  sliders: ['Sliders'], slider: ['Sliders'],
  logos: ['Logos'], logo: ['Logos'],
  blog: ['Blog'],
  offers: ['Offers'], offer: ['Offers'],
  general: ['General'],
};

/** Pure: allocation segments for a declared section (null = unknown). */
export function sectionAllocation(section: string | null | undefined): string[] | null {
  const key = String(section || '').toLowerCase().trim();
  return SECTION_FOLDER[key] ? [...SECTION_FOLDER[key]] : null;
}

async function productAllocation(productId: number): Promise<Allocation | null> {
  const rows = await query<any[]>(
    `SELECT p.id, p.category_id, p.brand_id, b.name AS brand_name
       FROM products p LEFT JOIN brands b ON b.id = p.brand_id WHERE p.id = ?`,
    [productId]
  );
  const p = rows?.[0];
  if (!p) return null;
  const chain = await categoryChainNames(p.category_id ? Number(p.category_id) : null);
  return {
    segments: ['Products', ...chain, ...(p.brand_name ? [String(p.brand_name)] : []), String(p.id)],
    productId: Number(p.id),
    categoryId: (await normalizeProductCategoryBrand(p.category_id, p.brand_id).catch(() => ({ categoryId: p.category_id ? Number(p.category_id) : null }))).categoryId,
    brandId: p.brand_id ? Number(p.brand_id) : null,
    section: 'product',
    priority: 100,
  };
}

/** media id -> best allocation, from every referencing table. */
async function referenceAllocations(schema: MediaSchema): Promise<Map<number, Allocation>> {
  const best = new Map<number, Allocation>();
  const offer = (mediaId: number, alloc: Allocation | null) => {
    if (!alloc || !Number.isFinite(mediaId)) return;
    const cur = best.get(mediaId);
    if (!cur || alloc.priority > cur.priority) best.set(mediaId, alloc);
  };
  const productCache = new Map<number, Promise<Allocation | null>>();
  const forProduct = (pid: number) => {
    if (!productCache.has(pid)) productCache.set(pid, productAllocation(pid));
    return productCache.get(pid)!;
  };
  const chainCache = new Map<number, Promise<string[]>>();
  const forCategory = async (cid: number): Promise<Allocation> => {
    if (!chainCache.has(cid)) chainCache.set(cid, categoryChainNames(cid));
    const chain = await chainCache.get(cid)!;
    return { segments: ['Categories', ...(chain.length ? chain : [String(cid)])], categoryId: cid, section: 'category', priority: 80 };
  };

  // Variation images belong to their product, not Products/Options.
  // The generic reference scan cannot see product_id through the
  // option join, so allocate those references explicitly first.
  if (
    schema.tableCols.get('product_option_values')?.has('image_url') &&
    schema.tableCols.get('product_options')?.has('product_id')
  ) {
    const variationRows = await query<any[]>(
      `SELECT (regexp_matches(CAST(v.image_url AS TEXT), '/api/media/([0-9]+)', 'g'))[1]::int AS media_id,
              o.product_id AS owner_id
         FROM product_option_values v
         JOIN product_options o ON o.id = v.option_id
        WHERE CAST(v.image_url AS TEXT) LIKE '%/api/media/%'`
    );
    for (const row of variationRows || []) {
      if (row.owner_id) offer(Number(row.media_id), await forProduct(Number(row.owner_id)));
    }
  }

  for (let i = 0; i < schema.refCols.length; i += 4) {
    await Promise.all(schema.refCols.slice(i, i + 4).map(async (c) => {
      const cols = schema.tableCols.get(c.table) || new Set<string>();
      const ownerCol = cols.has('product_id') ? 'product_id' : cols.has('id') ? 'id' : null;
      const keyCol = cols.has('key') ? 'key' : cols.has('setting_key') ? 'setting_key' : null;
      const rows = await query<any[]>(
        `SELECT (regexp_matches(CAST(${c.column} AS TEXT), '/api/media/([0-9]+)', 'g'))[1]::int AS media_id
                ${ownerCol ? `, ${ownerCol} AS owner_id` : ', NULL AS owner_id'}
                ${keyCol ? `, CAST(${keyCol} AS TEXT) AS owner_key` : ', NULL AS owner_key'}
           FROM ${c.table}
          WHERE CAST(${c.column} AS TEXT) LIKE '%/api/media/%'`
      );
      for (const r of rows || []) {
        const mediaId = Number(r.media_id);
        const ownerId = r.owner_id ? Number(r.owner_id) : null;
        switch (c.table) {
          case 'product_images':
          case 'product_seo':
          case 'product_descriptions':
            if (ownerId) offer(mediaId, await forProduct(ownerId));
            break;
          case 'categories':
            if (ownerId) offer(mediaId, await forCategory(ownerId));
            break;
          case 'brands': {
            const rows2 = ownerId
              ? await query<any[]>(`SELECT name FROM brands WHERE id = ?`, [ownerId])
              : [];
            offer(mediaId, {
              segments: ['Brands', String(rows2?.[0]?.name || ownerId || 'Brand')],
              brandId: ownerId, section: 'brand', priority: 80,
            });
            break;
          }
          case 'banners':
            offer(mediaId, { segments: ['Banners'], section: 'banners', priority: 60 });
            break;
          case 'offer_sections':
            offer(mediaId, { segments: ['Offers'], section: 'banners', priority: 60 });
            break;
          case 'blog_posts':
            offer(mediaId, { segments: ['Blog'], section: 'blog', priority: 60 });
            break;
          case 'site_settings':
          case 'business_settings': {
            const key = String(r.owner_key || '').toLowerCase();
            offer(mediaId, key.includes('logo')
              ? { segments: ['Logos'], section: 'logos', priority: 60 }
              : { segments: ['General'], section: 'general', priority: 20 });
            break;
          }
          case 'users':
            offer(mediaId, { segments: ['General', 'Avatars'], section: 'general', priority: 40 });
            break;
          case 'expenses':
            offer(mediaId, { segments: ['General', 'Receipts'], section: 'general', priority: 40 });
            break;
          case 'option_library_values':
          case 'product_option_values':
          case 'pc_builder_category_selections':
            offer(mediaId, { segments: ['Products', 'Options'], section: 'product', priority: 40 });
            break;
          default:
            offer(mediaId, { segments: ['General'], section: 'general', priority: 20 });
        }
      }
    }));
  }
  return best;
}

export async function organizeMediaFolders(
  schema: MediaSchema,
  opts: { dryRun?: boolean } = {}
): Promise<OrganizeResult> {
  const live = livePredicate(schema);
  const extra = [
    schema.productCol ? `mf.${schema.productCol} AS product_id` : 'NULL AS product_id',
    schema.categoryCol ? `mf.${schema.categoryCol} AS category_id` : 'NULL AS category_id',
    schema.brandCol ? `mf.${schema.brandCol} AS brand_id` : 'NULL AS brand_id',
    schema.sectionCol ? `mf.${schema.sectionCol} AS section` : 'NULL AS section',
    schema.folderPathCol ? `mf.${schema.folderPathCol} AS folder_path` : 'NULL AS folder_path',
  ];
  const [files, folders, refAlloc] = await Promise.all([
    queryOrThrow<any[]>(
      `SELECT mf.id, mf.filename, mf.folder_id, ${extra.join(', ')}
         FROM media_files mf WHERE ${live} ORDER BY mf.id ASC`
    ),
    allFolders(schema),
    referenceAllocations(schema),
  ]);
  const pathMap = folderPathMap(folders);
  const productCache = new Map<number, Promise<Allocation | null>>();
  const chainCache = new Map<number, Promise<string[]>>();

  const result: OrganizeResult = {
    total: (files || []).length, toMove: 0, moved: 0,
    alreadyFiled: 0, keptManual: 0, byTarget: {}, samples: [],
  };
  const folderIdByPath = new Map<string, number>();
  const planned: Array<{ id: number; alloc: Allocation; path: string }> = [];

  for (const f of files || []) {
    const id = Number(f.id);
    let alloc = refAlloc.get(id) || null;
    if (!alloc && f.product_id) {
      const pid = Number(f.product_id);
      if (!productCache.has(pid)) productCache.set(pid, productAllocation(pid));
      alloc = await productCache.get(pid)!;
    }
    if (!alloc && ['product', 'products'].includes(String(f.section || '').toLowerCase()) && (f.category_id || f.brand_id)) {
      // Draft product upload: category/brand context, no product id yet.
      const cid = f.category_id ? Number(f.category_id) : null;
      let chain: string[] = [];
      if (cid) {
        if (!chainCache.has(cid)) chainCache.set(cid, categoryChainNames(cid));
        chain = await chainCache.get(cid)!;
      }
      const brandRows = f.brand_id
        ? await query<any[]>(`SELECT name FROM brands WHERE id = ?`, [Number(f.brand_id)])
        : [];
      alloc = {
        segments: ['Products', ...chain, ...(brandRows?.[0]?.name ? [String(brandRows[0].name)] : [])],
        categoryId: cid,
        brandId: f.brand_id ? Number(f.brand_id) : null,
        section: 'product',
        priority: 80,
      };
    }
    if (!alloc && f.category_id) {
      const cid = Number(f.category_id);
      if (!chainCache.has(cid)) chainCache.set(cid, categoryChainNames(cid));
      const chain = await chainCache.get(cid)!;
      alloc = { segments: ['Categories', ...(chain.length ? chain : [String(cid)])], categoryId: cid, section: 'category', priority: 80 };
    }
    if (!alloc && f.brand_id) {
      const rows = await query<any[]>(`SELECT name FROM brands WHERE id = ?`, [Number(f.brand_id)]);
      alloc = { segments: ['Brands', String(rows?.[0]?.name || f.brand_id)], brandId: Number(f.brand_id), section: 'brand', priority: 80 };
    }
    if (!alloc) {
      const seg = sectionAllocation(f.section);
      if (seg) alloc = { segments: seg, section: String(f.section).toLowerCase(), priority: 30 };
    }
    const currentPath = f.folder_id ? pathMap.get(Number(f.folder_id)) || '' : '';
    if (!alloc) {
      // No known owner: keep a deliberate manual folder, file strays.
      if (currentPath && !/^(general|uncategorized|uploads?|misc)(\/|$)/.test(currentPath)) {
        result.keptManual++;
        continue;
      }
      alloc = { segments: ['General'], section: 'general', priority: 10 };
    }
    const targetPath = alloc.segments.map((s) => slugify(s)).join('/');
    // Folder slugs are globally unique, so a repeated segment (brand MSI
    // under two categories) is stored suffixed (msi-2): compare per
    // segment allowing that suffix, else organize would re-move forever.
    const samePath = (a: string, b: string) => {
      const as = a.split('/'); const bs = b.split('/');
      return as.length === bs.length && as.every((seg, i) => seg === bs[i] || new RegExp(`^${bs[i]}-\\d+$`).test(seg));
    };
    if (f.folder_id && samePath(currentPath, targetPath)) {
      result.alreadyFiled++;
      continue;
    }
    result.toMove++;
    result.byTarget[alloc.segments[0]] = (result.byTarget[alloc.segments[0]] || 0) + 1;
    if (result.samples.length < 8) {
      result.samples.push({ id, filename: f.filename, from: currentPath || '(root)', to: targetPath });
    }
    planned.push({ id, alloc, path: targetPath });
  }

  if (!opts.dryRun) {
    for (const item of planned) {
      let folderId = folderIdByPath.get(item.path);
      if (!folderId) {
        const ensured = await media.ensureFolderPath(item.alloc.segments);
        folderId = Number(ensured.folderId);
        folderIdByPath.set(item.path, folderId);
      }
      const fields: Record<string, any> = { folder_id: folderId };
      if (schema.folderPathCol) fields[schema.folderPathCol] = `/${item.path}`;
      if (schema.productCol && item.alloc.productId) fields[schema.productCol] = item.alloc.productId;
      if (schema.categoryCol && item.alloc.categoryId) fields[schema.categoryCol] = item.alloc.categoryId;
      if (schema.brandCol && item.alloc.brandId) fields[schema.brandCol] = item.alloc.brandId;
      if (schema.sectionCol && item.alloc.section) fields[schema.sectionCol] = item.alloc.section;
      await updateFileFields(schema, item.id, fields);
      result.moved++;
    }
  }
  return result;
}

// --- Stats ---------------------------------------------------------------------

let statsCache: { at: number; promise: Promise<any> } | null = null;
export function mediaStats(schema: MediaSchema): Promise<any> {
  if (statsCache && Date.now() - statsCache.at < 60_000) return statsCache.promise;
  const promise = computeMediaStats(schema);
  statsCache = { at: Date.now(), promise };
  promise.catch(() => { if (statsCache?.promise === promise) statsCache = null; });
  return promise;
}
async function computeMediaStats(schema: MediaSchema) {
  // Lib stats when present, merged under our computed figures so the
  // dashboard shape below is always complete.
  let libStats: any = null;
  const statsFn = media.getMediaStats || media.mediaStats || media.getStorageStats;
  if (typeof statsFn === 'function') {
    try {
      libStats = await statsFn();
    } catch {
      libStats = null;
    }
  }
  const live = livePredicate(schema);
  const trashed = trashedPredicate(schema);
  const refCounts = await referencedMediaCounts(schema);
  const unusedSql = `mf.id NOT IN (${idListSql(refCounts.keys())})`;
  const [totals, byFormat, byStatus, largest, recent, counts] = await Promise.all([
    queryOrThrow<any[]>(
      `SELECT
         COUNT(*) FILTER (WHERE ${live}) AS total_files,
         COALESCE(SUM(mf.size_bytes) FILTER (WHERE ${live}), 0) AS total_bytes,
         COUNT(*) FILTER (WHERE ${trashed}) AS trash_files,
         COALESCE(SUM(mf.size_bytes) FILTER (WHERE ${trashed}), 0) AS trash_bytes,
         COALESCE(AVG(mf.size_bytes) FILTER (WHERE ${live}), 0) AS avg_bytes,
         COUNT(*) FILTER (WHERE ${live} AND ${unusedSql}) AS unused_files,
         ${schema.altCol
           ? `COUNT(*) FILTER (WHERE ${live} AND (mf.${schema.altCol} IS NULL OR BTRIM(mf.${schema.altCol}) = '')) AS missing_alt,`
           : `COUNT(*) FILTER (WHERE ${live}) AS missing_alt,`}
         COALESCE(SUM(mf.size_bytes) FILTER (WHERE ${live} AND ${unusedSql}), 0) AS unused_bytes
         ${schema.originalSizeCol ? `, COALESCE(SUM(mf.${schema.originalSizeCol}) FILTER (WHERE ${live}),0) AS original_bytes` : ', 0 AS original_bytes'}
       FROM media_files mf`
    ),
    queryOrThrow<any[]>(
      `SELECT mf.mime_type, COUNT(*) AS c, COALESCE(SUM(mf.size_bytes),0) AS bytes
       FROM media_files mf WHERE ${live} GROUP BY mf.mime_type ORDER BY bytes DESC`
    ),
    schema.statusCol
      ? queryOrThrow<any[]>(
          `SELECT mf.${schema.statusCol} AS status, COUNT(*) AS c
           FROM media_files mf WHERE ${live} GROUP BY mf.${schema.statusCol}`
        )
      : Promise.resolve([] as any[]),
    queryOrThrow<any[]>(
      `SELECT ${fileSelect(schema)} FROM media_files mf WHERE ${live}
       ORDER BY mf.size_bytes DESC LIMIT 10`
    ),
    queryOrThrow<any[]>(
      `SELECT
         COUNT(*) FILTER (WHERE mf.created_at >= NOW() - INTERVAL '7 days') AS last_7_days,
         COUNT(*) FILTER (WHERE mf.created_at >= NOW() - INTERVAL '30 days') AS last_30_days
       FROM media_files mf WHERE ${live}`
    ),
    sectionCounts(schema),
  ]);
  const t = totals?.[0] || {};
  const totalBytes = Number(t.total_bytes || 0);
  const originalBytes = Number(t.original_bytes || 0);
  let variantStats: any = null;
  if (schema.tables.has('media_variants')) {
    try {
      const rows = await queryOrThrow<any[]>(
        `SELECT COUNT(*) AS c${schema.variantCols.has('size_bytes') ? ', COALESCE(SUM(size_bytes),0) AS bytes' : ', 0 AS bytes'}
         FROM media_variants`
      );
      variantStats = { count: Number(rows?.[0]?.c || 0), bytes: Number(rows?.[0]?.bytes || 0) };
    } catch {
      variantStats = null;
    }
  }
  let detailVariantBytes = 0;
  if (schema.tables.has('media_variants') && schema.variantNameCol && schema.variantCols.has('size_bytes')) {
    try {
      const rows = await queryOrThrow<any[]>(
        `SELECT COALESCE(SUM(size_bytes),0) AS bytes FROM media_variants
         WHERE ${schema.variantNameCol} = 'detail'${schema.variantCols.has('format') ? " AND format = 'webp'" : ''}`
      );
      detailVariantBytes = Number(rows?.[0]?.bytes || 0);
    } catch { detailVariantBytes = 0; }
  }
  const folderCount = schema.tables.has('media_folders')
    ? Number((await queryOrThrow<any[]>(`SELECT COUNT(*) AS c FROM media_folders`))?.[0]?.c || 0)
    : 0;
  return {
    ...(libStats && typeof libStats === 'object' ? libStats : {}),
    total_files: Number(t.total_files || 0),
    total_bytes: totalBytes,
    total_mb: Math.round((totalBytes / (1024 * 1024)) * 100) / 100,
    avg_file_bytes: Math.round(Number(t.avg_bytes || 0)),
    trash_files: Number(t.trash_files || 0),
    trash_bytes: Number(t.trash_bytes || 0),
    unused_files: Number(t.unused_files || 0),
    unused_bytes: Number(t.unused_bytes || 0),
    reclaimable_bytes: Number(t.unused_bytes || 0) + Number(t.trash_bytes || 0),
    original_bytes: originalBytes || null,
    detail_variant_bytes: detailVariantBytes || null,
    storage_bytes: totalBytes + Number(variantStats?.bytes || 0),
    compression_saved_bytes:
      originalBytes > 0 && detailVariantBytes > 0 && originalBytes > detailVariantBytes
        ? originalBytes - detailVariantBytes
        : 0,
    compression_saved_percent:
      originalBytes > 0 && detailVariantBytes > 0 && originalBytes > detailVariantBytes
        ? Math.round(((originalBytes - detailVariantBytes) / originalBytes) * 1000) / 10
        : null,
    total_images: Number(t.total_files || 0),
    total_storage_bytes: totalBytes + Number(variantStats?.bytes || 0),
    storage_saved_bytes:
      originalBytes > 0 && detailVariantBytes > 0 && originalBytes > detailVariantBytes
        ? originalBytes - detailVariantBytes
        : 0,
    total_variants: Number(variantStats?.count || 0),
    pending: Number((byStatus || []).find((r) => (r.status || 'pending') === 'pending')?.c || 0),
    failed: Number((byStatus || []).find((r) => r.status === 'failed')?.c || 0),
    unused: Number(t.unused_files || 0),
    no_alt: Number(t.missing_alt || 0),
    // MEDIA_SYSTEM.md §5.2 contract aliases
    files: Number(t.total_files || 0),
    trashed: Number(t.trash_files || 0),
    unreferenced_estimate: Number(t.unused_files || 0),
    missing_alt_text: Number(t.missing_alt || 0),
    missing_seo_filename: libStats?.missingSeoFilename ?? null,
    schema_ready: libStats?.schemaReady ?? null,
    folders: folderCount,
    variants: variantStats,
    by_section: counts,
    by_format: (byFormat || []).map((r) => ({
      mime_type: r.mime_type,
      format: String(r.mime_type || '').split('/')[1] || null,
      count: Number(r.c),
      bytes: Number(r.bytes),
      size_bytes: Number(r.bytes),
    })),
    by_status: Object.fromEntries((byStatus || []).map((r) => [r.status || 'pending', Number(r.c)])),
    by_mime: (byFormat || []).map((r) => ({
      mime_type: r.mime_type,
      files: Number(r.c),
      bytes: Number(r.bytes),
    })),
    recent: {
      last_7_days: Number(recent?.[0]?.last_7_days || 0),
      last_30_days: Number(recent?.[0]?.last_30_days || 0),
    },
    largest_files: (await enrichFileRows(schema, largest || [])).map((row) => serializeFile(schema, row)),
    largest: (largest || []).map((row) => ({
      id: Number(row.id),
      filename: row.filename,
      size_bytes: Number(row.size_bytes || 0),
    })),
  };
}

export { media as mediaLibAny };

/** Reference-warning payload for delete responses (MEDIA_SYSTEM.md §5.2). */
export async function referencesPayload(schema: MediaSchema, id: number) {
  const usage = await usageDetails(schema, id);
  const references: Record<string, number> = {};
  for (const r of usage.references) references[`${r.table}.${r.column}`] = r.count;
  return { usage: { count: usage.count, used: usage.count > 0, references: usage.references }, references };
}

/**
 * PATCH one file's metadata: filename / alt_text / title / folder move /
 * product-category-brand association. There is no product_id column on
 * media_files (see media-db.ts), so association is recorded by filing the
 * image into the association's auto folder (+ folder_path) and, with
 * add_to_gallery, a product_images link.
 */
export async function patchFileMetadata(
  schema: MediaSchema,
  id: number,
  body: any
): Promise<NextResponse> {
  const existing = await fetchFileRow(schema, id);
  if (!existing) {
    return NextResponse.json({ success: false, error: 'Media file not found' }, { status: 404 });
  }
  const fields: Record<string, any> = {};
  const notes: string[] = [];

  if (body.filename !== undefined || body.name !== undefined) {
    const raw = String(body.filename ?? body.name ?? '').trim();
    if (!raw) return badRequest('Filename cannot be empty');
    const ext =
      raw.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ||
      String(existing.filename || '').match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ||
      'webp';
    const stem = slugify(raw.replace(/\.[a-z0-9]+$/i, ''));
    fields.filename = `${stem}.${ext}`.slice(0, 255);
    if (schema.fileCols.has('seo_filename')) fields.seo_filename = fields.filename;
  }
  if (body.alt_text !== undefined || body.alt !== undefined) {
    const alt = body.alt_text ?? body.alt;
    if (schema.altCol) fields[schema.altCol] = alt === null ? null : String(alt).slice(0, 500);
    else notes.push('alt_text not stored: media_files has no alt_text column yet (run scripts/add-media-system.sql).');
  }
  if (body.title !== undefined) {
    if (schema.fileCols.has('title')) {
      fields.title = body.title === null ? null : String(body.title).slice(0, 255);
    } else {
      notes.push('title not stored: media_files has no title column.');
    }
  }

  const explicitMove =
    body.folder_path !== undefined || body.folderPath !== undefined ||
    body.folder_id !== undefined || body.folderId !== undefined;
  if (body.folder_path !== undefined || body.folderPath !== undefined) {
    const path = String(body.folder_path ?? body.folderPath ?? '').replace(/^\/+|\/+$/g, '');
    fields.folder_id = path ? await ensureFolderChain(path) : null;
    if (schema.folderPathCol) fields[schema.folderPathCol] = path ? `/${path}` : null;
  } else if (body.folder_id !== undefined || body.folderId !== undefined) {
    const folderId = body.folder_id ?? body.folderId;
    if (folderId !== null) {
      const rows = await query<any[]>(`SELECT id FROM media_folders WHERE id = ?`, [Number(folderId)]);
      if (!rows?.length) return badRequest(`Folder ${folderId} not found`);
      fields.folder_id = Number(folderId);
    } else {
      fields.folder_id = null;
    }
    if (schema.folderPathCol) {
      const pathMap = folderPathMap(await allFolders(schema));
      fields[schema.folderPathCol] = fields.folder_id
        ? `/${pathMap.get(Number(fields.folder_id)) || ''}`.replace(/\/$/, '') || null
        : null;
    }
  }

  const hasAssoc = ['product_id', 'productId', 'category_id', 'categoryId', 'brand_id', 'brandId', 'section']
    .some((k) => body[k] !== undefined);
  let ctx: AssociationContext | null = null;
  if (hasAssoc) {
    const productId = body.product_id ?? body.productId;
    const categoryId = body.category_id ?? body.categoryId;
    const brandId = body.brand_id ?? body.brandId;
    ctx = await associationContext(schema, {
      productId: productId === undefined || productId === null ? null : Number(productId),
      categoryId: categoryId === undefined || categoryId === null ? null : Number(categoryId),
      brandId: brandId === undefined || brandId === null ? null : Number(brandId),
      categoryExplicit: categoryId !== undefined,
      brandExplicit: brandId !== undefined,
      section: body.section ?? null,
    });
    if (productId && !ctx.product) return badRequest(`Product ${productId} not found`);
    if (categoryId && !ctx.category) return badRequest(`Category ${categoryId} not found`);
    if (brandId && !ctx.brand) return badRequest(`Brand ${brandId} not found`);
    if (schema.productCol && productId !== undefined) fields[schema.productCol] = ctx.productId;
    if (schema.categoryCol && categoryId !== undefined) fields[schema.categoryCol] = ctx.categoryId;
    if (schema.brandCol && brandId !== undefined) fields[schema.brandCol] = ctx.brandId;
    if (schema.sectionCol && body.section !== undefined) fields[schema.sectionCol] = body.section || null;
    // Association = filing (no association columns in the schema): move
    // into the auto folder unless the caller pinned a folder explicitly.
    const associating = Boolean(ctx.productId || ctx.categoryId || ctx.brandId || ctx.section);
    if (associating && (!explicitMove || body.auto_folder === true || body.autoFolder === true)) {
      const path = await resolveFolderPath(ctx);
      fields.folder_id = await ensureFolderChain(path);
      if (schema.folderPathCol) fields[schema.folderPathCol] = `/${path}`;
      notes.push(`Filed under /${path} for the association.`);
    }
  }

  const { applied, skipped } = await updateFileFields(schema, id, fields);
  if (skipped.length) notes.push(`Fields not stored (missing columns): ${skipped.join(', ')}`);

  let gallery: any = null;
  if ((body.add_to_gallery === true || body.addToGallery === true) && ctx?.productId) {
    if (schema.tables.has('product_images')) {
      const url = `/api/media/${id}`;
      const existingLink = await query<any[]>(
        `SELECT id FROM product_images WHERE product_id = ? AND image_url = ? LIMIT 1`,
        [ctx.productId, url]
      );
      if (existingLink?.length) {
        gallery = { linked: true, already: true, product_image_id: Number(existingLink[0].id) };
      } else {
        const alt = schema.altCol ? fields[schema.altCol] ?? existing[schema.altCol] ?? null : null;
        const res: any = await queryOrThrow(
          `INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index)
           VALUES (?, ?, ?, 0, COALESCE((SELECT MAX(order_index) + 1 FROM product_images WHERE product_id = ?), 0))`,
          [ctx.productId, url, alt, ctx.productId]
        );
        gallery = { linked: true, product_image_id: Number(res.insertId) };
      }
    } else {
      notes.push('add_to_gallery skipped: product_images table not found.');
    }
  }

  return NextResponse.json({
    success: true,
    applied,
    ...(notes.length ? { notes } : {}),
    ...(gallery ? { gallery } : {}),
    file: await fetchFileDetails(schema, id),
  });
}

/** Duplicate a file into the same folder (new id/URL, variants rebuilt). */
export async function duplicateFile(
  schema: MediaSchema,
  id: number,
  uploadedBy?: number | null
): Promise<Record<string, any> | null> {
  const rows = await queryOrThrow<any[]>(
    `SELECT id, folder_id, filename, mime_type, width, height, data_base64${
      schema.altCol ? `, ${schema.altCol} AS alt_text` : ''
    }${schema.folderPathCol ? `, ${schema.folderPathCol} AS folder_path` : ''}
     FROM media_files WHERE id = ?`,
    [id]
  );
  const row = rows?.[0];
  if (!row) return null;
  const buffer = Buffer.from(row.data_base64, 'base64');
  const stem = String(row.filename || 'image').replace(/\.[a-z0-9]+$/i, '');
  const ext = String(row.filename || '').match(/\.([a-z0-9]+)$/i)?.[1] || 'webp';
  const stored = await media.storeMediaFile({
    folderId: row.folder_id ?? null,
    filename: `${stem}-copy.${ext}`,
    seoFilename: `${stem}-copy.${ext}`,
    mimeType: row.mime_type,
    buffer,
    width: row.width ?? null,
    height: row.height ?? null,
    altText: row.alt_text ?? null,
    folderPath: row.folder_path ?? null,
    originalFilename: row.filename,
    originalSize: buffer.length,
    uploadedBy: uploadedBy ?? null,
    optimizationStatus: 'processing',
    dedupe: false,
  });
  const newId = Number(stored.id);
  const processing = await processFile(schema, newId, { force: true });
  return {
    success: true,
    id: newId,
    url: `/api/media/${newId}`,
    duplicated_from: id,
    processing_status: processing.status,
    webp_url: `/api/media/${newId}?variant=full&format=webp`,
    original_url: `/api/media/${newId}?format=original`,
    file: await fetchFileDetails(schema, newId),
  };
}

/**
 * Replace a file's bytes in place (same id/URL): validate, swap payload +
 * hash/size/dimensions, drop stale variants, reprocess. Filename/alt/
 * folder are kept unless the caller overrides them afterwards.
 */
export async function replaceFileBytes(
  schema: MediaSchema,
  id: number,
  input: { buffer: Buffer; filename: string; mimeType: string }
): Promise<Record<string, any> | null> {
  const existing = await fetchFileRow(schema, id);
  if (!existing) return null;
  const validated = await validateUpload({ ...input, folderId: existing.folder_id ?? null });
  const hash = createHash('sha256').update(input.buffer).digest('hex');
  const fields: Record<string, any> = {
    data_base64: input.buffer.toString('base64'),
    mime_type: validated.mimeType,
    size_bytes: input.buffer.length,
    width: validated.width,
    height: validated.height,
  };
  if (schema.hashCol) fields[schema.hashCol] = hash;
  if (schema.originalSizeCol) fields[schema.originalSizeCol] = input.buffer.length;
  if (schema.fileCols.has('original_filename')) fields.original_filename = input.filename.slice(0, 255);
  if (schema.statusCol) fields[schema.statusCol] = 'processing';
  if (schema.fileCols.has('processing_error')) fields.processing_error = null;
  await updateFileFields(schema, id, fields);
  if (schema.tables.has('media_variants') && schema.variantMediaCol) {
    await queryOrThrow(
      `DELETE FROM media_variants WHERE ${schema.variantMediaCol} = ?`,
      [id]
    ).catch(() => undefined);
  }
  const processing = await processFile(schema, id, { force: true });
  return {
    success: processing.ok,
    id,
    url: `/api/media/${id}`,
    replaced: true,
    content_hash: hash,
    processing_status: processing.status,
    webp_url: `/api/media/${id}?variant=full&format=webp`,
    original_url: `/api/media/${id}?format=original`,
    ...(processing.error ? { processing_error: processing.error } : {}),
    file: await fetchFileDetails(schema, id),
  };
}

/** Single-file action shared by /[id]/restore|retry|optimize|duplicate
 * and the collection-level /restore|/optimize|/duplicate aliases. */
export async function handleFileAction(
  id: number,
  action: string,
  user?: any
): Promise<NextResponse> {
  await ensureSchema();
  const schema = await probeSchema();
  if (action === 'restore') {
    const result = await restoreFile(schema, id);
    if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 404 });
    return NextResponse.json({
      success: true,
      restored: true,
      already_live: Boolean(result.already),
      file: await fetchFileDetails(schema, id),
    });
  }
  if (action === 'retry' || action === 'optimize' || action === 'retry_optimization') {
    const existing = await fetchFileRow(schema, id);
    if (!existing) return NextResponse.json({ success: false, error: 'Media file not found' }, { status: 404 });
    const processing = await processFile(schema, id, { force: true });
    return NextResponse.json({
      success: processing.ok,
      processing_status: processing.status,
      ...(processing.error ? { error: processing.error } : {}),
      file: await fetchFileDetails(schema, id),
    });
  }
  if (action === 'duplicate') {
    const result = await duplicateFile(schema, id, user?.id ? Number(user.id) : null);
    if (!result) return NextResponse.json({ success: false, error: 'Media file not found' }, { status: 404 });
    return NextResponse.json(result);
  }
  return badRequest(`Unknown action "${action}"`);
}

// --- Remove unused images -----------------------------------------------------
//
// "Unused" for cleanup is stricter than the Unused section: instead of the
// fixed REF_CANDIDATES list above, EVERY text/json column of EVERY table
// (except the media tables themselves and pure log/history tables) is
// scanned for /api/media/<id>, plus numeric media_id / media_file_id /
// image_id columns. A hardcoded list silently misses columns added later
// (blog content, SEO landing content, pending change/approval payloads…),
// and a missed reference here would trash an image that is still live.
// The scan throws on any unreadable table — cleanup aborts and removes
// nothing rather than guessing that table held no references.

const REF_SCAN_EXCLUDED_TABLES = new Set(['media_files', 'media_variants']);
const REF_SCAN_LOG_TABLE = /(_logs?|_history|_daily|search_analytics)$/;

function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export async function exhaustiveReferencedMediaIds(): Promise<{
  ids: Set<number>;
  tablesScanned: number;
  columnsScanned: number;
}> {
  const cols = await queryOrThrow<any[]>(
    `SELECT table_name, column_name, data_type
       FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          data_type IN ('text', 'character varying', 'character', 'json', 'jsonb')
          OR (column_name IN ('media_id', 'media_file_id', 'image_id')
              AND data_type IN ('integer', 'bigint', 'smallint'))
        )
        AND column_name <> 'data_base64'
      ORDER BY table_name, column_name`
  );
  const byTable = new Map<string, Array<{ column: string; numeric: boolean }>>();
  for (const r of cols || []) {
    const table = String(r.table_name);
    if (REF_SCAN_EXCLUDED_TABLES.has(table) || REF_SCAN_LOG_TABLE.test(table)) continue;
    const numeric = ['integer', 'bigint', 'smallint'].includes(String(r.data_type));
    if (!byTable.has(table)) byTable.set(table, []);
    byTable.get(table)!.push({ column: String(r.column_name), numeric });
  }
  const ids = new Set<number>();
  let columnsScanned = 0;
  const tables = [...byTable.entries()];
  // Batches of 4 tables, same pool protection as referencedMediaCounts.
  for (let i = 0; i < tables.length; i += 4) {
    await Promise.all(tables.slice(i, i + 4).map(async ([table, columns]) => {
      const parts = columns.map(({ column, numeric }) =>
        numeric
          ? `SELECT ${quoteIdent(column)}::bigint AS media_id FROM ${quoteIdent(table)} WHERE ${quoteIdent(column)} IS NOT NULL`
          : `SELECT (regexp_matches(CAST(${quoteIdent(column)} AS TEXT), '/api/media/([0-9]+)', 'g'))[1]::bigint AS media_id
               FROM ${quoteIdent(table)}
              WHERE CAST(${quoteIdent(column)} AS TEXT) LIKE '%/api/media/%'`
      );
      let rows: any[];
      try {
        rows = await queryOrThrow<any[]>(parts.join('\nUNION ALL\n'));
      } catch (err: any) {
        throw new Error(
          `Unused-image check stopped: table "${table}" could not be read (${err?.message || err}), ` +
          'so its image references cannot be verified. Nothing was removed. ' +
          'Run scripts/fix-all-table-permissions.sql, restart, then try again.'
        );
      }
      columnsScanned += columns.length;
      for (const r of rows || []) {
        const id = Number(r.media_id);
        if (Number.isFinite(id) && id > 0) ids.add(id);
      }
    }));
  }
  return { ids, tablesScanned: tables.length, columnsScanned };
}

/**
 * Grace period for remove-unused: an image uploaded (or last touched —
 * restored, re-associated, re-optimised) within this window is never
 * removed, however unreferenced it looks. A just-uploaded image has no
 * references until the form it was picked into is saved, and bulk uploads
 * are often filed days before they are placed; without the grace window
 * one admin's cleanup trashed another's in-flight work. Truly orphaned
 * uploads simply become eligible a week later.
 */
export const UNUSED_MEDIA_GRACE_DAYS = 7;

export interface UnusedCleanupResult {
  unused: number;
  totalBytes: number;
  /** Unreferenced images kept solely by the grace period. */
  protectedRecent: number;
  protectedRecentBytes: number;
  graceDays: number;
  samples: Array<{ id: number; filename: string; sizeBytes: number; folderPath: string | null }>;
  tablesScanned: number;
  columnsScanned: number;
  referencedImages: number;
  trashAvailable: boolean;
  removed: number;
  removedBytes: number;
  mode: 'trash' | 'delete' | null;
}

/**
 * Preview (dryRun) or remove every live image with zero references.
 * The run re-scans fresh immediately before removing, so an image that
 * became referenced after the preview is kept, and images inside the
 * UNUSED_MEDIA_GRACE_DAYS window (just uploaded / recently touched) are
 * always kept — reported as protectedRecent. mode 'trash' is
 * recoverable from the Trash section; mode 'delete' purges the rows
 * (and variants) permanently — the route restricts it to Super Admin.
 */
export async function removeUnusedMedia(
  schema: MediaSchema,
  opts: { dryRun?: boolean; mode?: 'trash' | 'delete' } = {}
): Promise<UnusedCleanupResult> {
  const scan = await exhaustiveReferencedMediaIds();
  // Belt and braces: union the known-reference counts too.
  for (const id of (await referencedMediaCounts(schema)).keys()) scan.ids.add(id);
  const folderPathCol = schema.folderPathCol;
  // Grace window on the last touch (upload, or updated_at when the schema
  // tracks it — restore/re-associate/re-optimise all bump it). GREATEST
  // ignores NULLs in Postgres, so a legacy row with no timestamps at all
  // yields NULL here and stays eligible instead of being kept forever.
  const lastTouched = schema.updatedAtCol
    ? `GREATEST(mf.created_at, mf.${schema.updatedAtCol})`
    : 'mf.created_at';
  const rows = await queryOrThrow<any[]>(
    `SELECT mf.id, mf.filename, mf.size_bytes${folderPathCol ? `, mf.${folderPathCol} AS folder_path` : ', NULL AS folder_path'},
            (${lastTouched} >= NOW() - INTERVAL '${UNUSED_MEDIA_GRACE_DAYS} days') AS in_grace
       FROM media_files mf
      WHERE ${livePredicate(schema)} AND mf.id NOT IN (${idListSql(scan.ids)})
      ORDER BY mf.size_bytes DESC, mf.id DESC`
  );
  const unreferencedRows = rows || [];
  const unusedRows = unreferencedRows.filter((r) => r.in_grace !== true);
  const protectedRows = unreferencedRows.filter((r) => r.in_grace === true);
  const totalBytes = unusedRows.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0);
  const result: UnusedCleanupResult = {
    unused: unusedRows.length,
    totalBytes,
    protectedRecent: protectedRows.length,
    protectedRecentBytes: protectedRows.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0),
    graceDays: UNUSED_MEDIA_GRACE_DAYS,
    samples: unusedRows.slice(0, 8).map((r) => ({
      id: Number(r.id),
      filename: String(r.filename || ''),
      sizeBytes: Number(r.size_bytes || 0),
      folderPath: r.folder_path ?? null,
    })),
    tablesScanned: scan.tablesScanned,
    columnsScanned: scan.columnsScanned,
    referencedImages: scan.ids.size,
    trashAvailable: hasTrash(schema),
    removed: 0,
    removedBytes: 0,
    mode: null,
  };
  if (opts.dryRun || !unusedRows.length) return result;
  const mode = opts.mode === 'delete' ? 'delete' : 'trash';
  const ids = unusedRows.map((r) => Number(r.id));
  if (mode === 'trash') {
    if (!hasTrash(schema)) {
      throw new Error(
        'Trash is not available: media_files has no deleted_at/is_trashed column yet. ' +
        'Run scripts/add-media-system.sql first, or delete permanently instead.'
      );
    }
    const sets: string[] = [];
    if (schema.deletedAtCol) sets.push(`${schema.deletedAtCol} = NOW()`);
    if (schema.trashedFlagCol) sets.push(`${schema.trashedFlagCol} = 1`);
    if (schema.statusCol === 'status') sets.push(`status = 'trashed'`);
    if (schema.updatedAtCol) sets.push(`${schema.updatedAtCol} = NOW()`);
    for (let i = 0; i < ids.length; i += 500) {
      await queryOrThrow(
        `UPDATE media_files mf SET ${sets.join(', ')}
          WHERE mf.id IN (${idListSql(ids.slice(i, i + 500))}) AND ${livePredicate(schema)}`
      );
    }
  } else {
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = idListSql(ids.slice(i, i + 500));
      if (schema.tables.has('media_variants') && schema.variantMediaCol) {
        await queryOrThrow(
          `DELETE FROM media_variants WHERE ${schema.variantMediaCol} IN (${chunk})`
        ).catch(() => undefined); // FK cascade may handle it
      }
      await queryOrThrow(`DELETE FROM media_files WHERE id IN (${chunk})`);
    }
  }
  // Cached counts/stats/associations now describe the pre-cleanup library.
  refCountsCache = null;
  assocCache = null;
  statsCache = null;
  result.removed = ids.length;
  result.removedBytes = totalBytes;
  result.mode = mode;
  result.unused = 0;
  return result;
}
