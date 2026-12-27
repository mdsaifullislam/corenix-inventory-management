import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { getCartIdentity } from '@/lib/auth';
import { recordProductView } from '@/lib/product-views';
import { isBotUserAgent, parseProductId } from '@/lib/product-views-shared';

export const dynamic = 'force-dynamic';

/**
 * Product view beacon. Fired by the browser once per session/product
 * per 30 minutes (client dedupe in ProductViewBeacon). Staff views
 * are not counted — the numbers are customer interest only. Bots and
 * prefetchers never run the client beacon; obvious bot UAs are also
 * rejected here.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const featureBlocked = await guardFeatureApi('visitor_analytics');
  if (featureBlocked) return featureBlocked;
  const { id } = await params;
  const productId = parseProductId(id);
  if (!productId) {
    return NextResponse.json({ counted: false, reason: 'bad-id' }, { status: 400 });
  }
  if (isBotUserAgent(request.headers.get('user-agent'))) {
    return NextResponse.json({ counted: false, reason: 'bot' });
  }
  try {
    const identity = await getCartIdentity();
    if (identity.staffUserId) {
      return NextResponse.json({ counted: false, reason: 'staff' });
    }
    const counted = await recordProductView(productId);
    return NextResponse.json({ counted });
  } catch (err) {
    console.error('[product-views] record failed — run scripts/add-product-views.sql if the app DB user cannot create tables:', err);
    return NextResponse.json({ counted: false, reason: 'error' });
  }
}
