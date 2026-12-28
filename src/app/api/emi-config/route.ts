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
    // Bank/EMI config only — no price, stock or auth data. Short
    // public cache; an admin save is visible within ~30s (same bound
    // as site settings).
    { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=30, stale-while-revalidate=60' } }
  );
}
