import React from 'react';
import { Document, Page, View, Text, StyleSheet } from '@react-pdf/renderer';
import { formatTaka } from '../../lib/quote-config';
import { registerQuoteFonts } from '../quote/QuoteDocument';
import type { PdfConfig } from './PdfShell';

/**
 * Stock Report PDF in Saiful's photo style (Potaka.Com Current Stock
 * print): boxed header — shop name/address/Phone left, "Current
 * Stock / Group And Brand Wise Detail / Unit Level: Primary / As On
 * <datetime>" right — then gray Stock Qty bars for branch, root
 * category, item category and brand ("Ram - Stock Qty. # 527.00
 * PCS"), and per brand a table:
 *
 *   Product | Quantity | Unit Type | Ware House | Warranty Day(s)
 *
 * Each product row carries its name with "Serial No(s) :" and the
 * serials spaced across the wide Product cell underneath (branch
 * labelled compactly in All Branches mode). Quantity prints with two
 * decimals (2.00), Unit Type PCS, Ware House is the warehouse-branch
 * qty in All Branches mode (blank when zero / single branch),
 * Warranty is 'Product Life Time' or a day count. The prices toggle
 * appends Rate | Stock Value after Warranty Day(s) (with total rows);
 * without prices there are no subtotal rows — the bars carry the
 * quantities, exactly like the photo. B/W, thin borders, gray bars.
 *
 * Pagination: every ITEM category starts on a fresh page with a new
 * full header (Saiful's earlier rule, kept); brand sections flow
 * within it, each brand bar + column header row kept with its first
 * product. Continuation pages repeat the branch/category/item bars
 * marked (continued) plus the column headings, no header box.
 * Footer: Print Date, By: <user>, Page: X of Y.
 */

export interface StockPdfItem {
  sl: number;
  /** Item code, small/muted under the name when serials are off. */
  code: string;
  name: string;
  /**
   * Serial lines printed under "Serial No(s) :" in the Product cell
   * (already branch-labelled in All Branches mode). Absent/empty when
   * the serials toggle is off or the product has no serials.
   */
  serials?: string;
  unit: string;
  /** Available quantity (total). Prints as 2.00. */
  qty: number;
  /** Warehouse-branch qty (All Branches); blank cell when 0/absent. */
  warehouseQty?: number;
  /** 'Product Life Time', day count, '0' or ''. */
  warranty?: string;
  rate: number;
  value: number;
}

export interface StockPdfBrand {
  name: string;
  items: StockPdfItem[];
}

export interface StockPdfItemCategory {
  /** '' = no item level (brand-only report); bar skipped. */
  name: string;
  brands: StockPdfBrand[];
}

export interface StockPdfCategory {
  name: string;
  items: StockPdfItemCategory[];
}

export interface StockReportPdfData {
  categories: StockPdfCategory[];
  /** As On datetime label, e.g. '24-Dec-2026 01:29:47 PM' (Dhaka). */
  asOnLabel: string;
  /** Branch bar label: selected branch name or 'All Branches'. */
  branchLabel: string;
  filterLabel: string;
  printedAt: string;
  /** Logged-in staff name for the footer 'By:' ('' hides it). */
  printedBy?: string;
  includeSerials: boolean;
  includePrices: boolean;
  notes?: string[];
}

const INK = '#111111';
const MUTED = '#444444';
const BORDER = '#666666';
const BAR_FILL = '#d9d9d9';
const HEAD_FILL = '#e7e7e7';
const MARGIN = 36;
const PAGE_W = 595.28; // A4 portrait, pt
const USABLE_W = PAGE_W - MARGIN * 2;
// Header box (~76) + gap, above the bars. Bars: branch + category +
// item (when present), each ~17pt with borders.
const HEADER_BOX_H = 78;
const BAR_H = 17;
const COL_HEAD_H = 32; // two-line labels (Unit Type / Ware House)

