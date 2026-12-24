-- Fill missing alt text in the Image Manager (media_files.alt_text).
-- Run:  .\scripts\run-sql.ps1 scripts\fill-missing-media-alt.sql
--
-- Fallback for the Image Manager "Write missing alt text" button
-- (POST /api/admin/media/fill-alt) — the button is preferred because it
-- humanizes filenames better (acronyms, generic camera names). This
-- script does the same job in pure SQL:
--   1. product-linked image -> brand (if not already in the name) +
--      product name + category (if not already in the name)
--   2. otherwise the cleaned filename (extension/separators/generic
--      words like IMG/photo/WhatsApp removed)
--   3. otherwise the folder path, else 'Image'
-- Existing alt text is never overwritten. Blank
-- product_images.alt_text rows are filled from their own product too.
-- Safe to re-run: a second run updates 0 rows.

BEGIN;

ALTER TABLE public.media_files
  ADD COLUMN IF NOT EXISTS alt_text VARCHAR(500),
  ADD COLUMN IF NOT EXISTS folder_path TEXT,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;

-- Preview: how many live images are missing alt text.
SELECT COUNT(*) AS missing_alt_before
  FROM public.media_files
 WHERE deleted_at IS NULL
   AND (alt_text IS NULL OR BTRIM(alt_text) = '');

WITH RECURSIVE folder_paths AS (
  SELECT id, slug AS path
    FROM public.media_folders
   WHERE parent_id IS NULL
  UNION ALL
  SELECT f.id, fp.path || '/' || f.slug
    FROM public.media_folders f
    JOIN folder_paths fp ON fp.id = f.parent_id
),
linked AS (
  -- First product (lowest id) referencing each media file.
  SELECT DISTINCT ON (media_id)
         media_id, product_name, brand_name, category_name
    FROM (
      SELECT (regexp_match(pi.image_url, '/api/media/([0-9]+)'))[1]::int AS media_id,
             p.id AS product_id,
             p.name AS product_name,
             b.name AS brand_name,
             c.name AS category_name
        FROM public.product_images pi
        JOIN public.products p ON p.id = pi.product_id
        LEFT JOIN public.brands b ON b.id = p.brand_id
        LEFT JOIN public.categories c ON c.id = p.category_id
       WHERE pi.image_url LIKE '%/api/media/%'
    ) refs
   WHERE media_id IS NOT NULL
   ORDER BY media_id, product_id
),
missing AS (
  SELECT mf.id,
         mf.filename,
         COALESCE(mf.folder_path, fp.path) AS folder_path
    FROM public.media_files mf
    LEFT JOIN folder_paths fp ON fp.id = mf.folder_id
   WHERE mf.deleted_at IS NULL
     AND (mf.alt_text IS NULL OR BTRIM(mf.alt_text) = '')
),
cleaned AS (
  SELECT m.id,
         l.product_name,
         l.brand_name,
         l.category_name,
         -- Filename: drop extension, separators -> spaces, drop generic
         -- words and pure numbers, collapse spaces.
         BTRIM(regexp_replace(
           regexp_replace(
             regexp_replace(
               regexp_replace(
                 regexp_replace(LOWER(m.filename), '\.(jpe?g|png|webp|avif|gif|svg|bmp|tiff?|heic|heif)$', ''),
                 '[-_+.]+', ' ', 'g'),
               '\m(img|image|images|photo|photos|picture|pictures|pic|file|upload|uploads|media|untitled|screenshot|screen|shot|dsc|pxl|whatsapp|download|copy|final|new)\M', ' ', 'g'),
             '\m[0-9]+\M', ' ', 'g'),
           '\s+', ' ', 'g')) AS filename_alt,
         -- Folder: drop generic root segments and numeric product ids.
         BTRIM(regexp_replace(
           regexp_replace(
             regexp_replace(LOWER(COALESCE(m.folder_path, '')),
               '(^|/)(products?|product-images|gallery|categor(y|ies)|brands?|general|misc|other|uploads?|uncategorized|media|images)(/|$)',
               '/', 'g'),
             '(^|/)[0-9]+(/|$)', '/', 'g'),
           '[-_/]+', ' ', 'g')) AS folder_alt
    FROM missing m
    LEFT JOIN linked l ON l.media_id = m.id
),
generated AS (
  SELECT id,
         LEFT(BTRIM(
           CASE
             WHEN product_name IS NOT NULL THEN
               CASE
                 WHEN brand_name IS NOT NULL
                      AND product_name NOT ILIKE brand_name || ' %'
                   THEN brand_name || ' '
                 ELSE ''
               END || product_name ||
               CASE
                 WHEN category_name IS NOT NULL
                      AND product_name NOT ILIKE '%' || category_name || '%'
                   THEN ' ' || category_name
                 ELSE ''
               END
             WHEN LENGTH(filename_alt) > 2 THEN INITCAP(filename_alt)
             WHEN LENGTH(folder_alt) > 2 THEN INITCAP(BTRIM(folder_alt))
             ELSE 'Image'
           END
         ), 500) AS alt_text
    FROM cleaned
)
UPDATE public.media_files mf
   SET alt_text = g.alt_text
  FROM generated g
 WHERE mf.id = g.id
   AND mf.deleted_at IS NULL
   AND (mf.alt_text IS NULL OR BTRIM(mf.alt_text) = '');

-- Product gallery rows carry their own alt_text: fill blanks from the
-- owning product name.
UPDATE public.product_images pi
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
  FROM public.products p
  LEFT JOIN public.brands b ON b.id = p.brand_id
  LEFT JOIN public.categories c ON c.id = p.category_id
 WHERE pi.product_id = p.id
   AND (pi.alt_text IS NULL OR BTRIM(pi.alt_text) = '');

COMMIT;

-- Verify: should be 0 after a successful run.
SELECT COUNT(*) AS missing_alt_after
  FROM public.media_files
 WHERE deleted_at IS NULL
   AND (alt_text IS NULL OR BTRIM(alt_text) = '');

SELECT id, filename, alt_text
  FROM public.media_files
 WHERE deleted_at IS NULL
 ORDER BY id DESC
 LIMIT 10;
