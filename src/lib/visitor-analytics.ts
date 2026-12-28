import { createHash } from 'node:crypto';
import pool, { queryOrThrow } from './db';
import {
  isValidAnalyticsId,
  normalizePagePath,
  visitorPeriodDays,
  type VisitorPeriod,
} from './visitor-analytics-shared';

/**
 * Site visitor analytics: how many people visited the storefront.
 *
 * Three small rollup tables (dates Asia/Dhaka, pool timezone pinned):
 * - site_visitors_daily   one row per visitor per day (unique visitors)
 * - site_sessions_daily   one row per browsing session per day
 * - site_page_views_daily one row per page path per day (top pages)
 *
 * Visitor/session ids are random browser ids; only their SHA-256 hash
 * is stored. Staff views are excluded at the API route and bots are
 * rejected there too, so numbers are customer traffic only.
 */

let ensurePromise: Promise<void> | null = null;
let ensureWarned = false;

const VISITOR_SCRIPT_HINT =
  'run .\\scripts\\run-sql.ps1 scripts\\add-visitor-analytics.sql as postgres, then restart';

const TABLES: Array<{ name: string; ddl: string }> = [
  {
    name: 'site_visitors_daily',
    ddl: `CREATE TABLE site_visitors_daily (
      visit_date DATE NOT NULL DEFAULT CURRENT_DATE,
      visitor_key TEXT NOT NULL,
      sessions INTEGER NOT NULL DEFAULT 0,
      pageviews INTEGER NOT NULL DEFAULT 0,
      first_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (visit_date, visitor_key)
    )`,
  },
  {
    name: 'site_sessions_daily',
    ddl: `CREATE TABLE site_sessions_daily (
      visit_date DATE NOT NULL DEFAULT CURRENT_DATE,
      session_key TEXT NOT NULL,
      visitor_key TEXT NOT NULL,
      pageviews INTEGER NOT NULL DEFAULT 0,
      first_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (visit_date, session_key)
    )`,
  },
  {
    name: 'site_page_views_daily',
    ddl: `CREATE TABLE site_page_views_daily (
      view_date DATE NOT NULL DEFAULT CURRENT_DATE,
      path TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (view_date, path)
    )`,
  },
];

const INDEXES: Array<{ name: string; ddl: string }> = [
  {
    name: 'idx_site_visitors_daily_date',
    ddl: 'CREATE INDEX idx_site_visitors_daily_date ON site_visitors_daily (visit_date DESC)',
  },
  {
    name: 'idx_site_sessions_daily_date',
    ddl: 'CREATE INDEX idx_site_sessions_daily_date ON site_sessions_daily (visit_date DESC)',
  },
  {
    name: 'idx_site_page_views_daily_date',
    ddl: 'CREATE INDEX idx_site_page_views_daily_date ON site_page_views_daily (view_date DESC, views DESC)',
  },
];

/**
 * Best-effort schema ensure — never throws. Catalog check first, DDL
 * only for what is missing (same ownership trap as product views:
 * CREATE ... IF NOT EXISTS still checks ownership for the app user
 * and throws 42501 when postgres owns the table).
 */
export function ensureVisitorAnalyticsTables(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      try {
        const { rows } = await pool.query(
          `SELECT ${[...TABLES, ...INDEXES]
            .map((t) => `to_regclass('public.${t.name}') AS ${t.name}`)
            .join(', ')}`
        );
        const existing = rows[0] || {};
        for (const table of TABLES) {
          if (!existing[table.name]) await pool.query(table.ddl);
        }
        for (const index of INDEXES) {
          if (!existing[index.name]) await pool.query(index.ddl);
        }
      } catch (err: any) {
        if (!ensureWarned) {
          ensureWarned = true;
          console.warn(
            `[visitor-analytics] schema ensure skipped (${err?.message || err}) — ` +
              `counting continues if grants allow; to fix, ${VISITOR_SCRIPT_HINT}.`
          );
        }
        if (err?.code !== '42501') ensurePromise = null;
      }
    })();
  }
  return ensurePromise;
}

