import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  permissionsPayload,
  mediaError,
  ensureSchema,
  probeSchema,
  removeUnusedMedia,
} from '../_shared';

export const dynamic = 'force-dynamic';

// GET  /api/admin/media/cleanup-unused — preview: live images with zero
//      references anywhere (every text/json column of every table is
//      scanned for /api/media/<id>, plus numeric media-id columns),
//      excluding just-uploaded/recently-touched images inside the grace
//      period (reported separately as protectedRecent). Count, total
//      size and largest samples. Writes nothing.
// POST /api/admin/media/cleanup-unused {mode:'trash'|'delete'} — remove
//      them after a fresh re-scan. 'trash' (default) is recoverable from
//      the Trash section and needs delete permission; 'delete' purges
//      permanently and needs Super Admin (permanentDelete permission).
export async function GET() {
  try {
    const { user, error } = await authorize('delete');
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();
    const result = await removeUnusedMedia(schema, { dryRun: true });
    return NextResponse.json({
      success: true,
      dry_run: true,
      ...result,
      ...permissionsPayload(user),
    });
  } catch (err: any) {
    return mediaError(err, 'Failed to check for unused images');
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const mode = body?.mode === 'delete' ? 'delete' : 'trash';
    const { user, error } = await authorize(mode === 'delete' ? 'permanentDelete' : 'delete');
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();
    const dryRun = Boolean(body?.dry_run ?? body?.dryRun);
    const result = await removeUnusedMedia(schema, { dryRun, mode });
    return NextResponse.json({
      success: true,
      dry_run: dryRun,
      ...result,
      ...permissionsPayload(user),
    });
  } catch (err: any) {
    return mediaError(err, 'Failed to remove unused images');
  }
}
