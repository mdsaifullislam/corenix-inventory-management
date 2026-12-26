import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { sanitizeReport, reportPdfResponse, pdfRateLimited } from '@/lib/pdf/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Generic tabular report PDF.
 * body.scope = 'admin'  -> staff session required (sales/profit reports).
 * body.scope = 'public' -> calculator sheets (EMI / UPS), rate-limited.
 * Data is client-formatted but capped/sanitized server-side; documents that
 * must be server-verified (invoices, challans, partner invoices) have their
 * own routes that load from the database by id.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    }

    let printedBy: string | undefined;
    if (body.scope === 'admin') {
      const user = await getCurrentUser();
      printedBy = (user as any)?.name || undefined;
      if (!user) {
        return NextResponse.json({ error: 'Please log in as staff to print this report.' }, { status: 401 });
      }
    } else {
      const ip =
        req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        req.headers.get('x-real-ip') ||
        'local';
      if (pdfRateLimited(ip)) {
        return NextResponse.json(
          { error: 'Too many PDF requests. Please wait a minute and try again.' },
          { status: 429 }
        );
      }
    }

    const report = sanitizeReport(body.report ?? body);
    if (!report) {
      return NextResponse.json(
        { error: 'Nothing to print yet — add some data first.' },
        { status: 400 }
      );
    }
    if (report.sections.every((s) => s.rows.length === 0)) {
      return NextResponse.json(
        { error: 'Nothing to print yet — no rows for the selected filters.' },
        { status: 400 }
      );
    }

    return await reportPdfResponse({ ...report, printedBy });
  } catch (error: any) {
    return NextResponse.json(
      { error: error?.message || 'Could not generate the PDF.' },
      { status: 500 }
    );
  }
}
