import pool, { ensureSchema, query, queryOrThrow, withTransaction } from './db';
import {
  ABANDONED_AFTER_MINUTES,
  deriveCartStatus,
  type CartSessionStatus,
  type CartTrackItemInput,
} from './cart-tracking-shared';

/**
 * Server-side cart tracking so Admin can see carts that were filled
 * but never ordered (abandoned carts). The storefront cart itself
 * still lives in localStorage; CartContext syncs a snapshot here on
 * every add/remove/quantity change (debounced, fire-and-forget).
 * No payment data is stored — product, qty, price snapshot, and the
 * customer id when logged in.
 */

let ensurePromise: Promise<void> | null = null;
// False only on an existing install where the app DB user could not
// add staff_user_id (table owned by postgres): tracking keeps working
// without staff identity until scripts/add-cart-tracking.sql is run.
let hasStaffColumn = true;

export function ensureCartTables(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      // Catalog-checked best-effort DDL (ensureSchema): tables/indexes
      // created by scripts/add-cart-tracking.sql as postgres no longer
      // throw 42501 ("must be owner") on every cart sync.
      await ensureSchema(
        'cart-tracking',
        [
          `CREATE TABLE IF NOT EXISTS cart_sessions (
          id SERIAL PRIMARY KEY,
          session_key VARCHAR(64) NOT NULL UNIQUE,
          customer_id INTEGER,
          staff_user_id INTEGER,
          status VARCHAR(20) NOT NULL DEFAULT 'active',
          converted_order_id INTEGER,
          item_count INTEGER NOT NULL DEFAULT 0,
          total_value NUMERIC(14,2) NOT NULL DEFAULT 0,
          first_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_activity_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          converted_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`,
          // Existing installs predate staff identity on carts.
          `ALTER TABLE cart_sessions ADD COLUMN IF NOT EXISTS staff_user_id INTEGER`,
          `CREATE TABLE IF NOT EXISTS cart_session_items (
          id SERIAL PRIMARY KEY,
          cart_session_id INTEGER NOT NULL REFERENCES cart_sessions(id) ON DELETE CASCADE,
          item_key VARCHAR(120) NOT NULL,
          product_id INTEGER,
          product_name TEXT NOT NULL,
          sku VARCHAR(80),
          slug VARCHAR(200),
          quantity INTEGER NOT NULL DEFAULT 1,
          unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
          added_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (cart_session_id, item_key)
        )`,
          `CREATE INDEX IF NOT EXISTS idx_cart_sessions_activity
           ON cart_sessions (last_activity_at DESC)`,
          `CREATE INDEX IF NOT EXISTS idx_cart_sessions_status_activity
           ON cart_sessions (status, last_activity_at DESC)`,
          `CREATE INDEX IF NOT EXISTS idx_cart_session_items_session
           ON cart_session_items (cart_session_id)`,
        ],
        {
          scriptHint:
            'run .\scripts\run-sql.ps1 scripts\add-cart-tracking.sql as postgres, then restart',
        }
      );
      const col = await pool
        .query(
          `SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'cart_sessions'
             AND column_name = 'staff_user_id'`
        )
        .catch(() => ({ rows: [] as any[] }));
      hasStaffColumn = col.rows.length > 0;
      if (!hasStaffColumn) {
        console.warn(
          '[cart-tracking] cart_sessions.staff_user_id missing — run scripts/add-cart-tracking.sql as postgres, then restart; staff carts will show as Guest until then.'
        );
      }
    })();
  }
  return ensurePromise;
}

/**
 * Upsert one cart snapshot. A converted session is never overwritten
 * (the post-order cart clear must not erase the converted record);
 * the client rotates to a fresh session key after ordering.
 */
