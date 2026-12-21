import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, canPurchaseProducts } from '@/lib/auth';
import { getPartnerLedger } from '@/lib/partner-ledger';

// Partner House Ledger — logic lives in src/lib/partner-ledger.ts,
// shared with the ledger statement PDF route.
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canPurchaseProducts(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const { searchParams } = new URL(req.url);
    const ledger = await getPartnerLedger({
      houseName: searchParams.get('house_name') || '',
      fromDate: searchParams.get('from_date') || '',
      toDate: searchParams.get('to_date') || '',
      branchId: searchParams.get('branch_id') || '',
    });

    return NextResponse.json({ success: true, ...ledger });
  } catch (error: any) {
    console.error('Partner house ledger error:', error);
    return NextResponse.json({ success: false, error: 'Failed to load the ledger' }, { status: 500 });
  }
}
