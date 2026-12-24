import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  mediaError,
  ensureSchema,
  probeSchema,
  fillMissingAltText,
} from '../_shared';

export const dynamic = 'force-dynamic';

// GET  /api/admin/media/fill-alt — preview: how many live images are
//      missing alt text, with sample generated values. Writes nothing.
// POST /api/admin/media/fill-alt — write alt text for every live image
//      whose alt is null/blank (linked product + brand/category, else
//      cleaned filename/folder). Existing alt is never overwritten.
//      Also fills blank product_images.alt_text from the product name.
export async function GET() {
  try {
    const { error } = await authorize('edit');
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();
    const result = await fillMissingAltText(schema, { dryRun: true });
    return NextResponse.json({ success: true, dry_run: true, ...result });
  } catch (err: any) {
    return mediaError(err, 'Failed to count images missing alt text');
  }
}

export async function POST(req: NextRequest) {
  try {
    const { error } = await authorize('edit');
    if (error) return error;
    const body = await req.json().catch(() => ({}));
    await ensureSchema();
    const schema = await probeSchema();
    const result = await fillMissingAltText(schema, { dryRun: Boolean(body?.dry_run ?? body?.dryRun) });
    return NextResponse.json({ success: true, dry_run: Boolean(body?.dry_run ?? body?.dryRun), ...result });
  } catch (err: any) {
    return mediaError(err, 'Failed to write missing alt text');
  }
}
