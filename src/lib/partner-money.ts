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

/** The one payment-log type that belongs to an invoice type. A row of any
 *  other type tied to the invoice (legacy/mismatched) is not money against
 *  it and must never count in totals or the ledger. */
export function paymentKindForInvoiceType(
  invoiceType: any
): 'purchase_payment' | 'sale_collection' | null {
  if (invoiceType === 'purchase') return 'purchase_payment';
  if (invoiceType === 'sale') return 'sale_collection';
  return null;
}

/** Sum only the payment rows of the correct type for this invoice. */
export function sumInvoicePayments(invoiceType: any, payments: { type?: any; amount?: any }[]): number {
  const kind = paymentKindForInvoiceType(invoiceType);
  if (!kind) return 0;
  return roundMoney(
    (payments || [])
      .filter((p) => p?.type === kind)
      .reduce((s, p) => s + (Number(p.amount) || 0), 0)
  );
}

/** Guard: header paid must never exceed header total (paisa dust aside).
 *  Returns the rounded pair, paid clamped only for that dust. */
export function assertPaidWithinTotal(totalRaw: any, paidRaw: any, label = 'Paid amount') {
  const total_amount = roundMoney(Number(totalRaw));
  const paidRounded = roundMoney(Number(paidRaw));
  if (!Number.isFinite(total_amount) || total_amount < 0) {
    throw new PartnerPaymentError('Invoice total cannot be negative.', 400, 'invalid_total');
  }
  if (!Number.isFinite(paidRounded) || paidRounded < 0) {
    throw new PartnerPaymentError(`${label} cannot be negative.`, 400, 'invalid_payment');
  }
  if (paidRounded > total_amount + MONEY_EPS) {
    throw new PartnerPaymentError(
      `${label} ${paidRounded.toFixed(2)} exceeds the invoice total of ${total_amount.toFixed(2)}.`,
      400,
      'overpayment'
    );
  }
  return { total_amount, paid_amount: Math.min(paidRounded, total_amount) };
}

/** Initial paid at invoice creation. Overpayment is REJECTED, never
 *  silently capped to the total (capping hid typos and logged a payment
 *  the user never confirmed). Non-lend means paid in full. */
export function validateInitialPaid(
  totalRaw: any,
  paidRaw: any,
  opts: { isLend?: boolean; label?: string } = {}
) {
  const { total_amount, paid_amount } = assertPaidWithinTotal(totalRaw, paidRaw, opts.label);
  const initialPaid = opts.isLend === false ? total_amount : paid_amount;
  return invoiceMoney(total_amount, initialPaid);
}

/** How much of the header paid is still missing from the payment log:
 *  paid - SUM(existing correct-type rows), rounded. Existence of a row
 *  proves nothing — a partial/edited log must be topped up by exactly
 *  this diff (negative = log already exceeds the header). */
export function initialPaymentLogDiff(paidRaw: any, existingAmounts: any[]): number {
  const paid = roundMoney(Number(paidRaw) || 0);
  const logged = roundMoney(
    (existingAmounts || []).reduce((s, a) => s + (Number(a) || 0), 0)
  );
  return roundMoney(paid - logged);
}

// ---------------------------------------------------------------------------
// Line allocation
// A payment spreads over an invoice's lines in id order. Each line's due
// is DERIVED (total - paid, clamped at 0), never the stored due_amount,
// which can drift; cancelled/returned lines take no money at all.
// ---------------------------------------------------------------------------

export const EXCLUDED_LINE_STATUSES = [
  'cancelled', 'returned', 'returned_to_house', 'returned_by_house',
] as const;

export interface LineForAllocation {
  id: number;
  total_amount: any;
  paid_amount: any;
  status?: string | null;
}
export interface LineAllocation {
  id: number;
  amount: number;
  paid_after: number;
  due_after: number;
  payment_status: string;
}

