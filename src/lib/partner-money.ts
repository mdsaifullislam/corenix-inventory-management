// Pure money logic for partner-house invoices + ledger. No DB imports, so
// it can be unit-tested directly (src/lib/__tests__/run-partner-money-tests.mjs).
// Money columns are NUMERIC(12,2); every derived figure is rounded to paisa
// so header, lines, payment log and ledger always foot to the same numbers.

export const MONEY_EPS = 0.005;

export function roundMoney(n: number): number {
  const v = Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
}

export function deriveStatus(paid: number, due: number): string {
  if (Number(due) <= MONEY_EPS) return 'paid';
  if (Number(paid) > MONEY_EPS) return 'partially_paid';
  return 'lend';
}

/** Canonical paid/due/status for an invoice header, derived from total+paid
 *  (the stored due_amount/status can drift; total and paid are the truth). */
export function invoiceMoney(totalRaw: any, paidRaw: any) {
  const total_amount = roundMoney(Number(totalRaw) || 0);
  const paid_amount = roundMoney(Number(paidRaw) || 0);
  const due_amount = roundMoney(Math.max(0, total_amount - paid_amount));
  return { total_amount, paid_amount, due_amount, payment_status: deriveStatus(paid_amount, due_amount) };
}

export class PartnerPaymentError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'invalid_payment') {
    super(message);
    this.name = 'PartnerPaymentError';
    this.status = status;
    this.code = code;
  }
}

/** Validate a settle/collect amount against the amount actually due.
 *  Overpayment is rejected (never silently capped): capping would log a
 *  payment row larger than the header movement and break the ledger. */
export function validatePaymentAmount(amountRaw: any, dueRaw: any): number {
  const amount = roundMoney(Number(amountRaw));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new PartnerPaymentError('Payment amount must be greater than zero.');
  }
  const due = roundMoney(Number(dueRaw) || 0);
  if (due <= MONEY_EPS) {
    throw new PartnerPaymentError('This invoice is already fully paid — nothing is due.', 400, 'already_paid');
  }
  if (amount > due + MONEY_EPS) {
    throw new PartnerPaymentError(
      `Amount exceeds the invoice due of ${due.toFixed(2)}.`,
      400,
      'overpayment'
    );
  }
  return Math.min(amount, due);
}

// ---------------------------------------------------------------------------
// Ledger
// Debit  = sale invoices (house took goods) + purchase payments (we paid)
// Credit = purchase invoices (we took goods) + sale collections (house paid)
// Balance = Opening + Debit - Credit (positive Dr: house owes us,
//                                     negative Cr: we owe the house)
// ---------------------------------------------------------------------------

export interface LedgerInvoiceRow {
  invoice_no: string;
  type: string;
  house_name: string;
  total_amount: any;
  created_at: any;
}
export interface LedgerPaymentRow {
  reference_no?: string | null;
  type: string;
  house_name: string;
  amount: any;
  created_at: any;
  invoice_no?: string | null;
}
export interface LedgerActivity {
  ts: number;
  date: any;
  type: string;
  type_display: string;
  doc_no: string;
  invoice_no: string;
  house_name: string;
  debit: number;
  credit: number;
  balance: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Parse a YYYY-MM-DD filter as local midnight; reject anything else so a
 *  typo can never silently widen the period to "all time". */
export function parseLedgerDate(value: string, label: string): Date {
  if (!DATE_RE.test(value)) {
    throw new PartnerPaymentError(`${label} must be a date in YYYY-MM-DD format.`, 400, 'invalid_date');
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    throw new PartnerPaymentError(`${label} is not a real calendar date.`, 400, 'invalid_date');
  }
  return dt;
}

export function buildLedger(
  invoices: LedgerInvoiceRow[],
  payments: LedgerPaymentRow[],
  opts: { fromDate?: string; toDate?: string } = {}
) {
  const fromTs = opts.fromDate ? parseLedgerDate(opts.fromDate, 'From date').getTime() : null;
  // Inclusive end date: everything before local midnight of the next day
  // (23:59:59 would drop rows stamped in the last fractional second).
  let toExclusiveTs: number | null = null;
  if (opts.toDate) {
    const to = parseLedgerDate(opts.toDate, 'To date');
    toExclusiveTs = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1).getTime();
  }
  if (fromTs != null && toExclusiveTs != null && fromTs >= toExclusiveTs) {
    throw new PartnerPaymentError('From date must be on or before the to date.', 400, 'invalid_date');
  }

  type Act = Omit<LedgerActivity, 'balance'> & { order: number; seq: number };
  const all: Act[] = [];
  let seq = 0;
  for (const inv of invoices || []) {
    if (inv.type !== 'sale' && inv.type !== 'purchase') continue;
    const isSale = inv.type === 'sale';
    const total = roundMoney(Number(inv.total_amount) || 0);
    all.push({
      ts: new Date(inv.created_at).getTime(),
      date: inv.created_at,
      type: isSale ? 'sale_invoice' : 'purchase_invoice',
      type_display: isSale ? 'SALE' : 'PURCHASE',
      doc_no: inv.invoice_no,
      invoice_no: inv.invoice_no,
      house_name: inv.house_name,
      debit: isSale ? total : 0,
      credit: isSale ? 0 : total,
      order: 0,
      seq: seq++,
    });
  }
  for (const pay of payments || []) {
    // Only real money movements count. Legacy rows typed
    // purchase_invoice/sale_invoice would double-count the header.
    if (pay.type !== 'purchase_payment' && pay.type !== 'sale_collection') continue;
    const isCollection = pay.type === 'sale_collection';
    const amount = roundMoney(Number(pay.amount) || 0);
    all.push({
      ts: new Date(pay.created_at).getTime(),
      date: pay.created_at,
      type: pay.type,
      type_display: isCollection ? 'COLLECTION' : 'PAYMENT',
      doc_no: pay.reference_no || pay.invoice_no || '',
      invoice_no: pay.invoice_no || '',
      house_name: pay.house_name,
      debit: isCollection ? 0 : amount,
      credit: isCollection ? amount : 0,
      order: 1,
      seq: seq++,
    });
  }
  // Chronological; an invoice precedes a payment stamped at the same instant.
  all.sort((a, b) => a.ts - b.ts || a.order - b.order || a.seq - b.seq);

  let opening = 0;
  const period: Act[] = [];
  for (const act of all) {
    if (fromTs != null && act.ts < fromTs) {
      opening = roundMoney(opening + act.debit - act.credit);
      continue;
    }
    if (toExclusiveTs != null && act.ts >= toExclusiveTs) continue;
    period.push(act);
  }

  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const activities: LedgerActivity[] = period.map((act) => {
    running = roundMoney(running + act.debit - act.credit);
    totalDebit = roundMoney(totalDebit + act.debit);
    totalCredit = roundMoney(totalCredit + act.credit);
    const { order, seq: _seq, ...rest } = act;
    return { ...rest, balance: running };
  });

  return {
    opening_balance: opening,
    closing_balance: running,
    total_debit: totalDebit,
    total_credit: totalCredit,
    activities,
  };
}
