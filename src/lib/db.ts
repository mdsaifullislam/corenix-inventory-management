import { Pool, PoolClient, types } from 'pg';
import {
  ddlAlreadySatisfied,
  ddlCheckForStatement,
  type SchemaCatalog,
} from './schema-ensure-shared';

// PostgreSQL returns int8 (COUNT(*), bigint) as string; mysql2 returned numbers.
types.setTypeParser(20, (v: string) => parseInt(v, 10));
// numeric/decimal: keep as string — mysql2 also returned DECIMAL as string.

declare global {
  // eslint-disable-next-line no-var
  var _pgPool: Pool | undefined;
}

function createPool(): Pool {
  const url = process.env.DATABASE_URL;
  if (url) {
    // Pin session timezone: campaign/special-price timestamps are naive
    // Dhaka wall-clock; a UTC session would shift CURRENT_TIMESTAMP/NOW()
    // comparisons by 6h. Startup `options` = SET TIME ZONE on connect,
    // applied before any query on the session can run.
    // Local single-laptop hosting: 15 connections cover the widest
    // parallel rounds (home/search/category fan out 4-6 queries) plus
    // concurrent visitors, without pressuring Postgres. Idle clients
    // stay warm 60s across browsing bursts. No statement_timeout:
    // admin reports/PDFs share this pool and may legitimately run
    // long; idle-in-transaction timeout only reaps leaked txns.
    return new Pool({ connectionString: url, max: 15, keepAlive: true, connectionTimeoutMillis: 5000, idleTimeoutMillis: 60000, options: '-c timezone=Asia/Dhaka -c idle_in_transaction_session_timeout=60000' });
  }
  return new Pool({
    host: process.env.PGHOST || '127.0.0.1',
    port: parseInt(process.env.PGPORT || '5432'),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || 'corenix_db',
    max: 15, // see pool sizing note above
    keepAlive: true,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 60000,
    options: '-c timezone=Asia/Dhaka -c idle_in_transaction_session_timeout=60000',
    ...(process.env.PGSSL === 'true'
      ? { ssl: { rejectUnauthorized: false } }
      : {}),
  });
}

const pool: Pool = global._pgPool || createPool();
// An idle-client error (DB restart) must not crash the whole server.
if (!(global as any)._pgPoolErrorHandler) {
  (global as any)._pgPoolErrorHandler = true;
  pool.on('error', (err) => console.error('pg pool idle client error:', err.message));
}

// Always memoize the pool on the global so warm serverless instances and
// module reloads share one pool instead of leaking new pools per load.
global._pgPool = pool;

// ---------------------------------------------------------------------------
// Best-effort schema ensure (shared by every ensure* helper)
//
// Tables restored/created by scripts run as postgres are owned by
// postgres, and CREATE INDEX IF NOT EXISTS / ALTER TABLE ... ADD COLUMN
// IF NOT EXISTS throw 42501 ("must be owner of table ...") for the app
// DB user even when the index/column already exists. Running that DDL
// through query() also logs a loud "Database query error" before
// throwing, so one postgres-owned table spammed the terminal on every
// request. ensureSchema therefore:
//   1. checks the catalog first and only runs DDL that is missing
//      (when the app user owns the tables, missing DDL still runs
//      exactly as before);
//   2. runs DDL on the raw pool, never throws, and warns ONCE per
//      label with the fix hint;
//   3. caches success and 42501 refusals for the process (permission
//      will not heal until the script is run + restart); other errors
//      (DB briefly down, referenced table not created yet) clear the
//      cache so the next call retries silently.
// Returns true when every statement is satisfied, false otherwise —
// callers whose feature can degrade (media/RMA columns) check the
// catalog themselves for what they actually need.
// ---------------------------------------------------------------------------

declare global {
  // eslint-disable-next-line no-var
  var _schemaEnsureCache: Map<string, Promise<boolean>> | undefined;
  // eslint-disable-next-line no-var
  var _schemaEnsureWarned: Set<string> | undefined;
}
const schemaEnsureCache: Map<string, Promise<boolean>> =
  global._schemaEnsureCache || (global._schemaEnsureCache = new Map());
const schemaEnsureWarned: Set<string> =
  global._schemaEnsureWarned || (global._schemaEnsureWarned = new Set());

