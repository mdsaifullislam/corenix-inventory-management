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
 * Shared PDF shell for every report/invoice in the store, in Saiful's
 * printed-photo format (Potaka.Com Current Stock): boxed header — shop
 * name/address/Phone left, gray title box right — gray group bars,
 * thin-bordered tables with gray column headers, serials under product
 * names, footer "Print Date : …, By : …" + "Page : X of Y".
 * Shop details come from site settings / branches (pdfConfig).
 */

const INK = '#1f2937';
const MUTED = '#6b7280';
const BORDER = '#e5e7eb';

export interface PdfBranchBox {
  label: string;
  name?: string;
  address?: string;
  phone?: string;
}

export type PdfConfig = QuoteConfig & { shopName: string; branches?: PdfBranchBox[] };

function makeStyles(config: PdfConfig, landscape = false) {
  return StyleSheet.create({
    page: {
      paddingTop: 30,
      paddingBottom: 40,
      paddingHorizontal: landscape ? 30 : 36,
      fontFamily: ['Inter', 'NotoSansBengali'],
      fontSize: 9.5,
      color: INK,
      backgroundColor: '#ffffff',
    },
    headerBox: { flexDirection: 'row', borderWidth: 0.8, borderColor: '#666666', marginBottom: 10 },
    headerLeft: { width: '57%', paddingVertical: 8, paddingHorizontal: 10 },
    logoText: { fontSize: 19, color: '#111111', marginBottom: 4 },
    shopMeta: { fontSize: 8.5, color: '#111111', lineHeight: 1.5 },
    headerRight: {
      width: '43%', borderLeftWidth: 0.8, borderLeftColor: '#666666',
      alignItems: 'center', paddingVertical: 6, paddingHorizontal: 8,
    },
    titleBox: {
      fontSize: 15, fontWeight: 'bold', backgroundColor: '#d9d9d9',
      alignSelf: 'stretch', textAlign: 'center', paddingVertical: 3, marginBottom: 4,
    },
    subtitle: { fontSize: 9.5, lineHeight: 1.45, textAlign: 'center' },
    meta: { fontSize: 9.5, lineHeight: 1.45, textAlign: 'center' },
    metaStrong: { color: INK, fontWeight: 'bold' },
    infoBox: {
      borderWidth: 0.6, borderColor: '#666666',
      paddingVertical: 5, paddingHorizontal: 8, marginBottom: 0, fontSize: 9, lineHeight: 1.4,
    },
    label: { fontSize: 7.5, color: MUTED, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 2 },
    sectionHeading: {
      backgroundColor: '#d9d9d9', borderWidth: 0.6, borderColor: '#666666', borderBottomWidth: 0,
      fontWeight: 'bold', fontSize: 9.5, textAlign: 'center',
      paddingVertical: 3.5, paddingHorizontal: 6, marginTop: 10,
    },
    sectionNote: { fontSize: 8.8, marginTop: 4, color: '#111111' },
    table: { borderWidth: 0.6, borderColor: '#666666' },
    tr: { flexDirection: 'row', borderBottomWidth: 0.6, borderBottomColor: '#666666' },
    th: {
      backgroundColor: '#e7e7e7', fontWeight: 'bold', fontSize: 8.8,
      paddingVertical: 4, paddingHorizontal: 5, color: '#111111', fontFamily: 'Helvetica',
      borderRightWidth: 0.6, borderRightColor: '#666666',
    },
    td: {
      paddingVertical: 3.5, paddingHorizontal: 5, fontSize: 8.8, lineHeight: 1.3,
      fontFamily: 'Helvetica', color: '#111111',
      borderRightWidth: 0.6, borderRightColor: '#666666',
    },
    tdUnicode: { fontFamily: ['Inter', 'NotoSansBengali'] },
    tdLink: { color: '#2563eb', textDecoration: 'underline' },
    zebra: {},
    totalsRow: { backgroundColor: '#d9d9d9', fontWeight: 'bold' },
    right: { textAlign: 'right' },
    center: { textAlign: 'center' },
    muted: { color: MUTED },
    totalsWrap: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
    words: { maxWidth: 300, fontSize: 9, lineHeight: 1.6 },
    totals: { width: 220, fontSize: 9.5 },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
    grand: {
      flexDirection: 'row', justifyContent: 'space-between',
      borderTopWidth: 1, borderTopColor: '#111111',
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
    invPage: { paddingTop: 22, paddingBottom: 38, lineHeight: 1.2, paddingHorizontal: 34, fontFamily: ['Inter','NotoSansBengali'], fontSize: 9, color: '#111827', backgroundColor: '#ffffff' },
    invHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 5 },
    invLogoWrap: { width: '31%', paddingTop: 8 },
    invLogo: { fontSize: 25, fontWeight: 'bold', color: '#111827', letterSpacing: 0.2 },
    invWebsite: { fontSize: 8, color: '#374151', marginTop: 3 },
    invBranches: { width: '68%', flexDirection: 'row', gap: 6 },
    invBranchBox: { flex: 1, borderWidth: 1, borderColor: '#111827', paddingVertical: 3, paddingHorizontal: 5 },
    invBranchLabel: { fontSize: 7.5, fontWeight: 'bold', textAlign: 'center', marginBottom: 2 },
    invBranchText: { fontSize: 7.4, lineHeight: 1.2, textAlign: 'center' },
    invRule: { borderBottomWidth: 2, borderBottomColor: '#111827', marginBottom: 7 },
    invBar: { borderWidth: 1, borderColor: '#111827', backgroundColor: '#e5e7eb', paddingVertical: 2.5, marginBottom: 0 },
    invBarText: { fontSize: 14, fontWeight: 'bold', textAlign: 'center', lineHeight: 1.15 },
    invInfo: { borderWidth: 1, borderTopWidth: 0, borderColor: '#111827', flexDirection: 'row', paddingVertical: 4, paddingHorizontal: 8, marginBottom: 8 },
    invInfoLeft: { width: '56%', paddingRight: 12 },
    invInfoRight: { width: '44%' },
    invInfoRow: { flexDirection: 'row', marginBottom: 1 },
    invInfoLabel: { width: 92, fontSize: 8.6, lineHeight: 1.15 },
    invInfoColon: { width: 10, fontSize: 8.6, lineHeight: 1.15 },
    invInfoValue: { flex: 1, fontSize: 8.6, lineHeight: 1.15 },
    invInfoValueBold: { flex: 1, fontSize: 8.6, fontWeight: 'bold', lineHeight: 1.15 },
    invTable: { borderWidth: 1, borderColor: '#111827' },
    invTr: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#111827' },
    invTh: { fontSize: 8.5, fontWeight: 'bold', paddingVertical: 2.5, lineHeight: 1.15, paddingHorizontal: 5, borderRightWidth: 1, borderRightColor: '#111827' },
    invTd: { fontSize: 8.7, paddingVertical: 2.5, paddingHorizontal: 5, borderRightWidth: 1, borderRightColor: '#111827', lineHeight: 1.2 },
    invNoRight: { borderRightWidth: 0 },
    invProductName: { fontSize: 9, fontWeight: 'bold', lineHeight: 1.2 },
    invSub: { fontSize: 8.2, fontStyle: 'italic', color: '#374151', marginTop: 0.5, lineHeight: 1.15 },
    invSerialBox: { borderWidth: 1, borderColor: '#6b7280', paddingVertical: 1.5, paddingHorizontal: 5, marginTop: 2, fontSize: 8.4, lineHeight: 1.15 },
    invTotals: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 3 },
    invWords: { width: '58%', fontSize: 9, paddingTop: 2, lineHeight: 1.2 },
    invTotalBox: { width: '34%' },
    invTotalRow: { flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#111827', paddingVertical: 1.5, fontSize: 9.5, lineHeight: 1.15 },
    invGrandRow: { flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1.5, borderBottomColor: '#111827', paddingVertical: 2, fontSize: 10.5, fontWeight: 'bold', lineHeight: 1.15 },
    invNotes: { marginTop: 6, fontSize: 8.2, color: '#374151', lineHeight: 1.25 },
    invSignatures: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 38 },
    invSignature: { width: '24%' },
    invSignatureLine: { borderTopWidth: 1, borderTopColor: '#111827', paddingTop: 4, fontSize: 8.8 },
    invWarrantyVoid: { marginTop: 20, fontSize: 8.4, fontWeight: 'bold', textAlign: 'center' },
    invFooter: { position: 'absolute', bottom: 20, left: 34, right: 34, flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: '#9ca3af', paddingTop: 5, fontSize: 7.6, color: '#374151' },
    footer: {
      position: 'absolute', bottom: 18, left: landscape ? 30 : 36, right: landscape ? 30 : 36,
      flexDirection: 'row', justifyContent: 'space-between',
      fontSize: 8, color: '#444444',
    },
  });
}

