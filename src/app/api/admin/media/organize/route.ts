import { NextRequest, NextResponse } from 'next/server';
import { authorize, mediaError, ensureSchema, probeSchema, organizeMediaFolders } from '../_shared';

export const dynamic = 'force-dynamic';

// GET  /api/admin/media/organize — preview: how many live images would
//      move to their allocated folder (Products/<category>/<brand>/<id>,
//      Categories/…, Brands/…, Banners, Blog, Logos, General). No writes.
// POST /api/admin/media/organize — re-file every live image into its
//      allocated folder. Manually filed images with no known owner keep
//      their folder; URLs (/api/media/<id>) never change.
export async function GET() {
  try {
    const { error } = await authorize('edit');
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();
    const result = await organizeMediaFolders(schema, { dryRun: true });
    return NextResponse.json({ success: true, dry_run: true, ...result });
  } catch (err: any) {
    return mediaError(err, 'Failed to check image folders');
  }
}

export async function POST(req: NextRequest) {
  try {
    const { error } = await authorize('edit');
    if (error) return error;
    const body = await req.json().catch(() => ({}));
    await ensureSchema();
    const schema = await probeSchema();
    const dryRun = Boolean(body?.dry_run ?? body?.dryRun);
    const result = await organizeMediaFolders(schema, { dryRun });
    return NextResponse.json({ success: true, dry_run: dryRun, ...result });
  } catch (err: any) {
    return mediaError(err, 'Failed to organize image folders');
  }
}