export async function syncCartSession(input: {
  sessionKey: string;
  customerId: number | null;
  staffUserId?: number | null;
  items: CartTrackItemInput[];
  totalValue: number;
  itemCount: number;
}): Promise<void> {
  await ensureCartTables();
  await withTransaction(async (conn) => {
    const [existing] = await conn.query<any[]>(
      `SELECT id, status FROM cart_sessions WHERE session_key = ? FOR UPDATE`,
      [input.sessionKey]
    );
    if (existing.length && existing[0].status === 'converted') return;

    const status = input.items.length ? 'active' : 'cleared';
    let sessionId: number;
    if (existing.length) {
      sessionId = Number(existing[0].id);
      await conn.query(
        `UPDATE cart_sessions
         SET customer_id = COALESCE(?, customer_id),
             ${hasStaffColumn ? 'staff_user_id = COALESCE(?, staff_user_id),' : ''} status = ?,
             item_count = ?, total_value = ?,
             last_activity_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        hasStaffColumn
          ? [input.customerId, input.staffUserId ?? null, status, input.itemCount, input.totalValue, sessionId]
          : [input.customerId, status, input.itemCount, input.totalValue, sessionId]
      );
    } else {
      const [res] = await conn.query<any>(
        hasStaffColumn
          ? `INSERT INTO cart_sessions (session_key, customer_id, staff_user_id, status, item_count, total_value)
             VALUES (?, ?, ?, ?, ?, ?)`
          : `INSERT INTO cart_sessions (session_key, customer_id, status, item_count, total_value)
             VALUES (?, ?, ?, ?, ?)`,
        hasStaffColumn
          ? [input.sessionKey, input.customerId, input.staffUserId ?? null, status, input.itemCount, input.totalValue]
          : [input.sessionKey, input.customerId, status, input.itemCount, input.totalValue]
      );
      sessionId = Number(res.insertId);
    }

    await conn.query(`DELETE FROM cart_session_items WHERE cart_session_id = ?`, [sessionId]);
    for (const item of input.items) {
      await conn.query(
        `INSERT INTO cart_session_items
           (cart_session_id, item_key, product_id, product_name, sku, slug, quantity, unit_price)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sessionId,
          item.itemKey,
          item.productId,
          item.name,
          item.sku || null,
          item.slug || null,
          item.quantity,
          item.unitPrice,
        ]
      );
    }
  });
}

/** Mark a cart session converted after its order is placed. Best-effort. */
export async function markCartConverted(
  sessionKey: string,
  orderId: number,
  customerId: number | null,
  staffUserId: number | null = null
): Promise<void> {
  await ensureCartTables();
  await query(
    hasStaffColumn
      ? `INSERT INTO cart_sessions (session_key, customer_id, staff_user_id, status, converted_order_id, converted_at)
         VALUES (?, ?, ?, 'converted', ?, CURRENT_TIMESTAMP)
         ON CONFLICT (session_key) DO UPDATE
           SET status = 'converted', converted_order_id = EXCLUDED.converted_order_id,
               customer_id = COALESCE(EXCLUDED.customer_id, cart_sessions.customer_id),
               staff_user_id = COALESCE(EXCLUDED.staff_user_id, cart_sessions.staff_user_id),
               converted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP`
      : `INSERT INTO cart_sessions (session_key, customer_id, status, converted_order_id, converted_at)
         VALUES (?, ?, 'converted', ?, CURRENT_TIMESTAMP)
         ON CONFLICT (session_key) DO UPDATE
           SET status = 'converted', converted_order_id = EXCLUDED.converted_order_id,
               customer_id = COALESCE(EXCLUDED.customer_id, cart_sessions.customer_id),
               converted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP`,
    hasStaffColumn ? [sessionKey, customerId, staffUserId, orderId] : [sessionKey, customerId, orderId]
  );
}

export interface CartSessionRow {
  id: number;
  sessionKey: string;
  customerId: number | null;
  staffUserId: number | null;
  /** 'customer' | 'staff' | null (guest) — whose name is shown. */
  identityType: 'customer' | 'staff' | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  status: CartSessionStatus;
  convertedOrderId: number | null;
  itemCount: number;
  totalValue: number;
  firstSeenAt: string;
  lastActivityAt: string;
  items: Array<{
    productId: number | null;
    name: string;
    sku: string | null;
    slug: string | null;
    quantity: number;
    unitPrice: number;
  }>;
}

function mapRow(r: any): CartSessionRow {
  const items = Array.isArray(r.items) ? r.items : [];
  return {
    id: Number(r.id),
    sessionKey: r.session_key,
    customerId: r.customer_id ? Number(r.customer_id) : null,
    staffUserId: r.staff_user_id ? Number(r.staff_user_id) : null,
    identityType: r.customer_id ? 'customer' : r.staff_user_id ? 'staff' : null,
    customerName: r.customer_name || null,
    customerPhone: r.customer_phone || null,
    customerEmail: r.customer_email || null,
    status: deriveCartStatus({
      storedStatus: r.status,
      convertedOrderId: r.converted_order_id ? Number(r.converted_order_id) : null,
      itemCount: Number(r.item_count || 0),
      lastActivityAt: r.last_activity_at,
    }),
    convertedOrderId: r.converted_order_id ? Number(r.converted_order_id) : null,
    itemCount: Number(r.item_count || 0),
    totalValue: Number(r.total_value || 0),
    firstSeenAt: r.first_seen_at,
    lastActivityAt: r.last_activity_at,
    items: items.map((i: any) => ({
      productId: i.product_id ? Number(i.product_id) : null,
      name: i.product_name,
      sku: i.sku || null,
      slug: i.slug || null,
      quantity: Number(i.quantity || 0),
      unitPrice: Number(i.unit_price || 0),
    })),
  };
}

