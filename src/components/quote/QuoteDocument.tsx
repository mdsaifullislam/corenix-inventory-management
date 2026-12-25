import React from 'react';
import path from 'path';
import {
  Document,
  Page,
  View,
  Text,
  Image,
  Font,
  StyleSheet,
} from '@react-pdf/renderer';
import {
  QuoteData,
  quoteTotals,
  formatTaka,
  amountInWords,
} from '../../lib/quote-config';

// Embedded fonts so ৳ and Bangla render on any machine (never system fonts).
// Inter = Latin, Noto Sans Bengali = Bangla + taka sign fallback.
let fontsRegistered = false;
export function registerQuoteFonts() {
  if (fontsRegistered) return;
  const dir = path.join(process.cwd(), 'src', 'assets', 'fonts');
  // No true italic font files are bundled. Register the upright files as the
  // italic variants too, so any fontStyle:'italic' in a PDF (e.g. the invoice
  // SKU/warranty sub-line) resolves instead of throwing
  // "Could not resolve font for Inter, fontWeight 400, fontStyle italic".
  Font.register({
    family: 'Inter',
    fonts: [
      { src: path.join(dir, 'Inter-Regular.woff') },
      { src: path.join(dir, 'Inter-Bold.woff'), fontWeight: 'bold' },
      { src: path.join(dir, 'Inter-Regular.woff'), fontStyle: 'italic' },
      { src: path.join(dir, 'Inter-Bold.woff'), fontWeight: 'bold', fontStyle: 'italic' },
    ],
  });
  Font.register({
    family: 'NotoSansBengali',
    fonts: [
      { src: path.join(dir, 'NotoSansBengali-Regular.ttf') },
      { src: path.join(dir, 'NotoSansBengali-Bold.ttf'), fontWeight: 'bold' },
      { src: path.join(dir, 'NotoSansBengali-Regular.ttf'), fontStyle: 'italic' },
      { src: path.join(dir, 'NotoSansBengali-Bold.ttf'), fontWeight: 'bold', fontStyle: 'italic' },
    ],
  });
  // Never hyphenate product names mid-word.
  Font.registerHyphenationCallback((word) => [word]);
  fontsRegistered = true;
}

const INK = '#1f2937';
const MUTED = '#6b7280';
const BORDER = '#e5e7eb';

