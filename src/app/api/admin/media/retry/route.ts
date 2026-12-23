import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  mediaError,
  badRequest,
  ensureSchema,
  probeSchema,
  fetchFileRow,
  processFile,
  loadOptionalLib,
} from '../_shared';

export const dynamic = 'force-dynamic';

// POST /api/admin/media/retry — optimisation retry (MEDIA_SYSTEM.md §5.2).
//   {id} or {ids: [...]}  re-run variant generation for those files
//                          (force unless {force: false})
//   {limit?}               sweep pending/failed files via
//                          media-optimize processPendingMedia
export async function POST(req: NextRequest) {
  try {
    const { error } = await authorize('edit');
    if (error) return error;
    const body = await req.json().catch(() => ({}));
    await ensureSchema();
    const schema = await probeSchema();

    const ids: number[] = [
      ...new Set<number>(
        (Array.isArray(body?.ids) ? body.ids : body?.id ? [body.id] : [])
          .map((v: any) => Number(v))
          .filter((n: number) => Number.isInteger(n) && n > 0)
      ),
    ];
    if (!ids.length) {
      const optimize = await loadOptionalLib('media-optimize');
      if (typeof optimize?.processPendingMedia !== 'function') {
        return badRequest('Pass {id} or {ids: [...]} to retry specific files.');
      }
      const limit = Math.min(200, Math.max(1, Number(body?.limit) || 20));
      const summary = await optimize.processPendingMedia(limit);
      return NextResponse.json({ success: true, sweep: summary, ...summary });
    }
    if (ids.length > 200) return badRequest('Too many ids: maximum 200 per retry request.');

    const results: any[] = [];
    for (const id of ids) {
      const row = await fetchFileRow(schema, id);
      if (!row) {
        results.push({ id, ok: false, success: false, status: 'not_found', error: 'Media file not found' });
        continue;
      }
      const processing = await processFile(schema, id, { force: body?.force !== false });
      results.push({
        id,
        ok: processing.ok,
        success: processing.ok,
        status: processing.status,
        ...(processing.error ? { error: processing.error } : {}),
      });
    }
    const failed = results.filter((r) => !r.ok).length;
    return NextResponse.json(
      { success: failed === 0, total: ids.length, succeeded: ids.length - failed, failed, results },
      { status: failed && failed < ids.length ? 207 : failed ? 400 : 200 }
    );
  } catch (err: any) {
    return mediaError(err, 'Optimisation retry failed');
  }
}
