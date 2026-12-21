import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { reportPdfResponse, fmtPdfDate } from '@/lib/pdf/server';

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
      `SELECT sti.*, p.name AS product_name, p.sku, p.model, b.name AS brand_name
       FROM stock_transfer_items sti
       JOIN products p ON sti.product_id = p.id
       LEFT JOIN brands b ON p.brand_id = b.id
       WHERE sti.transfer_id = ?
       ORDER BY sti.id ASC`,
      [transferId]
    );

    const rows = (items || []).map((it, i) => {
      let serials: string[] = [];
      if (it.serials_json) {
        try {
          serials = typeof it.serials_json === 'string' ? JSON.parse(it.serials_json) : it.serials_json;
        } catch {
          serials = [];
        }
      }
      return [
        String(i + 1),
        [
          String(it.product_name || 'Product'),
          it.sku ? `SKU: ${it.sku}` : '',
          ...serials.map((s) => `SN: ${s}`),
        ]
          .filter(Boolean)
          .join('\n'),
        String(it.brand_name || it.model || '—'),
        `${it.quantity} Unit${Number(it.quantity) > 1 ? 's' : ''}`,
      ];
    });
    const totalQty = (items || []).reduce((sum, it) => sum + Number(it.quantity || 0), 0);

    return await reportPdfResponse({
      title: 'Stock Transfer Challan',
      subtitle: 'Internal multi-branch stock movement',
      meta: [
        { label: 'Transfer No.', value: String(transfer.transfer_number) },
        { label: 'Status', value: String(transfer.status || '').toUpperCase() },
        { label: 'Date', value: fmtPdfDate(transfer.created_at) },
      ],
      infoTitle: 'Route',
      infoLines: [
        `From: ${transfer.from_branch_name} (${transfer.from_branch_code})${transfer.from_branch_address ? ` — ${transfer.from_branch_address}` : ''}`,
        `To: ${transfer.to_branch_name} (${transfer.to_branch_code})${transfer.to_branch_address ? ` — ${transfer.to_branch_address}` : ''}`,
        ...(transfer.created_by_name ? [`Dispatched by: ${transfer.created_by_name}`] : []),
        ...(transfer.status === 'received' && transfer.received_at
          ? [`Received: ${fmtPdfDate(transfer.received_at)}`]
          : []),
      ],
      sections: [
        {
          columns: [
            { label: '#', align: 'center', width: 0.4 },
            { label: 'Product & Serial Numbers', width: 3.6 },
            { label: 'Brand / Model', width: 1.4 },
            { label: 'Qty Dispatched', align: 'center', width: 1.2 },
          ],
          rows,
          totalsRow: ['', 'Total', '', `${totalQty} Units`],
          emptyText: 'No items on this transfer.',
        },
      ],
      notes: transfer.notes ? [`Dispatch notes: ${transfer.notes}`] : undefined,
      signatures: [
        `Dispatched By (${transfer.from_branch_name})`,
        `Received By (${transfer.to_branch_name})`,
      ],
      filename: `Transfer-Challan-${transfer.transfer_number}`,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not generate the challan PDF.' },
      { status: 500 }
    );
  }
}