export function ensureSchema(
  label: string,
  statements: string[],
  opts: { scriptHint?: string; force?: boolean } = {}
): Promise<boolean> {
  if (opts.force) {
    schemaEnsureCache.delete(label);
    schemaEnsureWarned.delete(label);
  }
  const cached = schemaEnsureCache.get(label);
  if (cached) return cached;

  const promise = (async (): Promise<boolean> => {
    const checks = statements.map(ddlCheckForStatement);
    const relationNames = [
      ...new Set(checks.flatMap((c) => (c.kind === 'relation' ? [c.name] : []))),
    ];
    const tableNames = [
      ...new Set(
        checks.flatMap((c) =>
          c.kind === 'columns' || c.kind === 'columnType' ? [c.table] : []
        )
      ),
    ];
    const extensionNames = [
      ...new Set(checks.flatMap((c) => (c.kind === 'extension' ? [c.name] : []))),
    ];

    let catalog: SchemaCatalog;
    try {
      const res = await pool.query(
        `SELECT 'relation' AS kind, relname AS name, '' AS extra
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relname = ANY($1::text[])
         UNION ALL
         SELECT 'column', table_name, column_name || ':' || data_type
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = ANY($2::text[])
         UNION ALL
         SELECT 'extension', extname, '' FROM pg_extension
          WHERE extname = ANY($3::text[])`,
        [relationNames, tableNames, extensionNames]
      );
      catalog = { relations: new Set(), extensions: new Set(), columns: new Map() };
      for (const row of res.rows) {
        if (row.kind === 'relation') catalog.relations.add(row.name);
        else if (row.kind === 'extension') catalog.extensions.add(row.name);
        else {
          const sep = String(row.extra).indexOf(':');
          catalog.columns.set(
            `${row.name}.${String(row.extra).slice(0, sep)}`,
            String(row.extra).slice(sep + 1)
          );
        }
      }
    } catch (err: any) {
      // Catalog unreachable (DB down): do not attempt DDL blind, do not
      // cache — the next call retries. Warn once.
      schemaEnsureCache.delete(label);
      warnSchemaEnsureOnce(label, err, opts.scriptHint);
      return false;
    }

    let allOk = true;
    let permissionRefused = false;
    let firstError: any = null;
    for (let i = 0; i < statements.length; i++) {
      if (ddlAlreadySatisfied(checks[i], catalog)) continue;
      try {
        await pool.query(statements[i]);
      } catch (err: any) {
        allOk = false;
        if (err?.code === '42501') permissionRefused = true;
        if (!firstError) firstError = err;
        // Keep going: one refused index must not block creating the
        // remaining tables/columns the app user can create.
      }
    }
    if (!allOk) {
      warnSchemaEnsureOnce(label, firstError, opts.scriptHint);
      // 42501 will not heal in this process; anything else may.
      if (!permissionRefused) schemaEnsureCache.delete(label);
    }
    return allOk;
  })();

  schemaEnsureCache.set(label, promise);
  return promise;
}

function warnSchemaEnsureOnce(label: string, err: any, scriptHint?: string) {
  if (schemaEnsureWarned.has(label)) return;
  schemaEnsureWarned.add(label);
  console.warn(
    `[schema:${label}] ensure skipped (${err?.message || err}) — ` +
      `continuing best-effort; to fix, ${
        scriptHint ||
        'create the missing schema as postgres (see scripts/*.sql), then restart'
      }.`
  );
}

