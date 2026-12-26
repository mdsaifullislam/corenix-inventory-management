-- Visitor analytics: storefront visitors / sessions / page views.
-- Run:  .\scripts\run-sql.ps1 scripts\add-visitor-analytics.sql
--
-- Why: Admin -> Visitors shows how many people visited the site
-- (today / last 7 / last 30 days), page views, sessions, a 30-day
-- graph and top pages. The app tries to create these tables itself
-- (ensureVisitorAnalyticsTables in src/lib/visitor-analytics.ts) but
-- CREATE TABLE needs ownership; run this as postgres if the app user
-- cannot, so the grants below are in place. Safe to re-run.
--
-- Visitor/session ids are random browser ids stored only as SHA-256
-- hashes — no IP address, user agent or query string is recorded.
-- Staff views and bots are excluded in the beacon API route.

BEGIN;

CREATE TABLE IF NOT EXISTS public.site_visitors_daily (
  visit_date DATE NOT NULL DEFAULT CURRENT_DATE,
  visitor_key TEXT NOT NULL,
  sessions INTEGER NOT NULL DEFAULT 0,
  pageviews INTEGER NOT NULL DEFAULT 0,
  first_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (visit_date, visitor_key)
);

CREATE TABLE IF NOT EXISTS public.site_sessions_daily (
  visit_date DATE NOT NULL DEFAULT CURRENT_DATE,
  session_key TEXT NOT NULL,
  visitor_key TEXT NOT NULL,
  pageviews INTEGER NOT NULL DEFAULT 0,
  first_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (visit_date, session_key)
);

CREATE TABLE IF NOT EXISTS public.site_page_views_daily (
  view_date DATE NOT NULL DEFAULT CURRENT_DATE,
  path TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (view_date, path)
);

CREATE INDEX IF NOT EXISTS idx_site_visitors_daily_date
  ON public.site_visitors_daily (visit_date DESC);
CREATE INDEX IF NOT EXISTS idx_site_sessions_daily_date
  ON public.site_sessions_daily (visit_date DESC);
CREATE INDEX IF NOT EXISTS idx_site_page_views_daily_date
  ON public.site_page_views_daily (view_date DESC, views DESC);

-- PUBLIC covers whatever user DATABASE_URL connects as (same pattern
-- as scripts/fix-all-table-permissions.sql).
GRANT USAGE ON SCHEMA public TO PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.site_visitors_daily TO PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.site_sessions_daily TO PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.site_page_views_daily TO PUBLIC;

COMMIT;

SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('site_visitors_daily', 'site_sessions_daily', 'site_page_views_daily')
ORDER BY table_name;
