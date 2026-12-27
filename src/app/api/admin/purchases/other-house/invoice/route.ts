import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { query } from '@/lib/db';
import { getCurrentUser, canPurchaseProducts } from '@/lib/auth';
import { getInvoiceByNo } from '@/lib/partner-invoices';
import { invoiceMoney, sumInvoicePayments } from '@/lib/partner-money';

// Always read fresh DB state (invoices change outside the app too, e.g. SQL scripts).
export const dynamic = 'force-dynamic';

// One invoice, whole: header (the money) + line items + payment history.
// canPurchaseProducts (incl. store/shop managers) matches the purchase/sale
// list + create routes they already use; settling stays canManagePurchases.
export async function GET(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canPurchaseProducts(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const no = new URL(req.url).searchParams.get('no') || '';
    if (!no) return NextResponse.json({ success: false, error: 'Invoice number is required.' }, { status: 400 });

    const invoice = await getInvoiceByNo(no);
    if (!invoice) return NextResponse.json({ success: false, error: 'Invoice not found.' }, { status: 404 });

    const lineTable = invoice.type === 'purchase' ? 'other_house_purchases' : 'other_house_sales';
    const lines = await query<any[]>(
      `SELECT * FROM ${lineTable} WHERE invoice_id = ? ORDER BY id ASC`,
      [invoice.id]
    );
    const payments = await query<any[]>(
      `SELECT * FROM partner_house_payments WHERE invoice_id = ? ORDER BY created_at ASC, id ASC`,
      [invoice.id]
    );

    // Derive due/status from total+paid so a drifted stored due/status can
    // never disagree with the settle modal, the list, or the ledger.
    const money = invoiceMoney(invoice.total_amount, invoice.paid_amount);
    // Only rows of the correct type for this invoice count toward its
    // paid total (purchase_payment / sale_collection); a mismatched or
    // legacy-typed row in the history must not inflate payments_total.
    const paymentsTotal = sumInvoicePayments(invoice.type, payments || []);

    return NextResponse.json({
      success: true,
      invoice: { ...invoice, ...money },
      lines: lines || [],
      payments: payments || [],
      payments_total: paymentsTotal,
    });
  } catch (error: any) {
    console.error('Fetch invoice error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch invoice' }, { status: 500 });
  }
}