// One-time performance indexes (safe to re-run; failures ignored so a
// missing table on a fresh database never blocks startup).
let perfIndexesStarted = false;
export function ensurePerfIndexes() {
  if (perfIndexesStarted) return;
  perfIndexesStarted = true;
  const stmts = [
    'CREATE INDEX IF NOT EXISTS idx_products_slug ON products (slug)',
    'CREATE INDEX IF NOT EXISTS idx_products_status_category ON products (status, category_id)',
    'CREATE INDEX IF NOT EXISTS idx_products_status_brand ON products (status, brand_id)',
    'CREATE INDEX IF NOT EXISTS idx_products_status_created ON products (status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_categories_slug ON categories (slug)',
    'CREATE INDEX IF NOT EXISTS idx_categories_parent ON categories (parent_id, is_active)',
    'CREATE INDEX IF NOT EXISTS idx_brands_slug ON brands (slug)',
    'CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images (product_id, order_index)',
    'CREATE INDEX IF NOT EXISTS idx_product_specs_product ON product_specifications (product_id, order_index)',
    'CREATE INDEX IF NOT EXISTS idx_offer_products_product ON offer_section_products (product_id)',
    'CREATE INDEX IF NOT EXISTS idx_inventory_product_branch ON inventory (product_id, branch_id)',
    'CREATE INDEX IF NOT EXISTS idx_serials_product_status ON product_serials (product_id, status, branch_id)',
    // Correlated EXISTS probes (notifications/dashboard low-stock) and
    // serial scan/lookup paths — previously seq scans per product/lookup.
    'CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items (product_id)',
    'CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items (order_id)',
    'CREATE INDEX IF NOT EXISTS idx_inv_tx_product ON inventory_transactions (product_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_serials_serial ON product_serials (serial_number)',
    'CREATE INDEX IF NOT EXISTS idx_serials_barcode ON product_serials (barcode)',
    'CREATE INDEX IF NOT EXISTS idx_serials_branch_status ON product_serials (branch_id, status, product_id)',
    'CREATE INDEX IF NOT EXISTS idx_orders_branch_created ON orders (branch_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON orders (customer_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders (order_status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_banners_active_pos ON banners (is_active, position, order_index)',
    'CREATE INDEX IF NOT EXISTS idx_media_files_folder ON media_files (folder_id, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_inventory_branch_product ON inventory (branch_id, product_id)',
    // Round 3 (2026-12-23), columns verified against the 2026-12-03 dump:
    // listing default sort (featured, newest) within a category/brand,
    // per-card primary-image + stock subqueries (covering, index-only),
    // facet/spec EXISTS probes, brand-name lookups, review list order,
    // zero-result analytics UPDATE by query text.
    'CREATE INDEX IF NOT EXISTS idx_products_category_featured ON products (category_id, status, is_featured DESC, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_products_brand_featured ON products (brand_id, status, is_featured DESC, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_product_images_primary ON product_images (product_id, is_primary DESC, id) INCLUDE (image_url, alt_text)',
    'CREATE INDEX IF NOT EXISTS idx_inventory_product_stock ON inventory (product_id) INCLUDE (quantity, reserved_qty)',
    'CREATE INDEX IF NOT EXISTS idx_product_specs_product_attr ON product_specifications (product_id, attribute_id) INCLUDE (attribute_value)',
    'CREATE INDEX IF NOT EXISTS idx_brands_lower_name ON brands (lower(name))',
    'CREATE INDEX IF NOT EXISTS idx_categories_parent_lower_name ON categories (parent_id, lower(name))',
    'CREATE INDEX IF NOT EXISTS idx_product_reviews_product_status_created ON product_reviews (product_id, status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_search_analytics_query ON search_analytics (query)',
    // Login lookups match LOWER(email) OR phone; the dump only indexes
    // plain email (and customers.phone). Fallback if the app user
    // cannot create these: scripts/add-login-indexes.sql as postgres.
    'CREATE INDEX IF NOT EXISTS idx_users_lower_email ON users (LOWER(email))',
    'CREATE INDEX IF NOT EXISTS idx_users_phone ON users (phone)',
    'CREATE INDEX IF NOT EXISTS idx_customers_lower_email ON customers (LOWER(email))',
    // Round 5 (2026-12-28), columns verified against scripts/schema.pg.sql:
    // FK / invoice-line probes that were seq scans (partner ledger lines,
    // PO/transfer items, payments, addresses, RMA history), the hot
    // lower(serial_number) POS/partner lookups (the plain UNIQUE index
    // cannot serve lower()), reference deletes, report date sums, and
    // the homepage featured-category / brand-wall / banner ordering.
    'CREATE INDEX IF NOT EXISTS idx_other_house_purchases_invoice ON other_house_purchases (invoice_id, id)',
    'CREATE INDEX IF NOT EXISTS idx_other_house_sales_invoice ON other_house_sales (invoice_id, id)',
    'CREATE INDEX IF NOT EXISTS idx_partner_house_payments_invoice ON partner_house_payments (invoice_id, created_at, id)',
    'CREATE INDEX IF NOT EXISTS idx_partner_invoices_type_created ON partner_invoices (type, created_at DESC, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_purchase_order_items_po ON purchase_order_items (purchase_order_id, id)',
    'CREATE INDEX IF NOT EXISTS idx_purchase_order_items_product ON purchase_order_items (product_id)',
    'CREATE INDEX IF NOT EXISTS idx_stock_transfer_items_transfer ON stock_transfer_items (transfer_id, id)',
    'CREATE INDEX IF NOT EXISTS idx_stock_transfer_items_product ON stock_transfer_items (product_id)',
    'CREATE INDEX IF NOT EXISTS idx_payments_order ON payments (order_id, created_at, id)',
    'CREATE INDEX IF NOT EXISTS idx_customer_addresses_customer ON customer_addresses (customer_id, is_default DESC, id DESC)',
    'CREATE INDEX IF NOT EXISTS idx_rma_status_history_rma ON rma_status_history (rma_id, created_at, id)',
    'CREATE INDEX IF NOT EXISTS idx_rma_cases_customer_created ON rma_cases (customer_id, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_rma_cases_order_product ON rma_cases (order_id, product_id)',
    'CREATE INDEX IF NOT EXISTS idx_rma_cases_serial ON rma_cases (serial_number)',
    'CREATE INDEX IF NOT EXISTS idx_rma_cases_upper_number ON rma_cases (upper(rma_number))',
    'CREATE INDEX IF NOT EXISTS idx_serials_lower_serial ON product_serials (lower(serial_number))',
    'CREATE INDEX IF NOT EXISTS idx_serials_order_status ON product_serials (order_id, status)',
    'CREATE INDEX IF NOT EXISTS idx_inv_tx_reference ON inventory_transactions (reference_type, reference_id)',
    'CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses (expense_date DESC, created_at DESC) INCLUDE (amount, branch_id)',
    'CREATE INDEX IF NOT EXISTS idx_stock_notifications_status_created ON stock_notification_requests (status, created_at DESC)',
    'CREATE INDEX IF NOT EXISTS idx_categories_featured_order ON categories (order_index, name) WHERE is_active = 1 AND is_featured = 1',
    'CREATE INDEX IF NOT EXISTS idx_brands_active_featured ON brands (is_active, is_featured DESC, name)',
    'CREATE INDEX IF NOT EXISTS idx_banners_active_order ON banners (is_active, order_index, id)',
  ];
  (async () => {
    // One catalog lookup instead of ~59 CREATE INDEX IF NOT EXISTS
    // round-trips on every restart: only missing indexes are created.
    // If the lookup fails (DB not up yet), fall back to trying them all.
    let existing: Set<string> | null = null;
    try {
      const res = await pool.query(
        `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`
      );
      existing = new Set(res.rows.map((r: any) => r.indexname));
    } catch { /* fall through to full list */ }
    for (const sql of stmts) {
      const name = sql.match(/CREATE INDEX IF NOT EXISTS (\w+)/)?.[1];
      if (existing && name && existing.has(name)) continue;
      try { await pool.query(sql); } catch { /* table may not exist yet */ }
    }
  })();
}
ensurePerfIndexes();
// Per-product "Sync with website" columns (sync_with_inventory
// default FALSE = not synced; custom_stock_qty NULL = manual status
// only). Attempted once at startup; catalog-checked, warns once
// with the script hint if the app user cannot ALTER products.
void ensureSchema(
  'inventory-sync',
  [
    'ALTER TABLE products ADD COLUMN IF NOT EXISTS sync_with_inventory BOOLEAN NOT NULL DEFAULT FALSE',
    'ALTER TABLE products ADD COLUMN IF NOT EXISTS custom_stock_qty INTEGER',
  ],
  { scriptHint: 'run .\scripts\run-sql.ps1 scripts\add-inventory-sync.sql as postgres, then restart' }
);

