import { ensureSchema, query, type DbConnection } from '@/lib/db';
import {
  ensurePartnerInvoiceTables,
  expandSerialField,
  registerPurchaseSerials,
  addPurchaseInventory,
  lockPartnerStock,
  PartnerStockError,
  markPartnerSerialsSold,
  purchaseInventoryCountedQty,
  linkOtherHouseLine,
  ensureOtherHouseLineInventory,
} from '@/lib/partner-invoices';
import type { ApprovalKind } from '@/lib/approvals-shared';
import {
  assertPaidWithinTotal, initialPaymentLogDiff, MONEY_EPS, PartnerPaymentError, roundMoney,
} from '@/lib/partner-money';

export * from '@/lib/approvals-shared';

// ---------------------------------------------------------------------------
// Purchase / transfer approval workflow.
//
// Non-admin partner purchases, distributor POs (create + receive) and
// stock transfers are saved PENDING: no inventory, no serials, no
// ledger entry, product not in stock/POS/website lists. Approving
// applies the effects exactly once (status flip under row lock);
// rejecting applies nothing. Admin / Super Admin records are
// auto-approved and apply immediately, as before. Legacy rows have
// approval_status NULL/'approved' and behave exactly as before.
//
// Money/ledger rule: a pending/rejected purchase invoice is excluded
// from the house ledger, house dues and FIFO house payments until
// approved; its initial payment log row is only written on approval.
// ---------------------------------------------------------------------------

const APPROVAL_COLUMNS = (table: string) => [
  `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved'`,
  `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS approval_kind VARCHAR(40)`,
  `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS approval_requested_by INTEGER`,
  `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS approval_reviewed_by INTEGER`,
  `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS approval_reviewed_at TIMESTAMP`,
  `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS approval_note TEXT`,
  `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS approval_payload TEXT`,
];

export const APPROVAL_SCRIPT_COMMAND =
  '.\\scripts\\run-sql.ps1 scripts\\add-approval-workflow.sql';

export async function ensureApprovalSchema(): Promise<boolean> {
  await ensurePartnerInvoiceTables();
  return ensureSchema(
    'approvals',
    [
      ...APPROVAL_COLUMNS('partner_invoices'),
      ...APPROVAL_COLUMNS('purchase_orders'),
      ...APPROVAL_COLUMNS('stock_transfers'),
      ...APPROVAL_COLUMNS('orders'),
      ...APPROVAL_COLUMNS('users'),
      `CREATE TABLE IF NOT EXISTS approval_requests (
         id SERIAL PRIMARY KEY,
         section VARCHAR(20) NOT NULL,
         kind VARCHAR(40) NOT NULL,
         record_id INTEGER NOT NULL,
         reference VARCHAR(100),
         title VARCHAR(255),
         payload TEXT,
         status VARCHAR(20) NOT NULL DEFAULT 'pending',
         requested_by INTEGER,
         reviewed_by INTEGER,
         reviewed_at TIMESTAMP,
         review_note TEXT,
         created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
       )`,
      `CREATE INDEX IF NOT EXISTS idx_approval_requests_status ON approval_requests (section, status, created_at)`,
      `CREATE INDEX IF NOT EXISTS idx_orders_approval ON orders (approval_status)`,
      `CREATE INDEX IF NOT EXISTS idx_users_approval ON users (approval_status)`,
      `CREATE TABLE IF NOT EXISTS approval_events (
         id SERIAL PRIMARY KEY,
         kind VARCHAR(40) NOT NULL,
         record_id INTEGER NOT NULL,
         reference VARCHAR(100),
         action VARCHAR(30) NOT NULL,
         actor_id INTEGER,
         actor_name VARCHAR(150),
         note TEXT,
         created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
       )`,
      `CREATE INDEX IF NOT EXISTS idx_approval_events_created ON approval_events (created_at DESC, id DESC)`,
      `CREATE INDEX IF NOT EXISTS idx_partner_invoices_approval ON partner_invoices (approval_status)`,
      `CREATE INDEX IF NOT EXISTS idx_purchase_orders_approval ON purchase_orders (approval_status)`,
      `CREATE INDEX IF NOT EXISTS idx_stock_transfers_approval ON stock_transfers (approval_status)`,
    ],
    {
      scriptHint:
        'run .\\scripts\\run-sql.ps1 scripts\\add-approval-workflow.sql as postgres, then restart',
    }
  );
}

