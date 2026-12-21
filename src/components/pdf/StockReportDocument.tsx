import React from 'react';
import { Document, Page, View, Text, Image, StyleSheet } from '@react-pdf/renderer';
import { formatTaka } from '../../lib/quote-config';
import { registerQuoteFonts } from '../quote/QuoteDocument';
import type { PdfConfig } from './PdfShell';

/**
 * Print-ready Stock Report (Category & Brand Wise), Saiful's standard
 * layout. A4 portrait, 10mm margins, Helvetica 9pt (Arial-like, fast),
 * black-and-white safe grays, thin borders.
 *
 * Pagination mechanics (react-pdf):
 * - Each category is its own <Page>, so it always starts on a fresh page
 *   and flows onto continuation pages when long.
 * - The full report header + category bar + column headings are `fixed`,
 *   repeating at the top of every page. The category bar uses
 *   subPageNumber: "Category: X" on the category's first page,
 *   "Category: X (continued)" after that. Being fixed, the category
 *   header can never be orphaned at a page bottom.
 * - Brand sub-header is wrapped with its first item row (wrap={false}),
 *   item/total rows never split (wrap={false}).
 */

export interface StockPdfItem {
  sl: number;
  /** Item code, shown small/muted under the item name (no own column). */
  code: string;
  name: string;
  serials?: string;
  unit: string;
  /** Available quantity. */
  qty: number;
  rate: number;
  value: number;
}

export interface StockPdfBrand {
  name: string;
  items: StockPdfItem[];
}

export interface StockPdfCategory {
  name: string;
  brands: StockPdfBrand[];
}

export interface StockReportPdfData {
  categories: StockPdfCategory[];
  /** As-on date label (today) */
  asOnLabel: string;
  branchLabel: string;
  filterLabel: string;
  printedAt: string;
  includeSerials: boolean;
  includePrices: boolean;
  notes?: string[];
}

const INK = '#111827';
const MUTED = '#4b5563';
const BORDER = '#9ca3af';
const HEAD_FILL = '#e5e7eb';
const CAT_FILL = '#374151';
const BRAND_FILL = '#f3f4f6';
const MARGIN = 28.35; // 10mm
const HEADER_H = 130; // fixed header block height incl. column headings

const s = StyleSheet.create({
  page: {
    paddingTop: MARGIN + HEADER_H + 4,
    paddingBottom: 42,
    paddingHorizontal: MARGIN,
    fontFamily: 'Helvetica',
    fontSize: 9,
    color: INK,
    backgroundColor: '#ffffff',
  },
  fixedHeader: {
    position: 'absolute',
    top: MARGIN,
    left: MARGIN,
    right: MARGIN,
    height: HEADER_H,
  },
  companyRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  logoText: { fontSize: 17, fontWeight: 'bold', color: INK, letterSpacing: 0.4 },
  companyMeta: { textAlign: 'right', fontSize: 8, color: MUTED, lineHeight: 1.45, maxWidth: 300 },
  companyName: { fontSize: 10.5, fontWeight: 'bold', color: INK },
  title: { fontSize: 13, fontWeight: 'bold', textAlign: 'center', marginTop: 5 },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 8.5,
    color: MUTED,
    marginTop: 3,
    marginBottom: 6,
  },
  metaStrong: { color: INK, fontWeight: 'bold' },
  categoryBar: {
    backgroundColor: CAT_FILL,
    color: '#ffffff',
    fontWeight: 'bold',
    fontSize: 9.5,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  tr: { flexDirection: 'row', borderBottomWidth: 0.6, borderBottomColor: BORDER },
  th: {
    backgroundColor: HEAD_FILL,
    fontWeight: 'bold',
    fontSize: 7.6,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderRightWidth: 0.6,
    borderRightColor: BORDER,
  },
  td: {
    fontSize: 8.8,
    lineHeight: 1.25,
    paddingVertical: 3,
    paddingHorizontal: 4,
    borderRightWidth: 0.6,
    borderRightColor: BORDER,
  },
  tdUnicode: { fontFamily: ['Inter', 'NotoSansBengali'] },
  codeLine: { fontSize: 7.6, color: MUTED, marginTop: 1 },
  right: { textAlign: 'right' },
  center: { textAlign: 'center' },
  brandBar: {
    backgroundColor: BRAND_FILL,
    fontStyle: 'italic',
    fontWeight: 'bold',
    fontSize: 9,
    paddingVertical: 3.5,
    paddingHorizontal: 6,
    borderBottomWidth: 0.6,
    borderBottomColor: BORDER,
  },
  subtotal: { backgroundColor: '#f9fafb', fontWeight: 'bold' },
  categoryTotal: { backgroundColor: HEAD_FILL, fontWeight: 'bold' },
  grandTotal: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1.6,
    borderTopColor: INK,
    marginTop: 10,
    paddingTop: 6,
    fontSize: 10.5,
    fontWeight: 'bold',
    fontFamily: ['Inter', 'NotoSansBengali'],
  },
  notes: { marginTop: 10, fontSize: 7.8, color: MUTED, lineHeight: 1.45 },
  footer: {
    position: 'absolute',
    bottom: 20,
    left: MARGIN,
    right: MARGIN,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 0.6,
    borderTopColor: BORDER,
    paddingTop: 5,
    fontSize: 8,
    color: MUTED,
  },
});

