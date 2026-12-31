import { effectivePrice } from './pricing';
import { formatMoney } from './format';
import { parseVariantLine, variantLineKey } from './variant-line-shared';

/**
 * Online checkout truth: the single server-side source for delivery
 * options, branch mapping, input validation and order pricing.
 * Shipping fees live in site_settings (shipping_inside_dhaka /
 * shipping_outside_dhaka, editable in Admin → Site Settings); the
 * constants below are only the seed/fallback defaults. The browser sends only product ids, selected option value ids + quantities and the
 * customer's details; every price, total and stock decision is made
 * here / in the orders API from database rows. Client-sent prices,
 * subtotals, shipping fees and discounts are ignored entirely.
 *
 * Pure module (no DB imports) so it can be unit-tested directly —
 * see src/lib/__tests__/run-checkout-tests.mjs.
 */

export const DELIVERY_TYPES = ['shop1', 'shop2', 'inside_dhaka', 'outside_dhaka'] as const;
export type DeliveryType = (typeof DELIVERY_TYPES)[number];

/** Seed/fallback shipping fees (taka) when site_settings has no value. Pickup is free. */
export const DEFAULT_SHIPPING_FEES: Record<DeliveryType, number> = {
  shop1: 0,
  shop2: 0,
  inside_dhaka: 70,
  outside_dhaka: 130,
};

/** @deprecated Use DEFAULT_SHIPPING_FEES / fees resolved from site_settings. */
export const SHIPPING_FEES = DEFAULT_SHIPPING_FEES;

export type ShippingFees = Record<DeliveryType, number>;

function feeOrDefault(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && value !== '' && value !== null && value !== undefined
    ? Math.round(n * 100) / 100
    : fallback;
}

/**
 * Resolve shipping fees from a site_settings map / /api/site-settings
 * payload (flat or nested under `settings`). Missing/invalid values
 * fall back to the seed defaults; pickup is always free.
 */
export function shippingFeesFromSettings(data: unknown): ShippingFees {
  const root = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const nested =
    root.settings && typeof root.settings === 'object'
      ? (root.settings as Record<string, unknown>)
      : {};
  const pick = (key: string) => (key in nested ? nested[key] : root[key]);
  return {
    shop1: 0,
    shop2: 0,
    inside_dhaka: feeOrDefault(
      pick('shipping_inside_dhaka'),
      DEFAULT_SHIPPING_FEES.inside_dhaka
    ),
    outside_dhaka: feeOrDefault(
      pick('shipping_outside_dhaka'),
      DEFAULT_SHIPPING_FEES.outside_dhaka
    ),
  };
}

/** Client-side: current fees from /api/site-settings (defaults on failure). */
export async function fetchShippingFees(): Promise<ShippingFees> {
  try {
    const res = await fetch('/api/site-settings');
    if (!res.ok) return { ...DEFAULT_SHIPPING_FEES };
    return shippingFeesFromSettings(await res.json());
  } catch {
    return { ...DEFAULT_SHIPPING_FEES };
  }
}

/**
 * Branch whose stock an online order reserves against, per delivery
 * type (Shop 1 = branch 2, Shop 2 = branch 3; home delivery is
 * dispatched from Shop 1). Derived server-side — a client-sent
 * branchId is never trusted.
 */
export const DELIVERY_BRANCH_IDS: Record<DeliveryType, number> = {
  shop1: 2,
  shop2: 3,
  inside_dhaka: 2,
  outside_dhaka: 2,
};

