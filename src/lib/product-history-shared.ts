/**
 * Product History — pure aggregation/filter logic shared by the staff API,
 * the admin page and tests. No DB access here.
 *
 * One timeline event per real-world movement of a product/unit:
 * house purchase, distributor PO receipt, POS sale, online order,
 * sell-to-house, branch transfer, RMA case, stock adjustment.
 */

export type HistoryEventType =
  | 'house_purchase'
  | 'po_receipt'
  | 'pos_sale'
  | 'online_order'
  | 'house_sale'
  | 'transfer'
  | 'rma'
  | 'adjustment';

export const HISTORY_EVENT_TYPES: { key: HistoryEventType | 'all'; label: string }[] = [
  { key: 'all', label: 'All events' },
  { key: 'house_purchase', label: 'Purchased from house' },
  { key: 'po_receipt', label: 'Distributor PO' },
  { key: 'pos_sale', label: 'POS sale' },
  { key: 'online_order', label: 'Online order' },
  { key: 'house_sale', label: 'Sold to house' },
  { key: 'transfer', label: 'Branch transfer' },
  { key: 'rma', label: 'RMA' },
  { key: 'adjustment', label: 'Stock adjustment' },
];

export interface HistoryEvent {
  id: string;
  type: HistoryEventType;
  /** ISO timestamp (or date) of the event. */
  date: string | null;
  title: string;
  /** House / supplier / customer name, when known. */
  party: string | null;
  partyPhone: string | null;
  branchId: number | null;
  branchName: string | null;
  /** Second branch for transfers (destination). */
  toBranchId?: number | null;
  toBranchName?: string | null;
  quantity: number;
  /** Signed stock effect: +in, -out, 0 = no quantity change (RMA). */
  qtyDelta: number;
  unitPrice: number | null;
  totalAmount: number | null;
  paidAmount: number | null;
  dueAmount: number | null;
  paymentStatus: string | null;
  paymentMethod: string | null;
  /** Sale profit when a real unit cost is known, else null. */
  profit: number | null;
  serials: string[];
  reference: string | null;
  href: string | null;
  status: string | null;
  notes: string | null;
}

export interface HistoryFilters {
  type?: string | null;
  from?: string | null; // YYYY-MM-DD
  to?: string | null; // YYYY-MM-DD
  branchId?: number | string | null;
  party?: string | null;
  serial?: string | null;
}

