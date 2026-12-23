import { query, queryOne, withTransaction, type DbConnection } from '@/lib/db';
import {
  deriveStatus, invoiceMoney, roundMoney, validatePaymentAmount, PartnerPaymentError,
  allocateHousePaymentFifo, parseLedgerDate,
} from '@/lib/partner-money';

export { deriveStatus, PartnerPaymentError };

// Shared helpers for the Partner House (Purchases & Procurement) module.
// Model: partner_invoices is the invoice HEADER and the single source of
// truth for money (total / paid / due / status). other_house_purchases and
// other_house_sales hold the line items. partner_house_payments is the
// payment log, one row per payment, tied to the header via invoice_id.

export const normName = (s: any) => String(s || '').replace(/\s+/g, ' ').trim();

export async function getInvoiceByNo(invoiceNo: string) {
  return queryOne<any>(`SELECT * FROM partner_invoices WHERE invoice_no = ?`, [invoiceNo]);
}

export async function nextPurchaseInvoiceNo(): Promise<string> {
  const year = new Date().getFullYear();
  for (let i = 0; i < 20; i++) {
    const candidate = `OHP-${year}-${Math.floor(1000 + Math.random() * 9000)}`;
    const exists = await queryOne<any>(`SELECT id FROM partner_invoices WHERE invoice_no = ?`, [candidate]);
    if (!exists) return candidate;
  }
  return `OHP-${year}-${Date.now() % 100000}`;
}

