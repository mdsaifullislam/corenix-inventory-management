import { ensureSchema, query, type DbConnection } from '@/lib/db';
import {
  ensurePartnerInvoiceTables,
  expandSerialField,
  registerPurchaseSerials,
  addPurchaseInventory,
  lockPartnerStock,
  PartnerStockError,
} from '@/lib/partner-invoices';
import type { ApprovalKind } from '@/lib/approvals-shared';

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

export async function ensureApprovalSchema(): Promise<boolean> {
  await ensurePartnerInvoiceTables();
  return ensureSchema(
    'approvals',
    [
      ...APPROVAL_COLUMNS('partner_invoices'),
      ...APPROVAL_COLUMNS('purchase_orders'),
      ...APPROVAL_COLUMNS('stock_transfers'),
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
export async function hasApprovalColumns(table: string): Promise<boolean> {
  try {
    const rows = await query<any[]>(
      `SELECT 1 AS ok FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = ? AND column_name = 'approval_status'
       LIMIT 1`,
      [table]
    );
    return Boolean(rows?.length);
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

  // Initial payment enters the ledger only now.
  const initialPaid = Number(invoice.paid_amount || 0);
  if (initialPaid > 0) {
    const [existing] = await conn.query<any[]>(
      `SELECT id FROM partner_house_payments WHERE invoice_id = ? LIMIT 1`,
      [invoiceId]
    );
    if (!existing?.length) {
      await conn.query(
        `INSERT INTO partner_house_payments (house_name, branch_id, type, purchase_id, invoice_id, reference_no, product_name, serial_number, amount, payment_method, payment_reference, notes, received_by_name, recorded_by, created_at)
         VALUES (?, ?, 'purchase_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          invoice.house_name,
          invoice.branch_id,
          lines[0].id,
          invoiceId,
          invoice.invoice_no,
          lines.length > 1
            ? `${lines[0].product_name} +${lines.length - 1} more items`
            : lines[0].product_name,
          expandSerialField(lines[0].serial_number, Number(lines[0].quantity || 1))[0] || null,
          initialPaid,
          invoice.payment_method || 'Cash',
          invoice.payment_reference || null,
          payload.paymentNotes || null,
          reviewer.name || 'Approver',
          reviewer.id,
        ]
      );
    }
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
