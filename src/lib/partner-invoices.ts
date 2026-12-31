import { ensureSchema, query, queryOne, withTransaction, type DbConnection } from '@/lib/db';
import { isLineFullySold, reconcileAddQty, remainingSerials, serialKey } from '@/lib/partner-stock-shared';
import {
  deriveStatus, invoiceMoney, roundMoney, validatePaymentAmount, PartnerPaymentError,
  allocateHousePaymentFifo, validateHousePaymentDate, planLineAllocation, validateInitialPaid,
} from '@/lib/partner-money';
import {
  catalogueSlug, catalogueSku, normalizeCatalogueName, uniqueCatalogueValue,
} from '@/lib/catalogue-link-shared';

export { deriveStatus, PartnerPaymentError, roundMoney, validateInitialPaid };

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
// line's paid/due/status in step with the header. Each line's due is
// DERIVED from its total - paid (clamped at 0), never the stored
// due_amount, and cancelled/returned lines take no money — see
// planLineAllocation. Runs on the caller's transaction connection when
// given one. Returns how much landed on lines (less than `amount` only
// if derived line dues had already drifted below the header due — the
// header + payment log stay authoritative).
export async function allocateToLines(
  table: 'other_house_purchases' | 'other_house_sales',
  invoiceId: number,
  amount: number,
  conn?: DbConnection
): Promise<number> {
  const run = async (sql: string, params: any[] = []) =>
    conn ? (await conn.query(sql, params))[0] : query(sql, params);
  const totalCol = table === 'other_house_purchases' ? 'total_cost' : 'total_amount';
  const lines = await run(
    `SELECT id, ${totalCol} AS total_amount, paid_amount, status
     FROM ${table} WHERE invoice_id = ? ORDER BY id ASC FOR UPDATE`,
    [invoiceId]
  );
  let allocated = 0;
  for (const alloc of planLineAllocation(lines || [], amount)) {
    allocated = roundMoney(allocated + alloc.amount);
    await run(
      `UPDATE ${table}
       SET paid_amount = ?, due_amount = ?, payment_status = ?,
           paid_at = NOW(), updated_at = NOW()
       WHERE id = ?`,
      [alloc.paid_after, alloc.due_after, alloc.payment_status, alloc.id]
    );
  }
  return allocated;
}

/** partner_house_payments.payment_date (activity/display date) may not
 *  exist yet on a postgres-owned table the app cannot ALTER; probe the
 *  catalog so inserts/selects degrade instead of failing. created_at is
 *  always the input timestamp and drives ledger sequence. */