const UNICODE_CELL = /[\u09F3\u0980-\u09FF]/;
const num = (n: number) => n.toLocaleString('en-IN');

interface Col {
  label: string;
  width: string;
  align?: 'right' | 'center';
}

function columnsFor(data: StockReportPdfData): Col[] {
  const cols: Col[] = [
    { label: 'Sl.', width: '4%', align: 'center' },
    { label: 'Item Name', width: data.includeSerials ? '26%' : '42%' },
  ];
  if (data.includeSerials) cols.push({ label: 'Serial Numbers', width: '28%' });
  cols.push(
    { label: 'Unit', width: '6%', align: 'center' },
    { label: 'Qty', width: '8%', align: 'right' }
  );
  if (data.includePrices) {
    cols.push(
      { label: 'Rate', width: '9%', align: 'right' },
      { label: 'Stock Value', width: '13%', align: 'right' }
    );
  }
  // Normalize to 100%
  const total = cols.reduce((a, c) => a + parseFloat(c.width), 0);
  cols.forEach((c) => (c.width = `${((parseFloat(c.width) / total) * 100).toFixed(2)}%`));
  return cols;
}

/** A cell is plain text, or a main line with a small muted line under it. */
type Cell = string | { main: string; sub?: string };

function itemCells(item: StockPdfItem, data: StockReportPdfData): Cell[] {
  const cells: Cell[] = [
    String(item.sl),
    { main: item.name, sub: item.code || undefined },
  ];
  if (data.includeSerials) cells.push(item.serials || '—');
  cells.push(item.unit, num(item.qty));
  if (data.includePrices) {
    cells.push(item.rate > 0 ? formatTaka(item.rate) : '—', formatTaka(item.value));
  }
  return cells;
}

function totalCells(
  label: string,
  items: StockPdfItem[],
  data: StockReportPdfData
): Cell[] {
  const sum = (f: (i: StockPdfItem) => number) => items.reduce((a, i) => a + f(i), 0);
  const cells: Cell[] = ['', label];
  if (data.includeSerials) cells.push('');
  cells.push('', num(sum((i) => i.qty)));
  if (data.includePrices) cells.push('', formatTaka(sum((i) => i.value)));
  return cells;
}

