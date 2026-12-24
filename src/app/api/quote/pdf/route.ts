import { NextRequest, NextResponse } from 'next/server';
import React from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { ensureSchema, query, queryOne } from '@/lib/db';
import { effectivePrice } from '@/lib/pricing';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { getSiteName } from '@/lib/site-settings';
import { quoteConfig, quoteTotals, QuoteItem } from '@/lib/quote-config';
import { getCurrentUser } from '@/lib/auth';
import QuoteDocument from '@/components/quote/QuoteDocument';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RequestItem {
  productId?: number | null;
  component?: string;
  qty?: number;
}

async function nextQuoteNumber(): Promise<string> {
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
  return `${quoteConfig.quotePrefix}-${stamp}-${String(seq).padStart(4, '0')}`;
}

const fmtDate = (d: Date) =>
  d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

export async function POST(req: NextRequest) {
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
      `SELECT p.id, p.name, p.selling_price, p.discount_price, sp.special_price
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

    const shopName = quoteConfig.shopName || (await getSiteName().catch(() => 'Bytex'));
    const now = new Date();
    const validUntil = new Date(now.getTime() + quoteConfig.validityDays * 86400000);
    const quoteNumber = await nextQuoteNumber();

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

    const buffer = await renderToBuffer(
      // QuoteDocument returns a <Document>; renderToBuffer's typing wants
      // the Document element directly, hence the cast.
      React.createElement(QuoteDocument, {
        data: {
          quoteNumber,
          date: fmtDate(now),
          validUntil: fmtDate(validUntil),
          customer,
          items,
          discount,
          delivery,
          compatibilityNote: body?.compatibilityNote
            ? String(body.compatibilityNote).slice(0, 200)
            : undefined,
          config: { ...quoteConfig, shopName },
        },
      }) as React.ReactElement<any>
    );

    const prefix = (quoteConfig.fileNamePrefix || shopName).replace(/[^A-Za-z0-9]+/g, '');
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${prefix}-PC-Quote-${quoteNumber}.pdf"`,
        'X-Quote-Number': quoteNumber,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not generate the PDF quote.' },
      { status: 500 }
    );
  }
}
