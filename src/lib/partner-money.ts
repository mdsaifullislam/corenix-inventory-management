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
// House-level payment allocation (FIFO)
// A payment made to/from a house without picking an invoice is spread over
// that house's open invoices of one direction (purchase dues = we pay,
// sale dues = we collect), oldest invoice first. Pure: the caller locks and
// re-reads the invoice rows inside its transaction, then applies exactly
// these allocations, so the split can never disagree with the dues checked.
// ---------------------------------------------------------------------------

export interface OpenInvoiceForAllocation {
  id: number;
  invoice_no: string;
  total_amount: any;
  paid_amount: any;
  created_at: any;
}
export interface HousePaymentAllocation {
  invoice_id: number;
  invoice_no: string;
  amount: number;
  due_before: number;
  due_after: number;
  paid_after: number;
  payment_status: string;
}

export function allocateHousePaymentFifo(
  invoices: OpenInvoiceForAllocation[],
  amountRaw: any,
  direction: 'pay' | 'collect'
): { amount: number; total_due: number; remaining_due: number; allocations: HousePaymentAllocation[] } {
  const amount = roundMoney(Number(amountRaw));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new PartnerPaymentError('Payment amount must be greater than zero.');
  }
  // Oldest first; id breaks same-instant ties (insertion order).
  const open = (invoices || [])
    .map((inv) => ({ inv, money: invoiceMoney(inv.total_amount, inv.paid_amount) }))
    .filter((x) => x.money.due_amount > MONEY_EPS)
    .sort((a, b) =>
      new Date(a.inv.created_at).getTime() - new Date(b.inv.created_at).getTime() ||
      Number(a.inv.id) - Number(b.inv.id));
  const total_due = roundMoney(open.reduce((s, x) => s + x.money.due_amount, 0));
  if (total_due <= MONEY_EPS) {
    throw new PartnerPaymentError(
      direction === 'pay'
        ? 'This house has no open purchase dues — nothing to pay.'
        : 'This house has no open sale dues — nothing to collect.',
      400,
      'already_paid'
    );
  }
  if (amount > total_due + MONEY_EPS) {
    throw new PartnerPaymentError(
      `Amount exceeds the house's total ${direction === 'pay' ? 'payable' : 'receivable'} due of ${total_due.toFixed(2)}.`,
      400,
      'overpayment'
    );
  }
  const applied = Math.min(amount, total_due);
  let remaining = applied;
  const allocations: HousePaymentAllocation[] = [];
  for (const { inv, money } of open) {
    if (remaining <= MONEY_EPS) break;
    const pay = roundMoney(Math.min(remaining, money.due_amount));
    if (pay <= 0) continue;
    remaining = roundMoney(remaining - pay);
    const after = invoiceMoney(money.total_amount, money.paid_amount + pay);
    allocations.push({
      invoice_id: Number(inv.id),
      invoice_no: inv.invoice_no,
      amount: pay,
      due_before: money.due_amount,
      due_after: after.due_amount,
      paid_after: after.paid_amount,
      payment_status: after.payment_status,
    });
  }
  return {
    amount: applied,
    total_due,
    remaining_due: roundMoney(total_due - applied),
    allocations,
  };
}

// ---------------------------------------------------------------------------
// Ledger
// Debit  = sale invoices (house took goods) + purchase payments (we paid)
// Credit = purchase invoices (we took goods) + sale collections (house paid)
// Balance = Opening + Debit - Credit (positive Dr: house owes us,
//                                     negative Cr: we owe the house)
// ---------------------------------------------------------------------------

export interface LedgerInvoiceRow {
  id?: number | null;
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
  payment_method?: string | null;
  payment_reference?: string | null;
  notes?: string | null;
  payment_id?: number | null;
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
  payment_method?: string | null;
  payment_reference?: string | null;
  notes?: string | null;
  payment_id?: number | null;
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

  type Act = Omit<LedgerActivity, 'balance'> & {
    order: number;
    seq: number;
    sort_ts: number;
    source_id: number;
  };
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
      type_display: isSale ? 'SALE TO HOUSE' : 'PURCHASE',
      doc_no: inv.invoice_no,
      invoice_no: inv.invoice_no,
      house_name: inv.house_name,
      debit: isSale ? total : 0,
      credit: isSale ? 0 : total,
      order: 0,
      seq: seq++,
      sort_ts: new Date(inv.created_at).getTime(),
      source_id: Number(inv.id) || 0,
    });
  }
  for (const pay of payments || []) {
    // Only real money movements count. Legacy rows typed
    // purchase_invoice/sale_invoice would double-count the header.
    if (pay.type !== 'purchase_payment' && pay.type !== 'sale_collection') continue;
    const isCollection = pay.type === 'sale_collection';
    const amount = roundMoney(Number(pay.amount) || 0);
    const paymentDate = new Date(pay.created_at);
    const paymentTs = paymentDate.getTime();
    // House payments chosen by calendar date were historically stamped at
    // exactly noon (and some legacy rows at midnight), losing the actual
    // recording time. Treat those date-only stamps as end-of-day for
    // sequencing: a payment recorded after that day's purchases belongs
    // after them, not in the middle of the statement. Payments with a real
    // time keep that exact timestamp.
    const isDateOnlyStamp =
      (paymentDate.getHours() === 12 || paymentDate.getHours() === 0) &&
      paymentDate.getMinutes() === 0 &&
      paymentDate.getSeconds() === 0 &&
      paymentDate.getMilliseconds() === 0;
    const sortTs = isDateOnlyStamp
      ? new Date(paymentDate.getFullYear(), paymentDate.getMonth(), paymentDate.getDate(), 23, 59, 59, 999).getTime()
      : paymentTs;
    all.push({
      ts: paymentTs,
      date: pay.created_at,
      type: pay.type,
      type_display: isCollection ? 'COLLECTION' : 'PAYMENT',
      doc_no: pay.reference_no || pay.invoice_no || '',
      invoice_no: pay.invoice_no || '',
      house_name: pay.house_name,
      debit: isCollection ? 0 : amount,
      credit: isCollection ? amount : 0,
      payment_method: pay.payment_method || null,
      payment_reference: pay.payment_reference || null,
      notes: pay.notes || null,
      payment_id: pay.payment_id ?? null,
      order: 1,
      seq: seq++,
      sort_ts: sortTs,
      source_id: Number(pay.payment_id) || 0,
    });
  }
  // Actual chronological sequence. At the same instant an invoice precedes
  // its payment; within each type the database id is the insertion order.
  // This sorted order is also the running-balance order for screen + PDF.
  all.sort((a, b) =>
    a.sort_ts - b.sort_ts ||
    a.order - b.order ||
    a.source_id - b.source_id ||
    a.seq - b.seq
  );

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
    const { order, seq: _seq, sort_ts: _sortTs, source_id: _sourceId, ...rest } = act;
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
