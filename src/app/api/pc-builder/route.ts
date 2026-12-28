import { NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { getPcBuilderSelections, getPcBuilderSlots } from '@/lib/pc-builder-config';

// Public PC Builder configuration for the frontend.
// Returns the slots the admin selected in Admin → PC Builder. When nothing
// has been configured yet, `configured` is false and the frontend falls
// back to its built-in default slots (existing behaviour).
export async function GET() {
  const featureBlocked = await guardFeatureApi('pc_builder');
  if (featureBlocked) return featureBlocked;
  try {
    const [selections, slots] = await Promise.all([
      getPcBuilderSelections(),
      getPcBuilderSlots(),
    ]);
    return NextResponse.json(
      {
        success: true,
        configured: selections.length > 0,
        selections,
        slots,
      },
      // Slot configuration only — products/prices are fetched
      // separately. Short public cache, admin save visible in ~30s.
      { headers: { 'Cache-Control': 'public, max-age=30, s-maxage=30, stale-while-revalidate=60' } }
    );
  } catch (error: any) {
    console.error('Fetch public PC Builder config error:', error);
    return NextResponse.json(
      { success: false, configured: false, selections: [], slots: [] },
      { status: 500 }
    );
  }
}
