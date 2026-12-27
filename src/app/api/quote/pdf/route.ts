import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { ensureSchema, query, queryOne } from '@/lib/db';
import { effectivePrice } from '@/lib/pricing';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { quoteConfig, quoteTotals, amountInWords, QuoteItem } from '@/lib/quote-config';
import { invoicePdfResponse, fmtPdfDateTime, pdfConfig } from '@/lib/pdf/server';
import { getCurrentUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RequestItem {
  productId?: number | null;
  component?: string;
  qty?: number;
}

async function nextQuoteNumber(prefix: string): Promise<string> {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  let seq = 1;
  try {
    await ensureSchema('quote-counter', [
      `CREATE TABLE IF NOT EXISTS quote_counter (
         day VARCHAR(8) PRIMARY KEY,
         seq INTEGER NOT NULL DEFAULT 0
       )`,
    ]);
    const row = await queryOne<{ seq: number }>(
      `INSERT INTO quote_counter (day, seq) VALUES (?, 1)
       ON CONFLICT (day) DO UPDATE SET seq = quote_counter.seq + 1
       RETURNING seq`,
      [stamp]
    );
    seq = Number(row?.seq) || 1;
  } catch {
    // DB unreachable: fall back to a time-based sequence so quotes still issue.
    seq = Math.floor(now.getTime() / 1000) % 10000;
  }
  return `${prefix}-${stamp}-${String(seq).padStart(4, '0')}`;
}

const fmtDate = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('pc_builder');
  if (featureBlocked) return featureBlocked;
  try {
    const body = await req.json().catch(() => null);
    const rawItems: RequestItem[] = Array.isArray(body?.items) ? body.items.slice(0, 60) : [];
    const selected = rawItems.filter((i) => i && Number(i.productId) > 0);
    if (selected.length === 0) {
      return NextResponse.json(
        { error: 'Your build is empty. Select at least one component before downloading a quote.' },
        { status: 400 }
      );
    }

    // Prices are recomputed from the database — client-sent prices are ignored.
    await ensureSpecialPriceTable().catch(() => undefined);
    const ids = [...new Set(selected.map((i) => Number(i.productId)))];
    const placeholders = ids.map(() => '?').join(', ');
    const products = await query<any[]>(
      `SELECT p.id, p.name, p.sku, p.warranty_period, p.selling_price, p.discount_price, sp.special_price
       FROM products p
       ${LIVE_SPECIAL_PRICE_JOIN}
       WHERE p.id IN (${placeholders}) AND p.status = 'published'`,
      ids
    );
    const byId = new Map(products.map((p) => [Number(p.id), p]));

    const items: QuoteItem[] = [];
    for (const item of rawItems) {
      const component = String(item.component || 'Component').slice(0, 60);
      const qty = Math.min(99, Math.max(1, Math.floor(Number(item.qty) || 1)));
      if (!item.productId) {
        if (quoteConfig.showUnselected) {
          items.push({ component, productName: null, unitPrice: null, qty: 1 });
        }
        continue;
      }
      const p = byId.get(Number(item.productId));
      if (!p) continue; // unknown/unpublished product: skip, never invent
      const price = effectivePrice(p.selling_price, p.discount_price, p.special_price);
      items.push({
        component,
        productName: String(p.name),
        sku: p.sku || undefined,
        warranty: p.warranty_period || undefined,
        unitPrice: price > 0 ? price : null,
        qty,
      });
    }
    if (!items.some((i) => i.productName)) {
      return NextResponse.json(
        { error: 'None of the selected products could be found. Please refresh the builder and try again.' },
        { status: 400 }
      );
    }

    // Shop name / terms / payment methods / validity from
    // site_settings + branches (blank when unset — see pdfConfig).
    const config = await pdfConfig();
    const shopName = config.shopName;
    const now = new Date();
    const validUntil = new Date(now.getTime() + config.validityDays * 86400000);
    const quotePrefix =
      quoteConfig.quotePrefix ||
      shopName.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() ||
      'QT';
    const quoteNumber = await nextQuoteNumber(quotePrefix);

    const customer = body?.customer
      ? {
          name: String(body.customer.name || '').trim().slice(0, 80) || undefined,
          phone: String(body.customer.phone || '').trim().slice(0, 30) || undefined,
          email: String(body.customer.email || '').trim().slice(0, 80) || undefined,
        }
      : undefined;
    // "Valued Client" is the builder placeholder, not a real customer.
    if (customer && customer.name === 'Valued Client' && !customer.phone && !customer.email) {
      customer.name = undefined;
    }

    // Discount/delivery are staff-only inputs. This endpoint is public
    // (PC Builder quote download), so a client-sent discount would let
    // anyone mint an official-looking quote at any price. Ignore both
    // unless a staff session is present, and cap each at the subtotal
    // even for staff so a typo can't produce a negative/absurd total.
    const staffUser = await getCurrentUser().catch(() => null);
    const { subtotal } = quoteTotals(items);
    const staffAmount = (value: unknown): number | undefined => {
      if (!staffUser) return undefined;
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) return undefined;
      return Math.min(n, subtotal) || undefined;
    };
    const discount = staffAmount(body?.discount);
    const delivery = staffAmount(body?.delivery);

    const plain = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const { grandTotal } = quoteTotals(items, discount, delivery);
    const prefix = (quoteConfig.fileNamePrefix || shopName).replace(/[^A-Za-z0-9]+/g, '');
    return await invoicePdfResponse({
      title: 'Quotation',
      docNumber: quoteNumber,
      date: fmtPdfDateTime(now),
      customerTitle: 'Customer Name',
      customerLines: [customer?.name || 'Valued Customer', ...(customer?.email ? [`Email: ${customer.email}`] : [])],
      party: {
        name: customer?.name || 'Valued Customer',
        contact: customer?.phone,
        salesPerson: staffUser?.name || undefined,
      },
      status: 'Quotation',
      billedBy: staffUser?.name || undefined,
      challanNo: quoteNumber,
      salesMode: 'Quotation',
      printedBy: staffUser?.name || undefined,
      meta: [{ label: 'Valid Until', value: fmtDate(validUntil) }],
      items: items.map((item) => {
        const priced = item.unitPrice !== null && item.unitPrice > 0;
        return {
          name: item.productName || 'Not selected',
          detail: item.component,
          sku: item.sku,
          warranty: item.warranty,
          qty: item.qty,
          unit: 'PCS',
          unitPrice: priced ? item.unitPrice! : 0,
          unitPriceLabel: item.productName && !priced ? 'Price on request' : undefined,
          discount: 0,
          total: priced ? item.unitPrice! * item.qty : 0,
          totalLabel: item.productName && !priced ? 'TBA' : undefined,
        };
      }),
      totals: [
        { label: 'Subtotal', value: plain(subtotal) },
        ...(discount ? [{ label: 'Discount', value: `− ${plain(discount)}` }] : []),
        ...(delivery ? [{ label: 'Delivery / Assembly', value: plain(delivery) }] : []),
        { label: 'Grand Total', value: plain(grandTotal), bold: true },
      ],
      amountInWords: amountInWords(grandTotal),
      notes: [
        ...(body?.compatibilityNote ? [String(body.compatibilityNote).slice(0, 200)] : []),
        ...config.terms,
        ...(config.paymentMethods ? [`Payment: ${config.paymentMethods}`] : []),
      ],
      signatures: ['Prepared By', 'Checked By', 'Authorized By'],
      filename: `${prefix}-PC-Quote-${quoteNumber}`,
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not generate the PDF quote.' },
      { status: 500 }
    );
  }
}