export default pool;

// ---------------------------------------------------------------------------
// MySQL compatibility layer
// The app was written for mysql2: `?` placeholders, backtick identifiers,
// and OkPacket results ({ insertId, affectedRows }). The helpers below keep
// that contract on top of node-postgres so call sites did not have to change.
// ---------------------------------------------------------------------------

/** Translate MySQL-flavoured SQL to PostgreSQL: ? -> $n, `ident` -> "ident". */
function translateSql(sql: string): string {
  let out = '';
  let n = 0;
  let inStr = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (inStr) {
      out += ch;
      if (ch === "'") {
        if (sql[i + 1] === "'") {
          out += "'";
          i++;
        } else {
          inStr = false;
        }
      }
      continue;
    }
    if (ch === "'") {
      inStr = true;
      out += ch;
    } else if (ch === '`') {
      out += '"';
    } else if (ch === '?') {
      n += 1;
      out += '$' + n;
    } else {
      out += ch;
    }
  }
  return out;
}

/** mysql2 accepted undefined/boolean params; node-postgres does not. */
function sanitizeParams(params: any[]): any[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (
      p !== null &&
      typeof p === 'object' &&
      !(p instanceof Date) &&
      !Buffer.isBuffer(p) &&
      !Array.isArray(p)
    ) {
      return JSON.stringify(p);
    }
    return p;
  });
}