export async function hasPaymentDateColumn(conn?: DbConnection): Promise<boolean> {
  const sql = `SELECT 1 AS ok FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'partner_house_payments'
                 AND column_name = 'payment_date' LIMIT 1`;
  try {
    const rows = conn ? (await conn.query<any[]>(sql))[0] : await query<any[]>(sql);
    return !!(rows && rows.length);
  } catch {
    return false;
  }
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
       payment_method = COALESCE(?, payment_method),
       payment_reference = COALESCE(?, payment_reference), updated_at = NOW() WHERE id = ?`,
    [after.paid_amount, after.due_amount, after.payment_status,
     opts.paymentMethod || null, opts.paymentReference || null, invoice.id]
  );
  const allocated = await allocateToLines(
    opts.kind === 'purchase_payment' ? 'other_house_purchases' : 'other_house_sales',
    invoice.id,
    amount,
    conn
  );
  // created_at is ALWAYS the input timestamp (NOW()) — the ledger sorts
  // strictly by input time, latest input last. The chosen calendar date
  // is stored separately in payment_date (display/filter only); without
  // that column a backdated date cannot be kept without corrupting the
  // input sequence, so it is dropped rather than stamped into created_at.
  const withPaymentDate = await hasPaymentDateColumn(conn);
  const [inserted] = await conn.query<any>(
    `INSERT INTO partner_house_payments (
       house_name, branch_id, type, purchase_id, sale_id, invoice_id, reference_no,
       product_name, serial_number, amount, payment_method, payment_reference,
       notes, received_by_name, recorded_by${withPaymentDate ? ', payment_date' : ''}, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${withPaymentDate ? ', ?::date' : ''}, NOW())`,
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
      ...(withPaymentDate ? [opts.paymentDate || null] : []),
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
    if (invoice.approval_status === 'pending') {
      throw new PartnerPaymentError('This invoice is waiting for approval — payment can be recorded after approval.', 409, 'approval_pending');
    }
    if (invoice.approval_status === 'rejected') {
      throw new PartnerPaymentError('This invoice was rejected.', 409, 'approval_rejected');
    }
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
    // Future check against Dhaka today, not server-local today: a UTC
    // server would otherwise reject Dhaka-today for six hours a day.
    // Activity/display date only. created_at stays NOW() (input time) in
    // applyPaymentToLockedInvoice, so sequence is strict input order even
    // for a backdated payment entered last.
    paymentDate = validateHousePaymentDate(opts.paymentDate);
  }
  // Tables/columns (partner_invoices, payment invoice_id/payment_date)
  // must exist before the transaction locks/updates them, whichever
  // route called us. Cached after first success.
  await ensurePartnerInvoiceTables();
  const type = opts.direction === 'pay' ? 'purchase' : 'sale';
  const kind = opts.direction === 'pay' ? 'purchase_payment' : 'sale_collection';

  return withTransaction(async (conn) => {
    // Serialise against purchase/sale create, approval and full edit
    // (all hold lockPartnerStock): without it a concurrent older
    // invoice — created in a long transaction (created_at = its start)
    // or pending approval — could commit/approve mid-allocation and
    // FIFO would pay a newer invoice ahead of the oldest due.
    await lockPartnerStock(conn);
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
         AND COALESCE(approval_status, 'approved') = 'approved'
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
// Purchasing from a house ALWAYS changes the internal inventory number,
// synced with the website or not: branch quantity added, serials
// 'available', marked by an inventory_transactions row
// (reference_type='other_house_purchase', reference_id = purchase line
// id, quantity = units counted). Stock report and admin stock reflect
// it immediately; the website shows the updated number/status only for
// products synced with the website (others show custom status/number).
// The unit is listed once — as the regular product (POS other-house
// listing skips inventory-counted lines) — and every sale path deducts
// the inventory exactly once, flips the serial to 'sold' and flips the
// purchase line to 'sold' when its last unit goes (markPartnerSerialsSold).
// Deleting the purchase reverses the marker quantity; deleting a sale
// restores what it deducted.
//
// Legacy lines created before house purchases always counted (no
// catalogue product, or a legacy addToInventory: false) may not be
// counted yet: serials stay 'reserved' on the invoice line. New
// purchases/approvals/edits always count; addToInventory: false is
// ignored everywhere now.
// A POS sale never sells around inventory — on auto-link it first
// registers the line's remaining units into the purchase branch's
// inventory (ensureOtherHouseLineInventory), then deducts the sold
// unit under the same availability guard as regular stock, so the net
// inventory is exactly the units still on hand. Payable/ledger
// tracking is identical either way.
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

export function ensurePartnerInvoiceTables(): Promise<boolean> {
  // Catalog-checked best-effort DDL (ensureSchema): ALTERs on
  // postgres-owned tables no longer throw/log 42501 per request; one
  // warning with the grants-script hint instead. If the table exists
  // but the app user has no grant, queries still fail and that script
  // must be run as postgres; code cannot grant itself access.
  return ensureSchema(
    'partner-invoices',
    [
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
      `ALTER TABLE partner_house_payments ADD COLUMN IF NOT EXISTS payment_date DATE`,
    ],
    {
      scriptHint:
        'run .\scripts\run-sql.ps1 scripts\fix-partner-invoices-permissions.sql as postgres, then restart',
    }
  );
}

export interface CatalogueLinkInput {
  productName: string;
  productBrand?: string | null;
  productCategory?: string | null;
  productModel?: string | null;
  unitCost?: number | null;
  sellingPrice?: number | null;
  warrantyPeriod?: string | null;
  /** Stable SKU seed, e.g. the other-house line id when one exists. */
  skuHint?: string | null;
  /** Manual website status for a newly created product. */
  stockStatus?: string;
  /** 'draft' keeps a newly created product off the website until approval. */
  status?: 'published' | 'draft';
  createdBy?: number | null;
}

const clipTo = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

/** Find a brand/category by exact (normalised) name, creating it if absent. */
async function ensureBrandOrCategory(
  conn: DbConnection,
  table: 'brands' | 'categories',
  rawName: string | null | undefined,
  fallback: string
): Promise<number> {
  const name = clipTo(rawName, 100) || fallback;
  await conn.query(`SELECT pg_advisory_xact_lock(hashtext(?))`, [`catalogue-${table}:${normalizeCatalogueName(name)}`]);
  const [found] = await conn.query<any[]>(
    table === 'categories'
      ? `SELECT id, parent_id FROM categories
         WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = ?
         ORDER BY id LIMIT 1`
      : `SELECT id FROM brands
         WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = ?
         ORDER BY id LIMIT 1`,
    [normalizeCatalogueName(name)]
  );
  if (found?.length) {
    if (table === 'categories') {
      // A brand name is never a category: legacy brand leaf -> its true
      // parent; a root named after a brand -> Uncategorized.
      const [brandMatch] = await conn.query<any[]>(
        `SELECT id FROM brands WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = ? LIMIT 1`,
        [normalizeCatalogueName(name)]
      );
      if (brandMatch?.length) {
        return found[0].parent_id
          ? Number(found[0].parent_id)
          : ensureBrandOrCategory(conn, 'categories', fallback, fallback);
      }
    }
    return Number(found[0].id);
  }
  if (table === 'categories' && normalizeCatalogueName(name) !== normalizeCatalogueName(fallback)) {
    const [brandMatch] = await conn.query<any[]>(
      `SELECT id FROM brands WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = ? LIMIT 1`,
      [normalizeCatalogueName(name)]
    );
    if (brandMatch?.length) return ensureBrandOrCategory(conn, 'categories', fallback, fallback);
  }
  const base = catalogueSlug(name);
  const [slugs] = await conn.query<any[]>(
    `SELECT slug FROM ${table} WHERE slug = ? OR slug LIKE ?`, [base, `${base}-%`]
  );
  const slug = uniqueCatalogueValue(base, (slugs || []).map((r: any) => r.slug), 120);
  const [ins] = await conn.query<any>(
    `INSERT INTO ${table} (name, slug) VALUES (?, ?)`, [name, slug]
  );
  if (!ins?.insertId) throw new PartnerStockError(500, `Could not create ${table.slice(0, -1)} "${name}".`);
  return Number(ins.insertId);
}

/**
 * Resolve a partner-house item to a catalogue product, never blocking:
 * exact normalised name match first (published preferred, brand match
 * breaks ties), otherwise create the product (and its brand/category
 * when missing) from the purchase-line details. Runs on the caller's
 * transaction connection; an advisory lock on the normalised name stops
 * two tills/purchases creating the same product twice.
 */
export async function ensureCatalogueProduct(
  conn: DbConnection,
  input: CatalogueLinkInput
): Promise<{ productId: number; created: boolean }> {
  const name = clipTo(input.productName, 255);
  if (!name) throw new PartnerStockError(400, 'Every product needs a name.');
  const key = normalizeCatalogueName(name);
  await conn.query(`SELECT pg_advisory_xact_lock(hashtext(?))`, [`catalogue-product:${key}`]);

  const brandName = clipTo(input.productBrand, 100);
  const [matches] = await conn.query<any[]>(
    `SELECT p.id FROM products p
     LEFT JOIN brands b ON b.id = p.brand_id
     WHERE lower(regexp_replace(p.name, '\\s+', ' ', 'g')) = ?
     ORDER BY (CASE WHEN ? <> '' AND lower(regexp_replace(COALESCE(b.name, ''), '\\s+', ' ', 'g')) = ? THEN 0 ELSE 1 END),
              (CASE WHEN p.status = 'published' THEN 0 ELSE 1 END), p.id
     LIMIT 1`,
    [key, normalizeCatalogueName(brandName), normalizeCatalogueName(brandName)]
  );
  if (matches?.length) return { productId: Number(matches[0].id), created: false };

  const brandId = await ensureBrandOrCategory(conn, 'brands', brandName, 'Generic');
  const categoryId = await ensureBrandOrCategory(conn, 'categories', input.productCategory, 'Uncategorized');
  const unitCost = Math.max(0, Number(input.unitCost) || 0);
  const sellingPrice = Number(input.sellingPrice) > 0
    ? Number(input.sellingPrice)
    : Math.round(unitCost * 1.08);

  const slugBase = catalogueSlug(name, 200);
  const [slugs] = await conn.query<any[]>(
    `SELECT slug FROM products WHERE slug = ? OR slug LIKE ?`, [slugBase, `${slugBase}-%`]
  );
  const slug = uniqueCatalogueValue(slugBase, (slugs || []).map((r: any) => r.slug), 255);
  const skuBase = catalogueSku(input.skuHint || name);
  const [skus] = await conn.query<any[]>(
    `SELECT sku FROM products WHERE upper(sku) = ? OR upper(sku) LIKE ?`,
    [skuBase, `${skuBase}-%`]
  );
  const sku = uniqueCatalogueValue(skuBase, (skus || []).map((r: any) => r.sku), 100);

  // Only Dec-3 dump columns: sync/custom-stock columns may be absent on a
  // DB where their ensure was refused, and their defaults are correct here.
  const [ins] = await conn.query<any>(
    `INSERT INTO products (
       name, slug, sku, model, brand_id, category_id, warranty_period,
       status, stock_status, purchase_cost, avg_cost, selling_price,
       min_selling_price, created_by
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      name, slug, sku, clipTo(input.productModel, 100) || null,
      brandId, categoryId,
      clipTo(input.warrantyPeriod, 80) || '1 Year Official Warranty',
      input.status === 'draft' ? 'draft' : 'published',
      clipTo(input.stockStatus, 50) || 'In Stock',
      unitCost, unitCost, sellingPrice,
      unitCost ? Math.round(unitCost * 105) / 100 : 0,
      input.createdBy || null,
    ]
  );
  if (!ins?.insertId) throw new PartnerStockError(500, `Could not create catalogue product "${name}".`);
  return { productId: Number(ins.insertId), created: true };
}