/** Split a stored serial field (comma / space / newline / JSON array). */
export function splitSerials(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  const raw = String(value).trim();
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v).trim()).filter(Boolean);
    } catch { /* fall through to plain splitting */ }
  }
  return raw
    .split(/[\s,;|]+/)
    .map((s) => s.replace(/^["'[\]]+|["'[\]]+$/g, '').trim())
    .filter(Boolean);
}

export function serialMatches(serials: string[], needle: string): boolean {
  const n = needle.trim().toLowerCase();
  if (!n) return true;
  return serials.some((s) => s.toLowerCase().includes(n));
}

/** True when a serial list contains this exact serial (case-insensitive). */
export function hasExactSerial(serials: string[], serial: string): boolean {
  const n = serial.trim().toLowerCase();
  if (!n) return false;
  return serials.some((s) => s.trim().toLowerCase() === n);
}

/** Timeline for one unit only: events whose serial list contains it exactly. */
export function eventsForSerial(events: HistoryEvent[], serial: string): HistoryEvent[] {
  return events.filter((e) => hasExactSerial(e.serials, serial));
}

function eventTime(e: HistoryEvent): number {
  const t = e.date ? new Date(e.date).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
}

/** Newest first; undated events last. Stable for equal timestamps. */
export function sortEvents(events: HistoryEvent[]): HistoryEvent[] {
  return [...events].sort((a, b) => eventTime(b) - eventTime(a));
}

export function filterEvents(events: HistoryEvent[], f: HistoryFilters): HistoryEvent[] {
  const type = (f.type || 'all').trim();
  const from = f.from ? new Date(`${f.from}T00:00:00`).getTime() : null;
  const to = f.to ? new Date(`${f.to}T23:59:59.999`).getTime() : null;
  const branchId = f.branchId ? Number(f.branchId) : null;
  const party = (f.party || '').trim().toLowerCase();
  const serial = (f.serial || '').trim();
  return events.filter((e) => {
    if (type !== 'all' && e.type !== type) return false;
    if (from !== null || to !== null) {
      const t = eventTime(e);
      if (!t) return false;
      if (from !== null && t < from) return false;
      if (to !== null && t > to) return false;
    }
    if (branchId && e.branchId !== branchId && e.toBranchId !== branchId) return false;
    if (
      party &&
      !`${e.party || ''} ${e.partyPhone || ''} ${e.reference || ''}`
        .toLowerCase()
        .includes(party)
    )
      return false;
    if (serial && !serialMatches(e.serials, serial)) return false;
    return true;
  });
}

export interface HistorySummary {
  purchasedQty: number;
  purchasedValue: number;
  soldQty: number;
  soldValue: number;
  profit: number;
  profitKnownSales: number;
  houseDue: number;
  customerDue: number;
  transfers: number;
  rmaCases: number;
  firstEvent: string | null;
  lastEvent: string | null;
}

const num = (v: number | null | undefined) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function summarizeEvents(events: HistoryEvent[]): HistorySummary {
  const s: HistorySummary = {
    purchasedQty: 0,
    purchasedValue: 0,
    soldQty: 0,
    soldValue: 0,
    profit: 0,
    profitKnownSales: 0,
    houseDue: 0,
    customerDue: 0,
    transfers: 0,
    rmaCases: 0,
    firstEvent: null,
    lastEvent: null,
  };
  for (const e of events) {
    if (e.type === 'house_purchase' || e.type === 'po_receipt') {
      s.purchasedQty += e.quantity;
      s.purchasedValue += num(e.totalAmount);
      if (e.type === 'house_purchase') s.houseDue += num(e.dueAmount);
    }
    if (e.type === 'pos_sale' || e.type === 'online_order' || e.type === 'house_sale') {
      s.soldQty += e.quantity;
      s.soldValue += num(e.totalAmount);
      if (e.profit !== null && e.profit !== undefined) {
        s.profit += e.profit;
        s.profitKnownSales += 1;
      }
      if (e.type === 'house_sale') s.houseDue -= num(e.dueAmount);
      else s.customerDue += num(e.dueAmount);
    }
    if (e.type === 'transfer') s.transfers += 1;
    if (e.type === 'rma') s.rmaCases += 1;
  }
  const dated = events.filter((e) => eventTime(e) > 0).sort((a, b) => eventTime(a) - eventTime(b));
  s.firstEvent = dated[0]?.date ?? null;
  s.lastEvent = dated[dated.length - 1]?.date ?? null;
  return s;
}

/** Profit for a sale line, only when a positive unit cost is recorded. */
export function saleProfit(
  unitPrice: number | null | undefined,
  unitCost: number | null | undefined,
  quantity: number
): number | null {
  const price = Number(unitPrice);
  const cost = Number(unitCost);
  if (!Number.isFinite(price) || !Number.isFinite(cost) || cost <= 0) return null;
  return Math.round((price - cost) * quantity * 100) / 100;
}

/**
 * Which serial (if any) should open the simplified one-unit view.
 * Robust to search returning the product via barcode/text with no
 * matchedSerial: fall back to the raw query, gated later by an exact
 * serial-unit/event check so a product-name search never triggers it.
 */
export function resolveSerialCandidate(input: {
  q?: string | null;
  serialParam?: string | null;
  matchedSerial?: string | null;
  autoOpened?: boolean;
}): string {
  const serialParam = (input.serialParam || '').trim();
  if (serialParam) return serialParam;
  const q = (input.q || '').trim();
  const matched = (input.matchedSerial || '').trim();
  if (matched && q && hasExactSerial(splitSerials(matched), q)) return q;
  if (input.autoOpened && q) return q;
  return '';
}

/** Explicit one-line headline for the simplified serial timeline. */
export function serialEventHeadline(e: HistoryEvent): string {
  const party = e.party || '';
  switch (e.type) {
    case 'house_purchase':
      return `Purchased from ${party || 'house'}`;
    case 'po_receipt':
      return `Purchased from ${party || 'supplier'}`;
    case 'pos_sale':
      return `Sold to ${party || 'customer'} (POS)`;
    case 'online_order':
      return `Sold to ${party || 'customer'} (online order)`;
    case 'house_sale':
      return `Sold to ${party || 'house'} (house)`;
    case 'transfer':
      return `Transferred ${e.branchName || 'branch'} → ${e.toBranchName || 'branch'}`;
    case 'rma':
      return party ? `RMA — ${party}` : 'RMA';
    default:
      return e.title;
  }
}
