-- Bytex/Corenix: reallocate existing product images to their folders
-- Run: .\scripts\run-sql.ps1 scripts\reallocate-product-images.sql
-- Then restart the server and hard-refresh (Ctrl+Shift+R).
--
-- Why: product photos belong at
--   Products/<category chain>/<brand>/<product id>
-- but older uploads can still sit in General, a bare category folder
-- (Accessories/Bluetooth Adapter), or another product's folder. The
-- Image Manager category view now includes that nested subtree, and
-- this script repairs the stored folder_id/folder_path at the source.
--
-- What it does, in one transaction:
--   1. Finds every live /api/media/<id> referenced by product_images,
--      variation images, product descriptions and product SEO.
--   2. Creates/reuses Products/<category chain>/<brand>/<product id>
--      for each owning product (brand-tombstone categories excluded).
--   3. Moves each referenced media row there and refreshes
--      folder_path plus product/category/brand/section when those
--      optional columns exist.
--   4. Reports referenced, moved and external/local URL counts.
--
-- A media row shared by several products can live in only one
-- folder; a primary-image owner wins, then the lowest product id.
-- External https:// and legacy /uploads/... references have no
-- media_files row for SQL to move: saving that product in Admin now
-- imports the bytes and rewrites the reference to /api/media/<id>.
-- This script only reports how many such references remain.
--
-- Safe to re-run: folders are reused and already-filed rows stay put.
-- Take a database export first.

BEGIN;
SELECT pg_advisory_xact_lock(hashtext('reallocate-product-images'));

-- Stable tombstone flag used to keep brand leaves out of the chain.
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS is_brand_tombstone SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE media_files
  ADD COLUMN IF NOT EXISTS folder_path TEXT,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP;

CREATE TEMP TABLE product_media_refs ON COMMIT DROP AS
WITH refs AS (
  SELECT pi.product_id, m.media_id, 0 AS priority
    FROM product_images pi
    CROSS JOIN LATERAL (
      SELECT (regexp_matches(pi.image_url, '/api/media/([0-9]+)', 'g'))[1]::int AS media_id
    ) m
  UNION ALL
  SELECT o.product_id, m.media_id, 1
    FROM product_option_values v
    JOIN product_options o ON o.id = v.option_id
    CROSS JOIN LATERAL (
      SELECT (regexp_matches(COALESCE(v.image_url, ''), '/api/media/([0-9]+)', 'g'))[1]::int AS media_id
    ) m
  UNION ALL
  SELECT d.product_id, m.media_id, 2
    FROM product_descriptions d
    CROSS JOIN LATERAL (
      SELECT (regexp_matches(
        COALESCE(d.overview, '') || ' ' || COALESCE(d.rich_content, ''),
        '/api/media/([0-9]+)', 'g'
      ))[1]::int AS media_id
    ) m
  UNION ALL
  SELECT s.product_id, m.media_id, 3
    FROM product_seo s
    CROSS JOIN LATERAL (
      SELECT (regexp_matches(COALESCE(s.og_image, ''), '/api/media/([0-9]+)', 'g'))[1]::int AS media_id
    ) m
),
ranked AS (
  SELECT product_id, media_id,
         ROW_NUMBER() OVER (
           PARTITION BY media_id ORDER BY priority ASC, product_id ASC
         ) AS rn
    FROM refs
   WHERE media_id IS NOT NULL
)
SELECT r.product_id, r.media_id
  FROM ranked r
  JOIN media_files mf ON mf.id = r.media_id
 WHERE r.rn = 1
   AND mf.deleted_at IS NULL;

CREATE TEMP TABLE product_media_targets (
  product_id INTEGER PRIMARY KEY,
  category_id INTEGER,
  brand_id INTEGER,
  folder_id INTEGER,
  folder_path TEXT,
  segments TEXT[]
) ON COMMIT DROP;

INSERT INTO product_media_targets (product_id, category_id, brand_id, segments)
SELECT p.id,
       p.category_id,
       p.brand_id,
       ARRAY['Products']
         || COALESCE(chain.names, ARRAY[]::TEXT[])
         || CASE WHEN b.name IS NULL OR btrim(b.name) = ''
                 THEN ARRAY[]::TEXT[] ELSE ARRAY[b.name] END
         || ARRAY[p.id::TEXT]
  FROM products p
  LEFT JOIN brands b ON b.id = p.brand_id
  LEFT JOIN LATERAL (
    WITH RECURSIVE category_chain AS (
      SELECT c.id, c.name, c.parent_id, c.is_brand_tombstone, 0 AS depth
        FROM categories c
       WHERE c.id = p.category_id
      UNION ALL
      SELECT c.id, c.name, c.parent_id, c.is_brand_tombstone, cc.depth + 1
        FROM categories c
        JOIN category_chain cc ON c.id = cc.parent_id
    )
    SELECT ARRAY_AGG(name ORDER BY depth DESC) AS names
      FROM category_chain
     WHERE COALESCE(is_brand_tombstone, 0) = 0
  ) chain ON TRUE
 WHERE EXISTS (
   SELECT 1 FROM product_media_refs r WHERE r.product_id = p.id
 );