/**
 * Auto-link an existing other-house purchase line that has no catalogue
 * product: exact-name match or a newly created product, written back to
 * the line. Money/payable fields are never touched — the house is still
 * owed the purchase due until settled.
 */
export async function linkOtherHouseLine(
  conn: DbConnection,
  oh: any,
  opts: { createdBy?: number | null; stockStatus?: string; status?: 'published' | 'draft' } = {}
): Promise<{ productId: number; created: boolean }> {
  if (oh.product_id) return { productId: Number(oh.product_id), created: false };
  const { productId, created } = await ensureCatalogueProduct(conn, {
    productName: oh.product_name,
    productBrand: oh.product_brand,
    productCategory: oh.product_category,
    productModel: oh.product_model,
    unitCost: Number(oh.unit_cost) || 0,
    sellingPrice: Number(oh.selling_price) || null,
    warrantyPeriod: oh.warranty_period,
    skuHint: `OH-${oh.id}`,
    stockStatus: opts.stockStatus,
    status: opts.status,
    createdBy: opts.createdBy,
  });
  await conn.query(
    `UPDATE other_house_purchases SET product_id = ?, updated_at = NOW() WHERE id = ?`,
    [productId, oh.id]
  );
  oh.product_id = productId;
  return { productId, created };
}

// Register purchased units in the central serial registry (product_serials)
// — 'available' for inventory-counted purchases, 'reserved' otherwise. A serial left 'sold' by an
// earlier life may be bought back and is re-registered; a serial that is
// still live (available/reserved/rma/damaged) is a duplicate and throws
// instead of being silently skipped while stock was added anyway.
export async function registerPurchaseSerials(
  productId: number,
  branchId: number,
  serials: string[],
  conn?: DbConnection,
  status: string = 'available'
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

/**
 * Add a partner purchase line's units to branch inventory and write the
 * marker transaction that every reversal/deduction keys off. Locks the
 * inventory row first (no unique index on product_id+branch_id in the
 * Dec-3 schema, so no ON CONFLICT upsert).
 */
export async function addPurchaseInventory(
  conn: DbConnection,
  opts: { lineId: number; productId: number; branchId: number; quantity: number; unitCost: number; userId: number; invoiceNo: string; houseName: string }
) {
  const [invRows] = await conn.query<any[]>(
    `SELECT id FROM inventory WHERE product_id = ? AND branch_id = ? ORDER BY id FOR UPDATE`,
    [opts.productId, opts.branchId]
  );
  if (invRows.length) {
    await conn.query(
      `UPDATE inventory SET quantity = quantity + ?, updated_at = NOW() WHERE id = ?`,
      [opts.quantity, invRows[0].id]
    );
  } else {
    await conn.query(
      `INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level) VALUES (?, ?, ?, 0, 5)`,
      [opts.productId, opts.branchId, opts.quantity]
    );
  }
  await conn.query(
    `INSERT INTO inventory_transactions (product_id, branch_id, transaction_type, quantity, reference_type, reference_id, unit_cost, notes, created_by)
     VALUES (?, ?, 'purchase_receipt', ?, 'other_house_purchase', ?, ?, ?, ?)`,
    [opts.productId, opts.branchId, opts.quantity, opts.lineId, opts.unitCost,
     `Partner purchase ${opts.invoiceNo} from ${opts.houseName}`, opts.userId]
  );
}

/** Units of a purchase line already counted in inventory (marker sum). */
export async function purchaseInventoryCountedQty(conn: DbConnection, lineId: number): Promise<number> {
  const [rows] = await conn.query<any[]>(
    `SELECT COALESCE(SUM(quantity), 0) AS qty FROM inventory_transactions
     WHERE reference_type = 'other_house_purchase' AND reference_id = ?`,
    [lineId]
  );
  return Number(rows?.[0]?.qty || 0);
}

/**
 * Make a partner purchase line's remaining units real branch inventory
 * before a POS sale deducts from it. New purchases are counted at
 * purchase/approval time, so this is a no-op for them; a legacy
 * unlinked / legacy not-counted line is counted here instead —
 * remaining serials registered 'available' at the purchase branch and
 * the unsold quantity added with the marker transaction — so the sale
 * that follows deducts under the normal availability guard and the net
 * inventory is the units still on hand. Throws when the chosen unit is
 * already sold / not at this branch, so no stock means no sale.
 * Caller holds the transaction (and the line row lock).
 */
export async function ensureOtherHouseLineInventory(
  conn: DbConnection,
  oh: any,
  opts: { userId: number; chosenSerial?: string | null }
): Promise<{ countedQty: number; addedQty: number; remainingSerials: string[] }> {
  if (!oh.product_id) {
    throw new PartnerStockError(409, `Other-house item "${oh.product_name}" has no catalogue product yet.`);
  }
  const productId = Number(oh.product_id);
  const branchId = Number(oh.branch_id);
  const lineQty = Math.max(1, Number(oh.quantity || 1));
  const serials = expandSerialField(oh.serial_number, lineQty);
  const remaining = serials.length
    ? remainingSerials(serials, await soldSerialKeys(conn, oh))
    : [];
  if (opts.chosenSerial && serials.length &&
      !remaining.some((s) => serialKey(s) === serialKey(opts.chosenSerial!))) {
    throw new PartnerStockError(
      409,
      `Serial "${opts.chosenSerial}" of "${oh.product_name}" is already sold or unavailable — nothing was sold.`
    );
  }
  const remainingCount = serials.length ? remaining.length : lineQty;
  if (remainingCount < 1) {
    throw new PartnerStockError(409, `Other-house item "${oh.product_name}" has no units left in stock.`);
  }

  const countedQty = await purchaseInventoryCountedQty(conn, oh.id);
  const addQty = reconcileAddQty(lineQty, lineQty - remainingCount, countedQty);
  if (addQty < 1) return { countedQty, addedQty: 0, remainingSerials: remaining };

  // Register every remaining unit at the purchase branch. A registry
  // row left 'reserved' by the not-counted line (or a pending sale)
  // becomes 'available' now that inventory backs it; a unit sitting at
  // another branch or in RMA/damaged cannot be sold from here.
  if (remaining.length) {
    const [registry] = await conn.query<any[]>(
      `SELECT id, product_id, branch_id, serial_number, status FROM product_serials
       WHERE lower(serial_number) IN (${remaining.map(() => 'lower(?)').join(',')}) FOR UPDATE`,
      remaining
    );
    const byKey = new Map<string, any>(
      (registry || []).map((r: any) => [serialKey(r.serial_number), r])
    );
    for (const serial of remaining) {
      const reg = byKey.get(serialKey(serial));
      if (!reg) {
        await conn.query(
          `INSERT INTO product_serials (product_id, branch_id, serial_number, status)
           VALUES (?, ?, ?, 'available')`,
          [productId, branchId, serial]
        );
      } else if (reg.status === 'available' || reg.status === 'reserved') {
        if (Number(reg.branch_id) !== branchId) {
          throw new PartnerStockError(
            409,
            `Serial "${serial}" is in stock at a different branch — it cannot be sold from this branch.`
          );
        }
        await conn.query(
          `UPDATE product_serials SET product_id = ?, branch_id = ?, status = 'available', updated_at = NOW()
           WHERE id = ?`,
          [productId, branchId, reg.id]
        );
      } else {
        throw new PartnerStockError(
          409,
          `Serial "${serial}" is ${reg.status} and cannot be sold — nothing was sold.`
        );
      }
    }
  }

  await addPurchaseInventory(conn, {
    lineId: oh.id,
    productId,
    branchId,
    quantity: addQty,
    unitCost: Number(oh.unit_cost || 0),
    userId: opts.userId,
    invoiceNo: oh.invoice_no || oh.tracking_number || `OH-${oh.id}`,
    houseName: oh.house_name,
  });
  return { countedQty: countedQty + addQty, addedQty: addQty, remainingSerials: remaining };
}

async function partnerLinesForSerials(conn: DbConnection, serials: string[], statuses: string[]) {
  if (!serials.length) return [];
  const keys = new Set(serials.map(serialKey));
  const [lines] = await conn.query<any[]>(
    `SELECT * FROM other_house_purchases WHERE status IN (${statuses.map(() => '?').join(',')}) ORDER BY id FOR UPDATE`,
    statuses
  );
  return (lines || []).filter((l: any) =>
    expandSerialField(l.serial_number, Number(l.quantity || 1)).some((x) => keys.has(serialKey(x)))
  );
}

async function soldSerialKeys(conn: DbConnection, line: any): Promise<Set<string>> {
  const serials = expandSerialField(line.serial_number, Number(line.quantity || 1));
  const sold = new Set<string>();
  if (!serials.length) return sold;
  const [registry] = await conn.query<any[]>(
    `SELECT serial_number FROM product_serials
     WHERE status = 'sold' AND lower(serial_number) IN (${serials.map(() => 'lower(?)').join(',')})`,
    serials
  );
  for (const r of registry || []) sold.add(serialKey(r.serial_number));
  const lineCreated = new Date(line.created_at).getTime() || 0;
  const [sales] = await conn.query<any[]>(
    `SELECT serial_number, quantity, created_at FROM other_house_sales WHERE status = 'completed'`
  );
  for (const r of sales || []) {
    if ((new Date(r.created_at).getTime() || 0) <= lineCreated) continue;
    for (const x of expandSerialField(r.serial_number, Number(r.quantity || 1))) sold.add(serialKey(x));
  }
  return sold;
}

/**
 * After serials were sold through any path (POS regular, online delivery),
 * flip each containing purchase line to 'sold' once its last unit is gone.
 * Partial sales keep the line 'in_stock'. Payable/money rows are untouched:
 * the house is still owed the purchase due until settled.
 */
export async function markPartnerSerialsSold(conn: DbConnection, serials: string[]) {
  for (const line of await partnerLinesForSerials(conn, serials, ['in_stock'])) {
    const lineSerials = expandSerialField(line.serial_number, Number(line.quantity || 1));
    if (isLineFullySold(lineSerials, await soldSerialKeys(conn, line))) {
      await conn.query(
        `UPDATE other_house_purchases SET status = 'sold', updated_at = NOW() WHERE id = ? AND status = 'in_stock'`,
        [line.id]
      );
    }
  }
}

/** Reverse of markPartnerSerialsSold when a sale/order is undone. */
export async function restorePartnerSerials(conn: DbConnection, serials: string[]) {
  for (const line of await partnerLinesForSerials(conn, serials, ['sold'])) {
    const lineSerials = expandSerialField(line.serial_number, Number(line.quantity || 1));
    if (remainingSerials(lineSerials, await soldSerialKeys(conn, line)).length > 0) {
      await conn.query(
        `UPDATE other_house_purchases SET status = 'in_stock', updated_at = NOW() WHERE id = ? AND status = 'sold'`,
        [line.id]
      );
    }
  }
}
