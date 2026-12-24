/**
 * Shared (pure) logic for abandoned-cart tracking. No DB imports so it
 * can be unit-tested and used from both the sync endpoint and admin UI.
 *
 * A cart session is:
 *  - converted: an order was placed from it (order id linked)
 *  - cleared:   the customer emptied the cart themselves
 *  - abandoned: it still holds items, no order, and the last cart
 *               activity was more than ABANDONED_AFTER_MINUTES ago
 *  - active:    it holds items and was touched recently
 */

export const ABANDONED_AFTER_MINUTES = 30;

export type CartSessionStatus = 'active' | 'abandoned' | 'converted' | 'cleared';

export interface CartTrackItemInput {
  itemKey: string;
  productId: number | null;
  name: string;
  sku?: string;
  slug?: string;
  quantity: number;
  unitPrice: number;
}

export function deriveCartStatus(input: {
  storedStatus?: string | null;
  convertedOrderId?: number | null;
  itemCount: number;
  lastActivityAt: Date | string | number;
  now?: Date | number;
  abandonedAfterMinutes?: number;
}): CartSessionStatus {
  if (input.convertedOrderId || input.storedStatus === 'converted') return 'converted';
  if (!input.itemCount || input.itemCount <= 0) return 'cleared';
  const last = new Date(input.lastActivityAt).getTime();
  const now = input.now ? new Date(input.now).getTime() : Date.now();
  const threshold = (input.abandonedAfterMinutes ?? ABANDONED_AFTER_MINUTES) * 60_000;
  if (Number.isFinite(last) && now - last > threshold) return 'abandoned';
  return 'active';
}

const SESSION_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
export function isValidCartSessionKey(key: unknown): key is string {
  return typeof key === 'string' && SESSION_KEY_RE.test(key);
}

const MAX_ITEMS = 50;
const MAX_QTY = 20;
const MAX_PRICE = 100_000_000;

/** Validate + normalise a cart-sync payload. Returns null when invalid. */
export function validateCartSyncPayload(body: any): {
  sessionKey: string;
  items: CartTrackItemInput[];
  totalValue: number;
  itemCount: number;
} | null {
  if (!body || !isValidCartSessionKey(body.sessionKey)) return null;
  if (!Array.isArray(body.items) || body.items.length > MAX_ITEMS) return null;
  const items: CartTrackItemInput[] = [];
  const seen = new Set<string>();
  for (const raw of body.items) {
    if (!raw || typeof raw !== 'object') return null;
    const itemKey = String(raw.itemKey ?? raw.id ?? '').slice(0, 120);
    const name = String(raw.name ?? '').trim().slice(0, 300);
    const quantity = Math.floor(Number(raw.quantity));
    const unitPrice = Number(raw.unitPrice ?? raw.price);
    if (!itemKey || !name) return null;
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > MAX_QTY) return null;
    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > MAX_PRICE) return null;
    if (seen.has(itemKey)) continue;
    seen.add(itemKey);
    const pid = Number(raw.productId);
    items.push({
      itemKey,
      productId: Number.isFinite(pid) && pid > 0 ? Math.floor(pid) : null,
      name,
      sku: raw.sku ? String(raw.sku).slice(0, 80) : undefined,
      slug: raw.slug ? String(raw.slug).slice(0, 200) : undefined,
      quantity,
      unitPrice: Math.round(unitPrice * 100) / 100,
    });
  }
  return {
    sessionKey: body.sessionKey,
    items,
    totalValue: items.reduce((s, i) => s + i.unitPrice * i.quantity, 0),
    itemCount: items.reduce((s, i) => s + i.quantity, 0),
  };
}

export interface CartIdentity {
  customerId: number | null;
  staffUserId: number | null;
}

/**
 * Map verified auth-token payloads to a cart identity. Staff/admin
 * logins carry type 'staff' (users table) and customer logins type
 * 'customer' (customers table) — both are logged-in people whose
 * cart must not show as Guest in Admin. The two id spaces are kept
 * separate: a staff id must never be stored as customer_id, or the
 * admin join would name a different person.
 */
export function cartIdentityFromDecoded(
  decodedList: Array<{ type?: string; userId?: unknown } | null | undefined>
): CartIdentity {
  let customerId: number | null = null;
  let staffUserId: number | null = null;
  for (const decoded of decodedList) {
    const id = Number(decoded?.userId);
    if (!Number.isFinite(id) || id <= 0) continue;
    if (decoded?.type === 'customer' && customerId === null) customerId = Math.floor(id);
    if (decoded?.type === 'staff' && staffUserId === null) staffUserId = Math.floor(id);
  }
  return { customerId, staffUserId };
}

export function cartStatusLabel(status: CartSessionStatus): string {
  switch (status) {
    case 'abandoned':
      return `Abandoned (no order, idle over ${ABANDONED_AFTER_MINUTES} min)`;
    case 'active':
      return 'Active (recent)';
    case 'converted':
      return 'Converted (order placed)';
    case 'cleared':
      return 'Cleared by customer';
  }
}
