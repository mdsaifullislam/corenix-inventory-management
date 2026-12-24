-- Product view counting: daily rollup table.
-- Run:  .\scripts\run-sql.ps1 scripts\add-product-views.sql
--
-- Why: Admin shows how many times each product page was viewed
-- (total / today / last 7 / last 30 days). products.views_count
-- already exists and is incremented in the same transaction; this
-- table keeps the per-day breakdown. The app tries to create it
-- itself (ensureProductViewsTable in src/lib/product-views.ts) but
-- CREATE TABLE needs ownership; run this as postgres if the app
-- user cannot, so the grants below are in place. Safe to re-run.
--
-- Note: running this as postgres makes postgres the table owner.
-- That is fine — the app only needs the PUBLIC grants below, and
-- its schema ensure is best-effort (it checks the catalog before
-- any DDL, so it no longer throws "must be owner of table
-- product_views_daily" / 42501 on startup).

BEGIN;

CREATE TABLE IF NOT EXISTS public.product_views_daily (
  product_id INTEGER NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  view_date DATE NOT NULL DEFAULT CURRENT_DATE,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (product_id, view_date)
);

CREATE INDEX IF NOT EXISTS idx_product_views_daily_date
  ON public.product_views_daily (view_date DESC, views DESC);

-- PUBLIC covers whatever user DATABASE_URL connects as (same pattern
-- as scripts/fix-all-table-permissions.sql).
GRANT USAGE ON SCHEMA public TO PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_views_daily TO PUBLIC;

COMMIT;

SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name = 'product_views_daily';
