import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentUser, canManagePurchases, canPurchaseProducts } from '@/lib/auth';
import { getInvoiceByNo, expandSerialField } from '@/lib/partner-invoices';
import { getPartnerLedger } from '@/lib/partner-ledger';
import { amountInWords } from '@/lib/quote-config';
import {
  invoicePdfResponse,
  reportPdfResponse,
  fmtPdfDate,
  fmtPdfDateTime,
  type PdfDisposition,
} from '@/lib/pdf/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const tk2 = (n: any) =>
  '৳ ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Purchases PDFs, loaded from the database server-side:
 *  { kind: 'invoice', invoiceNo }                 -> partner purchase/sale invoice
 *  { kind: 'ledger', houseName, from, to }        -> partner house ledger statement
 * Same permissions as the underlying APIs: an invoice PDF needs
 * canPurchaseProducts; the aggregate ledger statement needs
 * canManagePurchases, like the ledger API route.
 */
async function purchasePdfAuthError(kind?: string): Promise<NextResponse | null> {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Please log in as staff to print this document.' }, { status: 401 });
  }
  const allowed = kind === 'ledger' ? canManagePurchases(user) : canPurchaseProducts(user);
  if (!allowed) {
    return NextResponse.json({ error: 'You do not have permission to print purchase documents.' }, { status: 403 });
  }
  return null;
}

/** Absolute origin for clickable links inside PDFs (relative links don't
 *  work in a PDF). Derived from the request so localhost:3000 works locally
 *  and the real domain works when hosted. */
function requestOrigin(req: NextRequest): string {
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (host) {
    const proto = req.headers.get('x-forwarded-proto') || new URL(req.url).protocol.replace(':', '');
    return `${proto}://${host}`;
  }
  return new URL(req.url).origin;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const authError = await purchasePdfAuthError(body?.kind);
    if (authError) return authError;

    if (body?.kind === 'ledger') {
      const houseName = String(body.houseName || '');
      const from = String(body.from || '');
      const to = String(body.to || '');
      const data = await getPartnerLedger({ houseName, fromDate: from, toDate: to });
      const house = data.house || { name: houseName || 'All Houses' };
      const bal = (v: number) => `${tk2(Math.abs(v))} ${v >= 0 ? 'Dr' : 'Cr'}`;
      const period =
        from || to
          ? `${from ? fmtPdfDate(from) : 'Start'} to ${to ? fmtPdfDate(to) : 'Today'}`
          : fmtPdfDate(new Date());
      const showHouseCol = !houseName;

      return await reportPdfResponse({
        title: 'Ledger Statement',
        subtitle: 'Dr = house owes us · Cr = we owe the house',
        meta: [
          { label: 'Period', value: period },
          { label: 'Opening Bal', value: bal(Number(data.opening_balance || 0)) },
          { label: 'Closing Bal', value: bal(Number(data.closing_balance || 0)) },
        ],
        infoTitle: 'Party',
        infoLines: [
          String(house.name || 'All Houses'),
          ...(house.address ? [`Address: ${house.address}`] : []),
          ...(house.phone
            ? [`Phone: ${house.phone}${house.contact_person ? ` (Attn: ${house.contact_person})` : ''}`]
            : []),
        ],
        sections: [
          {
            columns: [
              { label: 'Type', width: 1.1 },
              { label: 'Date', width: 1.1 },
              { label: 'Voucher No', width: 1.5 },
              ...(showHouseCol ? [{ label: 'House', width: 1.5 }] : []),
              { label: 'Debit (৳)', align: 'right' as const, width: 1.3 },
              { label: 'Credit (৳)', align: 'right' as const, width: 1.3 },
              { label: 'Balance', align: 'right' as const, width: 1.5 },
            ],
            rows: (data.activities || []).map((a: any) => [
              [a.type_display, a.payment_method, a.payment_reference].filter(Boolean).join(' · '),
              fmtPdfDate(a.date),
              a.invoice_no
                ? {
                    text: String(a.doc_no || a.invoice_no),
                    // Viewer page, not the raw PDF endpoint: download
                    // managers intercept direct PDF responses (even
                    // inline) and pop their download dialog. The viewer
                    // fetches the PDF as a blob and renders it from an
                    // object URL, which they don't intercept.
                    href: `${requestOrigin(req)}/admin/purchases/invoice-view?no=${encodeURIComponent(a.invoice_no)}`,
                  }
                : String(a.doc_no || ''),
              ...(showHouseCol ? [String(a.house_name || '')] : []),
              a.debit ? tk2(a.debit) : '',
              a.credit ? tk2(a.credit) : '',
              bal(Number(a.balance || 0)),
            ]),
            totalsRow: [
              'Total',
              '',
              '',
              ...(showHouseCol ? [''] : []),
              tk2(data.total_debit),
              tk2(data.total_credit),
              bal(Number(data.closing_balance || 0)),
            ],
            emptyText: 'No transactions recorded for the selected house and date period.',
          },
        ],
        filename: `Ledger-${house.name || 'All-Houses'}`,
        printedBy: (await getCurrentUser().catch(() => null))?.name || undefined,
      });
    }

    // Partner invoice
    return await partnerInvoicePdf(String(body?.invoiceNo || ''));
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not generate the PDF.' },
      { status: 500 }
    );
  }
}

/**
 * GET /api/pdf/purchase?invoiceNo=DEMO-PUR-201
 * Same invoice PDF as POST { kind:'invoice' }. Fetched as a blob by the
 * invoice viewer page (/admin/purchases/invoice-view), which is what
 * Voucher No links inside the ledger PDF point to. Purchase vs sale is
 * resolved from the invoice itself.
 */
