import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { formatNumber, getActiveFormat, formatConfigFromSettings, setActiveFormat } from '@/lib/format';
import { getSiteSettings } from '@/lib/site-settings';
import { renderStockReportPdf, pdfBufferResponse } from '@/lib/pdf/server';
import type { StockPdfCategory, StockReportPdfData } from '@/components/pdf/StockReportDocument';
import {
  fetchStockReport,
  fetchStockReportLabels,
  formatSerialsByBranch,
  groupStockReportRows,
  parseStockReportParams,
  STOCK_FILTER_LABELS,
  STOCK_REPORT_MAX_ROWS,
  STOCK_REPORT_MAX_SERIALS_PER_PRODUCT,
} from '@/lib/stock-report';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * A full-catalogue stock report is a ~266-page PDF and takes seconds to
 * render, so identical prints within 60s reuse the generated buffer
 * (repeat click / reprint is instant). Stock changes inside that minute
 * appear on the next print after the TTL. Concurrent identical requests
 * share one render instead of queueing duplicates.
 */
const PDF_CACHE_TTL_MS = 60_000;
const PDF_CACHE_MAX_ENTRIES = 4;
type CachedPdf = { buffer: Buffer; filename: string; createdAt: number };
const pdfCache = new Map<string, CachedPdf>();
const pdfInFlight = new Map<string, Promise<CachedPdf>>();

