import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  mediaError,
  badRequest,
  ensureSchema,
  probeSchema,
  replaceFileBytes,
} from '../../_shared';

export const dynamic = 'force-dynamic';

// POST /api/admin/media/<id>/replace (multipart, field "file")
// Swaps the stored bytes in place — id and /api/media/<id> URL unchanged,
// variants rebuilt, filename/alt/folder kept.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error } = await authorize('edit');
    if (error) return error;
    const { id } = await params;
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) return badRequest('Invalid media id');
    if (!(req.headers.get('content-type') || '').includes('multipart/form-data')) {
      return badRequest('Replace expects multipart form data with a "file" field.');
    }
    const form = await req.formData();
    const entry = form.get('file') || form.get('files');
    if (!entry || typeof entry !== 'object' || !('arrayBuffer' in entry)) {
      return badRequest('No file was uploaded (expected form field "file").');
    }
    const file = entry as File;
    await ensureSchema();
    const schema = await probeSchema();
    const result = await replaceFileBytes(schema, numericId, {
      buffer: Buffer.from(await file.arrayBuffer()),
      filename: file.name || `upload-${Date.now()}`,
      mimeType: file.type || 'application/octet-stream',
    });
    if (!result) {
      return NextResponse.json({ success: false, error: 'Media file not found' }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (err: any) {
    return mediaError(err, 'Replace failed');
  }
}
