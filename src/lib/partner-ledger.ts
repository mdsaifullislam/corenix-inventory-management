import { query, queryOne } from './db';
import { normName } from './partner-invoices';

/**
 * Partner House Ledger — built ONLY from invoice headers + the payment log,
 * so it always foots:
 *   Debit  = sale invoices (house took goods) + purchase payments (we paid)
 *   Credit = purchase invoices (we took goods) + sale collections (house paid)
 *   Balance = Opening + Debit - Credit   (positive: house owes us / Dr,
 *                                         negative: we owe the house / Cr)
 * House names match whitespace-insensitively everywhere.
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
  const HOUSE_MATCH = `regexp_replace(house_name, '\\s+', ' ', 'g') = ?`;

  const houseKey = normName(houseName);
  const allHouses = !houseName || houseName === 'all';

  const invWhere: string[] = [];
  const invParams: any[] = [];
  if (!allHouses) { invWhere.push(HOUSE_MATCH); invParams.push(houseKey); }
  if (branchId && branchId !== 'all') { invWhere.push(`branch_id = ?`); invParams.push(Number(branchId)); }
  const invClause = invWhere.length ? `WHERE ${invWhere.join(' AND ')}` : '';

  const payWhere: string[] = [];
  const payParams: any[] = [];
  if (!allHouses) { payWhere.push(`regexp_replace(pay.house_name, '\\s+', ' ', 'g') = ?`); payParams.push(houseKey); }
  if (branchId && branchId !== 'all') { payWhere.push(`pay.branch_id = ?`); payParams.push(Number(branchId)); }
  const payClause = payWhere.length ? `WHERE ${payWhere.join(' AND ')}` : '';

  const invoices = await query<any[]>(
    `SELECT invoice_no, type, house_name, total_amount, created_at FROM partner_invoices ${invClause} ORDER BY created_at ASC, id ASC`,
    invParams
  );
  const payments = await query<any[]>(
    `SELECT pay.reference_no, pay.type, pay.house_name, pay.amount, pay.created_at,
            inv.invoice_no AS invoice_no
     FROM partner_house_payments pay
     LEFT JOIN partner_invoices inv ON inv.id = pay.invoice_id
     ${payClause} ORDER BY pay.created_at ASC, pay.id ASC`,
    payParams
  );

  type Act = { ts: number; date: string; type: string; type_display: string; doc_no: string; invoice_no: string; house_name: string; debit: number; credit: number; order: number };
  const all: Act[] = [];
  for (const inv of invoices || []) {
    const isSale = inv.type === 'sale';
    all.push({
      ts: new Date(inv.created_at).getTime(),
      date: inv.created_at,
      type: isSale ? 'sale_invoice' : 'purchase_invoice',
      type_display: isSale ? 'SALE' : 'PURCHASE',
      doc_no: inv.invoice_no,
      invoice_no: inv.invoice_no,
      house_name: inv.house_name,
      debit: isSale ? Number(inv.total_amount) : 0,
      credit: isSale ? 0 : Number(inv.total_amount),
      order: 0,
    });
  }
  for (const pay of payments || []) {
    const isCollection = pay.type === 'sale_collection';
    all.push({
      ts: new Date(pay.created_at).getTime(),
      date: pay.created_at,
      type: pay.type,
      type_display: isCollection ? 'COLLECTION' : 'PAYMENT',
      doc_no: pay.reference_no || pay.invoice_no || '',
      invoice_no: pay.invoice_no || '',
      house_name: pay.house_name,
      debit: isCollection ? 0 : Number(pay.amount),
      credit: isCollection ? Number(pay.amount) : 0,
      order: 1,
    });
  }
  all.sort((a, b) => a.ts - b.ts || a.order - b.order);

  const fromTs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
  const toTs = toDate ? new Date(`${toDate}T23:59:59`).getTime() : null;

  let opening = 0;
  const period: Act[] = [];
  for (const act of all) {
    if (fromTs != null && act.ts < fromTs) { opening += act.debit - act.credit; continue; }
    if (toTs != null && act.ts > toTs) continue;
    period.push(act);
  }

  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const activities = period.map((act) => {
    running += act.debit - act.credit;
    totalDebit += act.debit;
    totalCredit += act.credit;
    return { ...act, balance: running };
  });

  let houseInfo: any = null;
  if (!allHouses) {
    houseInfo = await queryOne<any>(
      `SELECT * FROM partner_houses WHERE regexp_replace(name, '\\s+', ' ', 'g') = ?`,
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


  return {
    house: houseInfo,
    opening_balance: opening,
    closing_balance: running,
    total_debit: totalDebit,
    total_credit: totalCredit,
    activities,
  };
}