export function planLineAllocation(
  lines: LineForAllocation[],
  amountRaw: any
): LineAllocation[] {
  let remaining = roundMoney(Number(amountRaw) || 0);
  const allocations: LineAllocation[] = [];
  const ordered = [...(lines || [])].sort((a, b) => Number(a.id) - Number(b.id));
  for (const line of ordered) {
    if (remaining <= MONEY_EPS) break;
    const status = String(line.status || '').trim().toLowerCase();
    if ((EXCLUDED_LINE_STATUSES as readonly string[]).includes(status)) continue;
    const total = Math.max(0, roundMoney(Number(line.total_amount) || 0));
    const paid = Math.max(0, roundMoney(Number(line.paid_amount) || 0));
    const due = roundMoney(Math.max(0, total - paid));
    if (due <= MONEY_EPS) continue;
    const pay = roundMoney(Math.min(remaining, due));
    if (pay <= 0) continue;
    remaining = roundMoney(remaining - pay);
    const paid_after = roundMoney(paid + pay);
    const due_after = roundMoney(Math.max(0, total - paid_after));
    allocations.push({
      id: Number(line.id),
      amount: pay,
      paid_after,
      due_after,
      payment_status: deriveStatus(paid_after, due_after),
    });
  }
  return allocations;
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
//          + purchase returns (goods sent back to the house)
// Credit = purchase invoices (we took goods) + sale collections (house paid)
// Balance = Opening + Debit - Credit (positive Dr: house owes us,
//                                     negative Cr: we owe the house)
// type_display is exactly one of: Purchase / Payment / Sales / Collection /
// Purchase Return. There is no sale-return invoice/payment type in the
// schema (returns exist only as line statuses), so none is invented here.
// ---------------------------------------------------------------------------

export interface LedgerInvoiceRow {
  id?: number | null;
  invoice_no: string;
  type: string;
  house_name: string;
  total_amount: any;
  created_at: any;
  notes?: string | null;
  payment_method?: string | null;
  is_lend?: any;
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
  /** Activity (display) date chosen by the user; created_at is input time. */
  payment_date?: any;
  /** Linkage from the invoice join, when the caller provides it: a row
   *  linked to a missing invoice (orphan) or to an invoice of the wrong
   *  type for its payment type never enters the ledger. */
  invoice_id?: number | null;
  invoice_type?: string | null;
}
export interface LedgerActivity {
  ts: number;
  date: any;
  type: string;
  type_display: string;
  particular: string;
  doc_no: string;
  invoice_no: string;
  house_name: string;
  debit: number;
  credit: number;
  balance: number;
  payment_method?: string | null;
  payment_reference?: string | null;
  notes?: string | null;
  is_lend?: any;
  payment_id?: number | null;
}

/** One Transaction Summary column/row: amounts are positive magnitudes
 *  summed by activity date (invoice date / payment_date), never netted. */
export interface TransactionSummaryBucket {
  label: string;
  range_label: string;
  sales: number;
  collection: number;
  purchase: number;
  purchase_return: number;
  payment: number;
}
export interface TransactionSummary {
  selective: TransactionSummaryBucket;
  months: TransactionSummaryBucket[];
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

/** Today's calendar date in Asia/Dhaka (YYYY-MM-DD), whatever the server
 *  timezone is — a UTC server is still on yesterday during Dhaka's first
 *  six hours, and must not reject a payment dated Dhaka-today. */
export function dhakaToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

/** Validate a house-payment activity date: real YYYY-MM-DD, not after
 *  Dhaka today. Returns the date string unchanged. */
export function validateHousePaymentDate(dateRaw: any, now: Date = new Date()): string {
  const date = String(dateRaw || '');
  parseLedgerDate(date, 'Payment date');
  if (date > dhakaToday(now)) {
    throw new PartnerPaymentError('Payment date cannot be in the future.', 400, 'invalid_date');
  }
  return date;
}

const cleanText = (v: any): string => (typeof v === 'string' ? v.trim() : '');

/** Invoice Particular: the invoice notes when written; otherwise Credit
 *  for a lend/credit invoice, else how it was settled (payment_method),
 *  else the plain Purchase/Sales Ref fallback. */
function invoiceParticular(inv: LedgerInvoiceRow): string {
  const notes = cleanText(inv.notes);
  if (notes) return notes;
  if (inv.is_lend === true || Number(inv.is_lend) === 1) return 'Credit';
  const method = cleanText(inv.payment_method);
  if (method) return method;
  if (inv.type === 'sale') return 'Sales Ref';
  if (inv.type === 'purchase_return') return 'Purchase Return Ref';
  return 'Purchase Ref';
}

/** Payment/Collection Particular: method (Cash when none was recorded)
 *  plus its reference when there is one, e.g. "Bank Transfer · TXN-9". */
function paymentParticular(pay: LedgerPaymentRow): string {
  const method = cleanText(pay.payment_method) || 'Cash';
  const reference = cleanText(pay.payment_reference);
  return reference ? `${method} · ${reference}` : method;
}

/** Activity-date instant for period/summary bucketing. A date-only value
 *  (payment_date) is that calendar day at local midnight — new Date(str)
 *  would parse it as UTC midnight and shift it a day in some timezones. */
function activityTs(value: any): number {
  if (typeof value === 'string' && DATE_RE.test(value)) {
    try {
      return parseLedgerDate(value, 'Activity date').getTime();
    } catch {
      return NaN;
    }
  }
  return new Date(value).getTime();
}

const isoDate = (y: number, m0: number, d: number): string =>
  `${y}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

type SummaryKind = 'sales' | 'collection' | 'purchase' | 'purchase_return' | 'payment';

export function buildLedger(
  invoices: LedgerInvoiceRow[],
  payments: LedgerPaymentRow[],
  opts: { fromDate?: string; toDate?: string; now?: Date } = {}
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
    activity_ts: number;
    source_id: number;
    summary_kind: SummaryKind;
    summary_amount: number;
  };
  const all: Act[] = [];
  let seq = 0;
  for (const inv of invoices || []) {
    if (inv.type !== 'sale' && inv.type !== 'purchase' && inv.type !== 'purchase_return') continue;
    const isSale = inv.type === 'sale';
    const isReturn = inv.type === 'purchase_return';
    const total = roundMoney(Number(inv.total_amount) || 0);
    all.push({
      ts: new Date(inv.created_at).getTime(),
      date: inv.created_at,
      type: isSale ? 'sale_invoice' : isReturn ? 'purchase_return' : 'purchase_invoice',
      type_display: isSale ? 'Sales' : isReturn ? 'Purchase Return' : 'Purchase',
      particular: invoiceParticular(inv),
      doc_no: inv.invoice_no,
      invoice_no: inv.invoice_no,
      house_name: inv.house_name,
      // Purchase Cr; Sales and Purchase Return Dr.
      debit: isSale || isReturn ? total : 0,
      credit: isSale || isReturn ? 0 : total,
      payment_method: cleanText(inv.payment_method) || null,
      payment_reference: null,
      notes: cleanText(inv.notes) || null,
      is_lend: inv.is_lend ?? null,
      order: 0,
      seq: seq++,
      sort_ts: new Date(inv.created_at).getTime(),
      activity_ts: activityTs(inv.created_at),
      source_id: Number(inv.id) || 0,
      summary_kind: isSale ? 'sales' : isReturn ? 'purchase_return' : 'purchase',
      summary_amount: total,
    });
  }
  for (const pay of payments || []) {
    // Only real money movements count. Legacy rows typed
    // purchase_invoice/sale_invoice would double-count the header.
    if (pay.type !== 'purchase_payment' && pay.type !== 'sale_collection') continue;
    // Orphan / mismatched rows never count: linked to an invoice that no
    // longer exists (invoice_id set, joined type missing), or a payment
    // type that does not belong to its invoice's type (a sale_collection
    // on a purchase invoice would flip the ledger sign). The ledger SQL
    // already excludes both; this guards direct callers too.
    if (pay.invoice_type != null) {
      if (paymentKindForInvoiceType(pay.invoice_type) !== pay.type) continue;
    } else if (pay.invoice_id != null) {
      continue;
    }
    const isCollection = pay.type === 'sale_collection';
    const amount = roundMoney(Number(pay.amount) || 0);
    // Strict input-time sequence: created_at is when the payment was
    // entered (always NOW() at insert); payment_date is only the activity
    // date shown/filtered. A backdated payment entered last therefore
    // appears last, whatever date it displays. No end-of-day adjustment.
    const paymentTs = new Date(pay.created_at).getTime();
    all.push({
      ts: paymentTs,
      date: pay.payment_date || pay.created_at,
      type: pay.type,
      type_display: isCollection ? 'Collection' : 'Payment',
      particular: paymentParticular(pay),
      doc_no: pay.reference_no || pay.invoice_no || '',
      invoice_no: pay.invoice_no || '',
      house_name: pay.house_name,
      // Payment Dr; Collection Cr.
      debit: isCollection ? 0 : amount,
      credit: isCollection ? amount : 0,
      payment_method: cleanText(pay.payment_method) || null,
      payment_reference: cleanText(pay.payment_reference) || null,
      notes: pay.notes || null,
      payment_id: pay.payment_id ?? null,
      order: 1,
      seq: seq++,
      sort_ts: paymentTs,
      activity_ts: activityTs(pay.payment_date || pay.created_at),
      source_id: Number(pay.payment_id) || 0,
      summary_kind: isCollection ? 'collection' : 'payment',
      summary_amount: amount,
    });
  }
  // Strict input-time sequence (created_at = when entered; latest input
  // last), for screen + PDF and the running balance. NOW() is the
  // transaction timestamp, so an invoice and its initial payment share an
  // instant: invoice first, then database id (insertion order).
  all.sort((a, b) =>
    a.sort_ts - b.sort_ts ||
    a.order - b.order ||
    a.source_id - b.source_id ||
    a.seq - b.seq
  );

  let opening = 0;
  const period: Act[] = [];
  for (const act of all) {
    if (fromTs != null && act.activity_ts < fromTs) {
      opening = roundMoney(opening + act.debit - act.credit);
      continue;
    }
    if (toExclusiveTs != null && act.activity_ts >= toExclusiveTs) continue;
    period.push(act);
  }

  let running = opening;
  let totalDebit = 0;
  let totalCredit = 0;
  const activities: LedgerActivity[] = period.map((act) => {
    running = roundMoney(running + act.debit - act.credit);
    totalDebit = roundMoney(totalDebit + act.debit);
    totalCredit = roundMoney(totalCredit + act.credit);
    const {
      order, seq: _seq, sort_ts: _sortTs, activity_ts: _activityTs,
      source_id: _sourceId, summary_kind: _kind, summary_amount: _amount, ...rest
    } = act;
    return { ...rest, balance: running };
  });

  // Transaction Summary, summed by ACTIVITY date over every row (not just
  // the displayed period): selective = the selected from-to (all-time when
  // neither bound is given; a single bound still applies), months = the
  // month of toDate — or Dhaka today when no toDate — from the 1st to that
  // day, then the previous two full months, newest first.
  const bucket = (
    label: string, rangeLabel: string, startTs: number | null, endExclusiveTs: number | null
  ): TransactionSummaryBucket => {
    const sums: Record<SummaryKind, number> = {
      sales: 0, collection: 0, purchase: 0, purchase_return: 0, payment: 0,
    };
    for (const act of all) {
      if (!Number.isFinite(act.activity_ts)) continue;
      if (startTs != null && act.activity_ts < startTs) continue;
      if (endExclusiveTs != null && act.activity_ts >= endExclusiveTs) continue;
      sums[act.summary_kind] = roundMoney(sums[act.summary_kind] + act.summary_amount);
    }
    return { label, range_label: rangeLabel, ...sums };
  };

  const selectiveRange =
    opts.fromDate && opts.toDate ? `${opts.fromDate} to ${opts.toDate}`
    : opts.fromDate ? `From ${opts.fromDate}`
    : opts.toDate ? `Up to ${opts.toDate}`
    : 'All time';
  const selective = bucket('Selective', selectiveRange, fromTs, toExclusiveTs);

  const anchor = opts.toDate || dhakaToday(opts.now || new Date());
  const [anchorY, anchorM, anchorD] = anchor.split('-').map(Number);
  const months: TransactionSummaryBucket[] = [];
  for (let back = 0; back < 3; back++) {
    const first = new Date(anchorY, anchorM - 1 - back, 1);
    const y = first.getFullYear();
    const m0 = first.getMonth();
    const lastDay = back === 0 ? anchorD : new Date(y, m0 + 1, 0).getDate();
    const label = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' }).format(first);
    months.push(bucket(
      label,
      `${isoDate(y, m0, 1)} to ${isoDate(y, m0, lastDay)}`,
      first.getTime(),
      new Date(y, m0, lastDay + 1).getTime()
    ));
  }

  return {
    opening_balance: opening,
    closing_balance: running,
    total_debit: totalDebit,
    total_credit: totalCredit,
    activities,
    transaction_summary: { selective, months } as TransactionSummary,
  };
}
