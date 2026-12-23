import React from 'react';
import { Document, Page, View, Text, Image, Link, StyleSheet } from '@react-pdf/renderer';
import { QuoteConfig, formatTaka } from '../../lib/quote-config';
import { registerQuoteFonts } from '../quote/QuoteDocument';
import type {
  PdfReportData,
  PdfInvoiceData,
  PdfSection,
  PdfTotalLine,
} from '../../lib/pdf/report-types';

/**
 * Shared branded PDF shell for every report/invoice in the store:
 * shop header (logo text left, address/phones right, green accent line),
 * A4 page, footer with phone/website + "Page X of N" on every page.
 * Shop details come from src/lib/quote-config.ts (one place to edit).
 */

const INK = '#1f2937';
const MUTED = '#6b7280';
const BORDER = '#e5e7eb';

export type PdfConfig = QuoteConfig & { shopName: string };

function makeStyles(config: PdfConfig, landscape = false) {
  const green = config.brandGreen;
  return StyleSheet.create({
    page: {
      paddingTop: 34,
      paddingBottom: 46,
      paddingHorizontal: landscape ? 34 : 42,
      fontFamily: ['Inter', 'NotoSansBengali'],
      fontSize: 9.5,
      color: INK,
      backgroundColor: '#ffffff',
    },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    logoText: { fontSize: 20, fontWeight: 'bold', color: green, letterSpacing: 0.5 },
    shopMeta: { textAlign: 'right', fontSize: 8.5, color: MUTED, lineHeight: 1.5, maxWidth: 320 },
    shopName: { fontSize: 11, fontWeight: 'bold', color: INK },
    greenLine: { borderBottomWidth: 2, borderBottomColor: green, marginTop: 8, marginBottom: 10 },
    metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
    title: { fontSize: 14, fontWeight: 'bold', maxWidth: '62%' },
    subtitle: { fontSize: 8.8, color: MUTED, marginTop: 2, maxWidth: '62%' },
    meta: { textAlign: 'right', fontSize: 9, lineHeight: 1.6, color: MUTED },
    metaStrong: { color: INK, fontWeight: 'bold' },
    infoBox: {
      borderWidth: 1, borderColor: BORDER, borderRadius: 6,
      padding: 7, marginBottom: 9, fontSize: 8.8, lineHeight: 1.45,
    },
    label: { fontSize: 7.5, color: MUTED, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 2 },
    sectionHeading: { fontSize: 10.5, fontWeight: 'bold', marginTop: 10, marginBottom: 5 },
    table: { borderWidth: 1, borderColor: BORDER, borderRadius: 6, overflow: 'hidden' },
    tr: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: BORDER },
    th: {
      backgroundColor: '#f0fdf4', fontWeight: 'bold', fontSize: 8.3,
      paddingVertical: 5.5, paddingHorizontal: 6, color: INK, fontFamily: 'Helvetica',
    },
    td: { paddingVertical: 3.2, paddingHorizontal: 6, fontSize: 8.4, lineHeight: 1.25, fontFamily: 'Helvetica' },
    tdUnicode: { fontFamily: ['Inter', 'NotoSansBengali'] },
    tdLink: { color: '#2563eb', textDecoration: 'underline' },
    zebra: { backgroundColor: '#fafafa' },
    totalsRow: { backgroundColor: '#f0fdf4', fontWeight: 'bold' },
    right: { textAlign: 'right' },
    center: { textAlign: 'center' },
    muted: { color: MUTED },
    totalsWrap: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
    words: { maxWidth: 300, fontSize: 9, lineHeight: 1.6 },
    totals: { width: 220, fontSize: 9.5 },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
    grand: {
      flexDirection: 'row', justifyContent: 'space-between',
      borderTopWidth: 1.5, borderTopColor: green,
      paddingTop: 7, marginTop: 5, fontSize: 11.5, fontWeight: 'bold',
    },
    notes: { marginTop: 10, fontSize: 7.8, color: MUTED, lineHeight: 1.45 },
    signatures: {
      flexDirection: 'row', justifyContent: 'space-between',
      marginTop: 44,
    },
    signature: { width: '30%', alignItems: 'center' },
    signatureLine: { borderTopWidth: 1, borderTopColor: INK, width: '100%', paddingTop: 4 },
    signatureText: { fontSize: 8.5, textAlign: 'center', color: INK },
    footer: {
      position: 'absolute', bottom: 22, left: landscape ? 34 : 42, right: landscape ? 34 : 42,
      flexDirection: 'row', justifyContent: 'space-between',
      borderTopWidth: 1, borderTopColor: BORDER, paddingTop: 7,
      fontSize: 8, color: MUTED,
    },
  });
}

