-- Media system: SEO filenames/alt text, optimization status + variants,
-- duplicate detection, virtual folder paths and trash on media_files.
-- Run:  .\scripts\run-sql.ps1 scripts\add-media-system.sql
--
-- Why: the Image Manager gains thumb/listing/detail WebP+AVIF variants
-- (media_variants), SEO metadata, content-hash dedupe and soft-delete.
-- The app tries this itself (ensureMediaSchema in src/lib/media-db.ts)
-- but ALTER TABLE needs table ownership; run this as postgres if the
-- app user cannot. Safe to re-run (idempotent). Existing rows keep
-- working: /api/media/<id> URLs are unchanged, new columns are nullable,
-- optimization_status defaults to 'pending' so old files get variants
-- on the next processPendingMedia sweep.

BEGIN;

ALTER TABLE public.media_files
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
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP;

CREATE TABLE IF NOT EXISTS public.media_variants (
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
);

CREATE INDEX IF NOT EXISTS idx_media_files_content_hash
  ON public.media_files (content_hash);
CREATE INDEX IF NOT EXISTS idx_media_files_opt_status
  ON public.media_files (optimization_status);
CREATE INDEX IF NOT EXISTS idx_media_files_deleted_at
  ON public.media_files (deleted_at);
CREATE INDEX IF NOT EXISTS idx_media_files_folder_active
  ON public.media_files (folder_id, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_media_variants_media
  ON public.media_variants (media_id, variant, format);
-- Image Manager list: live files newest-first / per folder (metadata only,
-- the list API never selects data_base64).
CREATE INDEX IF NOT EXISTS idx_media_files_live_created
  ON public.media_files (created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_media_files_folder_live_created
  ON public.media_files (folder_id, created_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_media_folders_parent
  ON public.media_folders (parent_id, name);

-- Backfill what can be derived for pre-existing rows (only where NULL,
-- so re-running never overwrites real values). content_hash is left to
-- processMediaFile, which hashes the decoded bytes in the app.
UPDATE public.media_files
   SET original_filename = filename
 WHERE original_filename IS NULL;
UPDATE public.media_files
   SET original_size = size_bytes
 WHERE original_size IS NULL;
UPDATE public.media_files
   SET optimization_status = 'pending'
 WHERE optimization_status IS NULL;

-- folder_path from the folder tree (slug chain, root-first).
WITH RECURSIVE folder_paths AS (
  SELECT id, '/' || slug AS path
    FROM public.media_folders
   WHERE parent_id IS NULL
  UNION ALL
  SELECT f.id, fp.path || '/' || f.slug
    FROM public.media_folders f
    JOIN folder_paths fp ON fp.id = f.parent_id
)
UPDATE public.media_files mf
   SET folder_path = fp.path
  FROM folder_paths fp
 WHERE fp.id = mf.folder_id
   AND mf.folder_path IS NULL;

-- Make sure the app user can read/write the media tables + sequences
-- (same pattern as add-rma-requested-status.sql).
DO $$
DECLARE
  t TEXT;
  seq TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['media_files', 'media_folders', 'media_variants']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO PUBLIC', t
      );
      seq := pg_get_serial_sequence('public.' || t, 'id');
      IF seq IS NOT NULL THEN
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO PUBLIC', seq);
      END IF;
      RAISE NOTICE 'Granted app access on %', t;
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Verify: new columns present.
SELECT column_name, data_type, character_maximum_length, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'media_files'
 ORDER BY ordinal_position;

-- Verify: variants table + indexes.
SELECT to_regclass('public.media_variants') AS media_variants_table;
SELECT indexname FROM pg_indexes
 WHERE schemaname = 'public'
   AND tablename IN ('media_files', 'media_variants')
 ORDER BY indexname;

-- Verify: file counts by optimization status / trash state.
SELECT COALESCE(optimization_status, 'pending') AS optimization_status,
       (deleted_at IS NOT NULL) AS trashed,
       COUNT(*) AS files
  FROM public.media_files
 GROUP BY 1, 2
 ORDER BY 1, 2;
