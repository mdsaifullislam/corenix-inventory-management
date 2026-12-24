import pool, { ensureSchema } from './db';

/**
 * Media-system schema: SEO/optimization/trash columns on media_files plus
 * the media_variants table (thumb/listing/detail x webp/avif, stored as
 * base64 like the originals).
 *
 * DDL is catalog-checked best-effort (ensureSchema in db.ts): an
 * already-migrated postgres-owned schema never attempts ALTER/CREATE
 * as the app user, so no 42501 spam. Reported via the boolean return
 * with one warning — the fix is
 * scripts/add-media-system.sql run as postgres
 * (.\scripts\run-sql.ps1 scripts\add-media-system.sql).
 * The result is cached for the process; after running the script,
 * restart so the ensure re-checks.
 * Callers that get `false` must fall back to the legacy column set so
 * uploads/listing keep working before the migration is run.
 */

export const MEDIA_FILE_NEW_COLUMNS = [
  'seo_filename',
  'alt_text',
  'optimization_status',
  'processing_error',
  'original_filename',
  'original_size',
  'content_hash',
  'folder_path',
  'storage_key',
  'uploaded_by',
  'deleted_at',
  'updated_at',
] as const;

/** Kept in sync with scripts/add-media-system.sql. */
export const MEDIA_SCHEMA_STATEMENTS: string[] = [
  `ALTER TABLE public.media_files
     ADD COLUMN IF NOT EXISTS seo_filename VARCHAR(255),
     ADD COLUMN IF NOT EXISTS alt_text VARCHAR(500),
     ADD COLUMN IF NOT EXISTS optimization_status VARCHAR(20) DEFAULT 'pending',
     ADD COLUMN IF NOT EXISTS processing_error TEXT,
     ADD COLUMN IF NOT EXISTS original_filename VARCHAR(255),
     ADD COLUMN IF NOT EXISTS original_size INTEGER,
     ADD COLUMN IF NOT EXISTS content_hash VARCHAR(64),
     ADD COLUMN IF NOT EXISTS folder_path TEXT,
     ADD COLUMN IF NOT EXISTS storage_key TEXT,
     ADD COLUMN IF NOT EXISTS uploaded_by INTEGER,
     ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP,
     ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP`,
  `CREATE TABLE IF NOT EXISTS public.media_variants (
     id SERIAL PRIMARY KEY,
     media_id INTEGER NOT NULL REFERENCES public.media_files(id) ON DELETE CASCADE,
     variant VARCHAR(20) NOT NULL,
     format VARCHAR(10) NOT NULL,
     width INTEGER,
     height INTEGER,
     size_bytes INTEGER DEFAULT 0 NOT NULL,
     data_base64 TEXT NOT NULL,
     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
     UNIQUE (media_id, variant, format)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_media_files_content_hash ON public.media_files (content_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_media_files_opt_status ON public.media_files (optimization_status)`,
  `CREATE INDEX IF NOT EXISTS idx_media_files_deleted_at ON public.media_files (deleted_at)`,
  `CREATE INDEX IF NOT EXISTS idx_media_files_folder_active ON public.media_files (folder_id, id DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_media_variants_media ON public.media_variants (media_id, variant, format)`,
  // List page: live files newest-first without scanning/sorting base64 rows.
  `CREATE INDEX IF NOT EXISTS idx_media_files_live_created ON public.media_files (created_at DESC, id DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_media_files_folder_live_created ON public.media_files (folder_id, created_at DESC, id DESC) WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS idx_media_folders_parent ON public.media_folders (parent_id, name)`,
];

let ensurePromise: Promise<boolean> | null = null;

export function ensureMediaSchema(): Promise<boolean> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await ensureSchema('media', MEDIA_SCHEMA_STATEMENTS, {
        scriptHint:
          'run .\scripts\run-sql.ps1 scripts\add-media-system.sql as postgres, then restart',
      });
      // Boolean = the columns/table callers actually need; a refused
      // index alone must not degrade uploads/listing to legacy mode.
      try {
        const existing = await pool.query(
          `SELECT column_name FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'media_files'`
        );
        const columns = new Set(existing.rows.map((r: any) => r.column_name));
        const variants = await pool.query(
          `SELECT to_regclass('public.media_variants') AS reg`
        );
        return (
          MEDIA_FILE_NEW_COLUMNS.every((c) => columns.has(c)) &&
          !!variants.rows[0]?.reg
        );
      } catch {
        return false;
      }
    })();
  }
  return ensurePromise;
}
