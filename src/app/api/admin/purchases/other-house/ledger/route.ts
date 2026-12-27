import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { getCurrentUser, canManagePurchases } from '@/lib/auth';
import { getPartnerLedger } from '@/lib/partner-ledger';
import { PartnerPaymentError } from '@/lib/partner-money';

// Always read fresh DB state (invoices change outside the app too, e.g. SQL scripts).
export const dynamic = 'force-dynamic';

// Partner House Ledger — logic lives in src/lib/partner-ledger.ts,
// shared with the ledger statement PDF route. This is the aggregate money
// view across houses, so it needs canManagePurchases (Accounts/Admin/HR/
// Purchase Manager), matching settle/collect/delete — store/shop managers
// who only procure (canPurchaseProducts) do not get company ledgers.
export async function GET(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canManagePurchases(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const { searchParams } = new URL(req.url);
    const ledger = await getPartnerLedger({
      houseName: searchParams.get('house_name') || '',
      fromDate: searchParams.get('from_date') || '',
      toDate: searchParams.get('to_date') || '',
      branchId: searchParams.get('branch_id') || '',
    });

    return NextResponse.json({ success: true, ...ledger });
  } catch (error: any) {
    if (error instanceof PartnerPaymentError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Partner house ledger error:', error);
    return NextResponse.json({ success: false, error: 'Failed to load the ledger' }, { status: 500 });
  }
}
