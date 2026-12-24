import React from 'react';
import { Document, Page, View, Text, Image, StyleSheet } from '@react-pdf/renderer';
import { formatTaka } from '../../lib/quote-config';
import { registerQuoteFonts } from '../quote/QuoteDocument';
import type { PdfConfig } from './PdfShell';

/**
 * Print-ready Stock Report (Category, Item & Brand Wise), Saiful's
 * standard layout: root category -> item category -> brand, e.g.
 * Accessories -> Keyboard -> Logitech, with subtotals at brand, item
 * category and root category levels and the grand total last. A4
 * portrait, 10mm margins, Helvetica 9pt (Arial-like, fast),
 * black-and-white safe grays, thin borders.
 *
 * Pagination mechanics (react-pdf):
 * - Each category is its own <Page>, so it always starts on a fresh page
 *   and flows onto continuation pages when long.
 * - The header block is `fixed` with a render prop keyed on
 *   subPageNumber: a category's FIRST page gets the full report header
 *   (company/title/meta) + category bar + column headings; continuation
 *   pages get ONLY the "Category: X (continued)" bar + column headings
 *   (Saiful: continued page won't need report header).
 * - Page paddingTop only reserves the compact bar+headings height, so
 *   continuation pages reclaim the full-header space for more rows. On
 *   the first page an in-flow spacer of FULL_EXTRA height pushes rows
 *   below the full header. Being fixed, the category bar can never be
 *   orphaned at a page bottom.
 * - Item-category heading is wrapped with the first brand header and
 *   its first item row; brand sub-header likewise never orphans at a
 *   page bottom; brand subtotal and item-category total are wrapped
 *   with the last item row they close so they never sit alone at a
 *   page top; item/total rows never split (wrap={false}). Sections
 *   otherwise flow across pages under the fixed
 *   "Category: X (continued)" bar + column headings.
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

export interface StockPdfItemCategory {
  /** '' = no item level (brand-only report); heading/total skipped. */
  name: string;
  brands: StockPdfBrand[];
}