type Styles = ReturnType<typeof makeStyles>;

function PdfHeader({ config, s }: { config: PdfConfig; s: Styles }) {
  return (
    <>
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
    </>
  );
}

function PdfFooter({ config, s }: { config: PdfConfig; s: Styles }) {
  return (
    <View style={s.footer} fixed>
      <Text>
        {config.shopName}
        {config.phones.length ? ` · ${config.phones[0]}` : ''}
        {config.website ? ` · ${config.website}` : ''}
      </Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  );
}

const UNICODE_CELL = /[\u09F3\u0980-\u09FF]/;

function SectionTable({ section, s }: { section: PdfSection; s: Styles }) {
  const totalWeight = section.columns.reduce((sum, c) => sum + (c.width || 1), 0) || 1;
  // Precompute every style once per section: a stock report has ~8,400
  // cells, and building style arrays/objects per cell measurably slows
  // react-pdf layout. Table body text uses the built-in Helvetica (no
  // font shaping/subsetting cost); cells containing ৳ or Bangla switch
  // to the embedded Inter/Noto fonts so those glyphs always render.
  const headerStyles = section.columns.map((c) => [
    s.th,
    c.align === 'right' ? s.right : c.align === 'center' ? s.center : {},
    { width: `${(((c.width || 1) / totalWeight) * 100).toFixed(2)}%` },
  ]);
  const cellStyles = section.columns.map((c) => [
    s.td,
    c.align === 'right' ? s.right : c.align === 'center' ? s.center : {},
    { width: `${(((c.width || 1) / totalWeight) * 100).toFixed(2)}%` },
  ]);
  const cellUnicodeStyles = cellStyles.map((style) => [...style, s.tdUnicode]);
  const totalsStyles = cellStyles.map((style) => [...style, { fontWeight: 'bold' as const }]);
  const totalsUnicodeStyles = totalsStyles.map((style) => [...style, s.tdUnicode]);
  const rowEven = [s.tr];
  const rowOdd = [s.tr, s.zebra];
  const rowLast = [s.tr, { borderBottomWidth: 0 }];
  const rowOddLast = [s.tr, s.zebra, { borderBottomWidth: 0 }];
  const lastIndex = section.rows.length - 1;
  return (
    <View break={section.pageBreakBefore}>
      {section.heading ? <Text style={s.sectionHeading}>{section.heading}</Text> : null}
      <View style={s.table}>
        <View style={s.tr} fixed>
          {section.columns.map((c, i) => (
            <Text key={i} style={headerStyles[i]}>{c.label}</Text>
          ))}
        </View>
        {section.rows.length === 0 ? (
          <View style={[s.tr, { borderBottomWidth: 0 }]}>
            <Text style={[s.td, s.center, s.muted, { width: '100%' }]}>
              {section.emptyText || 'No records.'}
            </Text>
          </View>
        ) : (
          section.rows.map((row, r) => (
            <View
              key={r}
              wrap={false}
              style={
                r === lastIndex && !section.totalsRow
                  ? r % 2 === 1
                    ? rowOddLast
                    : rowLast
                  : r % 2 === 1
                    ? rowOdd
                    : rowEven
              }
            >
              {section.columns.map((_, i) => {
                const cell = row[i] ?? '';
                const text = typeof cell === 'string' ? cell : cell.text;
                const style = UNICODE_CELL.test(text) ? cellUnicodeStyles[i] : cellStyles[i];
                return typeof cell === 'string' || !/^https?:\/\//.test(cell.href) ? (
                  <Text key={i} style={style}>
                    {text}
                  </Text>
                ) : (
                  <Link key={i} src={cell.href} style={[...style, s.tdLink]}>
                    {text}
                  </Link>
                );
              })}
            </View>
          ))
        )}
        {section.totalsRow ? (
          <View style={[s.tr, s.totalsRow, { borderBottomWidth: 0 }]} wrap={false}>
            {section.columns.map((_, i) => (
              <Text
                key={i}
                style={
                  UNICODE_CELL.test(section.totalsRow![i] ?? '')
                    ? totalsUnicodeStyles[i]
                    : totalsStyles[i]
                }
              >
                {section.totalsRow![i] ?? ''}
              </Text>
            ))}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function TotalsBlock({
  totals,
  amountInWords,
  config,
  s,
}: {
  totals?: PdfTotalLine[];
  amountInWords?: string;
  config: PdfConfig;
  s: Styles;
}) {
  if (!totals?.length && !amountInWords) return null;
  return (
    <View style={s.totalsWrap} wrap={false}>
      <View style={s.words}>
        {amountInWords ? (
          <>
            <Text style={s.label}>Amount in words</Text>
            <Text>{amountInWords}</Text>
          </>
        ) : null}
      </View>
      <View style={s.totals}>
        {(totals || []).map((t, i) =>
          t.bold ? (
            <View key={i} style={s.grand}>
              <Text>{t.label}</Text>
              <Text style={t.green ? { color: config.brandGreen } : {}}>{t.value}</Text>
            </View>
          ) : (
            <View key={i} style={s.totalRow}>
              <Text style={s.muted}>{t.label}</Text>
              <Text>{t.value}</Text>
            </View>
          )
        )}
      </View>
    </View>
  );
}

function NotesAndSignatures({
  notes,
  signatures,
  s,
}: {
  notes?: string[];
  signatures?: string[];
  s: Styles;
}) {
  return (
    <>
      {notes?.length ? (
        <View style={s.notes} wrap={false}>
          <Text style={[s.label, { marginBottom: 4 }]}>Notes</Text>
          {notes.map((n, i) => (
            <Text key={i}>• {n}</Text>
          ))}
        </View>
      ) : null}
      {signatures?.length ? (
        <View style={s.signatures} wrap={false}>
          {signatures.map((sig, i) => (
            <View key={i} style={s.signature}>
              <View style={s.signatureLine}>
                <Text style={s.signatureText}>{sig}</Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

/** Full first-page header: shop block, green line, title/meta, info box. */
function ReportHeader({
  data,
  config,
  s,
}: {
  data: PdfReportData;
  config: PdfConfig;
  s: Styles;
}) {
  return (
    <>
      <PdfHeader config={config} s={s} />
      <View style={s.metaRow}>
        <View>
          <Text style={s.title}>{data.title}</Text>
          {data.subtitle ? <Text style={s.subtitle}>{data.subtitle}</Text> : null}
        </View>
        {data.meta?.length ? (
          <View style={s.meta}>
            {data.meta.map((m, i) => (
              <Text key={i}>
                {m.label}: <Text style={s.metaStrong}>{m.value}</Text>
              </Text>
            ))}
          </View>
        ) : null}
      </View>
      {data.infoLines?.length ? (
        <View style={s.infoBox}>
          {data.infoTitle ? <Text style={s.label}>{data.infoTitle}</Text> : null}
          {data.infoLines.map((line, i) => (
            <Text key={i} style={i === 0 ? { fontWeight: 'bold' } : {}}>{line}</Text>
          ))}
        </View>
      ) : null}
    </>
  );
}

/**
 * Generic tabular report document.
 *
 * Sections flagged `pageBreakBefore` each start a fresh <Page> that repeats
 * the full first-page header (shop block, title, meta, info box) — e.g. one
 * stock-report category per page, headered like page 1. Continuation pages
 * of a long section keep only the repeating table header row + footer.
 * Documents without pageBreakBefore render as a single flowing page,
 * exactly as before.
 */
export function ReportDocument({ data, config }: { data: PdfReportData; config: PdfConfig }) {
  registerQuoteFonts();
  const s = makeStyles(config, data.landscape);

  // Group sections into pages: a pageBreakBefore section opens a new group
  // (unless it is the very first section — no blank first page).
  const pageGroups: PdfSection[][] = [[]];
  for (const section of data.sections) {
    if (section.pageBreakBefore && pageGroups[pageGroups.length - 1].length > 0) {
      pageGroups.push([]);
    }
    pageGroups[pageGroups.length - 1].push(section);
  }

  return (
    <Document title={data.title} author={config.shopName}>
      {pageGroups.map((group, pageIndex) => (
        <Page
          key={pageIndex}
          size="A4"
          orientation={data.landscape ? 'landscape' : 'portrait'}
          style={s.page}
        >
          <ReportHeader data={data} config={config} s={s} />
          {group.map((section, i) => (
            // Break already handled by the page split; strip it so the
            // section does not force an extra blank page inside its Page.
            <SectionTable
              key={i}
              section={{ ...section, pageBreakBefore: false }}
              s={s}
            />
          ))}
          {pageIndex === pageGroups.length - 1 ? (
            <>
              <TotalsBlock totals={data.totals} amountInWords={data.amountInWords} config={config} s={s} />
              <NotesAndSignatures notes={data.notes} signatures={data.signatures} s={s} />
            </>
          ) : null}
          <PdfFooter config={config} s={s} />
        </Page>
      ))}
    </Document>
  );
}

/** Invoice / receipt document with item lines and totals. */
export function InvoiceDocument({ data, config }: { data: PdfInvoiceData; config: PdfConfig }) {
  registerQuoteFonts();
  const s = makeStyles(config);
  const section: PdfSection = {
    columns: [
      { label: '#', align: 'center', width: 0.4 },
      { label: 'Product', width: 3.4 },
      { label: 'Warranty', align: 'center', width: 1.3 },
      { label: 'Qty', align: 'center', width: 0.6 },
      { label: 'Unit Price', align: 'right', width: 1.3 },
      { label: 'Total', align: 'right', width: 1.4 },
    ],
    rows: data.items.map((item, i) => [
      String(i + 1),
      [item.name, item.detail].filter(Boolean).join('\n'),
      item.warranty || '—',
      String(item.qty),
      formatTaka(item.unitPrice),
      formatTaka(item.total),
    ]),
    emptyText: 'No items on this invoice.',
  };
  return (
    <Document title={`${data.title} ${data.docNumber}`} author={config.shopName}>
      <Page size="A4" style={s.page}>
        <PdfHeader config={config} s={s} />
        <View style={s.metaRow}>
          <Text style={s.title}>{data.title}</Text>
          <View style={s.meta}>
            <Text>Invoice No. <Text style={s.metaStrong}>{data.docNumber}</Text></Text>
            <Text>Date: <Text style={s.metaStrong}>{data.date}</Text></Text>
            {(data.meta || []).map((m, i) => (
              <Text key={i}>
                {m.label}: <Text style={s.metaStrong}>{m.value}</Text>
              </Text>
            ))}
          </View>
        </View>
        {data.customerLines.length ? (
          <View style={s.infoBox}>
            <Text style={s.label}>{data.customerTitle || 'Customer'}</Text>
            {data.customerLines.map((line, i) => (
              <Text key={i} style={i === 0 ? { fontWeight: 'bold' } : {}}>{line}</Text>
            ))}
          </View>
        ) : null}
        <SectionTable section={section} s={s} />
        <TotalsBlock totals={data.totals} amountInWords={data.amountInWords} config={config} s={s} />
        <NotesAndSignatures notes={data.notes} signatures={data.signatures} s={s} />
        <PdfFooter config={config} s={s} />
      </Page>
    </Document>
  );
}
