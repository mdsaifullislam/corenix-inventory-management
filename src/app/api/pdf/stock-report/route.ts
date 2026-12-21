import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { formatTaka } from '@/lib/quote-config';
import { renderReportPdf, pdfBufferResponse } from '@/lib/pdf/server';
import type { PdfColumn, PdfReportData, PdfSection } from '@/lib/pdf/report-types';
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
 * body: { categoryId?, branchId?, filter?, includeSerials?, includePrices?, groupByCategory? }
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
    includeSerials: body?.includeSerials !== false,
    includePrices: body?.includePrices !== false,
    groupByCategory: body?.groupByCategory !== false,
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
    const includeSerials = body?.includeSerials !== false;
    const includePrices = body?.includePrices !== false;
    const groupByCategory = body?.groupByCategory !== false;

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

    const { categoryLabel, categoryName, branchLabel } = labels;
    const now = new Date();
    const generated = `${now.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })}, ${now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

    const columns: PdfColumn[] = [
      { label: '#', align: 'center', width: 0.35 },
      { label: 'Product', width: includeSerials ? 2.6 : 3.6 },
    ];
    if (includeSerials) columns.push({ label: 'Serial Numbers', width: 3.4 });
    columns.push({ label: 'Qty', align: 'center', width: 0.55 });
    if (includePrices) {
      columns.push({ label: 'Unit Price', align: 'right', width: 1.05 });
      columns.push({ label: 'Total Value', align: 'right', width: 1.15 });
    }

    const serialCell = (row: StockReportRow) => {
      if (!row.serials.length) return '—';
      const shown = row.serials.slice(0, STOCK_REPORT_MAX_SERIALS_PER_PRODUCT);
      const extra = row.serials.length - shown.length;
      return shown.join(', ') + (extra > 0 ? `, +${extra} more` : '');
    };

    const toCells = (row: StockReportRow, index: number): string[] => {
      const sub =
        row.categoryName && row.categoryName !== row.groupCategoryName
          ? `\n${row.categoryName}`
          : '';
      const cells = [
        String(index + 1),
        (row.sku ? `${row.name}\nSKU: ${row.sku}` : row.name) + sub,
      ];
      if (includeSerials) cells.push(serialCell(row));
      cells.push(String(row.qty));
      if (includePrices) {
        cells.push(row.unitPrice > 0 ? formatTaka(row.unitPrice) : '—');
        cells.push(formatTaka(row.value));
      }
      return cells;
    };

    const subtotalRow = (rows: StockReportRow[], label: string): string[] => {
      const cells = ['', label];
      if (includeSerials) {
        const serialTotal = rows.reduce((a, r) => a + r.serialCount, 0);
        cells.push(`${serialTotal.toLocaleString('en-IN')} serials`);
      }
      cells.push(rows.reduce((a, r) => a + r.qty, 0).toLocaleString('en-IN'));
      if (includePrices) {
        cells.push('');
        cells.push(formatTaka(rows.reduce((a, r) => a + r.value, 0)));
      }
      return cells;
    };

    // Sections split branch x category: Monitor in one branch is its own
    // page(s) with a header naming that branch and category, Monitor in
    // another branch is a different page with its own header. Rows arrive
    // ordered branch (branch order), then category, then name. With
    // grouping off, sections are per branch only.
    const groups = new Map<
      string,
      { branchName: string; categoryName: string; rows: StockReportRow[] }
    >();
    for (const row of report.rows) {
      const category = groupByCategory ? row.groupCategoryName : categoryLabel;
      const key = `${row.branchId ?? ''}:${category}`;
      let group = groups.get(key);
      if (!group) {
        group = { branchName: row.branchName, categoryName: category, rows: [] };
        groups.set(key, group);
      }
      group.rows.push(row);
    }
    let index = 0;
    const sections: PdfSection[] = [...groups.values()].map((group, groupIndex) => {
      // Header meta is specific to this page: the category and branch
      // this section belongs to, never 'All Categories / All Branches'.
      const headerCategory = params.categoryId ? categoryLabel : group.categoryName;
      return {
        pageBreakBefore: groupIndex > 0,
        heading: `${group.categoryName} — ${group.branchName} (${group.rows.length} products)`,
        headerSubtitle: `${headerCategory} · ${group.branchName}`,
        headerMeta: [
          { label: 'Category', value: headerCategory },
          { label: 'Branch', value: group.branchName },
          { label: 'Filter', value: STOCK_FILTER_LABELS[params.filter] },
          { label: 'Generated', value: generated },
        ],
        columns,
        rows: group.rows.map((r) => toCells(r, index++)),
        totalsRow: subtotalRow(
          group.rows,
          `${group.categoryName} · ${group.branchName} subtotal`
        ),
      };
    });

    const notes = [
      'Quantity is available stock (on-hand minus reserved) in the branch named in the page header, published products only. Each branch and category starts on its own page.',
    ];
    if (includeSerials) {
      notes.push(
        `Serial numbers are the available units in that branch; max ${STOCK_REPORT_MAX_SERIALS_PER_PRODUCT} printed per product.`
      );
    }
    if (report.truncated) {
      notes.push(
        `Report capped at ${STOCK_REPORT_MAX_ROWS.toLocaleString('en-IN')} product-branch rows — narrow the category/branch filter to see the rest. Totals cover printed rows only.`
      );
    }

    const data: PdfReportData = {
      title: 'Stock Report',
      subtitle: `${categoryLabel} · ${branchLabel}`,
      meta: [
        { label: 'Category', value: categoryLabel },
        { label: 'Branch', value: branchLabel },
        { label: 'Filter', value: STOCK_FILTER_LABELS[params.filter] },
        { label: 'Generated', value: generated },
      ],
      sections,
      totals: [
        { label: 'Total products', value: report.summary.totalProducts.toLocaleString('en-IN') },
        { label: 'Total quantity', value: report.summary.totalQty.toLocaleString('en-IN') },
        // Per-branch totals, then the overall grand totals.
        ...report.branchTotals.flatMap((branch) => [
          {
            label: `${branch.branchName} quantity`,
            value: branch.qty.toLocaleString('en-IN'),
          },
          ...(includePrices
            ? [
                {
                  label: `${branch.branchName} value`,
                  value: formatTaka(branch.value),
                },
              ]
            : []),
        ]),
        ...(includePrices
          ? [
              { label: 'Stock value (cost)', value: formatTaka(report.summary.totalCostValue) },
              {
                label: 'Stock value (selling)',
                value: formatTaka(report.summary.totalValue),
                bold: true,
                green: true,
              },
            ]
          : []),
      ],
      notes,
      // Serial lists need the wide page; without them portrait reads better.
      landscape: false, // A4 portrait always (Saiful)
      filename: `Stock-Report-${categoryName || 'All-Categories'}-${now
        .toISOString()
        .slice(0, 10)}.pdf`,
    };

    return renderReportPdf(data);
}