CREATE OR REPLACE FUNCTION pg_temp.media_slugify(value TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT COALESCE(
    NULLIF(
      trim(BOTH '-' FROM regexp_replace(lower(COALESCE(value, '')), '[^a-z0-9]+', '-', 'g')),
      ''
    ),
    'folder'
  )
$$;

CREATE OR REPLACE FUNCTION pg_temp.ensure_media_folder_path(segments TEXT[])
RETURNS TABLE(folder_id INTEGER, folder_path TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
  segment TEXT;
  base_slug TEXT;
  candidate_slug TEXT;
  parent INTEGER := NULL;
  found_id INTEGER;
  found_slug TEXT;
  suffix INTEGER;
  path_parts TEXT[] := ARRAY[]::TEXT[];
BEGIN
  FOREACH segment IN ARRAY segments LOOP
    segment := left(btrim(segment), 150);
    IF segment = '' THEN
      CONTINUE;
    END IF;
    base_slug := pg_temp.media_slugify(segment);
    SELECT f.id, f.slug INTO found_id, found_slug
      FROM media_folders f
     WHERE f.parent_id IS NOT DISTINCT FROM parent
       AND (f.slug = base_slug OR lower(f.name) = lower(segment))
     ORDER BY f.id ASC
     LIMIT 1;
    IF found_id IS NULL THEN
      candidate_slug := base_slug;
      suffix := 2;
      WHILE EXISTS (SELECT 1 FROM media_folders f WHERE f.slug = candidate_slug) LOOP
        candidate_slug := base_slug || '-' || suffix;
        suffix := suffix + 1;
      END LOOP;
      INSERT INTO media_folders (name, slug, parent_id, is_system)
      VALUES (segment, candidate_slug, parent, 0)
      RETURNING id, slug INTO found_id, found_slug;
    END IF;
    parent := found_id;
    path_parts := path_parts || found_slug;
    found_id := NULL;
    found_slug := NULL;
  END LOOP;
  RETURN QUERY SELECT parent, '/' || array_to_string(path_parts, '/');
END;
$$;

DO $$
DECLARE
  target RECORD;
  ensured RECORD;
BEGIN
  FOR target IN SELECT * FROM product_media_targets ORDER BY product_id LOOP
    SELECT * INTO ensured
      FROM pg_temp.ensure_media_folder_path(target.segments);
    UPDATE product_media_targets
       SET folder_id = ensured.folder_id,
           folder_path = ensured.folder_path
     WHERE product_id = target.product_id;
  END LOOP;
END;
$$;

CREATE TEMP TABLE product_media_before ON COMMIT DROP AS
SELECT COUNT(*) AS referenced,
       COUNT(*) FILTER (
         WHERE mf.folder_id IS DISTINCT FROM t.folder_id
       ) AS to_move
  FROM product_media_refs r
  JOIN product_media_targets t ON t.product_id = r.product_id
  JOIN media_files mf ON mf.id = r.media_id;

UPDATE media_files mf
   SET folder_id = t.folder_id
  FROM product_media_refs r
  JOIN product_media_targets t ON t.product_id = r.product_id
 WHERE mf.id = r.media_id
   AND mf.folder_id IS DISTINCT FROM t.folder_id;

-- Optional metadata columns: update only the ones this DB has.
DO $$
DECLARE
  assignments TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'media_files'
                AND column_name = 'folder_path') THEN
    assignments := assignments || ARRAY['folder_path = t.folder_path'];
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'media_files'
                AND column_name = 'product_id') THEN
    assignments := assignments || ARRAY['product_id = t.product_id'];
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'media_files'
                AND column_name = 'category_id') THEN
    assignments := assignments || ARRAY['category_id = t.category_id'];
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'media_files'
                AND column_name = 'brand_id') THEN
    assignments := assignments || ARRAY['brand_id = t.brand_id'];
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'media_files'
                AND column_name = 'section') THEN
    assignments := assignments || ARRAY['section = ''product'''];
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'media_files'
                AND column_name = 'updated_at') THEN
    assignments := assignments || ARRAY['updated_at = CURRENT_TIMESTAMP'];
  END IF;
  IF array_length(assignments, 1) IS NOT NULL THEN
    EXECUTE format(
      'UPDATE media_files mf SET %s
         FROM product_media_refs r
         JOIN product_media_targets t ON t.product_id = r.product_id
        WHERE mf.id = r.media_id',
      array_to_string(assignments, ', ')
    );
  END IF;
END;
$$;

DO $$
DECLARE
  referenced_count INTEGER;
  moved_count INTEGER;
  misplaced_count INTEGER;
  external_count INTEGER;
BEGIN
  SELECT referenced, to_move INTO referenced_count, moved_count
    FROM product_media_before;
  SELECT COUNT(*) INTO misplaced_count
    FROM product_media_refs r
    JOIN product_media_targets t ON t.product_id = r.product_id
    JOIN media_files mf ON mf.id = r.media_id
   WHERE mf.folder_id IS DISTINCT FROM t.folder_id;
  IF misplaced_count > 0 THEN
    RAISE EXCEPTION 'reallocate-product-images: % referenced image(s) still misplaced', misplaced_count;
  END IF;
  SELECT COUNT(*) INTO external_count
    FROM product_images
   WHERE btrim(image_url) <> ''
     AND image_url NOT LIKE '%/api/media/%';
  RAISE NOTICE 'reallocate-product-images: % referenced media row(s), % moved, % external/local product image reference(s) left for Admin save import',
    referenced_count, moved_count, external_count;
END;
$$;

COMMIT;
