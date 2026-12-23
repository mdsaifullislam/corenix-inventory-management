/**
 * Single source of truth for Dashboard + Reports sales numbers.
 *
 * DEFINITION (used identically everywhere):
 * - A "real sale" is an order that is BOTH completed and paid:
 *     order_status = 'delivered' AND payment_status = 'paid'
 *   Pending / confirmed / processing / shipped / cancelled / returned
 *   orders and unpaid / partially_paid / refunded orders never count
 *   toward revenue, profit, order counts or units — on either screen.
 *   (POS sales are inserted delivered+paid, so they count immediately;
 *   an online order counts only once delivered AND marked paid.)
 * - Revenue = net merchandise revenue: order total minus shipping fee
 *   and tax (= subtotal - discount), allocated to line items in
 *   proportion to each item's total_price. Shipping/tax are not sales
 *   revenue; discounts reduce it.
 * - COGS / profit use the REAL purchase cost, never the stored
 *   orders.gross_profit / cogs_total / order_items.unit_cost: historical
 *   online rows stored unit_cost as a flat 82% of price (flat 18%
 *   margin — verified in the 2026-12-03 dump), while POS rows stored
 *   real cost. Cost per unit = products.purchase_cost, falling back to
 *   products.avg_cost, then to the item's stored unit_cost only when the
 *   product/costs are missing. This is the product's current purchase
 *   cost (no reliable at-sale snapshot exists for online orders).
 *   Gross profit = revenue - COGS.
 * - Aggregates are line-item based on both screens, so Dashboard totals
 *   and Reports (all-time, all branches) match exactly. An order with
 *   no line items contributes nothing on either screen.
 * - Net profit (Reports) = gross profit - operating expenses
 *   (expenses.expense_date) - RMA costs (rma_cases.created_at), where
 *   expenses/RMA are scoped to the SAME date range (and branch, for
 *   expenses; rma_cases has no branch column) as the sales. "Today"
 *   therefore subtracts only today's expenses/RMA, never all-time.
 * - All date boundaries are Asia/Dhaka calendar days. orders.created_at
 *   is a timezone-less timestamp treated as Dhaka wall-clock; the
 *   Dhaka "today" is computed here and passed as a parameter instead of
 *   relying on the database server's CURRENT_DATE / NOW() timezone.
 */

export const SALES_TIME_ZONE = 'Asia/Dhaka';

/** SQL predicate for a real (completed + paid) sale. Alias = orders alias. */
export function realSaleSql(alias = 'o'): string {
  return `${alias}.order_status = 'delivered' AND ${alias}.payment_status = 'paid'`;
}

/**
 * Net merchandise revenue allocated to one order_items row.
 * Requires aliases: o = orders, oi = order_items.
 */
export const ITEM_REVENUE_SQL = `(CASE WHEN o.subtotal > 0
  THEN oi.total_price * (o.total_amount - o.shipping_fee - o.tax_amount) / o.subtotal
  ELSE oi.total_price END)`;

/**
 * Real purchase-cost COGS for one order_items row.
 * Requires aliases: oi = order_items, p = products (LEFT JOIN).
 */
export const ITEM_COGS_SQL = `(COALESCE(NULLIF(p.purchase_cost, 0), NULLIF(p.avg_cost, 0), oi.unit_cost) * oi.quantity)`;

/** Real purchase cost per unit for one order_items row (aliases oi, p). */
export const ITEM_UNIT_COST_SQL = `COALESCE(NULLIF(p.purchase_cost, 0), NULLIF(p.avg_cost, 0), oi.unit_cost)`;

/** Today's date in Asia/Dhaka as YYYY-MM-DD. */
export function dhakaToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: SALES_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Shift a YYYY-MM-DD date by whole days (calendar arithmetic, UTC-safe). */
export function shiftDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export interface DateRange {
  /** Inclusive start YYYY-MM-DD, or null for unbounded. */
  start: string | null;
  /** Exclusive end YYYY-MM-DD, or null for unbounded. */
  endExclusive: string | null;
}

/**
 * Resolve a Reports dateRange preset to Asia/Dhaka calendar boundaries.
 * 'all' (and unknown values) = unbounded. Custom needs both dates.
 */
export function resolveDateRange(
  dateRange: string,
  startDate?: string | null,
  endDate?: string | null,
  today: string = dhakaToday()
): DateRange {
  switch (dateRange) {
    case 'today':
      return { start: today, endExclusive: shiftDate(today, 1) };
    case 'yesterday':
      return { start: shiftDate(today, -1), endExclusive: today };
    case 'last_7_days':
      // Last 7 Dhaka calendar days including today.
      return { start: shiftDate(today, -6), endExclusive: shiftDate(today, 1) };
    case 'this_month':
      return { start: `${today.slice(0, 8)}01`, endExclusive: shiftDate(today, 1) };
    case 'last_month': {
      const firstOfThis = `${today.slice(0, 8)}01`;
      const lastOfPrev = shiftDate(firstOfThis, -1);
      return { start: `${lastOfPrev.slice(0, 8)}01`, endExclusive: firstOfThis };
    }
    case 'custom':
      if (startDate && endDate) {
        return { start: startDate, endExclusive: shiftDate(endDate, 1) };
      }
      return { start: null, endExclusive: null };
    default:
      return { start: null, endExclusive: null };
  }
}

/**
 * SQL fragment + params restricting a timestamp/date column to a range.
 * Returns e.g. { sql: ' AND o.created_at >= ?::date AND o.created_at < ?::date', params: [...] }
 */
export function dateRangeSql(column: string, range: DateRange): { sql: string; params: string[] } {
  let sql = '';
  const params: string[] = [];
  if (range.start) {
    sql += ` AND ${column} >= ?::date`;
    params.push(range.start);
  }
  if (range.endExclusive) {
    sql += ` AND ${column} < ?::date`;
    params.push(range.endExclusive);
  }
  return { sql, params };
}