// Cache of tables that have an `id` column, for INSERT ... RETURNING id.
// The catalog load is promise-memoized: concurrent first INSERTs share
// one lookup instead of each firing the same information_schema query.
// A failed load clears the memo so the next INSERT retries.
let idTablesCache: Set<string> | null = null;
let idTablesInFlight: Promise<Set<string>> | null = null;
async function tableHasId(table: string): Promise<boolean> {
  if (!idTablesCache) {
    if (!idTablesInFlight) {
      idTablesInFlight = pool
        .query(
          `SELECT table_name FROM information_schema.columns
           WHERE table_schema = 'public' AND column_name = 'id'`
        )
        .then((res) => {
          idTablesCache = new Set(res.rows.map((r: any) => r.table_name));
          return idTablesCache;
        })
        .finally(() => {
          idTablesInFlight = null;
        });
    }
    await idTablesInFlight;
  }
  return idTablesCache!.has(table);
}

type Runner = Pick<Pool, 'query'> | PoolClient;

async function runTranslated(runner: Runner, sql: string, params: any[] = []) {
  const verb = sql.trim().split(/\s+/)[0]?.toUpperCase() || '';
  let text = translateSql(sql);
  const values = sanitizeParams(params);

  if (verb === 'INSERT') {
    const m = text.match(/INSERT\s+INTO\s+"?([A-Za-z0-9_]+)"?/i);
    const table = m?.[1]?.toLowerCase();
    if (table && !/RETURNING/i.test(text) && (await tableHasId(table))) {
      text += ' RETURNING "id"';
    }
    const res: any = await runner.query(text, values);
    return {
      insertId: res.rows?.[0]?.id ?? 0,
      affectedRows: res.rowCount ?? 0,
    };
  }
  if (verb === 'UPDATE' || verb === 'DELETE') {
    const res: any = await runner.query(text, values);
    return { insertId: 0, affectedRows: res.rowCount ?? 0 };
  }
  const res: any = await runner.query(text, values);
  return res.rows;
}

export async function query<T = any>(sql: string, params: any[] = []): Promise<T> {
  try {
    const result = await runTranslated(pool, sql, params);
    return result as T;
  } catch (error: any) {
    console.error('Database query error:', error?.message || error);
    // If database connection is down, return empty array for SELECT queries to avoid SSR 500 crash
    if (sql.trim().toUpperCase().startsWith('SELECT')) {
      return [] as unknown as T;
    }
    throw error;
  }
}

/**
 * Like query(), but SELECT errors throw instead of returning [].
 * Use where a silent empty result would lie to the user (e.g. admin
 * Image Manager: permission denied on media_folders looked like
 * "0 folders, 0 images"). Callers must handle the throw (API -> 500).
 */
export async function queryOrThrow<T = any>(sql: string, params: any[] = []): Promise<T> {
  try {
    const result = await runTranslated(pool, sql, params);
    return result as T;
  } catch (error: any) {
    console.error('Database query error:', error?.message || error);
    throw error;
  }
}

export async function queryOne<T = any>(sql: string, params: any[] = []): Promise<T | null> {
  try {
    const rows = await query<any[]>(sql, params);
    if (rows && rows.length > 0) {
      return rows[0] as T;
    }
    return null;
  } catch (error: any) {
    console.error('Database queryOne error:', error?.message || error);
    return null;
  }
}

/** A mysql2-shaped connection wrapper around a pg client (for transactions). */
function wrapClient(client: PoolClient) {
  return {
    query: async <T = any>(sql: string, params: any[] = []): Promise<[T, any]> => {
      const result = await runTranslated(client, sql, params);
      // mysql2 resolves [result, fields]; callers destructure the first item.
      return [result as T, undefined];
    },
    execute: async <T = any>(sql: string, params: any[] = []): Promise<[T, any]> => {
      const result = await runTranslated(client, sql, params);
      return [result as T, undefined];
    },
    beginTransaction: async () => {
      await client.query('BEGIN');
    },
    commit: async () => {
      await client.query('COMMIT');
    },
    rollback: async () => {
      await client.query('ROLLBACK');
    },
    release: () => client.release(),
  };
}

export type DbConnection = ReturnType<typeof wrapClient>;

export async function getConnection(): Promise<DbConnection> {
  const client = await pool.connect();
  return wrapClient(client);
}

export async function withTransaction<T>(
  callback: (connection: DbConnection) => Promise<T>
): Promise<T> {
  const connection = await getConnection();
  await connection.beginTransaction();
  try {
    const result = await callback(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