/**
 * Stock Report PDF. The client sends only filter params — every number
 * is recomputed from the database here (staff session required).
 * body: { categoryId?, branchId?, filter?, includeSerials?, includePrices? }
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json(
      { error: 'Please log in as staff to print the stock report.' },
      { status: 401 }
    );
  }
  setActiveFormat(formatConfigFromSettings(await getSiteSettings()));
  const body = await req.json().catch(() => ({}));
  const parsed = parseStockReportParams(body ?? {});
  const cacheKey = JSON.stringify({
    // Footer prints 'By : <user>', so the cache is per staff user.
    userId: user.id,
    categoryId: parsed.categoryId,
    branchId: parsed.branchId,
    filter: parsed.filter,
    includeSerials: body?.includeSerials === true,
    includePrices: body?.includePrices !== false,
    format: getActiveFormat(),
  });

  const cached = pdfCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < PDF_CACHE_TTL_MS) {
    return pdfBufferResponse(cached.buffer, cached.filename, { 'X-Pdf-Cache': 'hit' });
  }
  pdfCache.delete(cacheKey);

  let pending = pdfInFlight.get(cacheKey);
  if (!pending) {
    pending = generateStockReportPdf(body, user.name || '').finally(() => pdfInFlight.delete(cacheKey));
    pdfInFlight.set(cacheKey, pending);
  }
  try {
    const result = await pending;
    pdfCache.set(cacheKey, result);
    while (pdfCache.size > PDF_CACHE_MAX_ENTRIES) {
      const oldest = pdfCache.keys().next().value;
      if (oldest === undefined) break;
      pdfCache.delete(oldest);
    }
    return pdfBufferResponse(result.buffer, result.filename, { 'X-Pdf-Cache': 'miss' });
  } catch (error: any) {
    if (error?.status === 400) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Stock report PDF error:', error);
    return NextResponse.json(
      { error: error?.message || 'Could not generate the stock report PDF.' },
      { status: 500 }
    );
  }
}

async function generateStockReportPdf(body: any, printedBy: string): Promise<CachedPdf> {
  const startedAt = Date.now();
  const result = await buildStockReportPdf(body, printedBy);
  console.log(
    `[stock-report] generated ${result.filename} (${(result.buffer.length / 1024).toFixed(0)} KB) in ${Date.now() - startedAt}ms`
  );
  return { ...result, createdAt: Date.now() };
}

async function buildStockReportPdf(body: any, printedBy: string): Promise<{ buffer: Buffer; filename: string }> {
    const params = parseStockReportParams(body ?? {});
    // Standard layout columns are fixed; serials are an optional extra
    // column (default OFF now, toggle in the UI).
    const includeSerials = body?.includeSerials === true;
    const includePrices = body?.includePrices !== false;

    const [labels, report] = await Promise.all([
      fetchStockReportLabels(params.categoryId, params.branchId),
      fetchStockReport(params, { includeSerials }),
    ]);

    if (!report.rows.length) {
      const err: any = new Error(
        'Nothing to print — no products match the selected filters.'
      );
      err.status = 400;
      throw err;
    }

    const { categoryName, branchLabel } = labels;
    const now = new Date();
    // Photo datetime: '05-Oct-2026 12:13:40 PM' in the configured locale/time zone.
    const dhaka = new Intl.DateTimeFormat(getActiveFormat().dateLocale, {
      timeZone: getActiveFormat().timeZone,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).formatToParts(now);
    const part = (t: string) => dhaka.find((x) => x.type === t)?.value || '';
    const printedAt = `${part('day')}-${part('month')}-${part('year')} ${part('hour')}:${part('minute')}:${part('second')} ${part('dayPeriod').toUpperCase()}`;

    // Photo style: serials under the product name, spaced across the
    // Product cell. All Branches labels each serial's branch compactly
    // (Warehouse / Shop 1 / Shop 2); a single branch needs no label.
    const allBranches = !params.branchId;
    const serialCell = (row: (typeof report.rows)[number]) =>
      row.serials.length
        ? formatSerialsByBranch(row.serialsByBranch, {
            maxSerials: STOCK_REPORT_MAX_SERIALS_PER_PRODUCT,
            labelBranches: allBranches,
            spaced: true,
            shortLabels: true,
          })
        : undefined;

    // Root -> item category -> brand grouping, shared with the
    // preview (e.g. Accessories -> Keyboard -> Logitech). Selecting
    // an item category gives brand-only sections (item name '').
    let sl = 0;
    const categories: StockPdfCategory[] = groupStockReportRows(report.rows).map(
      (group) => ({
        name: group.name,
        items: group.items.map((itemCat) => ({
          name: itemCat.name,
          brands: itemCat.brands.map((brand) => ({
            name: brand.name,
            items: brand.rows.map((row) => {
              sl += 1;
              return {
                sl,
                code: row.sku,
                // Leaf category as context only when there is an item
                // level above it (Gaming Keyboard under Keyboard);
                // brand-only reports stay clean.
                name:
                  row.itemCategoryName &&
                  row.categoryName &&
                  row.categoryName !== row.itemCategoryName &&
                  row.categoryName !== row.groupCategoryName
                    ? `${row.name} (${row.categoryName})`
                    : row.name,
                serials: includeSerials ? serialCell(row) : undefined,
                unit: row.unit,
                warehouseQty: allBranches ? row.warehouseQty : undefined,
                warranty: row.warranty,
                qty: row.qty,
                rate: row.unitPrice,
                value: row.value,
              };
            }),
          })),
        })),
      })
    );

    const notes = [
      allBranches
        ? 'Quantity is available stock (on-hand minus reserved) across all branches (RMA hub excluded), published products only. Ware House is the quantity at the warehouse branch.'
        : 'Quantity is available stock (on-hand minus reserved) in the selected branch, published products only.',
    ];
    if (params.filter !== 'all') {
      notes.push(`Stock filter: ${STOCK_FILTER_LABELS[params.filter]}.`);
    }
    if (includeSerials) {
      notes.push(
        allBranches
          ? `Serial numbers are available units only, labelled with the branch each unit sits in; max ${STOCK_REPORT_MAX_SERIALS_PER_PRODUCT} printed per product.`
          : `Serial numbers are available units in the selected branch only; max ${STOCK_REPORT_MAX_SERIALS_PER_PRODUCT} printed per product.`
      );
    }
    if (report.truncated) {
      notes.push(
        `Report capped at ${formatNumber(STOCK_REPORT_MAX_ROWS)} products — narrow the category/branch filter to see the rest. Totals cover printed rows only.`
      );
    }

    const data: StockReportPdfData = {
      categories,
      asOnLabel: printedAt,
      branchLabel,
      filterLabel: STOCK_FILTER_LABELS[params.filter],
      printedAt,
      printedBy,
      includeSerials,
      includePrices,
      notes,
    };

    return renderStockReportPdf(
      data,
      `Stock-Report-${categoryName || 'All-Categories'}-${now.toISOString().slice(0, 10)}.pdf`
    );
}
