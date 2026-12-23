import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  permissionsPayload,
  mediaError,
  ensureSchema,
  probeSchema,
  mediaStats,
} from '../_shared';

export const dynamic = 'force-dynamic';

// GET /api/admin/media/stats — storage dashboard data: totals, trash and
// unused/reclaimable bytes, compression savings, by-section / by-format /
// by-status breakdowns, recent uploads, largest files, variant totals.
export async function GET(_req: NextRequest) {
  try {
    const { user, error } = await authorize('view');
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();
    const stats = await mediaStats(schema);
    return NextResponse.json({ success: true, stats, ...stats, ...permissionsPayload(user) });
  } catch (err: any) {
    return mediaError(err, 'Failed to load media stats');
  }
}
