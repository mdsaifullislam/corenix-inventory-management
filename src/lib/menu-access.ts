import { ensureSchema } from './db';

/**
 * roles.menu_access column ensure (RBAC menu access selection).
 * Catalog-checked via ensureSchema, so a postgres-owned roles table
 * does not spam 42501. Returns true when the column is usable; when
 * false, callers must not select/insert it (auth falls back to
 * unrestricted, role save returns the script hint).
 */
export function ensureRoleMenuAccessColumn(): Promise<boolean> {
  return ensureSchema(
    'role-menu-access',
    ['ALTER TABLE roles ADD COLUMN IF NOT EXISTS menu_access TEXT'],
    { scriptHint: '.\\scripts\\run-sql.ps1 scripts\\add-role-menu-access.sql' }
  );
}
