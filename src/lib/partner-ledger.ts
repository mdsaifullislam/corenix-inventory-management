import { ensureSchema, query, queryOne } from './db';
import { normName, ensurePartnerInvoiceTables, hasPaymentDateColumn } from './partner-invoices';
import { buildLedger, PartnerPaymentError, roundMoney } from './partner-money';
import { ensureApprovalSchema } from './approvals';

/**
 * partner_houses.credit_days (credit allowed days shown in the party
 * ledger's Credit Limit Summary). Best-effort ensure: when the app user
 * cannot ALTER the postgres-owned table this returns false and callers
 * degrade to 0 / refuse a non-zero save with the script hint — run
 * scripts/add-party-credit-days.sql as postgres, then restart.
 */
export function ensurePartyCreditDaysColumn(): Promise<boolean> {
  return ensureSchema(
    'party-credit-days',
    ['ALTER TABLE partner_houses ADD COLUMN IF NOT EXISTS credit_days INTEGER NOT NULL DEFAULT 0'],
    { scriptHint: '.\\scripts\\run-sql.ps1 scripts\\add-party-credit-days.sql' }
  );
}

export const PARTY_CREDIT_DAYS_SCRIPT =
  '.\\scripts\\run-sql.ps1 scripts\\add-party-credit-days.sql';

/** Party code shown in the ledger header, e.g. id 7 -> "PARTY-0007".
 *  Null when there is no directory row (unregistered/synthetic house). */
export function partyCode(id: any): string | null {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  return `PARTY-${String(n).padStart(4, '0')}`;
}

/** Stored credit_days as a clean non-negative integer (0 when the column
 *  is missing/not yet added, NULL, or holds junk). */
export function normalizeCreditDays(value: any): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * Partner House Ledger — built ONLY from invoice headers + the payment log,
 * so it always foots (see buildLedger in partner-money.ts for Dr/Cr rules).
 * House names match whitespace- and case-insensitively everywhere, and a
 * payment is attributed to its invoice's house/branch even if the payment
 * row's own house_name is an older spelling variant. Orphan payments (no
 * live invoice) and type-mismatched payments are excluded entirely.
 * Shared by the ledger API route and the ledger PDF route.
 *
 * Also returns: period {from,to} (null when unbounded), house.code +
 * house.credit_days, transaction_summary (from buildLedger), and
 * credit_summary for the Credit Limit Summary box:
 *   net_payable_advance      |closing balance|, net_side Dr/Cr of closing
 *   unsettled_order_balance  pending-approval invoices, signed
 *                            sale (+ purchase return) - purchase totals,
 *                            same house/branch scope, no period filter
 *                            (they are unsettled right now, whatever
 *                            period is on screen)
 *   net_considering_unsettled |closing + unsettled| and its Dr/Cr side
 *   credit_allowed_days      house credit_days (0 = none set / all houses)
 * Dr = house owes us, Cr = we owe the house; a zero balance reads Dr,
 * matching the existing statement/PDF convention.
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

  const invWhere: string[] = [
    `type IN ('purchase', 'sale', 'purchase_return')`,
    `COALESCE(approval_status, 'approved') = 'approved'`,
  ];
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
  await ensurePartyCreditDaysColumn().catch(() => false);
  const invoices = await query<any[]>(
    `SELECT id, invoice_no, type, house_name, total_amount, created_at,
            notes, payment_method, is_lend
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
    if (houseInfo) {
      houseInfo = {
        ...houseInfo,
        code: partyCode(houseInfo.id),
        credit_days: normalizeCreditDays(houseInfo.credit_days),
      };
    }
  }

  // Unsettled = still waiting approval, so not in the ledger above yet.
  const unsettledWhere: string[] = [
    `type IN ('purchase', 'sale', 'purchase_return')`,
    `approval_status = 'pending'`,
  ];
  const unsettledParams: any[] = [];
  if (!allHouses) { unsettledWhere.push(HOUSE_MATCH); unsettledParams.push(houseKey); }
  if (branchNum != null) { unsettledWhere.push(`branch_id = ?`); unsettledParams.push(branchNum); }
  const unsettledRow = await queryOne<any>(
    `SELECT COALESCE(SUM(CASE WHEN type = 'purchase' THEN -total_amount ELSE total_amount END), 0) AS balance
     FROM partner_invoices WHERE ${unsettledWhere.join(' AND ')}`,
    unsettledParams
  );
  const unsettled = roundMoney(Number(unsettledRow?.balance) || 0);
  const closing = roundMoney(Number(ledger.closing_balance) || 0);
  const considering = roundMoney(closing + unsettled);
  const side = (v: number) => (v >= 0 ? 'Dr' : 'Cr');

  return {
    house: houseInfo,
    period: { from: fromDate || null, to: toDate || null },
    ...ledger,
    credit_summary: {
      net_payable_advance: roundMoney(Math.abs(closing)),
      net_side: side(closing),
      unsettled_order_balance: unsettled,
      net_considering_unsettled: roundMoney(Math.abs(considering)),
      net_considering_side: side(considering),
      credit_allowed_days: houseInfo ? normalizeCreditDays(houseInfo.credit_days) : 0,
    },
  };
}