/** True when approval columns exist (script run / ensure succeeded). */
export async function hasApprovalColumns(
  table: string,
  columns: string[] = ['approval_status', 'approval_kind', 'approval_requested_by']
): Promise<boolean> {
  try {
    const rows = await query<any[]>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ?
         AND column_name IN (${columns.map(() => '?').join(', ')})`,
      [table, ...columns]
    );
    return (rows?.length || 0) >= columns.length;
  } catch {
    return false;
  }
}

export async function logApprovalEvent(
  conn: DbConnection | null,
  event: {
    kind: ApprovalKind;
    recordId: number;
    reference?: string | null;
    action: 'requested' | 'approved' | 'rejected' | 'auto_approved';
    actorId?: number | null;
    actorName?: string | null;
    note?: string | null;
  }
) {
  const sql = `INSERT INTO approval_events (kind, record_id, reference, action, actor_id, actor_name, note)
               VALUES (?, ?, ?, ?, ?, ?, ?)`;
  const params = [
    event.kind,
    event.recordId,
    event.reference || null,
    event.action,
    event.actorId ?? null,
    event.actorName || null,
    event.note || null,
  ];
  try {
    if (conn) await conn.query(sql, params);
    else await query(sql, params);
  } catch {
    // History table missing (script not run yet) must not break the
    // approval itself; the record columns still carry the decision.
  }
}

export function parseApprovalPayload(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

export class ApprovalError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Reconcile the initial payment log at approval by SUM DIFF, not by
 * existence: header paid must be within the total, and the correct-type
 * payment rows must sum to it. A partial log (edited pending invoice,
 * earlier partial write) is topped up by exactly the missing diff; a
 * log already exceeding the header paid blocks approval instead of
 * entering the ledger double-counted. Caller holds the transaction.
 */
async function reconcileInitialPaymentLog(
  conn: DbConnection,
  opts: {
    invoice: any;
    kind: 'purchase_payment' | 'sale_collection';
    lines: any[];
    paymentNotes?: string | null;
    receivedByName: string;
    reviewer: { id: number; name?: string | null };
  }
) {
  const { invoice, lines } = opts;
  let money: { total_amount: number; paid_amount: number };
  try {
    money = assertPaidWithinTotal(
      invoice.total_amount, invoice.paid_amount,
      opts.kind === 'purchase_payment' ? 'Paid amount' : 'Collected amount'
    );
  } catch (e) {
    if (e instanceof PartnerPaymentError) {
      throw new ApprovalError(409, `${e.message} Fix the invoice amounts before approving.`);
    }
    throw e;
  }
  const [existing] = await conn.query<any[]>(
    `SELECT amount FROM partner_house_payments
     WHERE invoice_id = ? AND type = ? ORDER BY created_at ASC, id ASC FOR UPDATE`,
    [invoice.id, opts.kind]
  );
  const logged = roundMoney(
    (existing || []).reduce((s: number, r: any) => s + (Number(r.amount) || 0), 0)
  );
  const diff = initialPaymentLogDiff(money.paid_amount, (existing || []).map((r: any) => r.amount));
  if (diff < -MONEY_EPS) {
    throw new ApprovalError(
      409,
      `Payment log for ${invoice.invoice_no} already totals ${logged.toFixed(2)}, above the invoice paid amount of ${money.paid_amount.toFixed(2)}. Fix the payment log before approving.`
    );
  }
  if (diff > MONEY_EPS) {
    await conn.query(
      `INSERT INTO partner_house_payments (house_name, branch_id, type, purchase_id, sale_id, invoice_id, reference_no, product_name, serial_number, amount, payment_method, payment_reference, notes, received_by_name, recorded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        invoice.house_name,
        invoice.branch_id,
        opts.kind,
        opts.kind === 'purchase_payment' ? lines[0].id : null,
        opts.kind === 'sale_collection' ? lines[0].id : null,
        invoice.id,
        invoice.invoice_no,
        lines.length > 1
          ? `${lines[0].product_name} +${lines.length - 1} more items`
          : lines[0].product_name,
        expandSerialField(lines[0].serial_number, Number(lines[0].quantity || 1))[0] || null,
        diff,
        invoice.payment_method || 'Cash',
        invoice.payment_reference || null,
        opts.paymentNotes || null,
        opts.receivedByName,
        opts.reviewer.id,
      ]
    );
  }
}

