-- Bytex/Corenix: separate brands from categories (perfect-audit cleanup)
-- Run: .\scripts\run-sql.ps1 scripts\separate-brand-categories.sql
-- Then restart the server and hard-refresh (Ctrl+Shift+R).
--
-- What this does, in one transaction:
--   1. Detects legacy brand leaves inside `categories`
--      (Phone > Samsung, Accessories > Mouse > AJAZZ, Monitor > Xiaomi)
--      with the SAME detector the app uses
--      (src/lib/stock-report-grouping.ts findBrandCategoryIds):
--        a. non-root category whose name matches a brand name
--           (case/punctuation-insensitive, "(Intel)"/"(AMD)" stripped), or
--        b. sibling-heuristic brand rows missing from `brands`
--           (>=30% and >=2 siblings match (a), no generic category word,
--           no parent/root word in the name). Roots are never brands.
--   2. Creates any missing `brands` rows for heuristic brand leaves.
--   3. Moves every product in a brand leaf to its true parent category,
--      preserving products.brand_id (only fills it when NULL).
--      No product is deleted; count is verified before/after.
--   4. Repoints category references (category_attributes,
--      pc_builder_category_selections, seo_landing_pages, media_files,
--      quick_explore_cards/banners link_url) to the true category /
--      true-category?brand=<brand> URL.
--   5. Deactivates brand-leaf category rows (is_active=0, is_featured=0),
--      stores the redirect target in link_url, and marks each row with
--      the stable tombstone identity (is_brand_tombstone=1,
--      tombstone_brand_id -> brands ON DELETE SET NULL; see
--      scripts/brand-tombstone-identity.sql). Rows are kept as
--      tombstones so old URLs (/samsung-phone style slugs) permanently
--      redirect to /<true-category>?brand=<brand> in the app instead of
--      404ing. They no longer appear in menus, filters, admin category
--      pickers, reports, sitemap or product assignment. Identity is
--      never name-derived after this: renaming or deleting a brand
--      cannot resurrect its tombstones, and already-marked tombstones
--      are unioned into detection below so a re-run cannot unmark or
--      lose one whose brand was renamed/deleted since.
--
-- Safe to re-run: detection includes inactive tombstones, products and
-- references are already moved on the second run, and no rows change.
-- Take a database export first (as with any catalogue-wide script).

BEGIN;
SELECT pg_advisory_xact_lock(hashtext('separate-brand-categories'));

-- ---------- stable tombstone identity columns ----------
-- Same DDL as scripts/brand-tombstone-identity.sql (idempotent), so
-- this script alone is enough on a fresh database.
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

CREATE OR REPLACE FUNCTION pg_temp.category_words(t TEXT) RETURNS TEXT[] AS $$
  SELECT COALESCE(array_agg(
           CASE
             WHEN w LIKE '%ies' AND length(w) > 3 THEN left(w, length(w) - 3) || 'y'
             WHEN w LIKE '%s' AND length(w) > 3 THEN left(w, length(w) - 1)
             ELSE w
           END), ARRAY[]::TEXT[])
  FROM unnest(string_to_array(
         regexp_replace(lower(COALESCE(t, '')), '[^a-z ]', ' ', 'g'), ' ')) AS w
  WHERE w <> '';
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION pg_temp.slugify(t TEXT) RETURNS TEXT AS $$
  SELECT trim(both '-' FROM regexp_replace(
           lower(regexp_replace(COALESCE(t, ''), '\(.*?\)', '', 'g')),
           '[^a-z0-9]+', '-', 'g'));
$$ LANGUAGE sql IMMUTABLE;

-- ---------- detect brand leaves ----------
CREATE TEMP TABLE brand_keys ON COMMIT DROP AS
SELECT DISTINCT pg_temp.brand_key(name) AS k FROM brands
WHERE pg_temp.brand_key(name) <> '';

CREATE TEMP TABLE named_brand_categories ON COMMIT DROP AS
SELECT c.id
FROM categories c
JOIN brand_keys bk ON bk.k = pg_temp.brand_key(c.name)
WHERE c.parent_id IS NOT NULL;

