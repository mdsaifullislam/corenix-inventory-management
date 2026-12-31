// Pure helpers for the admin FULL edit (approval-edits.ts).
// No DB imports, so every money / serial / status rule that decides
// what a full edit must reverse or re-apply is unit-tested directly
// (src/lib/__tests__/run-full-edit-tests.mjs).
//
// Model recap (see partner-invoices.ts / approvals.ts):
// - Partner purchase/sale stock effects exist only while the invoice
//   is approval 'approved' (pending/rejected move nothing, and the
//   house ledger excludes them).
// - POS stock effects exist only while approval is 'approved' AND
//   the order is in a fulfilled status (delivered etc.); a pending-
//   approval, cancelled or returned POS sale holds no stock.
// - Transfer effects: 'received' = source deducted + destination
//   credited; 'in_transit' = source deducted only; pending-approval
//   or cancelled = nothing moved.

export const FULL_EDIT_EPS = 0.005;

export function roundMoney(n: number): number {
  const v = Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
}

export function moneyEq(a: any, b: any): boolean {
  return Math.abs(roundMoney(Number(a) || 0) - roundMoney(Number(b) || 0)) <= FULL_EDIT_EPS;
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

/** Legacy NULL / unknown approval values count as approved. */
export function normalizeApprovalStatus(raw: any): ApprovalStatus {
  const s = String(raw || 'approved').toLowerCase().trim();
  return s === 'pending' || s === 'rejected' ? s : 'approved';
}

export function isValidApprovalStatus(raw: any): boolean {
  return ['pending', 'approved', 'rejected'].includes(String(raw || '').toLowerCase().trim());
}

/** Partner invoice payment status, derived from paid vs total. */
export function derivePartnerPaymentStatus(paid: number, total: number): string {
  const due = roundMoney(total - paid);
  if (due <= FULL_EDIT_EPS) return 'paid';
  if (paid > FULL_EDIT_EPS) return 'partially_paid';
  return 'lend';
}

/** POS payment status, derived from paid vs total. */
export function derivePosPaymentStatus(paid: number, total: number): string {
  if (total <= FULL_EDIT_EPS) return paid > FULL_EDIT_EPS ? 'paid' : 'unpaid';
  if (paid >= total - FULL_EDIT_EPS) return 'paid';
  if (paid > FULL_EDIT_EPS) return 'partially_paid';
  return 'unpaid';
}

export interface PricedLine {
  quantity: number;
  price: number;
  cost?: number;
  status?: string | null;
}

/** Partner line statuses whose goods came back / never moved: they
 *  carry no money — excluded from the header total, due, house
 *  ledger and FIFO dues (mirrors EXCLUDED_LINE_STATUSES in
 *  partner-money.ts; kept local so this file stays dependency-free). */
export const PARTNER_EXCLUDED_LINE_STATUSES = [
  'cancelled', 'returned', 'returned_to_house', 'returned_by_house',
] as const;

export function isPartnerLineExcluded(status: any): boolean {
  return (PARTNER_EXCLUDED_LINE_STATUSES as readonly string[]).includes(
    String(status || '').trim().toLowerCase()
  );
}

/** Line totals + invoice subtotal/cogs for a set of priced lines. */
export function computeLineTotals(lines: PricedLine[]): {
  lineTotals: number[];
  lineCosts: number[];
  subtotal: number;
  cogs: number;
} {
  const lineTotals = (lines || []).map((l) =>
    roundMoney((Number(l.quantity) || 0) * (Number(l.price) || 0))
  );
  const lineCosts = (lines || []).map((l) =>
    roundMoney((Number(l.quantity) || 0) * (Number(l.cost) || 0))
  );
  return {
    lineTotals,
    lineCosts,
    subtotal: roundMoney(lineTotals.reduce((s, v) => s + v, 0)),
    cogs: roundMoney(lineCosts.reduce((s, v) => s + v, 0)),
  };
}

export interface PartnerTotals {
  /** Money total: active lines only (returned/cancelled excluded). */
  total: number;
  /** All lines incl. returned/cancelled (paid may reach this: the
   *  excess over `total` is an advance/refund the house owes). */
  grossTotal: number;
  paid: number;
  due: number;
  paymentStatus: string;
  lineTotals: number[];
}

/**
 * Partner invoice money: total is the sum of ACTIVE line price x
 * quantity — returned/cancelled lines sent the goods back, so they
 * must not sit in the header total, the house ledger or FIFO dues.
 * Paid is the header figure the admin set (validated <= grossTotal
 * by the caller; paid above the active total is an advance/refund
 * owed back, due clamps to 0). A non-lend invoice is settled in
 * full, so paid is forced to the total exactly like invoice
 * creation — unless a line came back, when the amount actually
 * paid stands (forcing it down would erase the refund owed).
 */
export function partnerTotals(
  lines: PricedLine[],
  paidRaw: number,
  isLend: boolean
): PartnerTotals {
  const { lineTotals, subtotal: grossTotal } = computeLineTotals(lines);
  const total = roundMoney(
    (lines || []).reduce(
      (s, l, i) => (isPartnerLineExcluded(l.status) ? s : s + lineTotals[i]),
      0
    )
  );
  const hasExcluded = (lines || []).some((l) => isPartnerLineExcluded(l.status));
  const paid = isLend || hasExcluded
    ? roundMoney(Number(paidRaw) || 0)
    : total;
  const due = roundMoney(Math.max(0, total - paid));
  return {
    total,
    grossTotal,
    paid,
    due,
    paymentStatus: derivePartnerPaymentStatus(paid, total),
    lineTotals,
  };
}

export interface PosTotals {
  subtotal: number;
  discount: number;
  shippingFee: number;
  tax: number;
  total: number;
  cogs: number;
  profit: number;
  paid: number;
  due: number;
  paymentStatus: string;
  lineTotals: number[];
  lineCosts: number[];
}

/**
 * POS money: total = subtotal - discount + shipping + tax; profit
 * excludes shipping/tax (pass-through money). Discount is capped at
 * the subtotal here; the caller rejects an over-large discount with
 * a clear error before relying on the cap.
 */
export function posTotals(
  lines: PricedLine[],
  opts: { discount?: number; shippingFee?: number; tax?: number; paid?: number }
): PosTotals {
  const { lineTotals, lineCosts, subtotal, cogs } = computeLineTotals(lines);
  const discount = roundMoney(Math.min(Math.max(0, Number(opts.discount) || 0), subtotal));
  const shippingFee = roundMoney(Math.max(0, Number(opts.shippingFee) || 0));
  const tax = roundMoney(Math.max(0, Number(opts.tax) || 0));
  const total = roundMoney(subtotal - discount + shippingFee + tax);
  const paid = roundMoney(Number(opts.paid) || 0);
  return {
    subtotal,
    discount,
    shippingFee,
    tax,
    total,
    cogs,
    profit: roundMoney(subtotal - discount - cogs),
    paid,
    due: roundMoney(Math.max(0, total - paid)),
    paymentStatus: derivePosPaymentStatus(paid, total),
    lineTotals,
    lineCosts,
  };
}

export interface LinePaidAllocation {
  paid: number;
  due: number;
  paymentStatus: string;
}

/**
 * Redistribute a header paid amount across lines FIFO (line order),
 * the same allocation invoice creation / settlement uses, so line
 * paid/due/status always foot with the header after an edit.
 * Returned/cancelled lines (statuses given) are skipped entirely.
 */
export function allocatePaidAcrossLines(
  lineTotals: number[],
  paidRaw: number,
  statuses?: (string | null | undefined)[]
): LinePaidAllocation[] {
  let remaining = roundMoney(Math.max(0, Number(paidRaw) || 0));
  return (lineTotals || []).map((totalRaw, i) => {
    // Returned/cancelled lines take no money (same rule as
    // planLineAllocation): paid 0, due 0, never first in the queue.
    if (statuses && isPartnerLineExcluded(statuses[i])) {
      return { paid: 0, due: 0, paymentStatus: 'paid' };
    }
    const total = roundMoney(Number(totalRaw) || 0);
    const paid = roundMoney(Math.min(remaining, total));
    remaining = roundMoney(remaining - paid);
    const due = roundMoney(total - paid);
    return { paid, due, paymentStatus: derivePartnerPaymentStatus(paid, total) };
  });
}

export type PaymentLogOp =
  | { type: 'create'; amount: number }
  | { type: 'update'; index: number; amount: number }
  | { type: 'delete'; index: number };

/**
 * Plan how to make an invoice's payment-log rows sum to a target
 * paid amount without rewriting history wholesale:
 * - increase: grow the LATEST row (or create the first row);
 * - decrease: shrink/delete from the LATEST row backwards, so the
 *   earliest (initial) payment survives longest;
 * - already equal: no ops.
 * `existingAmounts` is chronological (oldest first); indexes refer
 * to that array. The caller applies ops inside its transaction and
 * syncs house/branch/reference on the surviving rows.
 */
export function planPaymentLogReconcile(
  existingAmounts: number[],
  targetRaw: number
): PaymentLogOp[] {
  const amounts = (existingAmounts || []).map((a) => roundMoney(Number(a) || 0));
  const target = roundMoney(Math.max(0, Number(targetRaw) || 0));
  const sum = roundMoney(amounts.reduce((s, v) => s + v, 0));
  const diff = roundMoney(target - sum);
  if (Math.abs(diff) <= FULL_EDIT_EPS) return [];
  if (diff > 0) {
    if (!amounts.length) return [{ type: 'create', amount: target }];
    const last = amounts.length - 1;
    return [{ type: 'update', index: last, amount: roundMoney(amounts[last] + diff) }];
  }
  // Decrease: consume from the latest row backwards.
  let excess = roundMoney(-diff);
  const ops: PaymentLogOp[] = [];
  for (let i = amounts.length - 1; i >= 0 && excess > FULL_EDIT_EPS; i--) {
    if (amounts[i] <= excess + FULL_EDIT_EPS) {
      ops.push({ type: 'delete', index: i });
      excess = roundMoney(excess - amounts[i]);
    } else {
      ops.push({ type: 'update', index: i, amount: roundMoney(amounts[i] - excess) });
      excess = 0;
    }
  }
  return ops;
}

export const serialKey = (s: any) => String(s || '').trim().toLowerCase();

/** Case-insensitive serial set diff (added / removed / kept). */
export function serialDiff(
  oldSerials: string[],
  newSerials: string[]
): { added: string[]; removed: string[]; kept: string[] } {
  const oldByKey = new Map<string, string>();
  for (const s of oldSerials || []) {
    const t = String(s || '').trim();
    if (t) oldByKey.set(serialKey(t), t);
  }
  const newByKey = new Map<string, string>();
  for (const s of newSerials || []) {
    const t = String(s || '').trim();
    if (t) newByKey.set(serialKey(t), t);
  }
  const added: string[] = [];
  const kept: string[] = [];
  for (const [key, value] of newByKey) {
    if (oldByKey.has(key)) kept.push(oldByKey.get(key)!);
    else added.push(value);
  }
  const removed: string[] = [];
  for (const [key, value] of oldByKey) {
    if (!newByKey.has(key)) removed.push(value);
  }
  return { added, removed, kept };
}

export function serialSetsEqual(a: string[], b: string[]): boolean {
  const d = serialDiff(a, b);
  return d.added.length === 0 && d.removed.length === 0;
}

/**
 * Validate a partner/transfer line's serial list against its
 * quantity. Returns an error message or null. Partner lines always
 * need one serial per unit; transfer lines may carry none (bulk
 * stock) but a partial list is never valid.
 */
export function serialQuantityError(
  serials: string[],
  quantity: number,
  opts: { required: boolean; label: string }
): string | null {
  const list = (serials || []).map((s) => String(s || '').trim()).filter(Boolean);
  if (list.length !== (serials || []).length) {
    return `"${opts.label}": every unit needs a serial number (no blanks).`;
  }
  if (opts.required && list.length === 0) {
    return `"${opts.label}": every product needs serial numbers (one per unit).`;
  }
  if (list.length > 0 && list.length !== quantity) {
    return `"${opts.label}": quantity is ${quantity} but ${list.length} serial number(s) were given — one serial per unit is required.`;
  }
  const seen = new Set<string>();
  for (const s of list) {
    if (s.length > 100) return `"${opts.label}": a serial number is longer than 100 characters.`;
    if (seen.has(serialKey(s))) return `Serial number ${s} appears more than once.`;
    seen.add(serialKey(s));
  }
  return null;
}

// ---------------------------------------------------------------------------
// Status -> stock-effect classification. A full edit reverses the old
// effect and applies the new one; when both classify the same and a
// line is stock-identical, that line is left completely untouched.
// ---------------------------------------------------------------------------

/** Partner purchase/sale: effects live only while approved. */
export function partnerEffect(approvalStatus: any): 'applied' | 'none' {
  return normalizeApprovalStatus(approvalStatus) === 'approved' ? 'applied' : 'none';
}

const POS_FULFILLED = new Set(['delivered', 'confirmed', 'processing', 'shipped']);

/** POS: effects live only while approved AND fulfilled. */
export function posEffect(approvalStatus: any, orderStatus: any): 'applied' | 'none' {
  if (normalizeApprovalStatus(approvalStatus) !== 'approved') return 'none';
  return POS_FULFILLED.has(String(orderStatus || '').toLowerCase().trim())
    ? 'applied'
    : 'none';
}

export type TransferEffect = 'none' | 'in_transit' | 'received';

/**
 * Transfer: pending-approval / rejected / cancelled moved nothing.
 * An approved transfer still marked 'pending' is treated as
 * dispatched (source deducted), matching settleStockTransfer's
 * cancel path which credits the source back.
 */
export function transferEffect(approvalStatus: any, status: any): TransferEffect {
  if (normalizeApprovalStatus(approvalStatus) !== 'approved') return 'none';
  const s = String(status || '').toLowerCase().trim();
  if (s === 'received') return 'received';
  if (s === 'in_transit' || s === 'pending') return 'in_transit';
  return 'none';
}

export interface EffectTransition<E extends string> {
  reverseOld: boolean;
  applyNew: boolean;
  changed: boolean;
}

/** Whether an edit must reverse the old effect / apply the new one. */
export function effectTransition<E extends string>(
  oldEffect: E,
  newEffect: E,
  noneValue: E
): EffectTransition<E> {
  return {
    reverseOld: oldEffect !== noneValue,
    applyNew: newEffect !== noneValue,
    changed: oldEffect !== newEffect,
  };
}

// ---------------------------------------------------------------------------
// User-edit guards.
// ---------------------------------------------------------------------------

export function isSuperAdminRole(role: {
  id?: any;
  slug?: any;
  name?: any;
} | null | undefined): boolean {
  if (!role) return false;
  const slug = String(role.slug || '').toLowerCase().replace(/_/g, '-');
  const name = String(role.name || '').toLowerCase().trim();
  return (
    Number(role.id) === 1 ||
    slug === 'super-admin' ||
    slug === 'superadmin' ||
    name === 'super admin'
  );
}

export interface UserEditGuardInput {
  actorId: number;
  actorIsSuperAdmin: boolean;
  targetId: number;
  targetWasSuperAdmin: boolean;
  targetWillBeSuperAdmin: boolean;
  /** Role / status / approval / email / password is being changed. */
  sensitiveChange: boolean;
  roleChanged: boolean;
  /** New status is not 'active' or approval is not 'approved'. */
  willBeInactive: boolean;
  /** Active super admins other than the target. */
  otherActiveSuperAdmins: number;
}

/**
 * Returns a blocking error message, or null when the user edit may
 * proceed. Rules: nobody demotes/deactivates themselves; the last
 * active Super Admin cannot be demoted or deactivated; only a Super
 * Admin assigns the Super Admin role or touches a Super Admin
 * account's sensitive fields (existing users-route rule).
 */
export function userEditGuard(input: UserEditGuardInput): string | null {
  const self = Number(input.actorId) === Number(input.targetId);
  if (self && input.roleChanged) {
    return 'You cannot change your own role. Ask another admin.';
  }
  if (self && input.willBeInactive) {
    return 'You cannot deactivate or suspend your own account.';
  }
  if (
    input.targetWasSuperAdmin &&
    (!input.targetWillBeSuperAdmin || input.willBeInactive) &&
    input.otherActiveSuperAdmins <= 0
  ) {
    return 'This is the last active Super Admin — the account cannot be demoted or deactivated.';
  }
  if (!input.actorIsSuperAdmin && input.targetWillBeSuperAdmin && !input.targetWasSuperAdmin) {
    return 'Only a Super Administrator can assign the Super Admin role.';
  }
  if (!input.actorIsSuperAdmin && input.targetWasSuperAdmin && input.sensitiveChange) {
    return 'Only a Super Administrator can change a Super Admin account\'s role, status, email or password.';
  }
  return null;
}

/** Strict YYYY-MM-DD calendar-date check (no Date rollover tricks). */
export function isValidDateOnly(raw: any): boolean {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

/** YYYY-MM-DD in local (Dhaka session) time, for date inputs. */
export function dateOnlyOf(value: any): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