export const PAYMENT_METHODS = ['cod', 'bkash', 'nagad', 'card', 'emi'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Sane retail caps; the real guard is the stock check in the API. */
export const MAX_QTY_PER_ITEM = 20;
export const MAX_LINE_ITEMS = 50;

export interface CheckoutLineInput {
  productId: number;
  quantity: number;
  /**
   * Selected product_option_values ids for a variant line (empty for a
   * plain line). The adjustment is resolved from the DB in the orders
   * API — a client-sent variantAdjustment/price is never read.
   */
  variantValueIds: number[];
}

export interface ValidCheckoutInput {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  deliveryType: DeliveryType;
  branchId: number;
  shippingAddress: string;
  paymentMethod: PaymentMethod;
  /** Duplicate product lines aggregated into one line per product. */
  lines: CheckoutLineInput[];
}

export type CheckoutValidation =
  | { ok: true; value: ValidCheckoutInput }
  | { ok: false; error: string };

function cleanString(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

/**
 * Validate everything the browser sent. Prices/totals in the body are
 * not even read. Returns the first problem as a customer-facing error.
 */
export function validateCheckoutInput(body: any): CheckoutValidation {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Invalid checkout request.' };
  }

  const customerName = cleanString(body.customerName, 100);
  if (customerName.length < 2) {
    return { ok: false, error: 'Please enter your full name.' };
  }

  const customerPhone = cleanString(body.customerPhone, 30);
  const phoneDigits = customerPhone.replace(/[^\d]/g, '');
  if (phoneDigits.length < 6 || phoneDigits.length > 15) {
    return { ok: false, error: 'Please enter a valid phone number.' };
  }

  const customerEmail = cleanString(body.customerEmail, 150);
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    return { ok: false, error: 'Please enter a valid email address, or leave it blank.' };
  }

  const deliveryType = body.deliveryType as DeliveryType;
  if (!DELIVERY_TYPES.includes(deliveryType)) {
    return { ok: false, error: 'Please choose a delivery or pickup option.' };
  }

  const shippingAddress = cleanString(body.shippingAddress, 500);
  if (shippingAddress.length < 5) {
    return { ok: false, error: 'Please enter your full address.' };
  }

  const paymentMethod = (body.paymentMethod || 'cod') as PaymentMethod;
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    return { ok: false, error: 'Please choose a valid payment method.' };
  }

  const items = body.items;
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'Your cart is empty.' };
  }
  if (items.length > MAX_LINE_ITEMS) {
    return { ok: false, error: `Too many items in one order (maximum ${MAX_LINE_ITEMS} lines).` };
  }

  // Aggregate duplicate lines, but keep variants of one product as
  // separate lines: "123-45" and "123-67" are different picks with
  // (possibly) different price adjustments. A variant cart id is not
  // a number — Number("123-45") is NaN — so parse it properly.
  const byLine = new Map<string, CheckoutLineInput>();
  const qtyByProduct = new Map<number, number>();
  for (const item of items) {
    const ref = parseVariantLine(item);
    if (!ref) {
      return { ok: false, error: 'One of the items in your cart is invalid. Please remove it and try again.' };
    }
    const quantity = Number(item?.quantity ?? item?.qty);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return { ok: false, error: 'Item quantities must be whole numbers of at least 1.' };
    }
    const key = variantLineKey(ref);
    const existing = byLine.get(key);
    if (existing) existing.quantity += quantity;
    else byLine.set(key, { productId: ref.productId, quantity, variantValueIds: ref.variantValueIds });
    qtyByProduct.set(ref.productId, (qtyByProduct.get(ref.productId) || 0) + quantity);
  }

  // The cap is per product across all its variant lines combined.
  for (const quantity of qtyByProduct.values()) {
    if (quantity > MAX_QTY_PER_ITEM) {
      return {
        ok: false,
        error: `Maximum ${MAX_QTY_PER_ITEM} units of one product per online order. For bulk orders, please call the shop.`,
      };
    }
  }
  const lines = [...byLine.values()];
  // Deterministic order: the API locks inventory rows in this order,
  // which keeps concurrent checkouts deadlock-free.
  lines.sort(
    (a, b) =>
      a.productId - b.productId ||
      a.variantValueIds.join('-').localeCompare(b.variantValueIds.join('-'))
  );

  return {
    ok: true,
    value: {
      customerName,
      customerPhone,
      customerEmail,
      deliveryType,
      branchId: DELIVERY_BRANCH_IDS[deliveryType],
      shippingAddress,
      paymentMethod,
      lines,
    },
  };
}

export interface PricedProductRow {
  id: number;
  name: string;
  sku: string;
  warranty_period?: string | null;
  selling_price: number | string;
  discount_price?: number | string | null;
  /** Winning live scheduled special price (priority 0 first), if any. */
  special_price?: number | string | null;
  purchase_cost?: number | string | null;
  avg_cost?: number | string | null;
}

export interface PricedLine {
  productId: number;
  productName: string;
  sku: string;
  warrantyDetails: string;
  unitPrice: number;
  unitCost: number;
  quantity: number;
  totalPrice: number;
  totalCost: number;
  /** Variant picks on this line ([] = plain line). */
  variantValueIds: number[];
  /** DB-resolved option adjustment already included in unitPrice. */
  variantAdjustment: number;
  variantLabel: string;
}