CREATE TEMP TABLE brand_categories ON COMMIT DROP AS
WITH RECURSIVE roots AS (
  SELECT id, name AS root_name FROM categories WHERE parent_id IS NULL
  UNION ALL
  SELECT c.id, r.root_name FROM categories c JOIN roots r ON c.parent_id = r.id
),
sibling_stats AS (
  SELECT parent_id,
         COUNT(*) AS siblings,
         COUNT(*) FILTER (WHERE id IN (SELECT id FROM named_brand_categories)) AS named_siblings
  FROM categories
  WHERE parent_id IS NOT NULL
  GROUP BY parent_id
),
generic AS (
  SELECT ARRAY[
    'monitor','phone','tablet','accessory','cable','keyboard','mouse',
    'camera','pc','laptop','speaker','headphone','earphone','earbud',
    'neckband','microphone','webcam','watch','printer','scanner',
    'router','ups','battery','charger','stand','bag','case','cover',
    'adapter','converter','machine','system','software','console',
    'chair','desk','pad','arm','pen','holder','cooler','fan','light',
    'lamp','dryer','oven','cooker','blender','drone','gamepad',
    'controller','hub','dock','enclosure','casing','motherboard',
    'processor','ram','ssd','hdd','storage','memory','card','bank',
    'organizer','filter','flash','trigger','cabinet','softbox',
    'grinder','blower','drill','sander','saw','screwdriver','switcher',
    'interface','caddy','display','lens','studio','gaming','wireless',
    'wired','portable','curved','touch','feature','mobile','graphic'
  ] AS words
)
SELECT c.id, c.parent_id, c.name, c.slug
FROM categories c
LEFT JOIN categories p ON p.id = c.parent_id
LEFT JOIN sibling_stats ss ON ss.parent_id = c.parent_id
LEFT JOIN roots r ON r.id = c.id
CROSS JOIN generic g
WHERE c.parent_id IS NOT NULL
  AND (
    c.id IN (SELECT id FROM named_brand_categories)
    OR (
      ss.siblings >= 3
      AND ss.named_siblings >= 2
      AND ss.named_siblings::numeric / ss.siblings >= 0.3
      AND NOT (pg_temp.category_words(c.name) && g.words)
      AND NOT (lower(c.name) LIKE '%' || lower(COALESCE(p.name, '')) || '%'
               AND COALESCE(p.name, '') <> '')
      AND NOT EXISTS (
        SELECT 1
        FROM unnest(pg_temp.category_words(c.name)) AS w
        WHERE w = ANY (SELECT pw FROM unnest(pg_temp.category_words(p.name)) AS pw
                       WHERE length(pw) > 2)
      )
      AND NOT (lower(c.name) LIKE '%' || lower(COALESCE(r.root_name, '')) || '%'
               AND COALESCE(r.root_name, '') <> '')
    )
  );



-- Fixed point (same as app detector): heuristic leaves teach their brand
-- name, revealing the same brand elsewhere (Security > DVR > Jovision).
-- Expand until stable so a re-run changes nothing.
DO $$
DECLARE
  v_added INTEGER;
  v_generic TEXT[] := ARRAY[
    'monitor','phone','tablet','accessory','cable','keyboard','mouse',
    'camera','pc','laptop','speaker','headphone','earphone','earbud',
    'neckband','microphone','webcam','watch','printer','scanner',
    'router','ups','battery','charger','stand','bag','case','cover',
    'adapter','converter','machine','system','software','console',
    'chair','desk','pad','arm','pen','holder','cooler','fan','light',
    'lamp','dryer','oven','cooker','blender','drone','gamepad',
    'controller','hub','dock','enclosure','casing','motherboard',
    'processor','ram','ssd','hdd','storage','memory','card','bank',
    'organizer','filter','flash','trigger','cabinet','softbox',
    'grinder','blower','drill','sander','saw','screwdriver','switcher',
    'interface','caddy','display','lens','studio','gaming','wireless',
    'wired','portable','curved','touch','feature','mobile','graphic'
  ];
