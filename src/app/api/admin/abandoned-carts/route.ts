import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { getAbandonedCartSummary, listCartSessions } from '@/lib/cart-tracking';
import type { CartSessionStatus } from '@/lib/cart-tracking-shared';

export const dynamic = 'force-dynamic';

/** Staff-only: abandoned / active / converted cart sessions. */
export async function GET(req: NextRequest) {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: staff sign-in required.' },
      { status: 401 }
    );
  }
  try {
    const statusParam = req.nextUrl.searchParams.get('status') || 'all';
    const status = (['all', 'abandoned', 'active', 'converted', 'cleared'].includes(statusParam)
      ? statusParam
      : 'all') as CartSessionStatus | 'all';
    const limit = Number(req.nextUrl.searchParams.get('limit') || 100);
    const [summary, carts] = await Promise.all([
      getAbandonedCartSummary(),
      listCartSessions({ status, limit: Number.isFinite(limit) ? limit : 100 }),
    ]);
    return NextResponse.json({ success: true, summary, carts });
  } catch (error: any) {
    console.error('Abandoned carts error:', error?.message || error);
    return NextResponse.json(
      {
        success: false,
        error:
          'Could not load cart sessions. If this is the first run, run scripts/add-cart-tracking.sql and restart.',
      },
      { status: 500 }
    );
  }
}
