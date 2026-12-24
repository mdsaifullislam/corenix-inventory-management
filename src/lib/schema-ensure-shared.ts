/**
 * Pure parsing for best-effort schema ensures (see ensureSchema in db.ts).
 *
 * Why: on Saiful's laptop most tables were restored/created by scripts
 * run as postgres, so they are owned by postgres. `CREATE INDEX IF NOT
 * EXISTS` / `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` still check
 * table ownership for the app DB user and throw 42501 ("must be owner
 * of table ...") even when the index/column already exists. So an
 * ensure must check the catalog first and only run DDL for what is
 * actually missing. This module turns a DDL statement into the catalog
 * fact that would make it a no-op.
 */

export type DdlCheck =
  | { kind: 'relation'; name: string }
  | { kind: 'extension'; name: string }
  | { kind: 'columns'; table: string; columns: string[] }
  | { kind: 'columnType'; table: string; column: string; dataType: string }
  | { kind: 'unknown' };

const IDENT = String.raw`(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))`;

function ident(match: RegExpMatchArray | null, quoted: number, bare: number): string {
  return (match?.[quoted] || match?.[bare] || '').toLowerCase();
}

/** Catalog fact that makes this DDL statement unnecessary, if parseable. */
export function ddlCheckForStatement(sql: string): DdlCheck {
  const s = sql.replace(/\s+/g, ' ').trim();

  let m = s.match(new RegExp(`^CREATE TABLE IF NOT EXISTS (?:public\\.)?${IDENT}`, 'i'));
  if (m) return { kind: 'relation', name: ident(m, 1, 2) };

  m = s.match(new RegExp(`^CREATE (?:UNIQUE )?INDEX IF NOT EXISTS ${IDENT}`, 'i'));
  if (m) return { kind: 'relation', name: ident(m, 1, 2) };

  m = s.match(new RegExp(`^CREATE EXTENSION IF NOT EXISTS ${IDENT}`, 'i'));
  if (m) return { kind: 'extension', name: ident(m, 1, 2) };

  m = s.match(new RegExp(`^ALTER TABLE (?:public\\.)?${IDENT} (.*)$`, 'i'));
  if (m) {
    const table = ident(m, 1, 2);
    const rest = m[3] || '';
    const addCols = [
      ...rest.matchAll(new RegExp(`ADD COLUMN IF NOT EXISTS ${IDENT}`, 'gi')),
    ].map((c) => ident(c, 1, 2));
    // Only treat as a pure add-column statement when every clause is one;
    // a mixed ALTER must run (or fail best-effort) as written.
    const clauses = rest.split(/,\s*(?=ADD COLUMN|ALTER COLUMN|DROP|ADD CONSTRAINT)/i);
    if (addCols.length && clauses.length === addCols.length) {
      return { kind: 'columns', table, columns: addCols };
    }
    const type = rest.match(
      new RegExp(`^ALTER COLUMN ${IDENT} (?:SET DATA )?TYPE ([A-Za-z ]+?)(?:\\(|$)`, 'i')
    );
    if (type) {
      return {
        kind: 'columnType',
        table,
        column: ident(type, 1, 2),
        dataType: type[3].trim().toLowerCase(),
      };
    }
  }

  return { kind: 'unknown' };
}

export interface SchemaCatalog {
  relations: Set<string>;
  extensions: Set<string>;
  /** "table.column" -> information_schema data_type */
  columns: Map<string, string>;
}

/** True when the catalog already satisfies the statement (skip the DDL). */
export function ddlAlreadySatisfied(check: DdlCheck, catalog: SchemaCatalog): boolean {
  switch (check.kind) {
    case 'relation':
      return catalog.relations.has(check.name);
    case 'extension':
      return catalog.extensions.has(check.name);
    case 'columns':
      return check.columns.every((c) => catalog.columns.has(`${check.table}.${c}`));
    case 'columnType':
      return catalog.columns.get(`${check.table}.${check.column}`) === check.dataType;
    default:
      return false;
  }
}
