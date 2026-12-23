import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  permissionsPayload,
  mediaError,
  ensureSchema,
  probeSchema,
  parseListParams,
  listFiles,
} from '../_shared';

export const dynamic = 'force-dynamic';

// GET /api/admin/media/unused — live files with zero storefront references
// (same filters/sort/pagination as the list endpoint), plus the total
// reclaimable bytes across the whole unused set.
export async function GET(req: NextRequest) {
  try {
    const { user, error } = await authorize('view');
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();
    const params = parseListParams(req.nextUrl.searchParams, { section: 'unused' });
    params.section = 'unused';
    const listing = await listFiles(schema, params);
    return NextResponse.json({
      success: true,
      section: 'unused',
      files: listing.files,
      total: listing.total,
      total_bytes: listing.total_bytes,
      reclaimable_bytes: listing.total_bytes,
      page: listing.page,
      pages: listing.pages,
      per_page: listing.per_page,
      ...permissionsPayload(user),
    });
  } catch (err: any) {
    return mediaError(err, 'Failed to load unused media');
  }
}
