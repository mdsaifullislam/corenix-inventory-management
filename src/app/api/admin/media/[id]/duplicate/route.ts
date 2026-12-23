import { NextRequest, NextResponse } from 'next/server';
import { authorize, mediaError, badRequest, handleFileAction } from '../../_shared';

export const dynamic = 'force-dynamic';

// POST /api/admin/media/<id>/duplicate
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, error } = await authorize('upload');
    if (error) return error;
    const { id } = await params;
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) return badRequest('Invalid media id');
    return handleFileAction(numericId, 'duplicate', user);
  } catch (err: any) {
    return mediaError(err, 'Request failed');
  }
}
