import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { renderStockReportPdf, pdfBufferResponse } from '@/lib/pdf/server';
import type { StockPdfCategory, StockReportPdfData } from '@/components/pdf/StockReportDocument';
import {
  fetchStockReport,
  fetchStockReportLabels,
  parseStockReportParams,
  STOCK_FILTER_LABELS,
  STOCK_REPORT_MAX_ROWS,
  STOCK_REPORT_MAX_SERIALS_PER_PRODUCT,
  type StockReportRow,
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
 * body: { categoryId?, branchId?, filter?, fromDate?, toDate?, includeSerials?, includePrices? }
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json(
      { error: 'Please log in as staff to print the stock report.' },
      { status: 401 }
    );
  }
  const body = await req.json().catch(() => ({}));
  const parsed = parseStockReportParams(body ?? {});
  const cacheKey = JSON.stringify({
    categoryId: parsed.categoryId,
    branchId: parsed.branchId,
    filter: parsed.filter,
    fromDate: parsed.fromDate,
    toDate: parsed.toDate,
    includeSerials: body?.includeSerials === true,
    includePrices: body?.includePrices !== false,
  });

  const cached = pdfCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < PDF_CACHE_TTL_MS) {
    return pdfBufferResponse(cached.buffer, cached.filename, { 'X-Pdf-Cache': 'hit' });
  }
  pdfCache.delete(cacheKey);

  let pending = pdfInFlight.get(cacheKey);
  if (!pending) {
    pending = generateStockReportPdf(body).finally(() => pdfInFlight.delete(cacheKey));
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

async function generateStockReportPdf(body: any): Promise<CachedPdf> {
  const startedAt = Date.now();
  const result = await buildStockReportPdf(body);
  console.log(
    `[stock-report] generated ${result.filename} (${(result.buffer.length / 1024).toFixed(0)} KB) in ${Date.now() - startedAt}ms`
  );
  return { ...result, createdAt: Date.now() };
}

async function buildStockReportPdf(body: any): Promise<{ buffer: Buffer; filename: string }> {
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
    const fmtDate = (iso: string) =>
      new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    const printedAt = `${now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })}, ${now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

    const serialCell = (row: StockReportRow) => {
      if (!row.serials.length) return '—';
      const shown = row.serials.slice(0, STOCK_REPORT_MAX_SERIALS_PER_PRODUCT);
      const extra = row.serials.length - shown.length;
      return shown.join(', ') + (extra > 0 ? `, +${extra} more` : '');
    };

    // Group Category -> Brand; rows arrive sorted that way already.
    const categories: StockPdfCategory[] = [];
    let sl = 0;
    for (const row of report.rows) {
      let category = categories[categories.length - 1];
      if (!category || category.name !== row.groupCategoryName) {
        category = { name: row.groupCategoryName, brands: [] };
        categories.push(category);
      }
      let brand = category.brands[category.brands.length - 1];
      if (!brand || brand.name !== row.brandName) {
        brand = { name: row.brandName, items: [] };
        category.brands.push(brand);
      }
      sl += 1;
      brand.items.push({
        sl,
        code: row.sku,
        name:
          row.categoryName && row.categoryName !== row.groupCategoryName
            ? `${row.name} (${row.categoryName})`
            : row.name,
        serials: includeSerials ? serialCell(row) : undefined,
        unit: row.unit,
        openingQty: row.openingQty,
        inQty: row.inQty,
        outQty: row.outQty,
        closingQty: row.qty,
        rate: row.unitPrice,
        value: row.value,
      });
    }

    const notes = [
      'Closing Qty is available stock (on-hand minus reserved), published products only. Rate is the current selling price; Stock Value = Closing Qty x Rate.',
      `Opening / In / Out are from stock movement history (inventory_transactions) for ${fmtDate(params.fromDate)} to ${fmtDate(params.toDate)}: In = purchases, transfers in, RMA in; Out = sales, transfers out, damaged, RMA out. Opening = Closing - In + Out. Products with no recorded movement in the period show Opening = Closing.`,
    ];
    if (includeSerials) {
      notes.push(
        `Serial numbers are available units only, branch-filtered when a branch is selected; max ${STOCK_REPORT_MAX_SERIALS_PER_PRODUCT} printed per product.`
      );
    }
    if (report.truncated) {
      notes.push(
        `Report capped at ${STOCK_REPORT_MAX_ROWS.toLocaleString('en-IN')} products — narrow the category/branch filter to see the rest. Totals cover printed rows only.`
      );
    }

    const data: StockReportPdfData = {
      categories,
      periodLabel: `${fmtDate(params.fromDate)} to ${fmtDate(params.toDate)}`,
      asOnLabel: fmtDate(params.toDate),
      branchLabel,
      filterLabel: STOCK_FILTER_LABELS[params.filter],
      printedAt,
      includeSerials,
      includePrices,
      notes,
    };

    return renderStockReportPdf(
      data,
      `Stock-Report-${categoryName || 'All-Categories'}-${now.toISOString().slice(0, 10)}.pdf`
    );
}