export default function QuoteDocument({ data }: { data: QuoteData }) {
  registerQuoteFonts();
  const { config } = data;
  const green = config.brandGreen;
  const { subtotal, grandTotal } = quoteTotals(data.items, data.discount, data.delivery);
  const rows = data.items.filter((i) => i.productName || config.showUnselected);
  const hasCustomer = !!(data.customer?.name || data.customer?.phone || data.customer?.email);

  const s = StyleSheet.create({
    page: {
      paddingTop: 34, // ~12mm
      paddingBottom: 46,
      paddingHorizontal: 42,
      fontFamily: ['Inter', 'NotoSansBengali'],
      fontSize: 9.5,
      color: INK,
      backgroundColor: '#ffffff',
    },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    logoText: { fontSize: 20, fontWeight: 'bold', color: green, letterSpacing: 0.5 },
    shopMeta: { textAlign: 'right', fontSize: 8.5, color: MUTED, lineHeight: 1.5, maxWidth: 300 },
    shopName: { fontSize: 11, fontWeight: 'bold', color: INK },
    greenLine: { borderBottomWidth: 2, borderBottomColor: green, marginTop: 8, marginBottom: 10 },
    metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
    title: { fontSize: 14, fontWeight: 'bold' },
    meta: { textAlign: 'right', fontSize: 9, lineHeight: 1.6, color: MUTED },
    metaStrong: { color: INK, fontWeight: 'bold' },
    customer: {
      borderWidth: 1, borderColor: BORDER, borderRadius: 6,
      padding: 7, marginBottom: 9, fontSize: 8.8, lineHeight: 1.45,
    },
    label: { fontSize: 7.5, color: MUTED, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 2 },
    table: { borderWidth: 1, borderColor: BORDER, borderRadius: 6, overflow: 'hidden' },
    tr: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: BORDER },
    th: {
      backgroundColor: '#f0fdf4', fontWeight: 'bold', fontSize: 8.5,
      paddingVertical: 6, paddingHorizontal: 8, color: INK,
    },
    td: { paddingVertical: 3.2, paddingHorizontal: 8, fontSize: 8.5, lineHeight: 1.25 },
    zebra: { backgroundColor: '#fafafa' },
    right: { textAlign: 'right' },
    center: { textAlign: 'center' },
    muted: { color: MUTED },
    totalsWrap: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
    words: { maxWidth: 300, fontSize: 9, lineHeight: 1.6 },
    totals: { width: 210, fontSize: 9.5 },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
    grand: {
      flexDirection: 'row', justifyContent: 'space-between',
      borderTopWidth: 1.5, borderTopColor: green,
      paddingTop: 7, marginTop: 5, fontSize: 12, fontWeight: 'bold',
    },
    notes: { marginTop: 10, fontSize: 7.8, color: MUTED, lineHeight: 1.45 },
    footer: {
      position: 'absolute', bottom: 22, left: 42, right: 42,
      flexDirection: 'row', justifyContent: 'space-between',
      borderTopWidth: 1, borderTopColor: BORDER, paddingTop: 7,
      fontSize: 8, color: MUTED,
    },
  });

  // Column widths (%): # | Component | Product | Unit Price | Qty | Price
  const col = { num: '5%', comp: '18%', prod: '37%', unit: '16%', qty: '7%', price: '17%' };

  return (
    <Document title={`PC Quote ${data.quoteNumber}`} author={config.shopName}>
      <Page size="A4" style={s.page}>
        {/* Header */}
        <View style={s.header}>
          <View>
            {config.logoPath ? (
              // eslint-disable-next-line jsx-a11y/alt-text
              <Image src={config.logoPath} style={{ height: 36, objectFit: 'contain' }} />
            ) : (
              <Text style={s.logoText}>{config.logoText || config.shopName}</Text>
            )}
          </View>
          <View style={s.shopMeta}>
            <Text style={s.shopName}>{config.shopName}</Text>
            {config.address ? <Text>{config.address}</Text> : null}
            {config.phones.length ? <Text>Mobile: {config.phones.join(', ')}</Text> : null}
            {config.email ? <Text>{config.email}</Text> : null}
            {config.website ? <Text>{config.website}</Text> : null}
          </View>
        </View>
        <View style={s.greenLine} />

        {/* Title + meta */}
        <View style={s.metaRow}>
          <Text style={s.title}>PC Build Quotation</Text>
          <View style={s.meta}>
            <Text>Quote No. <Text style={s.metaStrong}>{data.quoteNumber}</Text></Text>
            <Text>Date: <Text style={s.metaStrong}>{data.date}</Text></Text>
            <Text>Valid until: <Text style={s.metaStrong}>{data.validUntil}</Text></Text>
          </View>
        </View>

        {/* Customer */}
        {hasCustomer && (
          <View style={s.customer}>
            <Text style={s.label}>Prepared for</Text>
            {data.customer?.name ? <Text style={{ fontWeight: 'bold' }}>{data.customer.name}</Text> : null}
            {data.customer?.phone ? <Text>Phone: {data.customer.phone}</Text> : null}
            {data.customer?.email ? <Text>Email: {data.customer.email}</Text> : null}
          </View>
        )}

        {/* Components table */}
        <View style={s.table}>
          <View style={s.tr} fixed>
            <Text style={[s.th, s.center, { width: col.num }]}>#</Text>
            <Text style={[s.th, { width: col.comp }]}>Component</Text>
            <Text style={[s.th, { width: col.prod }]}>Product Name</Text>
            <Text style={[s.th, s.right, { width: col.unit }]}>Unit Price</Text>
            <Text style={[s.th, s.center, { width: col.qty }]}>Qty</Text>
            <Text style={[s.th, s.right, { width: col.price }]}>Price</Text>
          </View>
          {rows.map((item, i) => {
            const priced = item.unitPrice !== null && item.unitPrice > 0;
            return (
              <View
                key={i}
                wrap={false}
                style={[s.tr, i % 2 === 1 ? s.zebra : {}, i === rows.length - 1 ? { borderBottomWidth: 0 } : {}]}
              >
                <Text style={[s.td, s.center, s.muted, { width: col.num }]}>{i + 1}</Text>
                <Text style={[s.td, { width: col.comp, fontWeight: 'bold' }]}>{item.component}</Text>
                <Text style={[s.td, { width: col.prod }, !item.productName ? s.muted : {}]}>
                  {item.productName || 'Not selected'}
                </Text>
                <Text style={[s.td, s.right, { width: col.unit }, !priced ? s.muted : {}]}>
                  {item.productName ? (priced ? formatTaka(item.unitPrice!) : 'Price on request') : '—'}
                </Text>
                <Text style={[s.td, s.center, { width: col.qty }]}>{item.productName ? item.qty : '—'}</Text>
                <Text style={[s.td, s.right, { width: col.price, fontWeight: 'bold' }, !priced ? s.muted : {}]}>
                  {item.productName ? (priced ? formatTaka(item.unitPrice! * item.qty) : 'TBA') : '—'}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Totals + amount in words (kept together) */}
        <View style={s.totalsWrap} wrap={false}>
          <View style={s.words}>
            <Text style={s.label}>Amount in words</Text>
            <Text>{amountInWords(grandTotal)}</Text>
            {data.compatibilityNote ? (
              <Text style={[s.muted, { marginTop: 8, fontSize: 8.5 }]}>{data.compatibilityNote}</Text>
            ) : null}
          </View>
          <View style={s.totals}>
            <View style={s.totalRow}>
              <Text style={s.muted}>Subtotal</Text>
              <Text>{formatTaka(subtotal)}</Text>
            </View>
            {data.discount ? (
              <View style={s.totalRow}>
                <Text style={s.muted}>Discount</Text>
                <Text>− {formatTaka(data.discount)}</Text>
              </View>
            ) : null}
            {data.delivery ? (
              <View style={s.totalRow}>
                <Text style={s.muted}>Delivery / Assembly</Text>
                <Text>{formatTaka(data.delivery)}</Text>
              </View>
            ) : null}
            <View style={s.grand}>
              <Text>Grand Total</Text>
              <Text style={{ color: green }}>{formatTaka(grandTotal)}</Text>
            </View>
          </View>
        </View>

        {/* Notes & terms */}
        <View style={s.notes} wrap={false}>
          <Text style={[s.label, { marginBottom: 4 }]}>Notes &amp; Terms</Text>
          {config.terms.map((t, i) => (
            <Text key={i}>• {t}</Text>
          ))}
          {config.paymentMethods ? <Text>• Payment: {config.paymentMethods}</Text> : null}
        </View>

        {/* Footer on every page */}
        <View style={s.footer} fixed>
          <Text>
            {config.shopName}
            {config.phones.length ? ` · ${config.phones[0]}` : ''}
            {config.website ? ` · ${config.website}` : ''}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