/**
 * Approve a pending partner purchase inside the caller's transaction:
 * serials + inventory applied once, lines go in_stock, initial payment
 * log written, header flips approved. Caller holds lockPartnerStock.
 */
export async function applyPartnerPurchaseApproval(
  conn: DbConnection,
  invoiceId: number,
  reviewer: { id: number; name?: string | null },
  note?: string | null
) {
  const [invRows] = await conn.query<any[]>(
    `SELECT * FROM partner_invoices WHERE id = ? FOR UPDATE`,
    [invoiceId]
  );
  const invoice = invRows?.[0];
  if (!invoice || invoice.type !== 'purchase') {
    throw new ApprovalError(404, 'Purchase invoice not found.');
  }
  if (invoice.approval_status !== 'pending') {
    throw new ApprovalError(409, `This purchase is already ${invoice.approval_status || 'approved'}.`);
  }
  const [lines] = await conn.query<any[]>(
    `SELECT * FROM other_house_purchases WHERE invoice_id = ? ORDER BY id FOR UPDATE`,
    [invoiceId]
  );
  if (!lines?.length) throw new ApprovalError(409, 'This purchase has no product lines.');

  const payload = parseApprovalPayload(invoice.approval_payload);
  const addToInventory = payload.addToInventory !== false;

  // Money guard + initial payment log first (rolls back with the
  // transaction if stock validation below fails): paid within total,
  // log topped up by the exact missing diff.
  await reconcileInitialPaymentLog(conn, {
    invoice, kind: 'purchase_payment', lines,
    paymentNotes: payload.paymentNotes || null,
    receivedByName: reviewer.name || 'Approver', reviewer,
  });

  // Re-validate serials at approval time: another approved purchase may
  // have taken a serial while this one waited.
  const allSerials = lines.flatMap((l: any) =>
    expandSerialField(l.serial_number, Number(l.quantity || 1))
  );
  if (allSerials.length) {
    const [registry] = await conn.query<any[]>(
      `SELECT serial_number, status FROM product_serials
       WHERE lower(serial_number) IN (${allSerials.map(() => 'lower(?)').join(',')}) FOR UPDATE`,
      allSerials
    );
    const live = (registry || []).filter((r: any) => r.status !== 'sold');
    if (live.length) {
      throw new ApprovalError(
        409,
        `Serial number ${live[0].serial_number} is already in stock (${live[0].status}); this purchase cannot be approved until that is resolved.`
      );
    }
    const [inStockLines] = await conn.query<any[]>(
      `SELECT serial_number, quantity FROM other_house_purchases
       WHERE status = 'in_stock' AND invoice_id <> ?`,
      [invoiceId]
    );
    const inStock = new Set<string>();
    for (const l of inStockLines || []) {
      for (const s of expandSerialField(l.serial_number, Number(l.quantity || 1))) {
        inStock.add(s.toLowerCase());
      }
    }
    const clash = allSerials.find((s: string) => inStock.has(s.toLowerCase()));
    if (clash) {
      throw new ApprovalError(409, `Serial number ${clash} is already in partner stock; this purchase cannot be approved.`);
    }
  }

  let inventoryAddedUnits = 0;
  for (const line of lines) {
    const serials = expandSerialField(line.serial_number, Number(line.quantity || 1));
    // Legacy unlinked line: auto-link/create instead of approving a
    // purchase that never reaches inventory or POS as regular stock.
    let autoCreated = (payload.autoCreatedProductIds || []).map(Number).includes(Number(line.product_id));
    if (!line.product_id) {
      const linked = await linkOtherHouseLine(conn, line, { createdBy: reviewer.id });
      autoCreated = linked.created;
    }
    // A product auto-created for this pending purchase was kept draft so
    // it could not show before approval; publish it now that stock lands.
    // An intentionally drafted existing product is left alone.
    if (autoCreated) {
      await conn.query(
        `UPDATE products SET status = 'published', updated_at = NOW()
         WHERE id = ? AND status = 'draft'`,
        [line.product_id]
      );
    }
    if (line.product_id && addToInventory) {
      await registerPurchaseSerials(line.product_id, invoice.branch_id, serials, conn, 'available');
      await addPurchaseInventory(conn, {
        lineId: line.id,
        productId: line.product_id,
        branchId: invoice.branch_id,
        quantity: Number(line.quantity || 1),
        unitCost: Number(line.unit_cost || 0),
        userId: reviewer.id,
        invoiceNo: invoice.invoice_no,
        houseName: invoice.house_name,
      });
      inventoryAddedUnits += Number(line.quantity || 1);
    } else if (line.product_id) {
      await registerPurchaseSerials(line.product_id, invoice.branch_id, serials, conn, 'reserved');
    }
    await conn.query(
      `UPDATE other_house_purchases SET status = 'in_stock', updated_at = NOW() WHERE id = ?`,
      [line.id]
    );
  }

  await conn.query(
    `UPDATE partner_invoices
     SET approval_status = 'approved', approval_reviewed_by = ?,
         approval_reviewed_at = NOW(), approval_note = ?, updated_at = NOW()
     WHERE id = ?`,
    [reviewer.id, note || null, invoiceId]
  );
  return { invoice, inventoryAddedUnits };
}