const s = StyleSheet.create({
  page: {
    paddingBottom: 40,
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
  },
  headerBox: {
    flexDirection: 'row',
    borderWidth: 0.8,
    borderColor: BORDER,
    marginBottom: 10,
  },
  headerLeft: { width: '57%', paddingVertical: 8, paddingHorizontal: 10 },
  shopName: { fontSize: 19, marginBottom: 4 },
  shopMeta: { fontSize: 8.5, lineHeight: 1.5 },
  headerRight: {
    width: '43%',
    borderLeftWidth: 0.8,
    borderLeftColor: BORDER,
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  currentStock: {
    fontSize: 15,
    fontWeight: 'bold',
    backgroundColor: BAR_FILL,
    alignSelf: 'stretch',
    textAlign: 'center',
    paddingVertical: 3,
    marginBottom: 4,
  },
  headerRightLine: { fontSize: 9.5, lineHeight: 1.45, textAlign: 'center' },
  bar: {
    backgroundColor: BAR_FILL,
    borderWidth: 0.6,
    borderColor: BORDER,
    borderBottomWidth: 0,
    fontWeight: 'bold',
    fontSize: 9.5,
    textAlign: 'center',
    paddingVertical: 3.5,
    paddingHorizontal: 6,
  },
  barLast: { borderBottomWidth: 0.6 },
  brandBar: {
    backgroundColor: BAR_FILL,
    borderWidth: 0.6,
    borderColor: BORDER,

    fontWeight: 'bold',
    fontSize: 9.5,
    paddingVertical: 3.5,
    paddingHorizontal: 6,
  },
  tr: {
    flexDirection: 'row',
    borderLeftWidth: 0.6,
    borderRightWidth: 0.6,
    borderBottomWidth: 0.6,
    borderColor: BORDER,
  },
  th: {
    backgroundColor: HEAD_FILL,
    fontWeight: 'bold',
    fontSize: 8.8,
    paddingVertical: 4,
    paddingHorizontal: 5,
    borderRightWidth: 0.6,
    borderRightColor: BORDER,
  },
  td: {
    fontSize: 8.8,
    lineHeight: 1.3,
    paddingVertical: 3.5,
    paddingHorizontal: 5,
    borderRightWidth: 0.6,
    borderRightColor: BORDER,
  },
  tdUnicode: { fontFamily: ['Inter', 'NotoSansBengali'] },
  serialLabel: { fontWeight: 'bold', marginTop: 2 },
  serialWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  serialToken: { marginRight: 20, fontSize: 8.5, lineHeight: 1.1 },
  codeLine: { fontSize: 7.6, color: MUTED, marginTop: 1 },
  right: { textAlign: 'right' },
  center: { textAlign: 'center' },
  totalRow: { backgroundColor: '#f2f2f2', fontWeight: 'bold' },
  grandTotal: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderWidth: 0.8,
    borderColor: BORDER,
    backgroundColor: BAR_FILL,
    fontWeight: 'bold',
    fontSize: 10,
    paddingVertical: 5,
    paddingHorizontal: 8,
    marginTop: 8,
    fontFamily: ['Inter', 'NotoSansBengali'],
  },
  notes: { marginTop: 10, fontSize: 7.8, color: MUTED, lineHeight: 1.45 },
  footer: {
    position: 'absolute',
    bottom: 18,
    left: MARGIN,
    right: MARGIN,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 8,
    color: MUTED,
  },
});

const UNICODE_CELL = /[\u09F3\u0980-\u09FF]/;
/** Photo quantity format: 527.00 PCS style, two decimals. */
export const formatQty = (n: number) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const stockQtyBar = (name: string, qty: number) =>
  `${name} - Stock Qty. # ${formatQty(qty)} PCS`;

interface Col {
  label: string;
  width: string;
  align?: 'right' | 'center';
}

function columnsFor(data: StockReportPdfData): Col[] {
  // Exactly the photo columns; prices toggle appends Rate/Stock Value.
  const cols: Col[] = data.includePrices
    ? [
        { label: 'Product', width: '40%' },
        { label: 'Quantity', width: '10%', align: 'right' },
        { label: 'Unit Type', width: '8%', align: 'center' },
        { label: 'Ware House', width: '9%', align: 'right' },
        { label: 'Warranty Day(s)', width: '11%', align: 'center' },
        { label: 'Rate', width: '10%', align: 'right' },
        { label: 'Stock Value', width: '12%', align: 'right' },
      ]
    : [
        { label: 'Product', width: '57%' },
        { label: 'Quantity', width: '11%', align: 'right' },
        { label: 'Unit Type', width: '9%', align: 'center' },
        { label: 'Ware House', width: '10%', align: 'right' },
        { label: 'Warranty Day(s)', width: '13%', align: 'center' },
      ];
  return cols;
}

function ColumnHeader({ cols }: { cols: Col[] }) {
  return (
    <View style={s.tr} wrap={false}>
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
  );
}