BEGIN
  LOOP
    WITH RECURSIVE known_keys AS (
      SELECT k FROM brand_keys
      UNION
      SELECT pg_temp.brand_key(name) FROM brand_categories
    ),
    named AS (
      SELECT c.id FROM categories c
      JOIN known_keys kk ON kk.k = pg_temp.brand_key(c.name)
      WHERE c.parent_id IS NOT NULL
    ),
    sibling_stats AS (
      SELECT parent_id, COUNT(*) AS siblings,
             COUNT(*) FILTER (WHERE id IN (SELECT id FROM named)) AS named_siblings
      FROM categories WHERE parent_id IS NOT NULL GROUP BY parent_id
    ),
    roots AS (
      SELECT id, name AS root_name FROM categories WHERE parent_id IS NULL
      UNION ALL
      SELECT c.id, r.root_name FROM categories c JOIN roots r ON c.parent_id = r.id
    )
    INSERT INTO brand_categories (id, parent_id, name, slug)
    SELECT c.id, c.parent_id, c.name, c.slug
    FROM categories c
    LEFT JOIN categories p ON p.id = c.parent_id
    LEFT JOIN sibling_stats ss ON ss.parent_id = c.parent_id
    LEFT JOIN roots r ON r.id = c.id
    WHERE c.parent_id IS NOT NULL
      AND c.id NOT IN (SELECT id FROM brand_categories)
      AND (
        c.id IN (SELECT id FROM named)
        OR (
          ss.siblings >= 3 AND ss.named_siblings >= 2
          AND ss.named_siblings::numeric / ss.siblings >= 0.3
          AND NOT (pg_temp.category_words(c.name) && v_generic)
          AND NOT (lower(c.name) LIKE '%' || lower(COALESCE(p.name, '')) || '%'
                   AND COALESCE(p.name, '') <> '')
          AND NOT EXISTS (
            SELECT 1 FROM unnest(pg_temp.category_words(c.name)) AS w
            WHERE w = ANY (SELECT pw FROM unnest(pg_temp.category_words(p.name)) AS pw
                           WHERE length(pw) > 2)
          )
          AND NOT (lower(c.name) LIKE '%' || lower(COALESCE(r.root_name, '')) || '%'
                   AND COALESCE(r.root_name, '') <> '')
        )
      );
    GET DIAGNOSTICS v_added = ROW_COUNT;
    EXIT WHEN v_added = 0;
  END LOOP;
END $$;

-- Already-marked tombstones are brand leaves by stable identity even
-- if their brand was renamed or deleted since they were marked (the
-- name detector above would miss them and a re-run would resurrect
-- them). Union them in AFTER the fixed-point expansion: their names
-- must not teach the detector new brand keys or inflate sibling
-- ratios, or a re-run after a rename could swallow true sibling
-- categories that the original run correctly left alone.
INSERT INTO brand_categories (id, parent_id, name, slug)
SELECT c.id, c.parent_id, c.name, c.slug
FROM categories c
WHERE c.is_brand_tombstone = 1
  AND c.parent_id IS NOT NULL
  AND c.id NOT IN (SELECT id FROM brand_categories);

-- Fingerprint tombstones from an earlier separation run whose brand
-- has since been renamed/deleted (so the name detector misses them):
-- inactive, non-root, link_url redirecting to an ancestor category
-- slug instead of its own. Union them too, or this script would mark
-- the detected leaves and the app's stable-identity mode would then
-- resurrect these unmarked rows in admin category lists. Same
-- fingerprint as scripts/brand-tombstone-identity.sql.
INSERT INTO brand_categories (id, parent_id, name, slug)
WITH RECURSIVE ancestors AS (
  SELECT c.id AS category_id, par.id AS ancestor_id, par.slug AS ancestor_slug
  FROM categories c
  JOIN categories par ON par.id = c.parent_id
  UNION
  SELECT a.category_id, par.id, par.slug
  FROM ancestors a
  JOIN categories cur ON cur.id = a.ancestor_id
  JOIN categories par ON par.id = cur.parent_id
)
SELECT DISTINCT c.id, c.parent_id, c.name, c.slug
FROM categories c
JOIN ancestors a ON a.category_id = c.id
WHERE c.parent_id IS NOT NULL
  AND COALESCE(c.is_active, 1) = 0
  AND c.link_url ~ '^/[^/?#]+(\?brand=[^&]+)?$'
  AND substring(c.link_url FROM '^/([^/?#]+)') = a.ancestor_slug
  AND substring(c.link_url FROM '^/([^/?#]+)') <> c.slug
  AND c.id NOT IN (SELECT id FROM brand_categories);