const sessionSelect = () => `
  SELECT cs.id, cs.session_key, cs.customer_id, ${hasStaffColumn ? 'cs.staff_user_id,' : 'NULL AS staff_user_id,'} cs.status,
         cs.converted_order_id, cs.item_count, cs.total_value,
         cs.first_seen_at, cs.last_activity_at,
         COALESCE(c.name${hasStaffColumn ? ', u.name' : ''}) AS customer_name,
         COALESCE(c.phone${hasStaffColumn ? ', u.phone' : ''}) AS customer_phone,
         COALESCE(c.email${hasStaffColumn ? ', u.email' : ''}) AS customer_email,
         COALESCE(
           (SELECT json_agg(json_build_object(
              'product_id', i.product_id, 'product_name', i.product_name,
              'sku', i.sku, 'slug', i.slug, 'quantity', i.quantity,
              'unit_price', i.unit_price) ORDER BY i.id)
            FROM cart_session_items i WHERE i.cart_session_id = cs.id),
           '[]'::json) AS items
  FROM cart_sessions cs
  LEFT JOIN customers c ON c.id = cs.customer_id
  ${hasStaffColumn ? 'LEFT JOIN users u ON u.id = cs.staff_user_id' : ''}`;

export async function listCartSessions(opts: {
  status?: CartSessionStatus | 'all';
  limit?: number;
}): Promise<CartSessionRow[]> {
  await ensureCartTables();
  const limit = Math.min(200, Math.max(1, opts.limit ?? 100));
  const rows = await queryOrThrow<any[]>(
    `${sessionSelect()} ORDER BY cs.last_activity_at DESC LIMIT ?`,
    [limit * 2]
  );
  const mapped = rows.map(mapRow);
  const filtered =
    !opts.status || opts.status === 'all'
      ? mapped.filter((r) => r.status !== 'cleared')
      : mapped.filter((r) => r.status === opts.status);
  return filtered.slice(0, limit);
}

export interface AbandonedCartSummary {
  abandonedCount: number;
  abandonedValue: number;
  activeCount: number;
  activeValue: number;
  convertedCount: number;
  recent: CartSessionRow[];
}

export async function getAbandonedCartSummary(): Promise<AbandonedCartSummary> {
  await ensureCartTables();
  const rows = await queryOrThrow<any[]>(
    `SELECT
       COUNT(*) FILTER (WHERE status <> 'converted' AND item_count > 0
         AND last_activity_at <= CURRENT_TIMESTAMP - (? || ' minutes')::interval) AS abandoned_count,
       COALESCE(SUM(total_value) FILTER (WHERE status <> 'converted' AND item_count > 0
         AND last_activity_at <= CURRENT_TIMESTAMP - (? || ' minutes')::interval), 0) AS abandoned_value,
       COUNT(*) FILTER (WHERE status <> 'converted' AND item_count > 0
         AND last_activity_at > CURRENT_TIMESTAMP - (? || ' minutes')::interval) AS active_count,
       COALESCE(SUM(total_value) FILTER (WHERE status <> 'converted' AND item_count > 0
         AND last_activity_at > CURRENT_TIMESTAMP - (? || ' minutes')::interval), 0) AS active_value,
       COUNT(*) FILTER (WHERE status = 'converted') AS converted_count
     FROM cart_sessions`,
    [String(ABANDONED_AFTER_MINUTES), String(ABANDONED_AFTER_MINUTES),
     String(ABANDONED_AFTER_MINUTES), String(ABANDONED_AFTER_MINUTES)]
  );
  const r = rows[0] || {};
  const recentRows = await queryOrThrow<any[]>(
    `${sessionSelect()}
     WHERE cs.status <> 'converted' AND cs.item_count > 0
     ORDER BY cs.last_activity_at DESC LIMIT 5`
  );
  return {
    abandonedCount: Number(r.abandoned_count || 0),
    abandonedValue: Number(r.abandoned_value || 0),
    activeCount: Number(r.active_count || 0),
    activeValue: Number(r.active_value || 0),
    convertedCount: Number(r.converted_count || 0),
    recent: recentRows.map(mapRow),
  };
}
