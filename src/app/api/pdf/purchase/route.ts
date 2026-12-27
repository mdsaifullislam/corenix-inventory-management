import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentUser, canManagePurchases, canPurchaseProducts } from '@/lib/auth';
import { getInvoiceByNo, expandSerialField } from '@/lib/partner-invoices';
import { getPartnerLedger } from '@/lib/partner-ledger';
import { amountInWords } from '@/lib/quote-config';
import { formatMoney, currencySymbol, formatConfigFromSettings, setActiveFormat } from '@/lib/format';
import { getSiteSettings } from '@/lib/site-settings';
import {
  invoicePdfResponse,
  reportPdfResponse,
  fmtPdfDate,
  fmtPdfDateTime,
  type PdfDisposition,
} from '@/lib/pdf/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const tk2 = (n: any) => formatMoney(n, { decimals: 2 });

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
    setActiveFormat(formatConfigFromSettings(await getSiteSettings()));

    if (body?.kind === 'ledger') {
      const houseName = String(body.houseName || '');
      const from = String(body.from || '');
      const to = String(body.to || '');
      const data: any = await getPartnerLedger({ houseName, fromDate: from, toDate: to });
      const allHouses = !houseName || houseName === 'all';
      const house = data.house || { name: houseName || 'All Houses' };
      const displayName = allHouses ? 'All Houses' : String(house.name || houseName);
      // Photo format: plain 2-decimal amounts, no currency symbol inside table cells.
      const plain = (n: any) => formatMoney(n, { symbol: false, decimals: 2 });
      const bal = (v: any) => {
        const n = Number(v || 0);
        return `${plain(Math.abs(n))} ${n >= 0 ? 'Dr' : 'Cr'}`;
      };
      const cell = (n: any) => (Number(n || 0) ? plain(n) : '');
      const dateCell = (d: any) => {
        if (!d) return '';
        // Date-only values are that calendar day; new Date(str) would
        // parse them as UTC midnight and shift a day behind UTC.
        const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d));
        const parsed = iso
          ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
          : new Date(d);
        return Number.isNaN(parsed.getTime()) ? String(d) : fmtPdfDate(parsed);
      };
      const periodFrom = data.period?.from || from;
      const periodTo = data.period?.to || to;
      const origin = requestOrigin(req);

      // Opening balance row first, then the period's activities.
      const rows: any[][] = [
        [
          dateCell(periodFrom),
          '',
          'Opening Balance',
          '',
          '',
          '',
          bal(data.opening_balance),
        ],
        ...(data.activities || []).map((a: any) => {
          let particular = String(a.particular || '');
          if (
            a.payment_method &&
            !particular.toLowerCase().includes(String(a.payment_method).toLowerCase())
          ) {
            particular = particular
              ? `${particular} · ${a.payment_method}`
              : String(a.payment_method);
          }
          // All Houses keeps the 7 photo columns; the house rides as a
          // Particular prefix instead of an extra column.
          if (allHouses && a.house_name && !particular.startsWith(String(a.house_name))) {
            particular = particular
              ? `${a.house_name} — ${particular}`
              : String(a.house_name);
          }
          return [
            dateCell(a.date),
            String(a.type_display || a.type || ''),
            particular,
            a.invoice_no
              ? {
                  text: String(a.doc_no || a.invoice_no),
                  // Viewer page, not the raw PDF endpoint: download
                  // managers intercept direct PDF responses (even
                  // inline) and pop their download dialog. The viewer
                  // fetches the PDF as a blob and renders it from an
                  // object URL, which they don't intercept.
                  href: `${origin}/admin/purchases/invoice-view?no=${encodeURIComponent(a.invoice_no)}`,
                }
              : String(a.doc_no || ''),
            cell(a.debit),
            cell(a.credit),
            bal(a.balance),
          ];
        }),
      ];

      const sections: any[] = [
        {
          columns: [
            { label: 'Date', width: 1.1 },
            { label: 'Transaction Type', width: 1.2 },
            { label: 'Particular', width: 2.4 },
            { label: 'Transaction No.', width: 1.4 },
            { label: 'Dr', align: 'right' as const, width: 1 },
            { label: 'Cr', align: 'right' as const, width: 1 },
            { label: 'Balance', align: 'right' as const, width: 1.3 },
          ],
          rows,
          boldRowIndexes: [0],
          totalsRow: [
            'Total (s)',
            '',
            '',
            '',
            plain(data.total_debit),
            plain(data.total_credit),
            bal(data.closing_balance),
          ],
          emptyText: 'No transactions recorded for the selected house and date period.',
        },
      ];

      // Transaction Summary: selective duration vs the last 3 months.
      const summary = data.transaction_summary;
      if (summary?.selective) {
        const periods = [summary.selective, ...(summary.months || [])];
        // Range labels arrive ISO-dated ("2026-12-01 to 2026-12-27");
        // print them in the same date style as the ledger table.
        const rangeText = (p: any) =>
          String(p?.range_label || '').replace(/\d{4}-\d{2}-\d{2}/g, (iso) =>
            dateCell(iso)
          );
        const head = (p: any, fallback: string) =>
          p?.range_label
            ? `${fallback || p.label || ''}\n(${rangeText(p)})`
            : String(fallback || p?.label || '');
        const summaryRows: [string, string][] = [
          ['Sales', 'sales'],
          ['Collection', 'collection'],
          ['Purchase', 'purchase'],
          ['Purchase Return', 'purchase_return'],
          ['Payment', 'payment'],
        ];
        sections.push({
          heading: 'Transaction Summary',
          hideHeadingCount: true,
          keepTogether: true,
          columns: [
            { label: '', width: 1.6 },
            {
              label: head(summary.selective, 'Selective Duration'),
              align: 'right' as const,
              width: 1.4,
            },
            ...(summary.months || []).map((m: any) => ({
              label: head(m, String(m?.label || '')),
              align: 'right' as const,
              width: 1.4,
            })),
          ],
          rows: summaryRows.map(([label, key]) => [
            label,
            ...periods.map((p: any) => plain(p?.[key])),
          ]),
        });
      }

      // Credit Limit Summary.
      const credit = data.credit_summary;
      if (credit) {
        const withSide = (amount: any, side: any) =>
          side ? `${plain(amount)} (${side})` : plain(amount);
        const creditDays = credit.credit_allowed_days ?? house.credit_days;
        sections.push({
          heading: 'Credit Limit Summary',
          hideHeadingCount: true,
          keepTogether: true,
          columns: [
            { label: '', width: 3 },
            { label: 'Amount', align: 'right' as const, width: 1.6 },
          ],
          rows: [
            [
              `Net Payable/Advance (${currencySymbol()})`,
              withSide(credit.net_payable_advance, credit.net_side),
            ],
            [`Unsettled Order Balance (${currencySymbol()})`, plain(credit.unsettled_order_balance)],
            [
              `Net Payable/Advance (Considering Unsettled Order Value) (${currencySymbol()})`,
              withSide(credit.net_considering_unsettled, credit.net_considering_side),
            ],
          ],
          boldRowIndexes: [2],
          // 0 = no credit days set (or All Houses): no note.
          ...(Number(creditDays) > 0
            ? { note: `Credit Allowed Days - ${creditDays}` }
            : {}),
        });
      }

      return await reportPdfResponse({
        title: `Party Ledger of ${displayName}`,
        metaAlign: 'left',
        hideAsOn: true,
        meta: [
          ...(!allHouses && house.code ? [{ label: 'Code', value: String(house.code) }] : []),
          ...(!allHouses && house.phone
            ? [{ label: 'Phone', value: String(house.phone) }]
            : []),
          ...(!allHouses && house.address
            ? [{ label: 'Address', value: String(house.address) }]
            : []),
          ...(!allHouses && house.contact_person
            ? [{ label: 'Sales person', value: String(house.contact_person) }]
            : []),
          {
            label: 'From',
            value: `${periodFrom ? dateCell(periodFrom) : 'Start'} To ${
              periodTo ? dateCell(periodTo) : 'Today'
            }`,
          },
        ],
        sections,
        filename: `Party-Ledger-${displayName}`,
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
    setActiveFormat(formatConfigFromSettings(await getSiteSettings()));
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
    const plain = (n: any) => formatMoney(n, { symbol: false, decimals: 2 });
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
