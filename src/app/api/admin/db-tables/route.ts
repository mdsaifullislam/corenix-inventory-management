import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { DB_TABLES_COOKIE, isDbTablesUnlocked } from '@/lib/db-tables-lock';

export const dynamic = 'force-dynamic';

/**
 * Read-only database table viewer (Super Admin only).
 *
 *   GET /api/admin/db-tables?list=1
 *     -> every base table in the public schema with an approximate row
 *        count (pg_stat_user_tables.n_live_tup, falling back to
 *        pg_class.reltuples) and its column count, sorted by name.
 *
 *   GET /api/admin/db-tables?table=<name>&page=1&pageSize=50&search=<text>
 *     -> columns (name + type), one page of rows, exact total count.
 *
 *   GET /api/admin/db-tables?tree=<name>
 *     -> pgAdmin-style tree detail for one table: columns, constraints,
 *        indexes, RLS policies, rules, triggers (lazy-loaded on expand).
 *
 * Safety:
 *   - The table name is validated against information_schema (whitelist)
 *     and only then interpolated, always as a quoted identifier. Column
 *     names interpolated into ORDER BY / search come from
 *     information_schema too, never from the request.
 *   - Sensitive columns (password/hash/secret/token/...) are masked
 *     server-side and excluded from search, so their values never leave
 *     the server.
 *   - Long cell values are truncated server-side.
 *   - SELECT only; there is no write path here.
 */

const MAX_CELL_CHARS = 500;
const MAX_SEARCH_COLUMNS = 20;
const MASK = '••••••';
const SENSITIVE_COLUMN =
  /password|passwd|pwd|hash|secret|token|salt|api[_-]?key|private[_-]?key|otp/i;

// Column types safe to cast to text for ILIKE search.
const SEARCHABLE_TYPES = new Set([
  'character varying',
  'character',
  'text',
  'numeric',
  'integer',
  'bigint',
  'smallint',
  'double precision',
  'real',
  'boolean',
  'uuid',
]);

function quoteIdent(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

async function requireSuperAdmin(): Promise<NextResponse | null> {
  const user: any = await getCurrentUser().catch(() => null);
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: staff sign-in required.' },
      { status: 401 }
    );
  }
  const slug = String(user.role_slug || '').toLowerCase().replace(/_/g, '-');
  const isSuperAdmin =
    slug === 'super-admin' ||
    slug === 'superadmin' ||
    String(user.role_name || '').trim().toLowerCase() === 'super admin' ||
    user.role_id === 1;
  if (!isSuperAdmin) {
    return NextResponse.json(
      { success: false, error: 'Forbidden: Super Admin only.' },
      { status: 403 }
    );
  }
  return null;
}

interface Cell {
  v: string | number | boolean | null;
  truncated?: boolean;
  masked?: boolean;
}

function serializeCell(value: any, masked: boolean): Cell {
  if (value === null || value === undefined) return { v: null };
  if (masked) return { v: MASK, masked: true };
  if (typeof value === 'number' || typeof value === 'boolean') return { v: value };
  let text: string;
  if (value instanceof Date) {
    text = value.toISOString();
  } else if (Buffer.isBuffer(value)) {
    text = `<binary ${value.length} bytes>`;
  } else if (typeof value === 'object') {
    // json / jsonb / arrays
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  } else {
    text = String(value);
  }
  if (text.length > MAX_CELL_CHARS) {
    return { v: text.slice(0, MAX_CELL_CHARS) + '…', truncated: true };
  }
  return { v: text };
}