function hashId(id: string): string {
  return createHash('sha256').update(id).digest('hex');
}

/**
 * Count one storefront page view. Returns false for junk input
 * (bad path / bad ids); DB errors throw to the route, which answers
 * counted:false — the beacon is fire-and-forget either way.
 */
export async function recordPageView(input: {
  path: unknown;
  visitorId: unknown;
  sessionId: unknown;
}): Promise<boolean> {
  const path = normalizePagePath(input.path);
  if (!path) return false;
  if (!isValidAnalyticsId(input.visitorId) || !isValidAnalyticsId(input.sessionId)) {
    return false;
  }
  const visitorKey = hashId(input.visitorId);
  const sessionKey = hashId(input.sessionId);

  await ensureVisitorAnalyticsTables();
  // One statement instead of BEGIN + 3 upserts + COMMIT (5 round trips
  // on every storefront page view). The session upsert's xmax tells
  // whether this view started the session today; the visitor upsert
  // reads that flag from the CTE, so sessions/pageviews count exactly
  // as the old sequential transaction did. A single statement is also
  // atomic, so no explicit transaction is needed.
  await queryOrThrow(
    `WITH session_upsert AS (
       INSERT INTO site_sessions_daily (visit_date, session_key, visitor_key, pageviews)
       VALUES (CURRENT_DATE, ?, ?, 1)
       ON CONFLICT (visit_date, session_key)
       DO UPDATE SET pageviews = site_sessions_daily.pageviews + 1,
                     last_seen_at = NOW()
       RETURNING CASE WHEN xmax = 0 THEN 1 ELSE 0 END AS is_new_session
     ),
     visitor_upsert AS (
       INSERT INTO site_visitors_daily (visit_date, visitor_key, sessions, pageviews)
       SELECT CURRENT_DATE, ?, is_new_session, 1 FROM session_upsert
       ON CONFLICT (visit_date, visitor_key)
       DO UPDATE SET sessions = site_visitors_daily.sessions + EXCLUDED.sessions,
                     pageviews = site_visitors_daily.pageviews + 1,
                     last_seen_at = NOW()
       RETURNING visitor_key
     ),
     page_upsert AS (
       INSERT INTO site_page_views_daily (view_date, path, views)
       VALUES (CURRENT_DATE, ?, 1)
       ON CONFLICT (view_date, path)
       DO UPDATE SET views = site_page_views_daily.views + 1
       RETURNING path
     )
     SELECT (SELECT COUNT(*) FROM visitor_upsert)
          + (SELECT COUNT(*) FROM page_upsert) AS done`,
    [sessionKey, visitorKey, visitorKey, path]
  );
  return true;
}

export interface VisitorSummary {
  visitorsToday: number;
  visitors7d: number;
  visitors30d: number;
  sessionsToday: number;
  sessions7d: number;
  sessions30d: number;
  pageviewsToday: number;
  pageviews7d: number;
  pageviews30d: number;
}

/**
 * Headline numbers. Visitors for 7/30 days are DISTINCT visitors in
 * the period (same person on 3 days counts once), sessions and
 * pageviews are plain sums.
 */