export async function GET(req: NextRequest) {
  try {
    const authError = await purchasePdfAuthError();
    if (authError) return authError;
    // Inline: a plain link click must open the browser PDF viewer, not
    // download (attachment gets intercepted by download managers).
    return await partnerInvoicePdf(
      new URL(req.url).searchParams.get('invoiceNo') || '',
      'inline'
    );
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not generate the PDF.' },
      { status: 500 }
    );
  }
}

async function partnerInvoicePdf(
  invoiceNo: string,
  disposition: PdfDisposition = 'attachment'
) {
    if (!invoiceNo) {
      return NextResponse.json({ error: 'Invoice number is required.' }, { status: 400 });
    }
    const invoice = await getInvoiceByNo(invoiceNo);
    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    }
    const lineTable = invoice.type === 'purchase' ? 'other_house_purchases' : 'other_house_sales';
    const lines = await query<any[]>(
      `SELECT l.*, p.sku AS product_sku FROM ${lineTable} l
       LEFT JOIN products p ON p.id = l.product_id
       WHERE l.invoice_id = ? ORDER BY l.id ASC`,
      [invoice.id]
    );
    const people = await queryOne<any>(
      `SELECT creator.name AS creator_name, b.name AS branch_name
       FROM partner_invoices pi
       LEFT JOIN users creator ON creator.id = pi.created_by
       LEFT JOIN branches b ON b.id = pi.branch_id
       WHERE pi.id = ?`,
      [invoice.id]
    ).catch(() => null);
    if (invoice.approval_reviewed_by) {
      const reviewer = await queryOne<any>('SELECT name FROM users WHERE id = ?', [
        invoice.approval_reviewed_by,
      ]).catch(() => null);
      if (people && reviewer?.name) people.reviewer_name = reviewer.name;
    }
    const currentUser = await getCurrentUser().catch(() => null);
    const payments = await query<any[]>(
      `SELECT * FROM partner_house_payments WHERE invoice_id = ? ORDER BY created_at ASC, id ASC`,
      [invoice.id]
    );

    const isPurchase = invoice.type === 'purchase';
    const plain = (n: any) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return await invoicePdfResponse({
      title: 'Invoice',
      docNumber: String(invoice.invoice_no),
      date: fmtPdfDateTime(invoice.created_at),
      customerTitle: isPurchase ? 'Purchased From' : 'Customer Name',
      customerLines: [
        String(invoice.house_name || ''),
        ...(invoice.house_phone ? [`Phone: ${invoice.house_phone}`] : []),
        ...(invoice.house_address ? [String(invoice.house_address)] : []),
        ...(invoice.house_contact ? [`Attn: ${invoice.house_contact}`] : []),
      ],
      party: {
        name: String(invoice.house_name || ''),
        contact: invoice.house_phone || undefined,
        address: invoice.house_address || undefined,
        salesPerson: people?.creator_name || undefined,
      },
      status: invoice.approval_status || 'Approved',
      approvedBy: people?.reviewer_name || ((!invoice.approval_status || invoice.approval_status === 'approved') ? people?.creator_name : undefined),
      billedBy: people?.creator_name || undefined,
      challanNo: String(invoice.invoice_no),
      salesMode: Number(invoice.is_lend) === 1 || Number(invoice.due_amount || 0) > 0 ? 'Credit' : 'Cash',
      printedBy: currentUser?.name || people?.creator_name || undefined,
      meta: [
        ...(people?.branch_name ? [{ label: 'Branch', value: String(people.branch_name) }] : []),
        { label: 'Type', value: isPurchase ? 'Purchase' : 'Sale' },
        ...(invoice.payment_method ? [{ label: 'Payment', value: String(invoice.payment_method) }] : []),
      ],
      items: (lines || []).map((l: any) => {
        const serials = expandSerialField(l.serial_number, Number(l.quantity || 1));
        const unit = Number(l.unit_cost != null ? l.unit_cost : l.unit_price || 0);
        const amount = Number(l.total_cost != null ? l.total_cost : l.total_amount || 0);
        return {
          name: `${l.product_name}${l.product_brand ? ` (${l.product_brand})` : ''}`,
          sku: l.product_sku || undefined,
          serials: serials.length ? serials : undefined,
          warranty: l.warranty_period || undefined,
          qty: Number(l.quantity || 1),
          unit: 'PCS',
          unitPrice: unit,
          discount: 0,
          total: amount,
        };
      }),
      totals: [
        { label: 'Paid', value: plain(invoice.paid_amount) },
        ...(Number(invoice.due_amount || 0) > 0 ? [{ label: 'Due', value: plain(invoice.due_amount) }] : []),
        { label: 'Grand Total', value: plain(invoice.total_amount), bold: true },
      ],
      amountInWords: amountInWords(Number(invoice.total_amount || 0)),
      notes: payments?.length
        ? [
            `Payment history: ${payments
              .map(
                (p: any) =>
                  `${fmtPdfDate(p.created_at)} — ${p.type === 'sale_collection' ? 'Collected' : 'Paid'} ${tk2(p.amount)} (${p.payment_method || 'Cash'})`
              )
              .join(' · ')}`,
          ]
        : undefined,
      signatures: ['Received By', 'Checked By', 'Authorized By'],
      filename: `${isPurchase ? 'Purchase' : 'Sale'}-Invoice-${invoice.invoice_no}`,
    },
    disposition
  );
}
