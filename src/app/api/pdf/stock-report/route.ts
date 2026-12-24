import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { renderStockReportPdf, pdfBufferResponse } from '@/lib/pdf/server';
import type { StockPdfCategory, StockReportPdfData } from '@/components/pdf/StockReportDocument';
import {
  branchQtyOf,
  fetchStockReport,
  fetchStockReportLabels,
  formatSerialsByBranch,
  groupStockReportRows,
  parseStockReportParams,
  STOCK_FILTER_LABELS,
  STOCK_REPORT_MAX_ROWS,
  STOCK_REPORT_MAX_SERIALS_PER_BRANCH,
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
  const body = await req.json().catch(() => ({}));
  const parsed = parseStockReportParams(body ?? {});
  const cacheKey = JSON.stringify({
    categoryId: parsed.categoryId,
    branchId: parsed.branchId,
    filter: parsed.filter,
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
    const printedAt = `${now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })}, ${now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

    // Single branch: plain serial list in its own column (the header
    // already names the branch).
    const serialCell = (row: StockReportRow) =>
      formatSerialsByBranch(row.serialsByBranch, {
        maxSerials: STOCK_REPORT_MAX_SERIALS_PER_PRODUCT,
        labelBranches: false,
      });

    // All Branches: a separate column for each branch (Saiful). Each
    // branch cell carries that branch's qty, with its serials in
    // small text under the qty when the toggle is on — capped per
    // branch so a long serial list wraps inside its own column
    // instead of blowing up the row.
    const branchColumns = report.branchColumns;
    const branchCells = (row: StockReportRow) =>
      branchColumns.map((col) => {
        const serials =
          row.serialsByBranch.find((g) => g.branchId === col.id)?.serials || [];
        const shown = serials.slice(0, STOCK_REPORT_MAX_SERIALS_PER_BRANCH);
        const extra = serials.length - shown.length;
        return {
          qty: branchQtyOf(row.branchQty, col.id),
          serials:
            includeSerials && shown.length
              ? shown.join(', ') + (extra > 0 ? `, +${extra} more` : '')
              : undefined,
        };
      });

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
                serials:
                  includeSerials && !branchColumns.length ? serialCell(row) : undefined,
                branchCells: branchColumns.length ? branchCells(row) : undefined,
                unit: row.unit,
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
      branchColumns.length
        ? 'Qty is available stock (on-hand minus reserved), published products only. Each branch has its own column (RMA hub excluded); Total Qty is the sum across branches. Rate is the current selling price; Stock Value = Total Qty x Rate.'
        : 'Qty is available stock (on-hand minus reserved), published products only. Rate is the current selling price; Stock Value = Qty x Rate.',
    ];
    if (includeSerials) {
      notes.push(
        branchColumns.length
          ? `Serial numbers are available units only, printed under the qty of the branch each unit sits in; max ${STOCK_REPORT_MAX_SERIALS_PER_BRANCH} printed per branch.`
          : `Serial numbers are available units in the selected branch only; max ${STOCK_REPORT_MAX_SERIALS_PER_PRODUCT} printed per product.`
      );
    }
    if (report.truncated) {
      notes.push(
        `Report capped at ${STOCK_REPORT_MAX_ROWS.toLocaleString('en-IN')} products — narrow the category/branch filter to see the rest. Totals cover printed rows only.`
      );
    }

    const data: StockReportPdfData = {
      categories,
      asOnLabel: now.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
      branchLabel,
      filterLabel: STOCK_FILTER_LABELS[params.filter],
      printedAt,
      includeSerials,
      includePrices,
      branchColumns: branchColumns.length ? branchColumns : undefined,
      notes,
    };

    return renderStockReportPdf(
      data,
      `Stock-Report-${categoryName || 'All-Categories'}-${now.toISOString().slice(0, 10)}.pdf`
    );
}