export async function nextSaleInvoiceNo(): Promise<string> {
  const now = new Date();
  const prefix = `OHS-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const row = await queryOne<any>(
    `SELECT COUNT(*)::int AS c FROM partner_invoices WHERE type = 'sale' AND invoice_no LIKE ?`,
    [`${prefix}-%`]
  );
  return `${prefix}-${String((row?.c || 0) + 1).padStart(4, '0')}`;
}

// Distribute a payment across an invoice's lines in id order, keeping each
// line's paid/due/status in step with the header. Runs on the caller's
// transaction connection when given one. Returns how much landed on lines
// (less than `amount` only if line dues had already drifted below the
// header due — the header + payment log stay authoritative).
export async function allocateToLines(
  table: 'other_house_purchases' | 'other_house_sales',
  invoiceId: number,
  amount: number,
  conn?: DbConnection
): Promise<number> {
  const run = async (sql: string, params: any[] = []) =>
    conn ? (await conn.query(sql, params))[0] : query(sql, params);
  const lines = await run(
    `SELECT id, due_amount FROM ${table} WHERE invoice_id = ? AND due_amount > 0 ORDER BY id ASC FOR UPDATE`,
    [invoiceId]
  );
  let remaining = roundMoney(amount);
  let allocated = 0;
  for (const line of lines || []) {
    if (remaining <= 0) break;
    const pay = roundMoney(Math.min(remaining, Number(line.due_amount)));
    if (pay <= 0) continue;
    remaining = roundMoney(remaining - pay);
    allocated = roundMoney(allocated + pay);
    await run(
      `UPDATE ${table}
       SET paid_amount = paid_amount + ?, due_amount = GREATEST(0, due_amount - ?),
           payment_status = CASE WHEN due_amount - ? <= 0.005 THEN 'paid' ELSE 'partially_paid' END,
           paid_at = NOW(), updated_at = NOW()
       WHERE id = ?`,
      [pay, pay, pay, line.id]
    );
  }
  return allocated;
}

// Apply one allocated amount to one locked invoice header + lines + log on
// the caller's transaction connection. `invoice` must already be locked
// (SELECT ... FOR UPDATE) and re-read inside that transaction; `amount`
// must already be validated against its derived due. One payment-log row
// per allocation, reference_no = invoice_no, so the ledger shows exactly
// which invoice each slice settled and balances foot with no double count.
async function applyPaymentToLockedInvoice(
  conn: DbConnection,
  invoice: any,
  amount: number,
  opts: {
    kind: 'purchase_payment' | 'sale_collection';
    paymentMethod?: string | null;
    paymentReference?: string | null;
    notes?: string | null;
    actorName?: string | null;
    actorId: number;
    paymentDate?: string | null; // YYYY-MM-DD; null = now
  }
) {
  const before = invoiceMoney(invoice.total_amount, invoice.paid_amount);
  const after = invoiceMoney(before.total_amount, before.paid_amount + amount);
  await conn.query(
    `UPDATE partner_invoices SET paid_amount = ?, due_amount = ?, payment_status = ?,
       payment_method = COALESCE(?, payment_method), updated_at = NOW() WHERE id = ?`,
    [after.paid_amount, after.due_amount, after.payment_status, opts.paymentMethod || null, invoice.id]
  );
  const allocated = await allocateToLines(
    opts.kind === 'purchase_payment' ? 'other_house_purchases' : 'other_house_sales',
    invoice.id,
    amount,
    conn
  );
  const [inserted] = await conn.query<any>(
    `INSERT INTO partner_house_payments (
       house_name, branch_id, type, purchase_id, sale_id, invoice_id, reference_no,
       product_name, serial_number, amount, payment_method, payment_reference,
       notes, received_by_name, recorded_by, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?::timestamp, NOW()))`,
    [
      invoice.house_name,
      invoice.branch_id,
      opts.kind,
      null,
      null,
      invoice.id,
      invoice.invoice_no,
      null,
      null,
      amount,
      opts.paymentMethod || 'Cash',
      opts.paymentReference || null,
      opts.notes || null,
      opts.actorName || null,
      opts.actorId,
      // Midday stamp: a backdated payment stays on its calendar date in the
      // ledger whatever timezone renders it.
      opts.paymentDate ? `${opts.paymentDate} 12:00:00` : null,
    ]
  );
  return {
    paid_amount: after.paid_amount,
    due_amount: after.due_amount,
    payment_status: after.payment_status,
    amount,
    allocated_to_lines: allocated,
    payment_id: inserted?.insertId ?? null,
  };
}

// Apply a payment (or collection) to an invoice header + lines + log,
// atomically: the header row is locked (SELECT ... FOR UPDATE) and re-read
// inside the transaction, so two concurrent settlements can never both
// pass the due check, and a failure midway rolls back header, lines and
// log together. Overpayment is rejected, never capped — a capped log row
// would make the house ledger disagree with the invoice dues.
// kind: 'purchase_payment' (we pay the house) | 'sale_collection' (house pays us)
export async function applyInvoicePayment(opts: {
  invoice: any;
  amount: number;
  kind: 'purchase_payment' | 'sale_collection';
  paymentMethod?: string | null;
  paymentReference?: string | null;
  notes?: string | null;
  actorName?: string | null;
  actorId: number;
}) {
  const { kind } = opts;
  const invoiceId = Number(opts.invoice?.id);
  if (!invoiceId) throw new PartnerPaymentError('Invoice not found.', 404, 'invoice_not_found');
  // Reject non-positive / non-finite amounts before opening a transaction.
  validatePaymentAmount(opts.amount, Number.MAX_SAFE_INTEGER);

  return withTransaction(async (conn) => {
    const [rows] = await conn.query<any[]>(
      `SELECT * FROM partner_invoices WHERE id = ? FOR UPDATE`,
      [invoiceId]
    );
    const invoice = rows?.[0];
    if (!invoice) throw new PartnerPaymentError('Invoice not found.', 404, 'invoice_not_found');
    const expectedType = kind === 'purchase_payment' ? 'purchase' : 'sale';
    if (invoice.type !== expectedType) {
      throw new PartnerPaymentError(
        kind === 'purchase_payment'
          ? 'This is not a purchase invoice.'
          : 'This is not a sale invoice.',
        400,
        'invoice_type_mismatch'
      );
    }
    // Due is derived from total - paid, not the stored due_amount, so a
    // drifted header self-heals on the next payment instead of compounding.
    const before = invoiceMoney(invoice.total_amount, invoice.paid_amount);
    const amount = validatePaymentAmount(opts.amount, before.due_amount);
    return applyPaymentToLockedInvoice(conn, invoice, amount, opts);
  });
}

// House-level payment, independent of any single invoice: pay a house what
// we owe it (direction 'pay', open purchase dues) or collect what it owes
// us ('collect', open sale dues). The amount is allocated FIFO — oldest
// open invoice first — updating each header, its lines and one payment-log
// row per allocation, all in one transaction with every open invoice of
// that direction locked, so a concurrent settle can never double-spend a
// due. Overpaying the house's total due for that direction is rejected.
export async function applyHousePayment(opts: {
  houseName: string;
  direction: 'pay' | 'collect';
  amount: number;
  paymentMethod?: string | null;
  paymentReference?: string | null;
  notes?: string | null;
  paymentDate?: string | null; // YYYY-MM-DD; null/empty = today (now)
  actorName?: string | null;
  actorId: number;
}) {
  const houseKey = normName(opts.houseName);
  if (!houseKey) throw new PartnerPaymentError('Partner house is required.', 400, 'house_required');
  if (opts.direction !== 'pay' && opts.direction !== 'collect') {
    throw new PartnerPaymentError('Direction must be "pay" or "collect".', 400, 'invalid_direction');
  }
  validatePaymentAmount(opts.amount, Number.MAX_SAFE_INTEGER);
  let paymentDate: string | null = null;
  if (opts.paymentDate) {
    const dt = parseLedgerDate(String(opts.paymentDate), 'Payment date');
    const today = new Date();
    today.setHours(23, 59, 59, 999);
    if (dt.getTime() > today.getTime()) {
      throw new PartnerPaymentError('Payment date cannot be in the future.', 400, 'invalid_date');
    }
    paymentDate = String(opts.paymentDate);
  }
  const type = opts.direction === 'pay' ? 'purchase' : 'sale';
  const kind = opts.direction === 'pay' ? 'purchase_payment' : 'sale_collection';

  return withTransaction(async (conn) => {
    // Canonical house spelling from the directory when registered; an
    // unregistered house that only exists on invoices can still be paid.
    const [houseRows] = await conn.query<any[]>(
      `SELECT name FROM partner_houses
       WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = lower(?)`,
      [houseKey]
    );
    const [invoices] = await conn.query<any[]>(
      `SELECT * FROM partner_invoices
       WHERE type = ? AND lower(regexp_replace(house_name, '\\s+', ' ', 'g')) = lower(?)
         AND total_amount - paid_amount > 0.005
       ORDER BY created_at ASC, id ASC
       FOR UPDATE`,
      [type, houseKey]
    );
    if (!houseRows?.[0] && !(invoices || []).length) {
      // Distinguish unknown house from a known house with nothing due:
      // check for any invoice of either type before declaring it unknown.
      const [anyRows] = await conn.query<any[]>(
        `SELECT id FROM partner_invoices
         WHERE lower(regexp_replace(house_name, '\\s+', ' ', 'g')) = lower(?) LIMIT 1`,
        [houseKey]
      );
      if (!anyRows?.length) {
        throw new PartnerPaymentError(`Partner house "${houseKey}" was not found.`, 404, 'house_not_found');
      }
    }
    const plan = allocateHousePaymentFifo(invoices || [], opts.amount, opts.direction);
    const byId = new Map((invoices || []).map((inv: any) => [Number(inv.id), inv]));
    const notePrefix = opts.direction === 'pay' ? 'House payment' : 'House collection';
    const notes = opts.notes ? `${notePrefix} — ${opts.notes}` : notePrefix;
    const allocations = [];
    for (const alloc of plan.allocations) {
      const result = await applyPaymentToLockedInvoice(conn, byId.get(alloc.invoice_id), alloc.amount, {
        kind,
        paymentMethod: opts.paymentMethod,
        paymentReference: opts.paymentReference,
        notes,
        actorName: opts.actorName,
        actorId: opts.actorId,
        paymentDate,
      });
      allocations.push({ ...alloc, payment_id: result.payment_id });
    }
    return {
      house_name: houseRows?.[0]?.name || invoices?.[0]?.house_name || houseKey,
      direction: opts.direction,
      amount: plan.amount,
      total_due_before: plan.total_due,
      remaining_due: plan.remaining_due,
      allocations,
    };
  });
}

// Expand a purchased product into one serial per unit. Purchases are stored
// as one line per unit (quantity 1, its own serial), grouped under the
// product on the invoice. Accepts an explicit serial list, a single serial
// for quantity 1, or a range like 'GEN-X-001-010'.
export function resolveUnitSerials(serialNumber: string, serialNumbers: string[], quantity: number): string[] {
  if (serialNumbers.length === quantity) return serialNumbers;
  if (quantity === 1) return [serialNumber || serialNumbers[0] || ''];
  const m = (serialNumber || '').match(/^(.*-)(\d+)-(\d+)$/);
  if (m) {
    const start = parseInt(m[2], 10);
    const end = parseInt(m[3], 10);
    if (end - start + 1 === quantity) {
      const width = m[2].length;
      return Array.from({ length: quantity }, (_, i) => `${m[1]}${String(start + i).padStart(width, '0')}`);
    }
  }
  const base = serialNumbers[0] || serialNumber;
  return Array.from({ length: quantity }, (_, i) => serialNumbers[i] || `${base}-${i + 1}`);
}

// Expand a stored serial field back into the per-unit serial list: a stored
// comma list, a range (GEN-X-001-010), or a single serial.
export function expandSerialField(serialField: string | null | undefined, quantity: number): string[] {
  const raw = String(serialField || '').trim();
  if (!raw) return [];
  if (raw.includes(',')) return raw.split(',').map((s) => s.trim()).filter(Boolean);
  return resolveUnitSerials(raw, [], Math.max(1, quantity || 1));
}

// ---------------------------------------------------------------------------
// Stock / serial model (one physical unit, sellable once)
//
// A partner-house purchase line with status 'in_stock' IS the sellable unit:
// POS lists it as its own item and the partner-sale picker offers it. The
// same unit must therefore NOT also sit in regular inventory quantity or as
// an 'available' product_serial — that listed one unit twice and let it be
// sold twice (once as the other-house item, once as regular stock, neither
// sale clearing the other). So purchases never add inventory quantity; the
// serial is registered as 'reserved' (findable in the Serial Directory, but
// not offered by POS regular serial pickers / storefront stock). Selling the
// unit (partner sale) flips reserved -> sold; deleting the purchase removes
// the reserved serial. Legacy lines that DID add inventory are recognised by
// their inventory_transactions row (reference_type='other_house_purchase')
// and reversed/deducted against inventory exactly once.
// ---------------------------------------------------------------------------

/** Error with an HTTP status, thrown inside stock transactions. */
export class PartnerStockError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Advisory-lock key serialising every other-house stock mutation (purchase
 * create/delete, sale create/delete) so invoice-number generation, serial
 * conflict checks and status flips cannot interleave. POS does not take this
 * lock; its own status check is the residual guard there.
 */
export const PARTNER_STOCK_LOCK_KEY = 727100;

export async function lockPartnerStock(conn: DbConnection) {
  await conn.query(`SELECT pg_advisory_xact_lock(?)`, [PARTNER_STOCK_LOCK_KEY]);
}

/**
 * Strict per-unit serial validation for purchase/sale input. Unlike
 * resolveUnitSerials (kept for expanding stored fields), this never invents
 * serials: an explicit list must have exactly `quantity` non-blank entries,
 * a comma list or a range (GEN-X-001-010) must expand to exactly `quantity`,
 * and a lone serial is only valid for quantity 1.
 */
export function validateUnitSerials(
  serialNumber: string,
  serialNumbers: string[],
  quantity: number
): { serials: string[] } | { error: string } {
  const list = (serialNumbers || []).map((s) => String(s || '').trim());
  let serials: string[];
  if (list.length > 0) {
    if (list.some((s) => !s)) return { error: 'Every unit needs a serial number (no blanks).' };
    serials = list;
  } else {
    const raw = String(serialNumber || '').trim();
    if (!raw) return { error: 'Every product needs serial numbers (one per unit).' };
    if (raw.includes(',')) {
      serials = raw.split(',').map((s) => s.trim()).filter(Boolean);
    } else if (quantity === 1) {
      serials = [raw];
    } else {
      const m = raw.match(/^(.*-)(\d+)-(\d+)$/);
      const start = m ? parseInt(m[2], 10) : NaN;
      const end = m ? parseInt(m[3], 10) : NaN;
      if (!m || end - start + 1 !== quantity) {
        return {
          error: `Quantity is ${quantity} but only one serial was given. Provide one serial per unit (or a range covering ${quantity} units).`,
        };
      }
      const width = m[2].length;
      serials = Array.from({ length: quantity }, (_, i) => `${m[1]}${String(start + i).padStart(width, '0')}`);
    }
  }
  if (serials.length !== quantity) {
    return { error: `Quantity is ${quantity} but ${serials.length} serial number(s) were given — one serial per unit is required.` };
  }
  if (serials.some((s) => s.length > 100)) {
    return { error: 'A serial number is longer than 100 characters.' };
  }
  if (serials.join(', ').length > 255) {
    return { error: 'Too many/long serials for one invoice line — split this product across multiple lines.' };
  }
  return { serials };
}

let ensurePromise: Promise<void> | null = null;

/**
 * Create partner_invoices (and the invoice link columns) if a fresh database
 * does not have them yet. Runs as the app user: creating a missing table is
 * fine, but ALTERs on pre-existing postgres-owned tables may be denied — each
 * statement is best-effort so an already-migrated DB (demo script /
 * scripts/fix-partner-invoices-permissions.sql) is unaffected. If the table
 * exists but the app user has no grant, queries still fail and that grants
 * script must be run as postgres; code cannot grant itself access.
 */
export function ensurePartnerInvoiceTables(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const stmts = [
        `CREATE TABLE IF NOT EXISTS partner_invoices (
           id SERIAL PRIMARY KEY,
           invoice_no VARCHAR(50) NOT NULL UNIQUE,
           type VARCHAR(20) NOT NULL DEFAULT 'purchase',
           house_name VARCHAR(150) NOT NULL,
           house_contact VARCHAR(100),
           house_phone VARCHAR(50),
           house_address TEXT,
           branch_id INTEGER NOT NULL DEFAULT 1,
           total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
           paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
           due_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
           is_lend SMALLINT NOT NULL DEFAULT 1,
           payment_status VARCHAR(30) NOT NULL DEFAULT 'lend',
           payment_method VARCHAR(50),
           payment_reference VARCHAR(100),
           notes TEXT,
           created_by INTEGER NOT NULL DEFAULT 1,
           created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
           updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
         )`,
        `ALTER TABLE other_house_purchases ADD COLUMN IF NOT EXISTS invoice_no VARCHAR(50)`,
        `ALTER TABLE other_house_purchases ADD COLUMN IF NOT EXISTS invoice_id INTEGER`,
        `ALTER TABLE other_house_sales ADD COLUMN IF NOT EXISTS invoice_id INTEGER`,
        `ALTER TABLE partner_house_payments ADD COLUMN IF NOT EXISTS invoice_id INTEGER`,
      ];
      for (const sql of stmts) {
        try {
          await query(sql);
        } catch (err: any) {
          console.warn('ensurePartnerInvoiceTables (non-fatal):', err?.message || err);
        }
      }
    })();
  }
  return ensurePromise;
}

// Register purchased units in the central serial registry (product_serials)
// as 'reserved' — see the stock model above. A serial left 'sold' by an
// earlier life may be bought back and is re-registered; a serial that is
// still live (available/reserved/rma/damaged) is a duplicate and throws
// instead of being silently skipped while stock was added anyway.
export async function registerPurchaseSerials(
  productId: number,
  branchId: number,
  serials: string[],
  conn?: DbConnection,
  status: string = 'reserved'
) {
  for (const s of serials) {
    if (!s) continue;
    const sql = `INSERT INTO product_serials (product_id, branch_id, serial_number, status)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (serial_number) DO UPDATE
         SET product_id = EXCLUDED.product_id, branch_id = EXCLUDED.branch_id,
             status = EXCLUDED.status, order_id = NULL, order_item_id = NULL,
             sold_at = NULL, updated_at = NOW()
         WHERE product_serials.status = 'sold'`;
    const res: any = conn ? (await conn.query(sql, [productId, branchId, s, status]))[0] : await query(sql, [productId, branchId, s, status]);
    if (!res?.affectedRows) {
      throw new PartnerStockError(409, `Serial number ${s} is already registered in stock and cannot be purchased again.`);
    }
  }
}

// Remove serials a deleted purchase had registered. Only rows still in a
// pre-sale state and (when given) matching the line's product/branch are
// touched, so a legacy serial collision with regular stock is never deleted.
export async function unregisterPurchaseSerials(
  serials: string[],
  opts: { productId?: number | null; branchId?: number | null; conn?: DbConnection } = {}
) {
  for (const s of serials) {
    if (!s) continue;
    let sql = `DELETE FROM product_serials WHERE serial_number = ? AND status IN ('reserved', 'available')`;
    const params: any[] = [s];
    if (opts.productId) {
      sql += ` AND product_id = ?`;
      params.push(opts.productId);
    }
    if (opts.branchId) {
      sql += ` AND branch_id = ?`;
      params.push(opts.branchId);
    }
    if (opts.conn) await opts.conn.query(sql, params);
    else await query(sql, params);
  }
}
