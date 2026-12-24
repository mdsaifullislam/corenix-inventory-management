import { NextRequest, NextResponse } from 'next/server';
import { getCartIdentity } from '@/lib/auth';
import { syncCartSession } from '@/lib/cart-tracking';
import { validateCartSyncPayload } from '@/lib/cart-tracking-shared';
import { clientIp } from '@/lib/rate-limit';

/**
 * Cart snapshot sync for abandoned-cart visibility in Admin.
 * Fire-and-forget from CartContext; a failure here must never affect
 * the customer's cart, so the client ignores the response.
 */

// Simple in-memory throttle: max 60 syncs/min per session+IP.
const hits = new Map<string, { count: number; windowStart: number }>();
function throttled(key: string): boolean {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now - entry.windowStart > 60_000) {
    hits.set(key, { count: 1, windowStart: now });
    if (hits.size > 5000) {
      for (const [k, v] of hits) if (now - v.windowStart > 60_000) hits.delete(k);
    }
    return false;
  }
  entry.count += 1;
  return entry.count > 60;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const payload = validateCartSyncPayload(body);
    if (!payload) {
      return NextResponse.json({ success: false, error: 'Invalid cart payload.' }, { status: 400 });
    }
    if (throttled(`${payload.sessionKey}:${clientIp(req)}`)) {
      return NextResponse.json({ success: false, error: 'Too many cart updates.' }, { status: 429 });
    }
    // Customer OR staff/admin identity — a staff login has no customer
    // token, and their cart must not show as Guest in Admin.
    let identity = { customerId: null as number | null, staffUserId: null as number | null };
    try {
      identity = await getCartIdentity();
    } catch {
      identity = { customerId: null, staffUserId: null };
    }
    await syncCartSession({ ...payload, ...identity });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Cart track error:', error?.message || error);
    return NextResponse.json({ success: false, error: 'Cart tracking unavailable.' }, { status: 500 });
  }
}
