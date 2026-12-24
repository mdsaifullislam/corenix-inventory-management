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
 * All Branches mode gets a separate column for each branch (Saiful):
 * Sl. | Item Name | <branch...> | Unit | Total Qty | Rate | Stock
 * Value, the RMA hub excluded. Each branch cell shows that branch's
 * qty, with its serial numbers in small text under the qty when the
 * serials toggle is on (no separate Serial Numbers column then).
 * Subtotal/total rows carry per-branch sums aligned under the branch
 * columns. Single-branch mode is unchanged: one Qty column plus the
 * optional Serial Numbers column. Branch names are long
 * ("Shop 1 (Uttara Flagship)"), so the fixed header height is computed
 * from the wrapped column headings instead of a constant.
 *
 * Pagination mechanics (react-pdf):
 * - Each ITEM category is its own <Page> (Saiful: Bluetooth Headphone
 *   always starts from a new page with a new header, never mid-page),
 *   so Keyboard, Mouse, Bluetooth Headphone etc. each begin on a fresh
 *   page and flow onto continuation pages when long. A root category
 *   therefore also always starts fresh (its first item category does),
 *   and a brand-only report (no item level) is one page section per
 *   category, as before.
 * - The header block is `fixed` with a render prop keyed on
 *   subPageNumber: an item category's FIRST page gets the full report
 *   header (company/title/meta) + category bar + item-category bar +
 *   column headings; continuation pages get ONLY the
 *   "Category: X (continued)" + "Item (continued)" bars + column
 *   headings (Saiful: continued page won't need report header).
 * - Page paddingTop only reserves the compact bars+headings height, so
 *   continuation pages reclaim the full-header space for more rows. On
 *   the first page an in-flow spacer of FULL_EXTRA height pushes rows
 *   below the full header. Being fixed, the category/item bars can
 *   never be orphaned at a page bottom.
 * - Brand sections flow within an item category's pages: brand
 *   sub-header never orphans at a page bottom; brand subtotal and
 *   item-category total are wrapped with the last item row they close
 *   so they never sit alone at a page top; item/total rows never split
 *   (wrap={false}). The item total ends its item category's pages, the
 *   category total follows the last item category of its root, and the
 *   grand total is last overall.
 */

export interface StockPdfBranchCell {
  /** Available qty at this branch. */
  qty: number;
  /** This branch's serials, small text under the qty (toggle on). */
  serials?: string;
}

export interface StockPdfItem {
  sl: number;
  /** Item code, shown small/muted under the item name (no own column). */
  code: string;
  name: string;
  /** Single-branch mode serials column text. */
  serials?: string;
  /**
   * All Branches mode: one cell per entry in data.branchColumns,
   * same order. Qty sums across cells = qty (Total Qty column).
   */
  branchCells?: StockPdfBranchCell[];
  unit: string;
  /** Available quantity (total across branch columns). */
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
  /**
   * All Branches mode: one column per branch (RMA hub excluded).
   * Empty/absent = single-branch layout.
   */
  branchColumns?: { id: number; name: string }[];
  notes?: string[];
}

const INK = '#111827';
const MUTED = '#4b5563';
const BORDER = '#9ca3af';
const HEAD_FILL = '#e5e7eb';
const CAT_FILL = '#374151';
const ITEM_FILL = '#d1d5db';
const MARGIN = 28.35; // 10mm
const PAGE_W = 595.28; // A4 portrait width, pt
const USABLE_W = PAGE_W - MARGIN * 2;
// Full-header part above the category bar (company/title/meta). The
// bar + column headings height varies: branch column headings wrap to
// 2-3 lines, so compact/full heights are computed per report.
const FULL_EXTRA = 94;
const BAR_H = 18; // category bar incl. padding
const ITEM_BAR_H = 20; // item-category bar incl. padding + border

const s = StyleSheet.create({
  page: {
    // paddingTop is set inline: only the compact bar+headings are
    // reserved on every page; the first page adds an in-flow
    // FULL_EXTRA spacer (see below).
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
    // height set inline (full header incl. wrapped column headings)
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
  const branchCols = data.branchColumns || [];
  let cols: Col[];
  if (branchCols.length) {
    // All Branches: Sl. | Item Name | one column per branch | Unit |
    // Total Qty | Rate | Stock Value. Serials live inside the branch
    // cells, so branch columns widen when the toggle is on and the
    // item name narrows; without serials a branch column only holds
    // a qty number and stays slim. Weights normalize to 100% below,
    // so any branch count still fits A4 portrait.
    const branchWeight = data.includeSerials ? 13 : 8;
    cols = [
      { label: 'Sl.', width: '4%', align: 'center' },
      {
        label: 'Item Name',
        width: data.includeSerials ? '24%' : '34%',
      },
      ...branchCols.map((b) => ({
        label: b.name,
        width: `${branchWeight}%`,
        align: 'right' as const,
      })),
      { label: 'Unit', width: '6%', align: 'center' },
      { label: 'Total Qty', width: '8%', align: 'right' },
    ];
  } else {
    cols = [
      { label: 'Sl.', width: '4%', align: 'center' },
      { label: 'Item Name', width: data.includeSerials ? '26%' : '42%' },
    ];
    if (data.includeSerials) cols.push({ label: 'Serial Numbers', width: '28%' });
    cols.push(
      { label: 'Unit', width: '6%', align: 'center' },
      { label: 'Qty', width: '8%', align: 'right' }
    );
  }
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

/**
 * Height of the category bar + column headings. Branch names wrap to
 * 2-3 lines in their narrow columns; estimate the wrapped line count
 * per heading (Helvetica bold 7.6pt, ~4.3pt/char) so the fixed header
 * reserves exactly enough space and never overlaps the first rows.
 */
function compactHeaderHeight(cols: Col[]): number {
  let maxLines = 1;
  for (const c of cols) {
    const colPt = (parseFloat(c.width) / 100) * USABLE_W;
    const charsPerLine = Math.max(4, Math.floor((colPt - 8) / 4.3));
    // Greedy word wrap estimate.
    let lines = 1;
    let lineLen = 0;
    for (const word of c.label.split(/\s+/)) {
      const add = lineLen ? word.length + 1 : word.length;
      if (lineLen && lineLen + add > charsPerLine) {
        lines += 1;
        lineLen = word.length;
      } else {
        lineLen += add;
      }
      while (lineLen > charsPerLine) {
        lines += 1;
        lineLen -= charsPerLine;
      }
    }
    maxLines = Math.max(maxLines, lines);
  }
  // th: paddingVertical 4+4, line height ~9.5pt at 7.6pt font.
  return BAR_H + 8 + maxLines * 9.5;
}

/**
 * A cell is plain text, or a main line with a small muted line under
 * it (item code under the name; serials under a branch qty).
 * `align` overrides the column alignment for the main line only —
 * branch qty right-aligns like every qty, its serials stay left.
 */
type Cell =
  | string
  | { main: string; sub?: string; align?: 'right' | 'center' | 'left'; bold?: boolean };

function itemCells(item: StockPdfItem, data: StockReportPdfData): Cell[] {
  const branchCols = data.branchColumns || [];
  const cells: Cell[] = [
    String(item.sl),
    { main: item.name, sub: item.code || undefined },
  ];
  if (branchCols.length) {
    branchCols.forEach((_, i) => {
      const cell = item.branchCells?.[i];
      cells.push({
        main: num(cell?.qty ?? 0),
        sub: data.includeSerials ? cell?.serials || undefined : undefined,
        align: 'right',
        bold: true,
      });
    });
  } else if (data.includeSerials) {
    cells.push(item.serials || '—');
  }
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
  const branchCols = data.branchColumns || [];
  const cells: Cell[] = ['', label];
  if (branchCols.length) {
    // Per-branch sums aligned under their branch columns.
    branchCols.forEach((_, i) => {
      cells.push(num(sum((item) => item.branchCells?.[i]?.qty ?? 0)));
    });
  } else if (data.includeSerials) {
    cells.push('');
  }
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
        const mainAlign = typeof cell === 'string' ? c.align : cell.align ?? c.align;
        const mainBold = typeof cell !== 'string' && !!cell.bold;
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
                mainAlign === 'right' ? s.right : mainAlign === 'center' ? s.center : {},
                mainBold ? { fontWeight: 'bold' as const } : {},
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
  itemName,
  cols,
  compactH,
}: {
  data: StockReportPdfData;
  config: PdfConfig;
  categoryName: string;
  /** '' = brand-only report, no item bar. */
  itemName: string;
  cols: Col[];
  compactH: number;
}) {
  const barAndHeadings = (continued: boolean) => (
    <>
      <Text style={s.categoryBar}>
        {continued ? `Category: ${categoryName} (continued)` : `Category: ${categoryName}`}
      </Text>
      {itemName ? (
        <Text style={s.itemBar}>{continued ? `${itemName} (continued)` : itemName}</Text>
      ) : null}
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
      style={[s.fixedHeader, { height: FULL_EXTRA + compactH }]}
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
  const compactH = compactHeaderHeight(cols);
  const branchMode = (data.branchColumns || []).length > 0;
  const categoryItems = (category: StockPdfCategory) =>
    category.items.flatMap((item) => item.brands.flatMap((b) => b.items));
  const allItems = data.categories.flatMap(categoryItems);
  const grandQty = allItems.reduce((a, i) => a + i.qty, 0);
  const grandValue = allItems.reduce((a, i) => a + i.value, 0);

  // One brand section, flowing within its item category's pages (the
  // item heading itself lives in the fixed page header). `trailing`
  // (item-category total, last brand of an item category) is kept with
  // the brand subtotal + last item, so no total orphans across pages.
  const brandSection = (
    brand: StockPdfBrand,
    key: number,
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

  // One <Page> section per item category: every item category starts
  // on a fresh page with the full header, never mid-page. A category
  // with no item sections still gets one (empty) page section so its
  // category total prints, as before.
  const sections = data.categories.flatMap((category, catIndex) => {
    const itemCats: StockPdfItemCategory[] = category.items.length
      ? category.items
      : [{ name: '', brands: [] }];
    return itemCats.map((itemCat, itemIndex) => ({
      category,
      catIndex,
      itemCat,
      itemIndex,
      isLastItemOfCategory: itemIndex === itemCats.length - 1,
      isLastSection:
        catIndex === data.categories.length - 1 &&
        itemIndex === itemCats.length - 1,
    }));
  });

  return (
    <Document title="Stock Report (Category, Item & Brand Wise)" author={config.shopName}>
      {sections.map(
        ({ category, catIndex, itemCat, itemIndex, isLastItemOfCategory, isLastSection }) => {
          const catItems = categoryItems(category);
          const itemItems = itemCat.brands.flatMap((b) => b.items);
          const itemTotal = itemCat.name ? (
            <Row
              cells={totalCells(`${itemCat.name} Total`, itemItems, data)}
              cols={cols}
              style={s.itemTotal}
            />
          ) : null;
          const pageCompactH = compactH + (itemCat.name ? ITEM_BAR_H : 0);
          return (
            <Page
              key={`${catIndex}-${itemIndex}`}
              size="A4"
              orientation="portrait"
              style={[s.page, { paddingTop: MARGIN + pageCompactH + 4 }]}
            >
              <FixedHeader
                data={data}
                config={config}
                categoryName={category.name}
                itemName={itemCat.name}
                cols={cols}
                compactH={pageCompactH}
              />
              {/* First page only (flow starts there): reserve the extra
                  height the full report header needs beyond the compact
                  bars+headings already reserved by page paddingTop. */}
              <View style={{ height: FULL_EXTRA }} wrap={false} />
              {itemCat.brands.map((brand, brandIndex) =>
                brandSection(
                  brand,
                  brandIndex,
                  brandIndex === itemCat.brands.length - 1 ? itemTotal : null
                )
              )}
              {/* Item total with no brands to carry it (empty section) */}
              {itemCat.brands.length === 0 ? itemTotal : null}
              {/* Category total after its last item category, kept with
                  the grand total on the last section so neither
                  orphans alone at a page top */}
              {isLastItemOfCategory ? (
                <View wrap={false}>
                  <Row
                    cells={totalCells(`Category Total — ${category.name}`, catItems, data)}
                    cols={cols}
                    style={s.categoryTotal}
                  />
                  {isLastSection && branchMode ? (
                    // Aligned under the branch columns, like every subtotal.
                    <Row
                      cells={totalCells('Grand Total', allItems, data)}
                      cols={cols}
                      style={[s.categoryTotal, { borderTopWidth: 1.6, borderTopColor: INK }]}
                    />
                  ) : isLastSection ? (
                    <View style={s.grandTotal}>
                      <Text>Grand Total</Text>
                      <Text>
                        Qty: {num(grandQty)}
                        {data.includePrices ? `    Stock Value: ${formatTaka(grandValue)}` : ''}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
              {isLastSection && data.notes?.length ? (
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
        }
      )}
    </Document>
  );
}