function Row({
  cells,
  cols,
  style,
}: {
  cells: Cell[];
  cols: Col[];
  style?: any;
}) {
  return (
    <View style={[s.tr, style]} wrap={false}>
      {cols.map((c, i) => {
        const cell = cells[i] ?? '';
        const main = typeof cell === 'string' ? cell : cell.main;
        const sub = typeof cell === 'string' ? undefined : cell.sub;
        return (
          <View
            key={i}
            style={[
              s.td,
              { width: c.width },
              i === cols.length - 1 ? { borderRightWidth: 0 } : {},
            ]}
          >
            <Text
              style={[
                c.align === 'right' ? s.right : c.align === 'center' ? s.center : {},
                UNICODE_CELL.test(main) ? s.tdUnicode : {},
              ]}
            >
              {main}
            </Text>
            {sub ? (
              <Text
                style={[
                  s.codeLine,
                  UNICODE_CELL.test(sub) ? s.tdUnicode : {},
                ]}
              >
                {sub}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function FixedHeader({
  data,
  config,
  categoryName,
  cols,
}: {
  data: StockReportPdfData;
  config: PdfConfig;
  categoryName: string;
  cols: Col[];
}) {
  return (
    <View style={s.fixedHeader} fixed>
      <View style={s.companyRow}>
        <View>
          {config.logoPath ? (
            // eslint-disable-next-line jsx-a11y/alt-text
            <Image src={config.logoPath} style={{ height: 30, objectFit: 'contain' }} />
          ) : (
            <Text style={s.logoText}>{config.logoText || config.shopName}</Text>
          )}
        </View>
        <View style={s.companyMeta}>
          <Text style={s.companyName}>{config.shopName}</Text>
          {config.address ? <Text>{config.address}</Text> : null}
          {config.phones.length ? <Text>Mobile: {config.phones.join(', ')}</Text> : null}
          {config.website ? <Text>{config.website}</Text> : null}
        </View>
      </View>
      <Text style={s.title}>Stock Report (Category &amp; Brand Wise)</Text>
      <View style={s.metaRow}>
        <Text>
          As on: <Text style={s.metaStrong}>{data.asOnLabel}</Text>
        </Text>
        <Text>
          Branch: <Text style={s.metaStrong}>{data.branchLabel}</Text>
          {'   '}Filter: <Text style={s.metaStrong}>{data.filterLabel}</Text>
        </Text>
      </View>
      <Text
        style={s.categoryBar}
        render={({ subPageNumber }: any) =>
          subPageNumber > 1
            ? `Category: ${categoryName} (continued)`
            : `Category: ${categoryName}`
        }
      />
      <View style={[s.tr, { borderBottomWidth: 0.9 }]}>
        {cols.map((c, i) => (
          <Text
            key={i}
            style={[
              s.th,
              c.align === 'right' ? s.right : c.align === 'center' ? s.center : {},
              { width: c.width },
              i === cols.length - 1 ? { borderRightWidth: 0 } : {},
            ]}
          >
            {c.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

export function StockReportDocument({
  data,
  config,
}: {
  data: StockReportPdfData;
  config: PdfConfig;
}) {
  registerQuoteFonts();
  const cols = columnsFor(data);
  const allItems = data.categories.flatMap((c) => c.brands.flatMap((b) => b.items));
  const grandQty = allItems.reduce((a, i) => a + i.qty, 0);
  const grandValue = allItems.reduce((a, i) => a + i.value, 0);

  return (
    <Document title="Stock Report (Category & Brand Wise)" author={config.shopName}>
      {data.categories.map((category, catIndex) => {
        const catItems = category.brands.flatMap((b) => b.items);
        const isLast = catIndex === data.categories.length - 1;
        return (
          <Page key={catIndex} size="A4" orientation="portrait" style={s.page}>
            <FixedHeader data={data} config={config} categoryName={category.name} cols={cols} />
            {category.brands.map((brand, brandIndex) => (
              <React.Fragment key={brandIndex}>
                {/* Brand header kept with its first item row */}
                <View wrap={false}>
                  <Text style={s.brandBar}>Brand: {brand.name}</Text>
                  {brand.items[0] ? (
                    <Row cells={itemCells(brand.items[0], data)} cols={cols} />
                  ) : null}
                </View>
                {brand.items.slice(1).map((item) => (
                  <Row key={item.sl} cells={itemCells(item, data)} cols={cols} />
                ))}
                <Row
                  cells={totalCells(`Brand Subtotal — ${brand.name}`, brand.items, data)}
                  cols={cols}
                  style={s.subtotal}
                />
              </React.Fragment>
            ))}
            <Row
              cells={totalCells(`Category Total — ${category.name}`, catItems, data)}
              cols={cols}
              style={s.categoryTotal}
            />
            {isLast ? (
              <>
                <View style={s.grandTotal} wrap={false}>
                  <Text>Grand Total</Text>
                  <Text>
                    Qty: {num(grandQty)}
                    {data.includePrices ? `    Stock Value: ${formatTaka(grandValue)}` : ''}
                  </Text>
                </View>
                {data.notes?.length ? (
                  <View style={s.notes}>
                    {data.notes.map((n, i) => (
                      <Text key={i}>• {n}</Text>
                    ))}
                  </View>
                ) : null}
              </>
            ) : null}
            <View style={s.footer} fixed>
              <Text>Printed: {data.printedAt}</Text>
              <Text
                render={({ pageNumber, totalPages }: any) =>
                  `Page ${pageNumber} of ${totalPages}`
                }
              />
            </View>
          </Page>
        );
      })}
    </Document>
  );
}