export interface PricedOrder {
  lines: PricedLine[];
  subtotal: number;
  shippingFee: number;
  /** Always 0: there is no server-side coupon mechanism. */
  discountAmount: number;
  totalAmount: number;
  cogsTotal: number;
  /** subtotal − real COGS. Shipping is not profit. */
  grossProfit: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Price an order from database product rows using the store-wide price
 * rule (effectivePrice: a special/discount price counts only when it
 * is below the selling price). Throws with a customer-facing message
 * for a product that cannot be sold online (no price / Call for Price).
 */
export function priceOrder(
  rows: {
    product: PricedProductRow;
    quantity: number;
    /** DB-resolved variant data (see lib/variant-line-shared). */
    variantValueIds?: number[];
    variantAdjustment?: number;
    variantLabel?: string;
    variantSkuSuffix?: string;
  }[],
  deliveryType: DeliveryType,
  // Fees resolved by the caller from site_settings (server) — never
  // from the browser. Omitted = seed defaults (unit tests, fallback).
  fees: ShippingFees = DEFAULT_SHIPPING_FEES
): PricedOrder {
  const lines: PricedLine[] = rows.map((row) => {
    const { product, quantity } = row;
    const basePrice = effectivePrice(
      product.selling_price,
      product.discount_price,
      product.special_price
    );
    const variantAdjustment = round2(Number(row.variantAdjustment) || 0);
    // The option adjustment rides on the effective (special/discount)
    // base price, exactly as the product page and cart display it.
    // A Call-for-Price base stays unorderable even with a positive
    // adjustment — the adjustment alone is not a price.
    const unitPrice = round2(basePrice + variantAdjustment);
    if (!(basePrice > 0) || !(unitPrice > 0)) {
      throw new Error(
        `"${product.name}" does not have an online price yet (Call for Price). Please call the shop to order it.`
      );
    }
    const unitCost = round2(Number(product.purchase_cost) || Number(product.avg_cost) || 0);
    const variantLabel = String(row.variantLabel || '').trim();
    const skuSuffix = String(row.variantSkuSuffix || '').trim();
    return {
      productId: Number(product.id),
      productName: variantLabel ? `${product.name} (${variantLabel})` : product.name,
      sku: skuSuffix && product.sku ? `${product.sku}-${skuSuffix}` : product.sku,
      warrantyDetails: product.warranty_period || 'Official Warranty',
      unitPrice,
      unitCost,
      quantity,
      totalPrice: round2(unitPrice * quantity),
      totalCost: round2(unitCost * quantity),
      variantValueIds: row.variantValueIds ?? [],
      variantAdjustment,
      variantLabel,
    };
  });

  const subtotal = round2(lines.reduce((sum, l) => sum + l.totalPrice, 0));
  const cogsTotal = round2(lines.reduce((sum, l) => sum + l.totalCost, 0));
  const shippingFee =
    deliveryType === 'shop1' || deliveryType === 'shop2'
      ? 0
      : feeOrDefault(fees?.[deliveryType], DEFAULT_SHIPPING_FEES[deliveryType]);
  const discountAmount = 0;

  return {
    lines,
    subtotal,
    shippingFee,
    discountAmount,
    totalAmount: round2(subtotal + shippingFee - discountAmount),
    cogsTotal,
    grossProfit: round2(subtotal - cogsTotal),
  };
}

// ---------------------------------------------------------------------------
// Reservation lifecycle for online orders.
//
// An online order holds stock in exactly one of three states, decided
// purely by its status:
//   reserved — pending/confirmed/processing/shipped: reserved_qty holds it
//   deducted — delivered: quantity and reserved_qty both came down
//   none     — cancelled/returned: nothing held
// A status change moves stock from the old state's effect to the new
// one's, so double-cancel / double-deliver (same state) move nothing,
// and reversing a mistake (delivered → pending, cancelled → pending)
// puts stock back exactly. POS orders are not handled here: POS
// deducts quantity at sale time and never reserves.
// ---------------------------------------------------------------------------

export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'returned',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ['unpaid', 'paid', 'partially_paid', 'refunded'] as const;

export type StockEffect = 'reserved' | 'deducted' | 'none';

export function stockEffectForStatus(status: string): StockEffect {
  if (status === 'delivered') return 'deducted';
  if (status === 'cancelled' || status === 'returned') return 'none';
  return 'reserved';
}

export interface StockTransition {
  /** reserved_qty change per unit ordered. */
  reservedDelta: number;
  /** quantity change per unit ordered. */
  quantityDelta: number;
  /**
   * True when the move takes stock that must currently be available
   * (quantity − reserved_qty), so the caller must check availability
   * under lock before applying it.
   */
  requiresAvailable: boolean;
}

export function stockTransition(fromStatus: string, toStatus: string): StockTransition {
  const from = stockEffectForStatus(fromStatus);
  const to = stockEffectForStatus(toStatus);
  if (from === to) {
    return { reservedDelta: 0, quantityDelta: 0, requiresAvailable: false };
  }
  // Undo the old effect, then apply the new one.
  let reservedDelta = 0;
  let quantityDelta = 0;
  if (from === 'reserved') reservedDelta -= 1;
  if (from === 'deducted') quantityDelta += 1;
  if (to === 'reserved') reservedDelta += 1;
  if (to === 'deducted') quantityDelta -= 1;
  // Net new claim on available stock: reserving from none, or
  // deducting from none. reserved→deducted was already claimed;
  // deducted→reserved keeps the same claim.
  const requiresAvailable = from === 'none' && to !== 'none';
  return { reservedDelta, quantityDelta, requiresAvailable };
}

// ---------------------------------------------------------------------------
// Status transition rules + money coupling for online orders.
//
// Order flow is forward-only with one-step corrections and explicit
// reversal paths — never any-to-any. Every allowed move has a defined
// stock effect (stockTransition above) and money effect (planPayment
// below), so staff can undo a mistake without desyncing inventory,
// serials or paid/due amounts. Same-status is always a no-op success
// so a retried PATCH is idempotent.
// ---------------------------------------------------------------------------

export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'pending', 'cancelled'],
  processing: ['shipped', 'confirmed', 'cancelled'],
  shipped: ['delivered', 'processing', 'returned'],
  // delivered -> cancelled/returned restocks + frees serials and
  // auto-refunds; delivered -> shipped undoes a mistaken delivery.
  delivered: ['shipped', 'cancelled', 'returned'],
  // Undo a mistaken cancellation: re-reserves stock (availability
  // checked under lock). No direct cancelled -> delivered shortcut.
  cancelled: ['pending'],
  // Undo a mistaken return: re-deducts stock and re-assigns serials.
  returned: ['delivered'],
};

