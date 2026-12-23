import { NextResponse } from 'next/server';
import { getPublicEmiConfig } from '@/lib/emi-config';

export const dynamic = 'force-dynamic';

/** Public EMI calculator config: global settings + enabled banks only. */
export async function GET() {
  const config = await getPublicEmiConfig();
  return NextResponse.json(
    { success: true, config },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