function ItemRow({ item, data, cols }: { item: StockPdfItem; data: StockReportPdfData; cols: Col[] }) {
  const cells: React.ReactNode[] = [
    <View key="product">
      <Text style={UNICODE_CELL.test(item.name) ? s.tdUnicode : {}}>{item.name}</Text>
      {data.includeSerials && item.serials ? (
        <>
          <Text style={s.serialLabel}>Serial No(s) :</Text>
          {item.serials.split('\n').map((line, li) => (
            <View key={li} style={s.serialWrap}>
              {line.replace(/^(Shop) (\d+:)/, '$1\u00A0$2').split(/\s+/).filter(Boolean).map((token, ti) => (
                <Text
                  key={ti}
                  style={[s.serialToken, UNICODE_CELL.test(token) ? s.tdUnicode : {}]}
                >
                  {token}
                </Text>
              ))}
            </View>
          ))}
        </>
      ) : item.code ? (
        <Text style={s.codeLine}>{item.code}</Text>
      ) : null}
    </View>,
    formatQty(item.qty),
    (item.unit || 'PCS').toUpperCase(),
    item.warehouseQty ? formatQty(item.warehouseQty) : '',
    item.warranty || '',
  ];
  if (data.includePrices) {
    cells.push(item.rate > 0 ? formatTaka(item.rate) : '—', formatTaka(item.value));
  }
  return (
    <View style={s.tr} wrap={false}>
      {cols.map((c, i) => (
        <View
          key={i}
          style={[
            s.td,
            { width: c.width },
            i === cols.length - 1 ? { borderRightWidth: 0 } : {},
          ]}
        >
          {typeof cells[i] === 'string' ? (
            <Text
              style={[
                c.align === 'right' ? s.right : c.align === 'center' ? s.center : {},
                UNICODE_CELL.test(cells[i] as string) ? s.tdUnicode : {},
              ]}
            >
              {cells[i] as string}
            </Text>
          ) : (
            cells[i]
          )}
        </View>
      ))}
    </View>
  );
}

