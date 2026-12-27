import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { getCurrentUser, canManagePurchases } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import {
  applyHousePayment, ensurePartnerInvoiceTables, PartnerPaymentError,
} from '@/lib/partner-invoices';
import { ensureApprovalSchema } from '@/lib/approvals';

export const dynamic = 'force-dynamic';

// House-level payment, independent of any single invoice: pay a partner
// house against its total purchase dues, or collect against its total
// sale dues. Allocation is FIFO (oldest open invoice first) inside
// applyHousePayment; one payment-log row per allocation keeps the ledger
// footing. Money movement = canManagePurchases only, like settle/collect.
export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canManagePurchases(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ success: false, error: 'Invalid request body.' }, { status: 400 });

    const clean = (v: any, max: number, label: string) => {
      if (v == null || v === '') return { value: null as string | null };
      if (typeof v !== 'string') return { error: `${label} must be text.` };
      const t = v.trim();
      if (t.length > max) return { error: `${label} is too long (max ${max} characters).` };
      return { value: t || null };
    };
    const method = clean(body.paymentMethod, 50, 'Payment method');
    const reference = clean(body.paymentReference, 100, 'Reference');
    const notes = clean(body.notes, 500, 'Notes');
    const date = clean(body.date, 10, 'Payment date');
    for (const f of [method, reference, notes, date]) {
      if ('error' in f) return NextResponse.json({ success: false, error: f.error }, { status: 400 });
    }

    await ensureApprovalSchema();
    await ensurePartnerInvoiceTables();
    const result = await applyHousePayment({
      houseName: typeof body.houseName === 'string' ? body.houseName : '',
      direction: body.direction,
      amount: Number(body.amount),
      paymentMethod: method.value || 'Cash',
      paymentReference: reference.value,
      notes: notes.value,
      paymentDate: date.value,
      actorName: user.name || 'Manager',
      actorId: user.id,
    });
    await logAudit({
      module: 'purchases',
      action: result.direction === 'pay' ? 'partner_house_payment' : 'partner_house_collection',
      recordId: result.allocations[0]?.invoice_id ?? null,
      newData: {
        houseName: result.house_name,
        amount: result.amount,
        remainingDue: result.remaining_due,
        allocations: result.allocations.map((a) => ({ invoiceNo: a.invoice_no, amount: a.amount })),
      },
    });
    return NextResponse.json({
      success: true,
      message: result.direction === 'pay' ? 'House payment recorded' : 'House collection recorded',
      ...result,
    });
  } catch (error: any) {
    if (error instanceof PartnerPaymentError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('House payment error:', error);
    return NextResponse.json({ success: false, error: 'Failed to record house payment' }, { status: 500 });
  }
}