export async function GET(req: NextRequest) {
  const denied = await requireSuperAdmin();
  if (denied) return denied;

  // Password gate: no table data without a valid unlock cookie,
  // even for a signed-in Super Admin calling the API directly.
  if (!isDbTablesUnlocked(req.cookies.get(DB_TABLES_COOKIE)?.value)) {
    return NextResponse.json(
      { success: false, error: 'locked' },
      { status: 401 }
    );
  }

  const params = new URL(req.url).searchParams;

  try {
    // ---- Tree detail for one table (lazy-loaded on expand) ----------------
    if (params.get('tree')) {
      const treeTable = params.get('tree') || '';
      const exists = await queryOne<any>(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'
            AND table_name = ?`,
        [treeTable]
      );
      if (!exists) {
        return NextResponse.json(
          { success: false, error: `Table "${treeTable}" does not exist.` },
          { status: 404 }
        );
      }
      const name = exists.table_name;

      const [columns, pkRows, constraints, indexes, policies, rules, triggers] =
        await Promise.all([
          query<any[]>(
            `SELECT column_name AS name, data_type AS type, udt_name,
                    character_maximum_length AS max_length,
                    numeric_precision, numeric_scale, is_nullable
               FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = ?
              ORDER BY ordinal_position ASC`,
            [name]
          ),
          query<any[]>(
            `SELECT a.attname AS name
               FROM pg_index i
               JOIN pg_class c ON c.oid = i.indrelid
               JOIN pg_namespace n ON n.oid = c.relnamespace
               JOIN pg_attribute a
                 ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
              WHERE n.nspname = 'public' AND c.relname = ? AND i.indisprimary`,
            [name]
          ),
          query<any[]>(
            `SELECT con.conname AS name, con.contype AS type,
                    pg_get_constraintdef(con.oid) AS definition
               FROM pg_constraint con
               JOIN pg_class c ON c.oid = con.conrelid
               JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = ?
              ORDER BY CASE con.contype WHEN 'p' THEN 0 WHEN 'f' THEN 1
                        WHEN 'u' THEN 2 ELSE 3 END, con.conname ASC`,
            [name]
          ),
          query<any[]>(
            `SELECT indexname AS name, indexdef AS definition
               FROM pg_indexes
              WHERE schemaname = 'public' AND tablename = ?
              ORDER BY indexname ASC`,
            [name]
          ),
          query<any[]>(
            `SELECT policyname AS name, cmd, permissive
               FROM pg_policies
              WHERE schemaname = 'public' AND tablename = ?
              ORDER BY policyname ASC`,
            [name]
          ),
          query<any[]>(
            `SELECT rulename AS name, definition
               FROM pg_rules
              WHERE schemaname = 'public' AND tablename = ?
              ORDER BY rulename ASC`,
            [name]
          ),
          query<any[]>(
            `SELECT trigger_name AS name, event_manipulation AS event,
                    action_timing AS timing
               FROM information_schema.triggers
              WHERE trigger_schema = 'public' AND event_object_table = ?
              ORDER BY trigger_name ASC, event_manipulation ASC`,
            [name]
          ),
        ]);

      const pkColumns = new Set(pkRows.map((r) => r.name));
      // One trigger can fire on several events; group by name.
      const triggerMap = new Map<string, string[]>();
      for (const t of triggers) {
        const events = triggerMap.get(t.name) || [];
        events.push(`${t.timing} ${t.event}`);
        triggerMap.set(t.name, events);
      }

      return NextResponse.json({
        success: true,
        table: name,
        columns: columns.map((c) => {
          let typeLabel = c.type === 'USER-DEFINED' ? c.udt_name : c.type;
          if (c.max_length) typeLabel += `(${c.max_length})`;
          else if (c.type === 'numeric' && c.numeric_precision)
            typeLabel += `(${c.numeric_precision},${c.numeric_scale ?? 0})`;
          return {
            name: c.name,
            type: typeLabel,
            nullable: c.is_nullable === 'YES',
            isPrimaryKey: pkColumns.has(c.name),
          };
        }),
        constraints: constraints.map((c) => ({
          name: c.name,
          type: c.type, // p | f | u | c | x
          definition: c.definition,
        })),
        indexes: indexes.map((i) => ({ name: i.name, definition: i.definition })),
        policies: policies.map((p) => ({
          name: p.name,
          detail: `${p.permissive} · ${p.cmd}`,
        })),
        rules: rules.map((r) => ({ name: r.name, definition: r.definition })),
        triggers: [...triggerMap.entries()].map(([n, events]) => ({
          name: n,
          detail: events.join(', '),
        })),
      });
    }

    // ---- Table list -------------------------------------------------------
    if (params.get('list') === '1' || !params.get('table')) {
      const tables = await query<any[]>(
        `SELECT t.table_name AS name,
                GREATEST(
                  COALESCE(NULLIF(s.n_live_tup, 0), c.reltuples::bigint, 0),
                  0
                ) AS approx_rows,
                (SELECT COUNT(*) FROM information_schema.columns col
                  WHERE col.table_schema = 'public'
                    AND col.table_name = t.table_name) AS column_count
           FROM information_schema.tables t
           LEFT JOIN pg_stat_user_tables s
             ON s.schemaname = 'public' AND s.relname = t.table_name
           LEFT JOIN pg_class c
             ON c.relname = t.table_name
            AND c.relnamespace = 'public'::regnamespace
          WHERE t.table_schema = 'public'
            AND t.table_type = 'BASE TABLE'
          ORDER BY t.table_name ASC`
      );
      return NextResponse.json({
        success: true,
        // Row counts here are planner/stats estimates, not exact counts.
        countsApproximate: true,
        tables: tables.map((t) => ({
          name: t.name,
          approxRows: Number(t.approx_rows) || 0,
          columnCount: Number(t.column_count) || 0,
        })),
      });
    }

    // ---- One table, one page ---------------------------------------------
    const table = params.get('table') || '';

    // Whitelist: the name must be a real base table in the public schema.
    const exists = await queryOne<any>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
          AND table_name = ?`,
      [table]
    );
    if (!exists) {
      return NextResponse.json(
        { success: false, error: `Table "${table}" does not exist.` },
        { status: 404 }
      );
    }
    const safeTable = quoteIdent(exists.table_name);

    const columns = await query<any[]>(
      `SELECT column_name AS name, data_type AS type, udt_name,
              character_maximum_length AS max_length,
              numeric_precision, numeric_scale
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ?
        ORDER BY ordinal_position ASC`,
      [exists.table_name]
    );
    if (columns.length === 0) {
      return NextResponse.json(
        { success: false, error: `Table "${table}" has no columns.` },
        { status: 404 }
      );
    }

    // Order by primary key when there is one, else the first column, so
    // pagination is stable.
    const pkRows = await query<any[]>(
      `SELECT a.attname AS name
         FROM pg_index i
         JOIN pg_class c ON c.oid = i.indrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_attribute a
           ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
        WHERE n.nspname = 'public'
          AND c.relname = ?
          AND i.indisprimary
        ORDER BY array_position(i.indkey, a.attnum) ASC`,
      [exists.table_name]
    );
    const columnNames = new Set(columns.map((c) => c.name));
    const pkColumns = new Set(pkRows.map((r) => r.name).filter((n) => columnNames.has(n)));
    const orderColumns = [...pkColumns];
    if (orderColumns.length === 0) orderColumns.push(columns[0].name);

    // Optional user sort: column must exist (whitelist), direction asc/desc.
    const sortColumn = params.get('sort') || '';
    const sortDir = params.get('dir') === 'desc' ? 'DESC' : 'ASC';
    const orderBy =
      sortColumn && columnNames.has(sortColumn)
        ? `${quoteIdent(sortColumn)} ${sortDir}, ${orderColumns.map(quoteIdent).join(', ')}`
        : orderColumns.map(quoteIdent).join(', ');

    // Search across text-ish, non-sensitive columns (capped).
    const search = (params.get('search') || '').trim().slice(0, 200);
    let where = '';
    const whereParams: any[] = [];
    if (search) {
      const searchable = columns
        .filter(
          (c) => SEARCHABLE_TYPES.has(c.data_type || c.type) && !SENSITIVE_COLUMN.test(c.name)
        )
        .slice(0, MAX_SEARCH_COLUMNS);
      if (searchable.length > 0) {
        const pattern = '%' + search.replace(/[\\%_]/g, (ch) => '\\' + ch) + '%';
        where =
          ' WHERE (' +
          searchable.map((c) => `${quoteIdent(c.name)}::text ILIKE ?`).join(' OR ') +
          ')';
        for (let i = 0; i < searchable.length; i++) whereParams.push(pattern);
      }
    }

    const pageSizeRaw = parseInt(params.get('pageSize') || '50', 10);
    const pageSize = [25, 50, 100].includes(pageSizeRaw) ? pageSizeRaw : 50;
    const pageRaw = parseInt(params.get('page') || '1', 10);
    const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
    const offset = (page - 1) * pageSize;

    const totalRow = await queryOne<any>(
      `SELECT COUNT(*) AS total FROM ${safeTable}${where}`,
      whereParams
    );
    const total = Number(totalRow?.total) || 0;

    const rows = await query<any[]>(
      `SELECT * FROM ${safeTable}${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [...whereParams, pageSize, offset]
    );

    const maskedFlags = columns.map((c) => SENSITIVE_COLUMN.test(c.name));

    return NextResponse.json({
      success: true,
      table: exists.table_name,
      columns: columns.map((c, i) => {
        // pgAdmin-style type label, e.g. "character varying (50)".
        let typeLabel = c.type === 'USER-DEFINED' ? c.udt_name : c.type;
        if (c.max_length) typeLabel += ` (${c.max_length})`;
        else if (c.type === 'numeric' && c.numeric_precision)
          typeLabel += ` (${c.numeric_precision},${c.numeric_scale ?? 0})`;
        return {
          name: c.name,
          type: typeLabel,
          dataType: c.type,
          masked: maskedFlags[i],
          isPrimaryKey: pkColumns.has(c.name),
        };
      }),
      sort: sortColumn && columnNames.has(sortColumn) ? sortColumn : null,
      sortDir: sortDir.toLowerCase(),
      rows: rows.map((row) =>
        columns.map((c, i) => serializeCell(row[c.name], maskedFlags[i]))
      ),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || 'Error' },
      { status: 500 }
    );
  }
}