type Styles = ReturnType<typeof makeStyles>;

/** Photo-format boxed header: shop/address/Phone left, gray title box
 *  (title, subtitle, meta lines, As On) right. Exported for the RMA
 *  receipt so every document shares the one header. */
export function PhotoHeader({
  config,
  title,
  subtitle,
  meta,
  metaAlign,
  hideAsOn,
  s,
}: {
  config: PdfConfig;
  title: string;
  subtitle?: string;
  meta?: { label: string; value: string }[];
  /** 'left' for label : value party details; default centered. */
  metaAlign?: 'center' | 'left';
  /** Skip the "As On …" line when meta already shows a From–To period. */
  hideAsOn?: boolean;
  s: Styles;
}) {
  const asOn = new Date().toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: true, timeZone: 'Asia/Dhaka',
  });
  return (
    <View style={s.headerBox}>
      <View style={s.headerLeft}>
        {config.logoPath ? (
          // eslint-disable-next-line jsx-a11y/alt-text
          <Image src={config.logoPath} style={{ height: 34, objectFit: 'contain' }} />
        ) : (
          <Text style={s.logoText}>{config.logoText || config.shopName}</Text>
        )}
        {config.address ? <Text style={s.shopMeta}>{config.address}</Text> : null}
        {config.phones.length ? (
          <Text style={s.shopMeta}>Phone : {config.phones.join(', ')}</Text>
        ) : null}
        {config.email ? <Text style={s.shopMeta}>{config.email}</Text> : null}
        {config.website ? <Text style={s.shopMeta}>{config.website}</Text> : null}
      </View>
      <View style={s.headerRight}>
        <Text
          style={[
            s.titleBox,
            // Long titles ("Party Ledger of …") step down so they stay
            // on one/two lines inside the title box.
            title.length > 34 ? { fontSize: 11.5 } : title.length > 24 ? { fontSize: 13 } : {},
          ]}
        >
          {title}
        </Text>
        {subtitle ? <Text style={s.subtitle}>{subtitle}</Text> : null}
        {(meta || []).map((m, i) => (
          <Text
            key={i}
            style={
              metaAlign === 'left'
                ? [s.meta, { textAlign: 'left' as const, alignSelf: 'stretch' as const }]
                : s.meta
            }
          >
            {m.label} : {m.value}
          </Text>
        ))}
        {hideAsOn ? null : <Text style={s.meta}>As On {asOn}</Text>}
      </View>
    </View>
  );
}