-- True parent: nearest ancestor that is not itself a brand leaf.
CREATE TEMP TABLE brand_category_map ON COMMIT DROP AS
WITH RECURSIVE walk AS (
  SELECT bc.id AS brand_category_id, bc.parent_id AS ancestor_id, 0 AS depth
  FROM brand_categories bc
  UNION ALL
  SELECT w.brand_category_id, c.parent_id, w.depth + 1
  FROM walk w
  JOIN categories c ON c.id = w.ancestor_id
  WHERE w.ancestor_id IN (SELECT id FROM brand_categories)
    AND c.parent_id IS NOT NULL
)
SELECT DISTINCT ON (w.brand_category_id)
       w.brand_category_id,
       w.ancestor_id AS true_category_id
FROM walk w
WHERE w.ancestor_id IS NOT NULL
  AND w.ancestor_id NOT IN (SELECT id FROM brand_categories)
ORDER BY w.brand_category_id, w.depth ASC;

-- ---------- audit: before ----------
SELECT 'BEFORE' AS stage,
       (SELECT COUNT(*) FROM categories) AS categories_total,
       (SELECT COUNT(*) FROM brands) AS brands_total,
       (SELECT COUNT(*) FROM brand_categories) AS brand_leaf_categories,
       (SELECT COUNT(*) FROM named_brand_categories) AS named_brand_leaves,
       (SELECT COUNT(*) FROM brand_categories) -
         (SELECT COUNT(*) FROM named_brand_categories) AS heuristic_brand_leaves,
       (SELECT COUNT(*) FROM products) AS products_total,
       (SELECT COUNT(*) FROM products p
         WHERE p.category_id IN (SELECT id FROM brand_categories)) AS products_in_brand_leaves,
       (SELECT COUNT(*) FROM products p
         WHERE p.category_id IN (SELECT id FROM brand_categories)
           AND p.brand_id IS NULL) AS products_missing_brand,
       (SELECT COUNT(*) FROM brand_categories bc
         WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = bc.id))
         AS empty_brand_leaves;

-- Phone example (the reported section): brands that were categories.
SELECT 'PHONE_BRAND_LEAVES_BEFORE' AS stage, bc.name, bc.slug,
       (SELECT COUNT(*) FROM products p WHERE p.category_id = bc.id) AS products
FROM brand_categories bc
JOIN categories parent ON parent.id = bc.parent_id
WHERE lower(parent.name) LIKE '%phone%'
ORDER BY bc.name;

-- ---------- create missing brands ----------
DO $$
DECLARE
  r RECORD;
  v_slug TEXT;
  v_try TEXT;
  v_n INTEGER;
BEGIN
  FOR r IN
    SELECT DISTINCT ON (pg_temp.brand_key(bc.name))
           trim(regexp_replace(bc.name, '\s*\(.*?\)\s*$', '')) AS brand_name
    FROM brand_categories bc
    WHERE NOT EXISTS (
      SELECT 1 FROM brands b
      WHERE pg_temp.brand_key(b.name) = pg_temp.brand_key(bc.name)
    )
    -- Do not invent a brand nobody uses: Phone > Redmi holds 9 phones
    -- whose brand_id is Xiaomi. Creating an empty Redmi brand would
    -- pollute the brand list and make the old URL redirect to an empty
    -- filter. Only create when some leaf with this name is empty or
    -- holds a product still missing its brand.
    AND (
      -- Empty ACTIVE leaf: create its brand for the filter/redirect.
      -- Empty inactive tombstone: already separated on a previous run;
      -- creating its brand now would break idempotency (Redmi leaf is
      -- empty after its Xiaomi phones move, and must stay brandless).
      (NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = bc.id)
       AND EXISTS (SELECT 1 FROM categories c
                   WHERE c.id = bc.id AND COALESCE(c.is_active, 1) = 1))
      OR EXISTS (SELECT 1 FROM products p
                 WHERE p.category_id = bc.id AND p.brand_id IS NULL)
    )
    ORDER BY pg_temp.brand_key(bc.name), bc.id
  LOOP
    v_slug := pg_temp.slugify(r.brand_name);
    IF v_slug = '' THEN v_slug := 'brand'; END IF;
    v_try := v_slug;
    v_n := 1;
    WHILE EXISTS (SELECT 1 FROM brands WHERE slug = v_try) LOOP
      v_n := v_n + 1;
      v_try := v_slug || '-' || v_n;
    END LOOP;
    INSERT INTO brands (name, slug, is_active, is_featured)
    VALUES (left(r.brand_name, 100), left(v_try, 120), 1, 0)
    ON CONFLICT (slug) DO NOTHING;
  END LOOP;