export { lockPartnerStock, PartnerStockError };

const serialKey = (s: string) => s.trim().toLowerCase();

/**
 * Approve a pending sell-to-house invoice: serials flip sold, counted /
 * own-stock inventory deducts once, purchase lines flip when their last
 * unit goes, initial collection enters the ledger. Caller holds
 * lockPartnerStock. Pending lines are status 'pending_approval', so
 * nothing counted as sold before this runs.
 */
export async function applyPartnerSaleApproval(
  conn: DbConnection,
  invoiceId: number,
  reviewer: { id: number; name?: string | null },
  note?: string | null
) {
  const [invRows] = await conn.query<any[]>(
    `SELECT * FROM partner_invoices WHERE id = ? FOR UPDATE`, [invoiceId]
  );
  const invoice = invRows?.[0];
  if (!invoice || invoice.type !== 'sale') throw new ApprovalError(404, 'Sale invoice not found.');
  if (invoice.approval_status !== 'pending') {
    throw new ApprovalError(409, `This sale is already ${invoice.approval_status || 'approved'}.`);
  }
  const [lines] = await conn.query<any[]>(
    `SELECT * FROM other_house_sales WHERE invoice_id = ? ORDER BY id FOR UPDATE`, [invoiceId]
  );
  if (!lines?.length) throw new ApprovalError(409, 'This sale has no product lines.');
  const payload = parseApprovalPayload(invoice.approval_payload);

  // Money guard + initial collection log first (rolls back with the
  // transaction if stock validation below fails): collected within
  // total, log topped up by the exact missing diff.
  await reconcileInitialPaymentLog(conn, {
    invoice, kind: 'sale_collection', lines,
    paymentNotes: payload.paymentNotes || null,
    receivedByName: payload.receivedByName || reviewer.name || 'Approver', reviewer,
  });

  const [inStockLines] = await conn.query<any[]>(
    `SELECT * FROM other_house_purchases WHERE status = 'in_stock' ORDER BY id FOR UPDATE`
  );
  const sourceBySerial = new Map<string, any>();
  for (const l of inStockLines || []) {
    for (const s of expandSerialField(l.serial_number, Number(l.quantity || 1))) {
      sourceBySerial.set(serialKey(s), l);
    }
  }
  const allSerials = lines.flatMap((l: any) => expandSerialField(l.serial_number, Number(l.quantity || 1)));
  const [registry] = allSerials.length
    ? await conn.query<any[]>(
        `SELECT * FROM product_serials WHERE lower(serial_number) IN (${allSerials.map(() => 'lower(?)').join(',')}) FOR UPDATE`,
        allSerials
      )
    : [[]];
  const registryBySerial = new Map<string, any>((registry || []).map((r: any) => [serialKey(r.serial_number), r]));

  // Completed partner sales after a source line was created claim the unit.
  const [completed] = await conn.query<any[]>(
    `SELECT serial_number, quantity, created_at FROM other_house_sales WHERE status = 'completed'`
  );
  const soldAt = new Map<string, number>();
  for (const r of completed || []) {
    const at = new Date(r.created_at).getTime() || 0;
    for (const s of expandSerialField(r.serial_number, Number(r.quantity || 1))) {
      if (at > (soldAt.get(serialKey(s)) || 0)) soldAt.set(serialKey(s), at);
    }
  }

  const touchedSources = new Map<number, any>();
  for (const line of lines) {
    for (const serial of expandSerialField(line.serial_number, Number(line.quantity || 1))) {
      const key = serialKey(serial);
      const source = sourceBySerial.get(key) || null;
      const reg = registryBySerial.get(key) || null;
      const claimedAt = soldAt.get(key) || 0;
      if (claimedAt && ((source && claimedAt > (new Date(source.created_at).getTime() || 0)) || (!source && reg?.status !== 'available'))) {
        throw new ApprovalError(409, `Serial number ${serial} has already been sold. Sale stays pending.`);
      }
      if (source && Number(source.branch_id) !== Number(invoice.branch_id)) {
        throw new ApprovalError(409, `Serial number ${serial} is in partner stock at a different branch. Sale stays pending.`);
      }
      const ownReg = reg && (!source?.product_id || Number(reg.product_id) === Number(source.product_id)) ? reg : null;
      if (!source && !ownReg) {
        throw new ApprovalError(409, `Serial number ${serial} was not found in stock. Sale stays pending.`);
      }
      if (ownReg && ownReg.status !== 'reserved' && ownReg.status !== 'available') {
        throw new ApprovalError(409, `Serial number ${serial} is ${ownReg.status} and cannot be sold. Sale stays pending.`);
      }
      const counted = source?.product_id ? (await purchaseInventoryCountedQty(conn, source.id)) > 0 : false;
      const deductProductId = counted ? Number(source.product_id) : !source && ownReg ? Number(ownReg.product_id) : null;
      if (ownReg) {
        const [flip] = await conn.query<any>(
          `UPDATE product_serials SET status = 'sold', sold_at = NOW(), updated_at = NOW()
           WHERE id = ? AND status IN ('reserved', 'available')`, [ownReg.id]
        );
        if (!flip?.affectedRows) throw new ApprovalError(409, `Serial number ${serial} is no longer available. Sale stays pending.`);
      }
      if (deductProductId) {
        const [upd] = await conn.query<any>(
          `UPDATE inventory SET quantity = quantity - 1, updated_at = NOW()
           WHERE product_id = ? AND branch_id = ? AND quantity - reserved_qty >= 1`,
          [deductProductId, invoice.branch_id]
        );
        if (!upd?.affectedRows) {
          throw new ApprovalError(409, `Insufficient stock for serial ${serial} at this branch. Sale stays pending.`);
        }
        await conn.query(
          `INSERT INTO inventory_transactions (product_id, branch_id, transaction_type, quantity, reference_type, reference_id, unit_cost, notes, created_by)
           VALUES (?, ?, 'sale', -1, 'other_house_sale', ?, ?, ?, ?)`,
          [deductProductId, invoice.branch_id, line.id, Number(line.cost_price || 0), `Sold to partner house - SN: ${serial}`, reviewer.id]
        );
      }
      if (source) touchedSources.set(source.id, source);
    }
    await conn.query(
      `UPDATE other_house_sales SET status = 'completed', updated_at = NOW() WHERE id = ?`, [line.id]
    );
  }
  const soldNow = new Set(allSerials.map(serialKey));
  for (const source of touchedSources.values()) {
    const created = new Date(source.created_at).getTime() || 0;
    const remaining = expandSerialField(source.serial_number, Number(source.quantity || 1))
      .filter((s) => !soldNow.has(serialKey(s)) && (soldAt.get(serialKey(s)) || 0) <= created);
    if (!remaining.length) {
      await conn.query(
        `UPDATE other_house_purchases SET status = 'sold', updated_at = NOW() WHERE id = ? AND status = 'in_stock'`,
        [source.id]
      );
    }
  }
  await conn.query(
    `UPDATE partner_invoices SET approval_status = 'approved', approval_reviewed_by = ?,
       approval_reviewed_at = NOW(), approval_note = ?, updated_at = NOW() WHERE id = ?`,
    [reviewer.id, note || null, invoiceId]
  );
  return { invoice };
}

