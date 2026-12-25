import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { invoicePdfResponse, fmtPdfDateTime } from '@/lib/pdf/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Stock transfer challan PDF, loaded from the database by transfer id.
 * Staff session required (admin middleware also guards /api/admin, this
 * route lives under /api/pdf so it checks explicitly).
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: 'Please log in as staff to print this challan.' }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const transferId = Number(body?.transferId);
    if (!transferId) {
      return NextResponse.json({ error: 'Transfer not found.' }, { status: 400 });
    }

    const transfer = await queryOne<any>(
      `SELECT st.*,
              fb.name AS from_branch_name, fb.code AS from_branch_code, fb.address AS from_branch_address,
              tb.name AS to_branch_name, tb.code AS to_branch_code, tb.address AS to_branch_address,
              u.name AS created_by_name
       FROM stock_transfers st
       LEFT JOIN branches fb ON st.from_branch_id = fb.id
       LEFT JOIN branches tb ON st.to_branch_id = tb.id
       LEFT JOIN users u ON st.created_by = u.id
       WHERE st.id = ?`,
      [transferId]
    );
    if (!transfer) {
      return NextResponse.json({ error: 'Transfer not found.' }, { status: 404 });
    }

    const items = await query<any[]>(
      `SELECT sti.*, p.name AS product_name, p.sku, p.model, p.warranty_period, b.name AS brand_name
       FROM stock_transfer_items sti
       JOIN products p ON sti.product_id = p.id
       LEFT JOIN brands b ON p.brand_id = b.id
       WHERE sti.transfer_id = ?
       ORDER BY sti.id ASC`,
      [transferId]
    );

    let approvedBy: string | undefined;
    if (transfer.approval_reviewed_by) {
      const reviewer = await queryOne<any>('SELECT name FROM users WHERE id = ?', [
        transfer.approval_reviewed_by,
      ]).catch(() => null);
      approvedBy = reviewer?.name || undefined;
    } else if (!transfer.approval_status || transfer.approval_status === 'approved') {
      approvedBy = transfer.created_by_name || undefined;
    }

    return await invoicePdfResponse({
      title: 'Challan',
      docNumber: String(transfer.transfer_number),
      date: fmtPdfDateTime(transfer.created_at),
      customerTitle: 'Received Branch',
      customerLines: [String(transfer.to_branch_name || '')],
      party: {
        name: String(transfer.to_branch_name || ''),
        address: transfer.to_branch_address || undefined,
        salesPerson: transfer.created_by_name || undefined,
      },
      status: transfer.approval_status || transfer.status || 'Approved',
      approvedBy,
      billedBy: transfer.created_by_name || undefined,
      challanNo: String(transfer.transfer_number),
      salesMode: 'Transfer',
      printedBy: user.name || transfer.created_by_name || undefined,
      hideMoney: true,
      meta: [
        { label: 'From Branch', value: String(transfer.from_branch_name || '') },
        { label: 'Transfer Status', value: String(transfer.status || '').toUpperCase() },
        ...(transfer.status === 'received' && transfer.received_at
          ? [{ label: 'Received', value: fmtPdfDateTime(transfer.received_at) }]
          : []),
      ],
      items: (items || []).map((it) => {
        let serials: string[] = [];
        if (it.serials_json) {
          try {
            serials = typeof it.serials_json === 'string' ? JSON.parse(it.serials_json) : it.serials_json;
          } catch {
            serials = [];
          }
        }
        return {
          name: String(it.product_name || 'Product'),
          detail: [it.brand_name, it.model].filter(Boolean).join(' · ') || undefined,
          sku: it.sku || undefined,
          warranty: it.warranty_period || undefined,
          serials: serials.length ? serials : undefined,
          qty: Number(it.quantity || 0),
          unit: 'PCS',
          unitPrice: 0,
          unitPriceLabel: '—',
          discount: 0,
          total: 0,
          totalLabel: '—',
        };
      }),
      totals: [],
      notes: transfer.notes ? [`Dispatch notes: ${transfer.notes}`] : undefined,
      signatures: ['Received By', 'Checked By', 'Authorized By'],
      filename: `Transfer-Challan-${transfer.transfer_number}`,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not generate the challan PDF.' },
      { status: 500 }
    );
  }
}
