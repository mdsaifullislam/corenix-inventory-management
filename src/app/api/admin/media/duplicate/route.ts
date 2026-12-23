import { NextRequest, NextResponse } from 'next/server';
import { authorize, mediaError, badRequest, handleFileAction } from '../_shared';

export const dynamic = 'force-dynamic';

// POST /api/admin/media/duplicate {id} — collection-level alias of /<id>/duplicate.
export async function POST(req: NextRequest) {
  try {
    const { user, error } = await authorize('upload');
    if (error) return error;
    const body = await req.json().catch(() => ({}));
    const id = Number(body?.id ?? body?.file_id);
    if (!Number.isInteger(id) || id <= 0) return badRequest('A valid media id is required');
    return handleFileAction(id, 'duplicate', user);
  } catch (err: any) {
    return mediaError(err, 'Request failed');
  }
}