/**
 * Approve a pending POS sale: re-validate stock/serials/other-house
 * units, deduct once, flip serials, write payment, order becomes
 * delivered+paid (only then it counts in sales reports).
 */
export async function applyPosSaleApproval(
  conn: DbConnection,
  orderId: number,
  reviewer: { id: number; name?: string | null },
  note?: string | null
) {
  const [orderRows] = await conn.query<any[]>(`SELECT * FROM orders WHERE id = ? FOR UPDATE`, [orderId]);
  const order = orderRows?.[0];
  if (!order || order.order_type !== 'pos') throw new ApprovalError(404, 'POS sale not found.');
  if (order.approval_status !== 'pending') {
    throw new ApprovalError(409, `This sale is already ${order.approval_status || 'approved'}.`);
  }
  const [items] = await conn.query<any[]>(
    `SELECT * FROM order_items WHERE order_id = ? ORDER BY id FOR UPDATE`, [orderId]
  );
  if (!items?.length) throw new ApprovalError(409, 'This sale has no items.');
  const payload = parseApprovalPayload(order.approval_payload);
  const meta: any[] = Array.isArray(payload.items) ? payload.items : [];
  const metaFor = (item: any, idx: number) =>
    meta.find((m: any) => Number(m.orderItemId) === Number(item.id)) || meta[idx] || {};

  const qtyByProduct = new Map<number, number>();
  items.forEach((item: any, idx: number) => {
    if (!metaFor(item, idx).isOtherHouse) {
      qtyByProduct.set(Number(item.product_id), (qtyByProduct.get(Number(item.product_id)) || 0) + Number(item.quantity || 1));
    }
  });
  for (const [pid, wanted] of qtyByProduct) {
    const [upd] = await conn.query<any>(
      `UPDATE inventory SET quantity = quantity - ?, updated_at = NOW()
       WHERE product_id = ? AND branch_id = ? AND quantity - reserved_qty >= ?`,
      [wanted, pid, order.branch_id, wanted]
    );
    if (!upd?.affectedRows) {
      const name = items.find((i: any) => Number(i.product_id) === pid)?.product_name || `Product #${pid}`;
      throw new ApprovalError(409, `Insufficient stock for "${name}" now. Sale stays pending.`);
    }
    const unitCost = Number(items.find((i: any) => Number(i.product_id) === pid)?.unit_cost || 0);
    await conn.query(
      `INSERT INTO inventory_transactions (product_id, branch_id, transaction_type, quantity, reference_type, reference_id, unit_cost, notes, created_by, created_at)
       VALUES (?, ?, 'sale', ?, 'pos_order', ?, ?, ?, ?, NOW())`,
      [pid, order.branch_id, -wanted, orderId, unitCost, `POS Sale #${order.order_number} (approved)`, reviewer.id]
    );
  }

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const m = metaFor(item, idx);
    if (m.isOtherHouse && m.ohId) {
      const [ohRows] = await conn.query<any[]>(
        `SELECT * FROM other_house_purchases WHERE id = ? FOR UPDATE`, [m.ohId]
      );
      const oh = ohRows?.[0];
      if (!oh || oh.status !== 'in_stock') {
        throw new ApprovalError(409, `Other-house item "${item.product_name}" is already sold or unavailable. Sale stays pending.`);
      }
      if (Number(oh.branch_id) !== Number(order.branch_id)) {
        throw new ApprovalError(409, `Other-house item "${item.product_name}" is in stock at a different branch. Sale stays pending.`);
      }
      // Sale depends on branch inventory: register a legacy unlinked /
      // not-counted line into the purchase branch first, then deduct
      // under the availability guard — no branch stock, no approval.
      if (!oh.product_id) {
        await conn.query(
          `UPDATE other_house_purchases SET product_id = ?, updated_at = NOW() WHERE id = ?`,
          [item.product_id, oh.id]
        );
        oh.product_id = item.product_id;
      }
      await ensureOtherHouseLineInventory(conn, oh, {
        userId: reviewer.id,
        chosenSerial: item.serial_number || null,
      });
      const countedQty = await purchaseInventoryCountedQty(conn, m.ohId);
      if (countedQty < 1) {
        throw new ApprovalError(409, `Insufficient stock for "${item.product_name}" — the unit is not in branch inventory. Sale stays pending.`);
      }
      const [upd] = await conn.query<any>(
        `UPDATE inventory SET quantity = quantity - 1, updated_at = NOW()
         WHERE product_id = ? AND branch_id = ? AND quantity - reserved_qty >= 1`,
        [item.product_id, order.branch_id]
      );
      if (!upd?.affectedRows) throw new ApprovalError(409, `Insufficient stock for "${item.product_name}". Sale stays pending.`);
      await conn.query(
        `INSERT INTO inventory_transactions (product_id, branch_id, transaction_type, quantity, reference_type, reference_id, unit_cost, notes, created_by, created_at)
         VALUES (?, ?, 'sale', -1, 'pos_order', ?, ?, ?, ?, NOW())`,
        [item.product_id, order.branch_id, orderId, Number(item.unit_cost || 0), `POS Sale #${order.order_number} (partner unit SN: ${item.serial_number})`, reviewer.id]
      );
    }
    if (item.serial_number) {
      const [flip] = await conn.query<any>(
        `UPDATE product_serials SET status = 'sold', order_id = ?, order_item_id = ?, sold_at = NOW(), updated_at = NOW()
         WHERE lower(serial_number) = lower(?) AND product_id = ? AND branch_id = ? AND status IN ('available', 'reserved')`,
        [orderId, item.id, item.serial_number, item.product_id, order.branch_id]
      );
      if (!flip?.affectedRows) {
        throw new ApprovalError(409, `Serial "${item.serial_number}" is no longer available. Sale stays pending.`);
      }
      await markPartnerSerialsSold(conn, [item.serial_number]);
    }
  }

  const [existingPay] = await conn.query<any[]>(
    `SELECT id FROM payments WHERE order_id = ? LIMIT 1`, [orderId]
  );
  if (!existingPay?.length) {
    await conn.query(
      `INSERT INTO payments (order_id, payment_number, method, amount, status, transaction_ref, created_at)
       VALUES (?, ?, ?, ?, 'completed', ?, NOW())`,
      [orderId, payload.paymentNumber || `PAY-${order.order_number}`, order.payment_method,
       Number(order.total_amount || 0), payload.transactionRef || `POS-TX-${order.order_number}`]
    );
  }
  await conn.query(
    `UPDATE orders SET order_status = 'delivered', payment_status = 'paid',
       paid_amount = total_amount, due_amount = 0, approval_status = 'approved',
       approval_reviewed_by = ?, approval_reviewed_at = NOW(), approval_note = ?, updated_at = NOW()
     WHERE id = ?`,
    [reviewer.id, note || null, orderId]
  );
  return { order };
}