export function isOrderTransitionAllowed(from: string, to: string): boolean {
  if (from === to) return true;
  const allowed = ORDER_TRANSITIONS[from as OrderStatus];
  return !!allowed && allowed.includes(to as OrderStatus);
}

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface PaymentPlan {
  ok: true;
  paymentStatus: PaymentStatus;
  /** Amount the shop currently holds after the move. */
  paidAmount: number;
  /** Ledger row to write to `payments`, if money actually moved. */
  ledger: { amount: number; status: 'completed' | 'refunded' } | null;
}
export type PaymentPlanResult = PaymentPlan | { ok: false; error: string };

/**
 * Decide the money side of a payment-status change from the recorded
 * paid_amount (never the label alone — legacy rows were label-flipped
 * without money). `requestedPaidAmount` is the new cumulative amount
 * held; required for partially_paid, implied (full total) for paid,
 * implied 0 for unpaid/refunded. Moving to the current label still
 * enforces its amount, which heals legacy label-only rows and makes
 * retries no-ops once consistent.
 */
export function planPayment(input: {
  fromStatus: string;
  paidAmount: number;
  totalAmount: number;
  toStatus: PaymentStatus;
  requestedPaidAmount?: number | null;
}): PaymentPlanResult {
  const total = round2(Math.max(0, Number(input.totalAmount) || 0));
  const held = round2(Math.min(total, Math.max(0, Number(input.paidAmount) || 0)));
  const { toStatus } = input;

  let target: number;
  if (toStatus === 'paid') {
    target = total;
  } else if (toStatus === 'partially_paid') {
    const req = input.requestedPaidAmount;
    if (req === undefined || req === null || !Number.isFinite(Number(req))) {
      return { ok: false, error: 'Enter the amount received so far for a partial payment.' };
    }
    target = round2(Number(req));
    if (target <= 0 || target >= total) {
      return {
        ok: false,
        error: `Partial payment must be between ${formatMoney(1)} and ${formatMoney(Math.max(0, total - 1))} (order total ${formatMoney(total)}). Use Paid for the full amount.`,
      };
    }
  } else if (toStatus === 'refunded') {
    // Nothing held and never paid: a refund would invent money.
    // (Legacy label-paid rows with paid_amount 0 may still be marked
    // refunded to clear the label; no ledger row is written.)
    if (held <= 0 && input.fromStatus !== 'paid' && input.fromStatus !== 'partially_paid') {
      return { ok: false, error: 'Nothing to refund: no payment has been recorded for this order.' };
    }
    target = 0;
  } else {
    target = 0; // unpaid: reverse whatever is held
  }

  const delta = round2(target - held);
  return {
    ok: true,
    paymentStatus: toStatus,
    paidAmount: target,
    ledger:
      delta > 0
        ? { amount: delta, status: 'completed' }
        : delta < 0
          ? { amount: -delta, status: 'refunded' }
          : null,
  };
}

/** Due after a move: cancelled/returned orders owe nothing. */
export function dueAmountFor(orderStatus: string, totalAmount: number, paidAmount: number): number {
  if (orderStatus === 'cancelled' || orderStatus === 'returned') return 0;
  return round2(Math.max(0, (Number(totalAmount) || 0) - (Number(paidAmount) || 0)));
}