export interface StockPdfCategory {
  name: string;
  items: StockPdfItemCategory[];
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
const ITEM_FILL = '#d1d5db';
const MARGIN = 28.35; // 10mm
const HEADER_H = 130; // full header block height incl. bar + column headings
const COMPACT_H = 36; // category bar + column headings only (continued pages)
const FULL_EXTRA = HEADER_H - COMPACT_H; // extra space full header needs

const s = StyleSheet.create({
  page: {
    // Only the compact bar+headings are reserved on every page; the
    // first page adds an in-flow FULL_EXTRA spacer (see below).
    paddingTop: MARGIN + COMPACT_H + 4,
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
  itemBar: {
    backgroundColor: ITEM_FILL,
    fontWeight: 'bold',
    fontSize: 9.5,
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderBottomWidth: 0.6,
    borderBottomColor: BORDER,
  },
  // Brand heading is deliberately NOT a bar (brands are not
  // categories): plain italic bold text, indented, light underline
  // only. Category = dark filled bar, item category = medium gray
  // bar, brand = text — hierarchy readable in B/W print.
  brandBar: {
    fontStyle: 'italic',
    fontWeight: 'bold',
    fontSize: 8.8,
    color: MUTED,
    paddingTop: 5,
    paddingBottom: 2,
    paddingLeft: 12,
    paddingRight: 6,
    borderBottomWidth: 0.4,
    borderBottomColor: '#d1d5db',
  },
  subtotal: { backgroundColor: '#f9fafb', fontWeight: 'bold' },
  itemTotal: { backgroundColor: '#eef0f2', fontWeight: 'bold' },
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
  const barAndHeadings = (continued: boolean) => (
    <>
      <Text style={s.categoryBar}>
        {continued ? `Category: ${categoryName} (continued)` : `Category: ${categoryName}`}
      </Text>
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
    </>
  );

  return (
    <View
      style={s.fixedHeader}
      fixed
      render={({ subPageNumber }: any) =>
        subPageNumber > 1 ? (
          // Continued page: category bar + column headings only,
          // no company/title/meta report header.
          barAndHeadings(true)
        ) : (
          <>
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
                {config.phones.length ? (
                  <Text>Mobile: {config.phones.join(', ')}</Text>
                ) : null}
                {config.website ? <Text>{config.website}</Text> : null}
              </View>
            </View>
            <Text style={s.title}>Stock Report (Category, Item &amp; Brand Wise)</Text>
            <View style={s.metaRow}>
              <Text>
                As on: <Text style={s.metaStrong}>{data.asOnLabel}</Text>
              </Text>
              <Text>
                Branch: <Text style={s.metaStrong}>{data.branchLabel}</Text>
                {'   '}Filter: <Text style={s.metaStrong}>{data.filterLabel}</Text>
              </Text>
            </View>
            {barAndHeadings(false)}
          </>
        )
      }
    />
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
  const categoryItems = (category: StockPdfCategory) =>
    category.items.flatMap((item) => item.brands.flatMap((b) => b.items));
  const allItems = data.categories.flatMap(categoryItems);
  const grandQty = allItems.reduce((a, i) => a + i.qty, 0);
  const grandValue = allItems.reduce((a, i) => a + i.value, 0);

  // One brand section. `itemBar` (first brand of an item category) is
  // kept with the brand header + first item; `trailing` (item-category
  // total, last brand of an item category) is kept with the brand
  // subtotal + last item, so no heading or total orphans across pages.
  const brandSection = (
    brand: StockPdfBrand,
    key: number,
    itemBar: React.ReactNode,
    trailing: React.ReactNode
  ) => {
    const subtotal = (
      <Row
        cells={totalCells(`Brand Subtotal — ${brand.name}`, brand.items, data)}
        cols={cols}
        style={s.subtotal}
      />
    );
    const lastItem = brand.items[brand.items.length - 1];
    return (
      <React.Fragment key={key}>
        <View wrap={false}>
          {itemBar}
          <Text style={s.brandBar}>Brand: {brand.name}</Text>
          {brand.items[0] ? <Row cells={itemCells(brand.items[0], data)} cols={cols} /> : null}
          {brand.items.length <= 1 ? subtotal : null}
          {brand.items.length <= 1 ? trailing : null}
        </View>
        {brand.items.slice(1, -1).map((item) => (
          <Row key={item.sl} cells={itemCells(item, data)} cols={cols} />
        ))}
        {brand.items.length > 1 && lastItem ? (
          <View wrap={false}>
            <Row cells={itemCells(lastItem, data)} cols={cols} />
            {subtotal}
            {trailing}
          </View>
        ) : null}
      </React.Fragment>
    );
  };

  return (
    <Document title="Stock Report (Category, Item & Brand Wise)" author={config.shopName}>
      {data.categories.map((category, catIndex) => {
        const catItems = categoryItems(category);
        const isLast = catIndex === data.categories.length - 1;
        return (
          <Page key={catIndex} size="A4" orientation="portrait" style={s.page}>
            <FixedHeader data={data} config={config} categoryName={category.name} cols={cols} />
            {/* First page only (flow starts there): reserve the extra
                height the full report header needs beyond the compact
                bar+headings already reserved by page paddingTop. */}
            <View style={{ height: FULL_EXTRA }} wrap={false} />
            {category.items.map((itemCat, itemIndex) => {
              const itemItems = itemCat.brands.flatMap((b) => b.items);
              const itemBar = itemCat.name ? (
                <Text style={s.itemBar}>{itemCat.name}</Text>
              ) : null;
              const itemTotal = itemCat.name ? (
                <Row
                  cells={totalCells(`${itemCat.name} Total`, itemItems, data)}
                  cols={cols}
                  style={s.itemTotal}
                />
              ) : null;
              return (
                <React.Fragment key={itemIndex}>
                  {itemCat.brands.map((brand, brandIndex) =>
                    brandSection(
                      brand,
                      brandIndex,
                      brandIndex === 0 ? itemBar : null,
                      brandIndex === itemCat.brands.length - 1 ? itemTotal : null
                    )
                  )}
                </React.Fragment>
              );
            })}
            {/* Category total kept with the grand total on the last
                category so neither orphans alone at a page top */}
            <View wrap={false}>
              <Row
                cells={totalCells(`Category Total — ${category.name}`, catItems, data)}
                cols={cols}
                style={s.categoryTotal}
              />
              {isLast ? (
                <View style={s.grandTotal}>
                  <Text>Grand Total</Text>
                  <Text>
                    Qty: {num(grandQty)}
                    {data.includePrices ? `    Stock Value: ${formatTaka(grandValue)}` : ''}
                  </Text>
                </View>
              ) : null}
            </View>
            {isLast && data.notes?.length ? (
              <View style={s.notes}>
                {data.notes.map((n, i) => (
                  <Text key={i}>• {n}</Text>
                ))}
              </View>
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
