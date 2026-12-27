import { NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { getPublicEmiConfig } from '@/lib/emi-config';

export const dynamic = 'force-dynamic';

/** Public EMI calculator config: global settings + enabled banks only. */
export async function GET() {
  const featureBlocked = await guardFeatureApi('emi');
  if (featureBlocked) return featureBlocked;
  const config = await getPublicEmiConfig();
  return NextResponse.json(
    { success: true, config },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
