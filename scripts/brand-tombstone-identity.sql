-- Bytex/Corenix: stable identity for brand tombstones in `categories`
-- Run: .\scripts\run-sql.ps1 scripts\brand-tombstone-identity.sql
-- Then restart the server and hard-refresh (Ctrl+Shift+R).
--
-- Why: legacy brand leaves (Phone > Samsung, Accessories > Mouse >
-- AJAZZ) live in `categories` as inactive redirect tombstones after
-- scripts/separate-brand-categories.sql. Until now the app recognised
-- them by matching category names against brand names, so:
--   * renaming a brand resurrected its tombstones as categories,
--   * deleting a brand did the same,
--   * renaming a brand onto a true category's name hid that category,
--   * a DB error in the separation load failed open and exposed all
--     ~829 tombstones as categories.
-- The app now fails closed on load errors; this script gives every
-- tombstone a stable, name-independent identity:
--   categories.is_brand_tombstone  SMALLINT 1 = brand tombstone row
--   categories.tombstone_brand_id  -> brands(id) ON DELETE SET NULL
-- Once any row is marked, the app trusts only these columns: rename
-- keeps the pointer (redirects use the brand's current slug), delete
-- nulls the pointer but the flag keeps the row hidden forever.
--
-- Backfill uses the fingerprint separate-brand-categories.sql left on
-- every tombstone it created: inactive, non-root, link_url pointing
-- at an ancestor category slug (/<true-category> or
-- /<true-category>?brand=<slug>) instead of its own slug. That
-- fingerprint does not depend on brand names, so tombstones whose
-- brand was already renamed/deleted are still marked (their
-- tombstone_brand_id may stay NULL and the old URL then redirects to
-- the true category without a brand filter — hidden either way).
-- tombstone_brand_id is resolved from the stored ?brand=<slug>, else
-- the leaf-name brand, else the dominant brand of products still in
-- the leaf.
--
-- Safe to re-run: columns/constraint/index are created only if
-- missing, already-marked rows keep their identity, and a second run
-- changes nothing. separate-brand-categories.sql also creates these
-- columns and marks rows it separates, and unions already-marked
-- tombstones into its detection, so re-running it after a brand
-- rename/delete cannot unmark anything.
-- Take a database export first (as with any catalogue-wide script).

BEGIN;
-- Same lock as separate-brand-categories.sql: never run both at once.
SELECT pg_advisory_xact_lock(hashtext('separate-brand-categories'));

-- ---------- stable identity columns ----------
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS is_brand_tombstone SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE categories
  ADD COLUMN IF NOT EXISTS tombstone_brand_id INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'categories_is_brand_tombstone_check'
      AND conrelid = 'categories'::regclass
  ) THEN
    ALTER TABLE categories
      ADD CONSTRAINT categories_is_brand_tombstone_check
      CHECK (is_brand_tombstone IN (0, 1));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'categories_tombstone_brand_fk'
      AND conrelid = 'categories'::regclass
  ) THEN
    -- ON DELETE SET NULL is the point: deleting a brand must never
    -- delete or resurrect its tombstones, only drop the pointer.
    ALTER TABLE categories
      ADD CONSTRAINT categories_tombstone_brand_fk
      FOREIGN KEY (tombstone_brand_id) REFERENCES brands(id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_categories_tombstone_brand
  ON categories (tombstone_brand_id)
  WHERE is_brand_tombstone = 1;

-- ---------- helpers (session-local) ----------
CREATE OR REPLACE FUNCTION pg_temp.brand_key(t TEXT) RETURNS TEXT AS $$
  SELECT regexp_replace(
           regexp_replace(lower(COALESCE(t, '')), '\(.*?\)', '', 'g'),
           '[^a-z0-9]', '', 'g');
$$ LANGUAGE sql IMMUTABLE;

-- ---------- detect existing tombstones by fingerprint ----------
CREATE TEMP TABLE tombstone_fingerprint ON COMMIT DROP AS
WITH RECURSIVE ancestors AS (
  SELECT c.id AS category_id, p.id AS ancestor_id, p.slug AS ancestor_slug
  FROM categories c
  JOIN categories p ON p.id = c.parent_id
  UNION
  SELECT a.category_id, p.id, p.slug
  FROM ancestors a
  JOIN categories cur ON cur.id = a.ancestor_id
  JOIN categories p ON p.id = cur.parent_id
)
SELECT DISTINCT c.id
FROM categories c
JOIN ancestors a ON a.category_id = c.id
WHERE c.parent_id IS NOT NULL
  AND COALESCE(c.is_active, 1) = 0
  AND c.link_url ~ '^/[^/?#]+(\?brand=[^&]+)?$'
  AND substring(c.link_url FROM '^/([^/?#]+)') = a.ancestor_slug
  AND substring(c.link_url FROM '^/([^/?#]+)') <> c.slug;

SELECT 'BEFORE' AS stage,
       (SELECT COUNT(*) FROM categories) AS categories_total,
       (SELECT COUNT(*) FROM categories WHERE is_brand_tombstone = 1)
         AS already_marked_tombstones,
       (SELECT COUNT(*) FROM tombstone_fingerprint) AS fingerprint_tombstones,
       (SELECT COUNT(*) FROM tombstone_fingerprint tf
         JOIN categories c ON c.id = tf.id
         WHERE c.is_brand_tombstone = 0) AS unmarked_fingerprint_tombstones,
       (SELECT COUNT(*) FROM categories
         WHERE is_brand_tombstone = 1 AND tombstone_brand_id IS NULL)
         AS marked_without_brand;

-- ---------- mark tombstones (identity never unmarks) ----------
UPDATE categories c
SET is_brand_tombstone = 1,
    is_active = 0,
    is_featured = 0,
    updated_at = NOW()
WHERE c.id IN (SELECT id FROM tombstone_fingerprint)
   OR c.is_brand_tombstone = 1;

-- ---------- resolve tombstone_brand_id where still unknown ----------
-- 1. Stored redirect brand slug (separate-brand-categories.sql stored
--    the dominant product brand there: Redmi leaf -> ?brand=xiaomi).
UPDATE categories c
SET tombstone_brand_id = b.id,
    updated_at = NOW()
FROM brands b
WHERE c.is_brand_tombstone = 1
  AND c.tombstone_brand_id IS NULL
  AND b.slug = substring(c.link_url FROM '[?&]brand=([^&]+)');

-- 2. Leaf-name brand (case/punctuation-insensitive).
UPDATE categories c
SET tombstone_brand_id = (
      SELECT b.id FROM brands b
      WHERE pg_temp.brand_key(b.name) = pg_temp.brand_key(c.name)
        AND pg_temp.brand_key(c.name) <> ''
      ORDER BY b.id
      LIMIT 1
    ),
    updated_at = NOW()
WHERE c.is_brand_tombstone = 1
  AND c.tombstone_brand_id IS NULL
  AND EXISTS (
    SELECT 1 FROM brands b
    WHERE pg_temp.brand_key(b.name) = pg_temp.brand_key(c.name)
      AND pg_temp.brand_key(c.name) <> ''
  );

-- 3. Dominant brand of products still sitting in the leaf.
UPDATE categories c
SET tombstone_brand_id = dom.brand_id,
    updated_at = NOW()
FROM (
  SELECT DISTINCT ON (p.category_id) p.category_id, p.brand_id
  FROM products p
  WHERE p.brand_id IS NOT NULL
  GROUP BY p.category_id, p.brand_id
  ORDER BY p.category_id, COUNT(*) DESC, p.brand_id
) dom
WHERE c.is_brand_tombstone = 1
  AND c.tombstone_brand_id IS NULL
  AND dom.category_id = c.id;

-- ---------- audit: after + verification ----------
SELECT 'AFTER' AS stage,
       (SELECT COUNT(*) FROM categories WHERE is_active = 1) AS active_categories,
       (SELECT COUNT(*) FROM categories WHERE is_brand_tombstone = 1)
         AS brand_tombstones,
       (SELECT COUNT(*) FROM categories
         WHERE is_brand_tombstone = 1 AND tombstone_brand_id IS NOT NULL)
         AS tombstones_with_brand,
       (SELECT COUNT(*) FROM categories
         WHERE is_brand_tombstone = 1 AND tombstone_brand_id IS NULL)
         AS tombstones_without_brand,
       (SELECT COUNT(*) FROM categories
         WHERE is_brand_tombstone = 1 AND COALESCE(is_active, 1) = 1)
         AS active_tombstones,
       (SELECT COUNT(*) FROM products p
         JOIN categories c ON c.id = p.category_id
         WHERE c.is_brand_tombstone = 1) AS products_in_tombstones;

DO $$
DECLARE
  v_unmarked INTEGER;
  v_active INTEGER;
BEGIN
  SELECT COUNT(*) INTO v_unmarked
  FROM tombstone_fingerprint tf
  JOIN categories c ON c.id = tf.id
  WHERE c.is_brand_tombstone = 0;
  SELECT COUNT(*) INTO v_active
  FROM categories
  WHERE is_brand_tombstone = 1 AND COALESCE(is_active, 1) = 1;
  IF v_unmarked <> 0 OR v_active <> 0 THEN
    RAISE EXCEPTION 'Brand tombstone identity failed: % fingerprint tombstones unmarked, % tombstones still active',
      v_unmarked, v_active;
  END IF;
END $$;

COMMIT;
