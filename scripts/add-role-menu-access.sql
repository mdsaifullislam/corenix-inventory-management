-- RBAC menu access selection per role.
-- Run:  .\scripts\run-sql.ps1 scripts\add-role-menu-access.sql
--
-- roles.menu_access stores a JSON array of ticked admin menu hrefs,
-- e.g. ["/admin/products","/admin/pos"]. Users with that role see
-- only those menus in the sidebar and unticked admin pages stay
-- blocked by direct link too.
--   NULL (default) = all menus — every existing role keeps full
--     access until the Super Admin edits it in
--     Admin -> Users & Staff RBAC -> Role -> Menu Access.
--   '[]' = no menus.
-- Super Admin always has all access regardless of this column.
--
-- The app tries to add this column itself (ensureRoleMenuAccessColumn
-- in src/lib/menu-access.ts) but ALTER TABLE needs ownership of
-- roles; run this as postgres if the app user cannot. Safe to re-run.

BEGIN;

ALTER TABLE public.roles
  ADD COLUMN IF NOT EXISTS menu_access TEXT;

GRANT USAGE ON SCHEMA public TO PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.roles TO PUBLIC;

COMMIT;

SELECT id, name, slug,
       CASE WHEN menu_access IS NULL THEN 'All menus' ELSE menu_access END AS menu_access
FROM public.roles
ORDER BY id;
