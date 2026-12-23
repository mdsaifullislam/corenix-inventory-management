-- Fix: app database user has no permission on postgres-owned tables
-- Run:  .\scripts\run-sql.ps1 scripts\fix-all-table-permissions.sql
--
-- Why: the Dec-3 dump was restored as the postgres superuser, so its
-- tables are owned by postgres. The app connects as a different user
-- (DATABASE_URL in .env.local) with no grants, so reads/writes fail with
-- "permission denied for table ..." — and because db.ts query() swallows
-- SELECT errors into [], pages looked silently empty instead of erroring
-- (Purchases page via partner_invoices, Image Manager via media_folders /
-- media_files: 0 folders, 0 images while the data was all there).
--
-- This grants the app read/write access on ALL current tables and
-- sequences in schema public, and sets default privileges so tables and
-- sequences created later by postgres (restore, demo/seed scripts) are
-- covered too. Local database only; safe to re-run.

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO PUBLIC;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO PUBLIC;

-- Future objects created by the role running this script (postgres).
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO PUBLIC;

-- Verify: media library counts (expect hundreds of folders / ~1800 files
-- on the Dec-3 data) and that PUBLIC now holds grants on the media tables.
SELECT
  (SELECT COUNT(*) FROM media_folders) AS media_folders,
  (SELECT COUNT(*) FROM media_files)   AS media_files;

SELECT table_name, grantee, privilege_type
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND table_name IN ('media_folders', 'media_files')
  AND grantee = 'PUBLIC'
ORDER BY table_name, privilege_type;