END $$;

-- Final map with brand + redirect target.
CREATE TEMP TABLE brand_category_final ON COMMIT DROP AS
SELECT bc.id AS brand_category_id,
       bc.name AS leaf_name,
       bc.slug AS leaf_slug,
       m.true_category_id,
       tc.slug AS true_category_slug,
       b.id AS brand_id,
       b.slug AS brand_slug,
       lb.id AS leaf_brand_id,
       CASE
         -- Known brand: always recompute so a renamed brand's current
         -- slug replaces the stale one stored in link_url.
         WHEN b.slug IS NOT NULL THEN '/' || tc.slug || '?brand=' || b.slug
         -- Preserve the stored redirect (Redmi leaf -> ?brand=xiaomi)
         -- only while its brand still exists; a deleted brand's slug
         -- must not linger as a dead filter.
         WHEN COALESCE(cat.is_active, 1) = 0 AND cat.link_url LIKE '/%'
              AND (
                substring(cat.link_url FROM '[?&]brand=([^&]+)') IS NULL
                OR EXISTS (
                  SELECT 1 FROM brands bx
                  WHERE bx.slug = substring(cat.link_url FROM '[?&]brand=([^&]+)')
                )
              )
           THEN cat.link_url
         ELSE '/' || tc.slug
       END AS redirect_url
FROM brand_categories bc
JOIN categories cat ON cat.id = bc.id
JOIN brand_category_map m ON m.brand_category_id = bc.id
JOIN categories tc ON tc.id = m.true_category_id
LEFT JOIN LATERAL (
  SELECT id, slug FROM brands
  WHERE pg_temp.brand_key(name) = pg_temp.brand_key(bc.name)
  ORDER BY id LIMIT 1
) lb ON TRUE
LEFT JOIN LATERAL (
  -- Brand the leaf's products actually carry wins (Redmi leaf -> Xiaomi);
  -- empty leaves fall back to the leaf-name brand.
  SELECT br.id, br.slug
  FROM products p JOIN brands br ON br.id = p.brand_id
  WHERE p.category_id = bc.id
  GROUP BY br.id, br.slug
  ORDER BY COUNT(*) DESC, br.id
  LIMIT 1
) dom ON TRUE
LEFT JOIN LATERAL (
  -- Stable identity pointer: survives brand rename (current slug) and
  -- is the only source left once products have moved out of the leaf.
  SELECT br.id, br.slug FROM brands br WHERE br.id = cat.tombstone_brand_id
) tb ON TRUE
LEFT JOIN LATERAL (
  -- Stored redirect brand slug (Redmi leaf -> ?brand=xiaomi): the
  -- dominant product brand captured by an earlier separation run.
  SELECT br.id, br.slug FROM brands br
  WHERE br.slug = substring(cat.link_url FROM '[?&]brand=([^&]+)')
) lk ON TRUE
LEFT JOIN LATERAL (
  SELECT COALESCE(dom.id, tb.id, lk.id, lb.id) AS id,
         COALESCE(dom.slug, tb.slug, lk.slug, lb.slug) AS slug
) b ON TRUE;

-- Brand mismatch report (existing brand_id is preserved, never overwritten).
SELECT 'BRAND_MISMATCH_PRESERVED' AS stage, COUNT(*) AS products
FROM products p
JOIN brand_category_final f ON f.brand_category_id = p.category_id
WHERE p.brand_id IS NOT NULL AND f.leaf_brand_id IS NOT NULL AND p.brand_id <> f.leaf_brand_id;

-- ---------- move products (no loss) ----------
UPDATE products p
SET category_id = f.true_category_id,
    brand_id = COALESCE(p.brand_id, f.brand_id),
    updated_at = NOW()
FROM brand_category_final f
WHERE p.category_id = f.brand_category_id;

-- ---------- repoint references ----------
-- category_attributes: move to true category, drop duplicates.
UPDATE category_attributes ca
SET category_id = f.true_category_id
FROM brand_category_final f
WHERE ca.category_id = f.brand_category_id
  AND NOT EXISTS (
    SELECT 1 FROM category_attributes x
    WHERE x.category_id = f.true_category_id AND x.attribute_id = ca.attribute_id
  );