/** Total row, prices mode only (photo has none; bars carry qty). */
function TotalRow({
  label,
  items,
  data,
  cols,
}: {
  label: string;
  items: StockPdfItem[];
  data: StockReportPdfData;
  cols: Col[];
}) {
  const qty = items.reduce((a, i) => a + i.qty, 0);
  const wh = items.reduce((a, i) => a + (i.warehouseQty || 0), 0);
  const value = items.reduce((a, i) => a + i.value, 0);
  const cells = [label, formatQty(qty), 'PCS', wh ? formatQty(wh) : '', '', '', formatTaka(value)];
  return (
    <View style={[s.tr, s.totalRow]} wrap={false}>
      {cols.map((c, i) => (
        <Text
          key={i}
          style={[
            s.td,
            c.align === 'right' ? s.right : c.align === 'center' ? s.center : {},
            { width: c.width },
            i === cols.length - 1 ? { borderRightWidth: 0 } : {},
            UNICODE_CELL.test(cells[i] || '') ? s.tdUnicode : {},
          ]}
        >
          {cells[i] || ''}
        </Text>
      ))}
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
  const categoryItems = (category: StockPdfCategory) =>
    category.items.flatMap((item) => item.brands.flatMap((b) => b.items));
  const allItems = data.categories.flatMap(categoryItems);
  const grandQty = allItems.reduce((a, i) => a + i.qty, 0);
  const grandValue = allItems.reduce((a, i) => a + i.value, 0);
  const qtyOf = (items: StockPdfItem[]) => items.reduce((a, i) => a + i.qty, 0);

  const sections = data.categories.flatMap((category, catIndex) => {
    const itemCats: StockPdfItemCategory[] = category.items.length
      ? category.items
      : [{ name: '', brands: [] }];
    return itemCats.map((itemCat, itemIndex) => ({
      category,
      catIndex,
      itemCat,
      itemIndex,
      isLastSection:
        catIndex === data.categories.length - 1 &&
        itemIndex === itemCats.length - 1,
    }));
  });

  return (
    <Document title="Current Stock - Group And Brand Wise Detail" author={config.shopName}>
      {sections.map(({ category, catIndex, itemCat, itemIndex, isLastSection }) => {
        const catQty = qtyOf(categoryItems(category));
        const itemQty = qtyOf(itemCat.brands.flatMap((b) => b.items));
        const bars = (continued: boolean) => (
          <>
            <Text style={s.bar}>
              {stockQtyBar(
                continued ? `${data.branchLabel} (continued)` : data.branchLabel,
                grandQty
              )}
            </Text>
            <Text style={itemCat.name ? s.bar : [s.bar, s.barLast]}>
              {stockQtyBar(
                continued ? `${category.name} (continued)` : category.name,
                catQty
              )}
            </Text>
            {itemCat.name ? (
              <Text style={[s.bar, s.barLast]}>
                {stockQtyBar(
                  continued ? `${itemCat.name} (continued)` : itemCat.name,
                  itemQty
                )}
              </Text>
            ) : null}
          </>
        );
        const barCount = itemCat.name ? 3 : 2;
        const compactH = barCount * BAR_H + COL_HEAD_H;
        return (
          <Page
            key={`${catIndex}-${itemIndex}`}
            size="A4"
            orientation="portrait"
            style={[s.page, { paddingTop: MARGIN + compactH + 2 }]}
          >
            <View
              style={[s.fixedHeader, { height: HEADER_BOX_H + 10 + compactH }]}
              fixed
              render={({ subPageNumber }: any) =>
                subPageNumber > 1 ? (
                  <>
                    {bars(true)}
                    <ColumnHeader cols={cols} />
                  </>
                ) : (
                  <>
                    <View style={s.headerBox}>
                      <View style={s.headerLeft}>
                        <Text style={s.shopName}>{config.shopName}</Text>
                        {config.address ? (
                          <Text style={s.shopMeta}>{config.address}</Text>
                        ) : null}
                        {config.phones.length ? (
                          <Text style={s.shopMeta}>
                            Phone : {config.phones.join(', ')}
                          </Text>
                        ) : null}
                      </View>
                      <View style={s.headerRight}>
                        <Text style={s.currentStock}>Current Stock</Text>
                        <Text style={s.headerRightLine}>
                          Group And Brand Wise Detail
                        </Text>
                        <Text style={s.headerRightLine}>Unit Level : Primary</Text>
                        <Text style={s.headerRightLine}>As On {data.asOnLabel}</Text>
                      </View>
                    </View>
                    {bars(false)}
                  </>
                )
              }
            />
            {/* Reserve the header-box height on the first page only;
                continuation pages reclaim it for rows. */}
            <View style={{ height: HEADER_BOX_H + 10 - COL_HEAD_H }} wrap={false} />
            {itemCat.brands.map((brand, brandIndex) => {
              const brandQty = qtyOf(brand.items);
              const totalRow = data.includePrices ? (
                <TotalRow
                  label={`Total — ${brand.name}`}
                  items={brand.items}
                  data={data}
                  cols={cols}
                />
              ) : null;
              const lastItem = brand.items[brand.items.length - 1];
              return (
                <React.Fragment key={brandIndex}>
                  <View wrap={false}>
                    <Text style={s.brandBar}>{stockQtyBar(brand.name, brandQty)}</Text>
                    <ColumnHeader cols={cols} />
                    {brand.items[0] ? (
                      <ItemRow item={brand.items[0]} data={data} cols={cols} />
                    ) : null}
                    {brand.items.length <= 1 ? totalRow : null}
                  </View>
                  {brand.items.slice(1, -1).map((item) => (
                    <ItemRow key={item.sl} item={item} data={data} cols={cols} />
                  ))}
                  {brand.items.length > 1 && lastItem ? (
                    <View wrap={false}>
                      <ItemRow item={lastItem} data={data} cols={cols} />
                      {totalRow}
                    </View>
                  ) : null}
                </React.Fragment>
              );
            })}
            {isLastSection && data.includePrices ? (
              <View style={s.grandTotal} wrap={false}>
                <Text>Grand Total</Text>
                <Text>
                  Qty: {formatQty(grandQty)} PCS    Stock Value: {formatTaka(grandValue)}
                </Text>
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
              <Text>
                Print Date : {data.printedAt}
                {data.printedBy ? `, By : ${data.printedBy}` : ''}
              </Text>
              <Text>{config.shopName}</Text>
              <Text
                render={({ pageNumber, totalPages }: any) =>
                  `Page : ${pageNumber} of ${totalPages}`
                }
              />
            </View>
          </Page>
        );
      })}
    </Document>
  );
}
