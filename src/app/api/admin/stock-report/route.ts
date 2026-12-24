import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import {
  fetchStockReport,
  fetchStockReportMeta,
  parseStockReportParams,
} from '@/lib/stock-report';

export const dynamic = 'force-dynamic';

/** Rows returned for the on-screen preview; the PDF always has all rows. */
const PREVIEW_ROWS = 200;

/**
 * Stock Report preview + filter metadata.
 * GET ?categoryId=&branchId=&filter=all|in|out|low&serials=1
 * Summary always covers the full filtered set; preview rows are capped.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const sp = new URL(req.url).searchParams;
    const params = parseStockReportParams({
      categoryId: sp.get('categoryId'),
      branchId: sp.get('branchId'),
      filter: sp.get('filter'),
    });
    const includeSerials = sp.get('serials') === '1';

    const [meta, report] = await Promise.all([
      fetchStockReportMeta(),
      fetchStockReport(params, { includeSerials }),
    ]);

    return NextResponse.json({
      success: true,
      categories: meta.categories,
      branches: meta.branches,
      summary: report.summary,
      // Separate column per branch in All Branches mode ([] single).
      branchColumns: report.branchColumns,
      rows: report.rows.slice(0, PREVIEW_ROWS),
      totalRows: report.rows.length,
      previewCapped: report.rows.length > PREVIEW_ROWS,
      truncated: report.truncated,
    });
  } catch (error: any) {
    console.error('Stock report preview error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to load stock report' },
      { status: 500 }
    );
  }
}
