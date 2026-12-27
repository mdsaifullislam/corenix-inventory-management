import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { requireStaff } from '@/lib/auth';
import { getProductViewsSummary, listProductViews } from '@/lib/product-views';

export const dynamic = 'force-dynamic';

/** Staff-only: Product Views section summary + ranked product list. */
export async function GET(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('visitor_analytics');
  if (featureBlocked) return featureBlocked;
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: staff sign-in required.' },
      { status: 401 }
    );
  }
  try {
    const sp = req.nextUrl.searchParams;
    const [summary, list] = await Promise.all([
      getProductViewsSummary(),
      listProductViews({
        period: sp.get('period'),
        q: sp.get('q'),
        page: sp.get('page'),
        limit: sp.get('limit'),
      }),
    ]);
    return NextResponse.json({ success: true, summary, ...list });
  } catch (error: any) {
    console.error('Product views error:', error?.message || error);
    return NextResponse.json(
      {
        success: false,
        error:
          'Could not load product views. If this is the first run, run scripts/add-product-views.sql and restart.',
      },
      { status: 500 }
    );
  }
}
