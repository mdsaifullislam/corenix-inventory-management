import { query, queryOne } from './db';
import { normName, ensurePartnerInvoiceTables, hasPaymentDateColumn } from './partner-invoices';
import { buildLedger, PartnerPaymentError } from './partner-money';
import { ensureApprovalSchema } from './approvals';

/**
 * Partner House Ledger — built ONLY from invoice headers + the payment log,
 * so it always foots (see buildLedger in partner-money.ts for Dr/Cr rules).
 * House names match whitespace- and case-insensitively everywhere, and a
 * payment is attributed to its invoice's house/branch even if the payment
 * row's own house_name is an older spelling variant. Orphan payments (no
 * live invoice) and type-mismatched payments are excluded entirely.
 * Shared by the ledger API route and the ledger PDF route.
 */
export async function getPartnerLedger(opts: {
  houseName?: string;
  fromDate?: string;
  toDate?: string;
  branchId?: string;
}) {
  const houseName = opts.houseName || '';
  const fromDate = opts.fromDate || '';
  const toDate = opts.toDate || '';
  const branchId = opts.branchId || '';
  const HOUSE_MATCH = `lower(regexp_replace(house_name, '\\s+', ' ', 'g')) = lower(?)`;

  const houseKey = normName(houseName);
  const allHouses = !houseName || houseName === 'all';
  const branchNum = branchId && branchId !== 'all' ? Number(branchId) : null;
  if (branchNum != null && (!Number.isInteger(branchNum) || branchNum <= 0)) {
    throw new PartnerPaymentError('Branch must be a valid branch id.', 400, 'invalid_branch');
  }

  const invWhere: string[] = [`type IN ('purchase', 'sale')`, `COALESCE(approval_status, 'approved') = 'approved'`];
  const invParams: any[] = [];
  if (!allHouses) { invWhere.push(HOUSE_MATCH); invParams.push(houseKey); }
  if (branchNum != null) { invWhere.push(`branch_id = ?`); invParams.push(branchNum); }

  // Only payments linked to a real invoice of the matching type count:
  // orphan rows (invoice_id NULL or pointing at a deleted invoice) and
  // mismatched rows (e.g. sale_collection on a purchase invoice) would
  // move the ledger with no invoice due to offset, breaking the footing.
  const payWhere: string[] = [
    `((inv.type = 'purchase' AND pay.type = 'purchase_payment')
      OR (inv.type = 'sale' AND pay.type = 'sale_collection'))`,
    `COALESCE(inv.approval_status, 'approved') = 'approved'`,
  ];
  const payParams: any[] = [];
  if (!allHouses) {
    payWhere.push(`lower(regexp_replace(inv.house_name, '\\s+', ' ', 'g')) = lower(?)`);
    payParams.push(houseKey);
  }
  if (branchNum != null) { payWhere.push(`inv.branch_id = ?`); payParams.push(branchNum); }

  await ensureApprovalSchema();
  const invoices = await query<any[]>(
    `SELECT id, invoice_no, type, house_name, total_amount, created_at
     FROM partner_invoices WHERE ${invWhere.join(' AND ')}
     ORDER BY created_at ASC, id ASC`,
    invParams
  );
  // payment_date = activity/display date; created_at = input time and the
  // strict ledger sequence (latest input last) in buildLedger.
  await ensurePartnerInvoiceTables();
  const paymentDateCol = (await hasPaymentDateColumn()) ? 'pay.payment_date' : 'NULL';
  const payments = await query<any[]>(
    `SELECT pay.id AS payment_id, pay.reference_no, pay.type, pay.payment_method, pay.payment_reference, pay.notes,
            inv.house_name AS house_name, pay.invoice_id, inv.type AS invoice_type,
            pay.amount, pay.created_at, ${paymentDateCol} AS payment_date, inv.invoice_no AS invoice_no
     FROM partner_house_payments pay
     JOIN partner_invoices inv ON inv.id = pay.invoice_id
     WHERE ${payWhere.join(' AND ')}
     ORDER BY pay.created_at ASC, pay.id ASC`,
    payParams
  );

  // Throws PartnerPaymentError (400) on a malformed/reversed date period.
  const ledger = buildLedger(invoices || [], payments || [], { fromDate, toDate });

  let houseInfo: any = null;
  if (!allHouses) {
    houseInfo = await queryOne<any>(
      `SELECT * FROM partner_houses WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = lower(?)`,
      [houseKey]
    );
    if (!houseInfo) {
      const firstInv = (invoices || [])[0];
      if (firstInv) {
        const hdr = await queryOne<any>(`SELECT * FROM partner_invoices WHERE invoice_no = ?`, [firstInv.invoice_no]);
        if (hdr) houseInfo = { name: hdr.house_name, contact_person: hdr.house_contact, phone: hdr.house_phone, address: hdr.house_address };
      }
    }
  }

  return { house: houseInfo, ...ledger };
}
