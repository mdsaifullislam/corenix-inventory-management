import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { formatTaka } from '@/lib/quote-config';
import { reportPdfResponse } from '@/lib/pdf/server';
import type { PdfColumn, PdfReportData, PdfSection } from '@/lib/pdf/report-types';
import {
  fetchStockReport,
  fetchStockReportMeta,
  parseStockReportParams,
  STOCK_FILTER_LABELS,
  STOCK_REPORT_MAX_ROWS,
  STOCK_REPORT_MAX_SERIALS_PER_PRODUCT,
  type StockReportRow,
} from '@/lib/stock-report';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Stock Report PDF. The client sends only filter params — every number
 * is recomputed from the database here (staff session required).
 * body: { categoryId?, branchId?, filter?, includeSerials?, includePrices?, groupByCategory? }
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json(
        { error: 'Please log in as staff to print the stock report.' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const params = parseStockReportParams(body ?? {});
    const includeSerials = body?.includeSerials !== false;
    const includePrices = body?.includePrices !== false;
    const groupByCategory = body?.groupByCategory !== false;

    const [meta, report] = await Promise.all([
      fetchStockReportMeta(),
      fetchStockReport(params, { includeSerials }),
    ]);

    if (!report.rows.length) {
      return NextResponse.json(
        { error: 'Nothing to print — no products match the selected filters.' },
        { status: 400 }
      );
    }

    const category = params.categoryId
      ? meta.categories.find((c) => c.id === params.categoryId)
      : null;
    const branch = params.branchId
      ? meta.branches.find((b) => b.id === params.branchId)
      : null;
    const categoryLabel = category ? category.path : 'All Categories';
    const branchLabel = branch ? branch.name : 'All Branches';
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

    let sections: PdfSection[];
    if (groupByCategory) {
      const groups = new Map<string, StockReportRow[]>();
      for (const row of report.rows) {
        const list = groups.get(row.groupCategoryName) || [];
        list.push(row);
        groups.set(row.groupCategoryName, list);
      }
      let index = 0;
      sections = [...groups.entries()].map(([name, rows], groupIndex) => ({
        pageBreakBefore: groupIndex > 0,
        heading: `${name} (${rows.length} products)`,
        columns,
        rows: rows.map((r) => toCells(r, index++)),
        totalsRow: subtotalRow(rows, `${name} subtotal`),
      }));
    } else {
      sections = [
        {
          columns,
          rows: report.rows.map((r, i) => toCells(r, i)),
          totalsRow: subtotalRow(report.rows, 'Grand total'),
        },
      ];
    }

    const notes = [
      'Quantity is available stock (on-hand minus reserved), published products only.',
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
      filename: `Stock-Report-${category ? category.name : 'All-Categories'}-${now
        .toISOString()
        .slice(0, 10)}.pdf`,
    };

    return await reportPdfResponse(data);
  } catch (error: any) {
    console.error('Stock report PDF error:', error);
    return NextResponse.json(
      { error: error?.message || 'Could not generate the stock report PDF.' },
      { status: 500 }
    );
  }
}