DELETE FROM category_attributes
WHERE category_id IN (SELECT brand_category_id FROM brand_category_final);

DO $$
BEGIN
  IF to_regclass('public.pc_builder_category_selections') IS NOT NULL THEN
    UPDATE pc_builder_category_selections s
    SET category_id = f.true_category_id, subcategory_id = NULL
    FROM brand_category_final f
    WHERE s.subcategory_id = f.brand_category_id;
    UPDATE pc_builder_category_selections s
    SET category_id = f.true_category_id, subcategory_id = NULL
    FROM brand_category_final f
    WHERE s.category_id = f.brand_category_id;
    DELETE FROM pc_builder_category_selections a
    USING pc_builder_category_selections b
    WHERE a.id > b.id
      AND a.category_id = b.category_id
      AND a.subcategory_id IS NOT DISTINCT FROM b.subcategory_id;
  END IF;

  IF to_regclass('public.seo_landing_pages') IS NOT NULL THEN
    UPDATE seo_landing_pages s
    SET category_id = f.true_category_id
    FROM brand_category_final f
    WHERE s.category_id = f.brand_category_id;
  END IF;

  IF to_regclass('public.media_files') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'media_files'
                 AND column_name = 'category_id') THEN
      UPDATE media_files mf
      SET category_id = f.true_category_id
      FROM brand_category_final f
      WHERE mf.category_id = f.brand_category_id;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'media_files'
                 AND column_name = 'brand_id')
       AND EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'media_files'
                     AND column_name = 'category_id') THEN
      -- (brand fill already covered by product association; nothing else)
      NULL;
    END IF;
  END IF;

  IF to_regclass('public.quick_explore_cards') IS NOT NULL THEN
    UPDATE quick_explore_cards q
    SET link_url = f.redirect_url
    FROM brand_category_final f
    WHERE q.link_url IN ('/' || f.leaf_slug, f.leaf_slug);
  END IF;

  IF to_regclass('public.banners') IS NOT NULL THEN
    UPDATE banners b
    SET link_url = f.redirect_url
    FROM brand_category_final f
    WHERE b.link_url IN ('/' || f.leaf_slug, f.leaf_slug);
  END IF;
END $$;

-- ---------- deactivate brand leaves (tombstones for redirects) ----------
UPDATE categories c
SET is_active = 0,
    is_featured = 0,
    is_brand_tombstone = 1,
    tombstone_brand_id = COALESCE(f.brand_id, c.tombstone_brand_id),
    link_url = f.redirect_url,
    updated_at = NOW()
FROM brand_category_final f
WHERE c.id = f.brand_category_id;

-- ---------- audit: after + verification ----------
SELECT 'AFTER' AS stage,
       (SELECT COUNT(*) FROM categories WHERE is_active = 1) AS active_categories,
       (SELECT COUNT(*) FROM brands) AS brands_total,
       (SELECT COUNT(*) FROM brand_categories) AS brand_leaf_tombstones,
       (SELECT COUNT(*) FROM products) AS products_total,
       (SELECT COUNT(*) FROM products p
         WHERE p.category_id IN (SELECT id FROM brand_categories))
         AS products_in_brand_leaves,
       (SELECT COUNT(*) FROM categories c
         WHERE c.id IN (SELECT id FROM brand_categories) AND c.is_active = 1)
         AS active_brand_leaves,
       (SELECT COUNT(*) FROM categories WHERE is_brand_tombstone = 1)
         AS marked_brand_tombstones;

DO $$
DECLARE
  v_products_in_leaves INTEGER;
  v_active_leaves INTEGER;
BEGIN
  SELECT COUNT(*) INTO v_products_in_leaves
  FROM products WHERE category_id IN (SELECT id FROM brand_categories);
  SELECT COUNT(*) INTO v_active_leaves
  FROM categories WHERE id IN (SELECT id FROM brand_categories) AND is_active = 1;
  IF v_products_in_leaves <> 0 OR v_active_leaves <> 0 THEN
    RAISE EXCEPTION 'Brand/category separation failed: % products still in brand leaves, % brand leaves still active',
      v_products_in_leaves, v_active_leaves;
  END IF;
END $$;

COMMIT;