/** Photo footer: Print Date (+ By) left, shop center, Page : X of Y. */
export function PhotoFooter({
  config,
  printedBy,
  s,
}: {
  config: PdfConfig;
  printedBy?: string;
  s: Styles;
}) {
  const printDate = new Date().toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: true, timeZone: 'Asia/Dhaka',
  });
  return (
    <View style={s.footer} fixed>
      <Text>
        Print Date : {printDate}
        {printedBy ? `, By : ${printedBy}` : ''}
      </Text>
      <Text>{config.shopName}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page : ${pageNumber} of ${totalPages}`} />
    </View>
  );
}

export function photoStyles(config: PdfConfig, landscape = false) {
  return makeStyles(config, landscape);
}

const UNICODE_CELL = /[\u09F3\u0980-\u09FF]/;

function SectionTable({ section, s }: { section: PdfSection; s: Styles }) {
  const totalWeight = section.columns.reduce((sum, c) => sum + (c.width || 1), 0) || 1;
  // Precompute every style once per section: a stock report has ~8,400
  // cells, and building style arrays/objects per cell measurably slows
  // react-pdf layout. Table body text uses the built-in Helvetica (no
  // font shaping/subsetting cost); cells containing ৳ or Bangla switch
  // to the embedded Inter/Noto fonts so those glyphs always render.
  const headerStyles = section.columns.map((c, i) => [
    s.th,
    c.align === 'right' ? s.right : c.align === 'center' ? s.center : {},
    { width: `${(((c.width || 1) / totalWeight) * 100).toFixed(2)}%` },
    i === section.columns.length - 1 ? { borderRightWidth: 0 } : {},
  ]);
  const cellStyles = section.columns.map((c, i) => [
    s.td,
    c.align === 'right' ? s.right : c.align === 'center' ? s.center : {},
    { width: `${(((c.width || 1) / totalWeight) * 100).toFixed(2)}%` },
    i === section.columns.length - 1 ? { borderRightWidth: 0 } : {},
  ]);
  const cellUnicodeStyles = cellStyles.map((style) => [...style, s.tdUnicode]);
  const boldCellStyles = cellStyles.map((style) => [...style, { fontWeight: 'bold' as const }]);
  const boldCellUnicodeStyles = boldCellStyles.map((style) => [...style, s.tdUnicode]);
  const boldRows = new Set(section.boldRowIndexes || []);
  const totalsStyles = cellStyles.map((style) => [...style, { fontWeight: 'bold' as const }]);
  const totalsUnicodeStyles = totalsStyles.map((style) => [...style, s.tdUnicode]);
  const rowEven = [s.tr];
  const rowOdd = [s.tr, s.zebra];
  const rowLast = [s.tr, { borderBottomWidth: 0 }];
  const rowOddLast = [s.tr, s.zebra, { borderBottomWidth: 0 }];
  const lastIndex = section.rows.length - 1;
  return (
    <View break={section.pageBreakBefore} wrap={section.keepTogether ? false : undefined}>
      {section.heading ? (
        <Text style={s.sectionHeading}>
          {section.heading}
          {section.rows.length && !section.hideHeadingCount
            ? ` - ${section.rows.length} Record(s)`
            : ''}
        </Text>
      ) : null}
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
                const style = boldRows.has(r)
                  ? UNICODE_CELL.test(text)
                    ? boldCellUnicodeStyles[i]
                    : boldCellStyles[i]
                  : UNICODE_CELL.test(text)
                    ? cellUnicodeStyles[i]
                    : cellStyles[i];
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
      {section.note ? <Text style={s.sectionNote}>{section.note}</Text> : null}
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
              <Text>{t.value}</Text>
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

/** Full first-page header: photo boxed header + party info box. */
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
      <PhotoHeader
        config={config}
        title={data.title}
        subtitle={data.subtitle}
        meta={data.meta}
        metaAlign={data.metaAlign}
        hideAsOn={data.hideAsOn}
        s={s}
      />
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
          <PhotoFooter config={config} printedBy={data.printedBy} s={s} />
        </Page>
      ))}
    </Document>
  );
}

const money2 = (n: number) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty2 = (n: number) =>
  Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const titleCase = (v?: string) =>
  String(v || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function InvoiceHeader({ config, s }: { config: PdfConfig; s: Styles }) {
  const branches = (config.branches || []).slice(0, 3);
  const boxes = branches.length
    ? branches
    : [{ label: config.shopName, address: config.address, phone: config.phones[0] }];
  return (
    <>
      <View style={s.invHeader}>
        <View style={s.invLogoWrap}>
          {config.logoPath ? (
            // eslint-disable-next-line jsx-a11y/alt-text
            <Image src={config.logoPath} style={{ height: 42, objectFit: 'contain' }} />
          ) : (
            <Text style={s.invLogo}>{config.logoText || config.shopName}</Text>
          )}
          {config.website ? <Text style={s.invWebsite}>{config.website}</Text> : null}
          {config.email ? <Text style={s.invWebsite}>{config.email}</Text> : null}
        </View>
        <View style={s.invBranches}>
          {boxes.map((b, i) => (
            <View key={i} style={s.invBranchBox}>
              <Text style={s.invBranchLabel}>{b.label}</Text>
              {b.name && b.name !== b.label ? <Text style={s.invBranchText}>{b.name}</Text> : null}
              {b.address ? <Text style={s.invBranchText}>{b.address}</Text> : null}
              {b.phone ? <Text style={s.invBranchText}>{b.phone}</Text> : null}
            </View>
          ))}
        </View>
      </View>
      <View style={s.invRule} />
    </>
  );
}

function InfoRow({ label, value, s, bold }: { label: string; value?: string; s: Styles; bold?: boolean }) {
  if (!value) return null;
  return (
    <View style={s.invInfoRow}>
      <Text style={s.invInfoLabel}>{label}</Text>
      <Text style={s.invInfoColon}>:</Text>
      <Text style={bold ? s.invInfoValueBold : s.invInfoValue}>{value}</Text>
    </View>
  );
}

/**
 * Invoice / receipt / quotation / challan document in the reference
 * printed-invoice layout: logo + branch boxes, title bar, party/document
 * info box, bordered item table, totals, amount in words, signatures,
 * warranty-void note and print footer. Used by every invoice type.
 */
export function InvoiceDocument({ data, config }: { data: PdfInvoiceData; config: PdfConfig }) {
  registerQuoteFonts();
  const s = makeStyles(config);
  const party = data.party || {};
  const partyName = party.name || data.customerLines[0] || '';
  const partyContact = party.contact || data.customerLines.find((l) => /^Phone:/i.test(l))?.replace(/^Phone:\s*/i, '');
  const partyAddress =
    party.address ||
    data.customerLines.find((l) => l !== partyName && !/^(Phone|Email|Attn):/i.test(l));
  const extraLeft = data.customerLines.filter(
    (l) => l !== partyName && l !== partyAddress && !/^Phone:/i.test(l)
  );
  const totalQty = data.items.reduce((sum, i) => sum + Number(i.qty || 0), 0);
  const unit = data.items[0]?.unit || 'PCS';
  const printDate = new Date().toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    hour12: true, timeZone: 'Asia/Dhaka',
  });
  const signatures = data.signatures?.length
    ? data.signatures
    : ['Received By', 'Checked By', 'Authorized By'];
  // Column widths: Index | Product | Qty | Unit | Price/Unit | Disc. | Amount
  const col = ['7%', '43%', '8%', '8%', '14%', '7%', '13%'];
  const grand = data.totals.find((t) => t.bold) || data.totals[data.totals.length - 1];
  const otherTotals = data.totals.filter((t) => t !== grand);

  return (
    <Document title={`${data.title} ${data.docNumber}`} author={config.shopName}>
      <Page size="A4" style={s.invPage}>
        <InvoiceHeader config={config} s={s} />
        <View style={s.invBar}>
          <Text style={s.invBarText}>{data.title}</Text>
        </View>
        <View style={s.invInfo}>
          <View style={s.invInfoLeft}>
            <InfoRow label={data.customerTitle || 'Customer Name'} value={partyName} s={s} />
            <InfoRow label="Contact No." value={partyContact} s={s} />
            <InfoRow label="Address" value={partyAddress} s={s} />
            <InfoRow label="Sales Person" value={party.salesPerson} s={s} />
            {extraLeft.map((line, i) => (
              <InfoRow key={i} label={line.split(':')[0]} value={line.split(':').slice(1).join(':').trim() || line} s={s} />
            ))}
          </View>
          <View style={s.invInfoRight}>
            <InfoRow label="Invoice No." value={data.docNumber} s={s} />
            <InfoRow label="Date" value={data.date} s={s} />
            <InfoRow label="Status" value={titleCase(data.status)} s={s} />
            <InfoRow label="Approved By" value={data.approvedBy} s={s} />
            <InfoRow label="Billed By" value={data.billedBy} s={s} />
            <InfoRow label="Challan No." value={data.challanNo || data.docNumber} s={s} />
            {(data.meta || []).map((m, i) => (
              <InfoRow key={i} label={m.label} value={m.value} s={s} />
            ))}
            <InfoRow label="Sales Mode" value={data.salesMode} s={s} bold />
          </View>
        </View>

        <View style={s.invTable}>
          <View style={s.invTr} fixed>
            {['Index', 'Product Name', 'Qty.', 'Unit', 'Price/Unit', 'Disc.', 'Amount (৳)'].map((h, i) => (
              <Text
                key={h}
                style={[
                  s.invTh,
                  i === 1 ? {} : i >= 4 ? s.right : s.center,
                  i === 6 ? s.invNoRight : {},
                  { width: col[i] },
                ]}
              >
                {h}
              </Text>
            ))}
          </View>
          {data.items.length === 0 ? (
            <View style={[s.invTr, { borderBottomWidth: 0 }]}>
              <Text style={[s.invTd, s.center, s.muted, s.invNoRight, { width: '100%' }]}>
                No items on this invoice.
              </Text>
            </View>
          ) : (
            data.items.map((item, i) => (
              <View key={i} style={s.invTr} wrap={false}>
                <Text style={[s.invTd, s.center, { width: col[0] }]}>{i + 1}</Text>
                <View style={[s.invTd, { width: col[1] }]}>
                  <Text style={s.invProductName}>{item.name}</Text>
                  {item.sku ? <Text style={s.invSub}>SKU : {item.sku}</Text> : null}
                  {item.warranty ? (
                    <Text style={s.invSub}>
                      Warranty : {/day/i.test(item.warranty) ? item.warranty : `${item.warranty}`}
                    </Text>
                  ) : null}
                  {item.detail ? <Text style={s.invSub}>{item.detail}</Text> : null}
                  {(item.serials || []).map((serial, j) => (
                    <Text key={j} style={s.invSerialBox}>{serial}</Text>
                  ))}
                </View>
                <Text style={[s.invTd, s.right, { width: col[2] }]}>{qty2(item.qty)}</Text>
                <Text style={[s.invTd, s.center, { width: col[3] }]}>{item.unit || 'PCS'}</Text>
                <Text style={[s.invTd, s.right, { width: col[4] }]}>
                  {item.unitPriceLabel || money2(item.unitPrice)}
                </Text>
                <Text style={[s.invTd, s.right, { width: col[5] }]}>{money2(item.discount || 0)}</Text>
                <Text style={[s.invTd, s.right, s.invNoRight, { width: col[6] }]}>
                  {item.totalLabel || money2(item.total)}
                </Text>
              </View>
            ))
          )}
          <View style={[s.invTr, { borderBottomWidth: 0 }]} wrap={false}>
            <Text style={[s.invTd, s.right, { width: '50%', fontWeight: 'bold' }]}>Total Qty.</Text>
            <Text style={[s.invTd, s.right, { width: col[2], fontWeight: 'bold' }]}>{qty2(totalQty)}</Text>
            <Text style={[s.invTd, s.center, { width: col[3], fontWeight: 'bold' }]}>{unit}</Text>
            <Text style={[s.invTd, s.right, { width: '21%', fontWeight: 'bold' }]}>Total</Text>
            <Text style={[s.invTd, s.right, s.invNoRight, { width: col[6], fontWeight: 'bold' }]}>
              {data.hideMoney ? '—' : grand?.value || money2(data.items.reduce((sum, i) => sum + i.total, 0))}
            </Text>
          </View>
        </View>

        {!data.hideMoney ? (
        <View style={s.invTotals} wrap={false}>
          <Text style={s.invWords}>
            {data.amountInWords ? `In Word : ${data.amountInWords}` : ''}
          </Text>
          <View style={s.invTotalBox}>
            {otherTotals.map((t, i) => (
              <View key={i} style={s.invTotalRow}>
                <Text>{t.label}</Text>
                <Text>{t.value}</Text>
              </View>
            ))}
            {grand ? (
              <View style={s.invGrandRow}>
                <Text>Grand Total</Text>
                <Text>{grand.value}</Text>
              </View>
            ) : null}
          </View>
        </View>
        ) : null}

        {data.notes?.length ? (
          <View style={s.invNotes} wrap={false}>
            {data.notes.map((n, i) => (
              <Text key={i}>{n}</Text>
            ))}
          </View>
        ) : null}

        <View style={s.invSignatures} wrap={false}>
          {signatures.slice(0, 3).map((sig, i) => (
            <View key={i} style={s.invSignature}>
              <Text style={s.invSignatureLine}>{sig}</Text>
            </View>
          ))}
        </View>
        <Text style={s.invWarrantyVoid}>
          Warranty void : sticker removed items, burned case and physical damaged goods.
        </Text>

        <View style={s.invFooter} fixed>
          <Text>
            Print Date : {printDate}
            {data.printedBy || data.billedBy ? `, By : ${data.printedBy || data.billedBy}` : ''}
          </Text>
          <Text>{config.shopName}</Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              `${data.docNumber} | Page : ${pageNumber} of ${totalPages}`
            }
          />
        </View>
      </Page>
    </Document>
  );
}