export async function getVisitorSummary(): Promise<VisitorSummary> {
  await ensureVisitorAnalyticsTables();
  const rows = await queryOrThrow<any[]>(
    `SELECT
       (SELECT COUNT(*) FROM site_visitors_daily WHERE visit_date = CURRENT_DATE)::int AS visitors_today,
       (SELECT COUNT(DISTINCT visitor_key) FROM site_visitors_daily WHERE visit_date >= CURRENT_DATE - 6)::int AS visitors_7d,
       (SELECT COUNT(DISTINCT visitor_key) FROM site_visitors_daily WHERE visit_date >= CURRENT_DATE - 29)::int AS visitors_30d,
       COALESCE((SELECT SUM(sessions) FROM site_visitors_daily WHERE visit_date = CURRENT_DATE), 0)::int AS sessions_today,
       COALESCE((SELECT SUM(sessions) FROM site_visitors_daily WHERE visit_date >= CURRENT_DATE - 6), 0)::int AS sessions_7d,
       COALESCE((SELECT SUM(sessions) FROM site_visitors_daily WHERE visit_date >= CURRENT_DATE - 29), 0)::int AS sessions_30d,
       COALESCE((SELECT SUM(pageviews) FROM site_visitors_daily WHERE visit_date = CURRENT_DATE), 0)::int AS pageviews_today,
       COALESCE((SELECT SUM(pageviews) FROM site_visitors_daily WHERE visit_date >= CURRENT_DATE - 6), 0)::int AS pageviews_7d,
       COALESCE((SELECT SUM(pageviews) FROM site_visitors_daily WHERE visit_date >= CURRENT_DATE - 29), 0)::int AS pageviews_30d`
  );
  const r = rows?.[0] || {};
  return {
    visitorsToday: Number(r.visitors_today || 0),
    visitors7d: Number(r.visitors_7d || 0),
    visitors30d: Number(r.visitors_30d || 0),
    sessionsToday: Number(r.sessions_today || 0),
    sessions7d: Number(r.sessions_7d || 0),
    sessions30d: Number(r.sessions_30d || 0),
    pageviewsToday: Number(r.pageviews_today || 0),
    pageviews7d: Number(r.pageviews_7d || 0),
    pageviews30d: Number(r.pageviews_30d || 0),
  };
}

export interface VisitorDay {
  date: string; // YYYY-MM-DD (Asia/Dhaka)
  visitors: number;
  sessions: number;
  pageviews: number;
}

/** Last `days` days, oldest first, zero-filled — for the graph. */
export async function getVisitorDailySeries(days = 30): Promise<VisitorDay[]> {
  await ensureVisitorAnalyticsTables();
  const safeDays = Math.min(Math.max(Math.trunc(days) || 30, 1), 90);
  const rows = await queryOrThrow<any[]>(
    `SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
            COALESCE(v.visitors, 0)::int AS visitors,
            COALESCE(v.sessions, 0)::int AS sessions,
            COALESCE(v.pageviews, 0)::int AS pageviews
     FROM generate_series(CURRENT_DATE - (?::int - 1), CURRENT_DATE, INTERVAL '1 day') AS d(day)
     LEFT JOIN (
       SELECT visit_date,
              COUNT(*) AS visitors,
              COALESCE(SUM(sessions), 0) AS sessions,
              COALESCE(SUM(pageviews), 0) AS pageviews
       FROM site_visitors_daily
       GROUP BY visit_date
     ) v ON v.visit_date = d.day::date
     ORDER BY d.day ASC`,
    [safeDays]
  );
  return (rows || []).map((r: any) => ({
    date: String(r.day),
    visitors: Number(r.visitors || 0),
    sessions: Number(r.sessions || 0),
    pageviews: Number(r.pageviews || 0),
  }));
}

export interface TopPage {
  path: string;
  views: number;
}

/** Most-viewed storefront pages in the period. */
export async function getTopPages(period: VisitorPeriod, limit = 15): Promise<TopPage[]> {
  await ensureVisitorAnalyticsTables();
  const days = visitorPeriodDays(period);
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 15, 1), 50);
  const rows = await queryOrThrow<any[]>(
    `SELECT path, COALESCE(SUM(views), 0)::int AS views
     FROM site_page_views_daily
     WHERE view_date >= CURRENT_DATE - (?::int - 1)
     GROUP BY path
     ORDER BY views DESC, path ASC
     LIMIT ?`,
    [days, safeLimit]
  );
  return (rows || []).map((r: any) => ({
    path: String(r.path),
    views: Number(r.views || 0),
  }));
}
