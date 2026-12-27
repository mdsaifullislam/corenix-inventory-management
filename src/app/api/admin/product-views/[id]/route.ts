import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { requireStaff } from '@/lib/auth';
import { getProductViewStats } from '@/lib/product-views';
import { parseProductId } from '@/lib/product-views-shared';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const featureBlocked = await guardFeatureApi('visitor_analytics');
  if (featureBlocked) return featureBlocked;
  const staff = await requireStaff();
  if (!staff) return NextResponse.json({ error: 'Staff only.' }, { status: 401 });
  const { id } = await params;
  const productId = parseProductId(id);
  if (!productId) return NextResponse.json({ error: 'Bad product id.' }, { status: 400 });
  try {
    const stats = await getProductViewStats(productId);
    return NextResponse.json({ stats });
  } catch (err) {
    console.error('[product-views] stats failed:', err);
    return NextResponse.json(
      { error: 'Could not load view stats. Run scripts/add-product-views.sql if needed.' },
      { status: 500 }
    );
  }
}
