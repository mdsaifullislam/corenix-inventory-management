import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { getCartIdentity } from '@/lib/auth';
import { recordPageView } from '@/lib/visitor-analytics';
import { isBotUserAgent } from '@/lib/product-views-shared';

export const dynamic = 'force-dynamic';

/**
 * Storefront page-view beacon (Admin → Visitors). Fired by the
 * browser on every storefront route change. Staff views are not
 * counted and obvious bot user-agents are rejected, so the numbers
 * are customer traffic only. Body: { path, visitorId, sessionId } —
 * ids are random browser ids, stored hashed; path is stored without
 * its query string.
 */
export async function POST(request: NextRequest) {
  const featureBlocked = await guardFeatureApi('visitor_analytics');
  if (featureBlocked) return featureBlocked;
  if (isBotUserAgent(request.headers.get('user-agent'))) {
    return NextResponse.json({ counted: false, reason: 'bot' });
  }
  let body: any = null;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ counted: false, reason: 'bad-body' }, { status: 400 });
  }
  try {
    const identity = await getCartIdentity();
    if (identity.staffUserId) {
      return NextResponse.json({ counted: false, reason: 'staff' });
    }
    const counted = await recordPageView({
      path: body?.path,
      visitorId: body?.visitorId,
      sessionId: body?.sessionId,
    });
    return NextResponse.json({ counted });
  } catch (err) {
    console.error(
      '[visitor-analytics] record failed — run scripts/add-visitor-analytics.sql if the app DB user cannot create tables:',
      err
    );
    return NextResponse.json({ counted: false, reason: 'error' });
  }
}
