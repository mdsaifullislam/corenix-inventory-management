import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  permissionsPayload,
  mediaError,
  badRequest,
  ensureSchema,
  probeSchema,
  fetchFileDetails,
  fetchFileRow,
  patchFileMetadata,
  referencesPayload,
  duplicateFile,
  replaceFileBytes,
  trashFile,
  restoreFile,
  permanentDeleteFile,
  processFile,
} from '../_shared';

export const dynamic = 'force-dynamic';

// ---------------------------------------------------------------------------
// One media file.
//   GET    details: variants, usage references, compression, association
//   PATCH  {filename?, alt_text?, folder_id?|folder_path? (move),
//           product_id? (associate, null = detach), category_id?,
//           brand_id?, section?, add_to_gallery?}
//   PUT    alias of PATCH
//   POST   {action: 'restore'|'retry'|'retry_optimization'|'optimize'|'trash'}
//   DELETE soft trash; ?permanent=1 purges (Super Admin, usage-checked)
// ---------------------------------------------------------------------------

async function parseId(params: Promise<{ id: string }>): Promise<number | null> {
  const { id } = await params;
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, error } = await authorize('view');
    if (error) return error;
    const id = await parseId(params);
    if (!id) return badRequest('Invalid media id');
    await ensureSchema();
    const schema = await probeSchema();
    const file = await fetchFileDetails(schema, id);
    if (!file) return NextResponse.json({ success: false, error: 'Media file not found' }, { status: 404 });
    return NextResponse.json({ success: true, file, ...permissionsPayload(user) });
  } catch (err: any) {
    return mediaError(err, 'Failed to load media file');
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, error } = await authorize('edit');
    if (error) return error;
    const id = await parseId(params);
    if (!id) return badRequest('Invalid media id');
    await ensureSchema();
    const schema = await probeSchema();
    // Multipart PATCH = replace bytes in place (MediaManager fallback).
    if ((req.headers.get('content-type') || '').includes('multipart/form-data')) {
      const form = await req.formData();
      const entry = form.get('file') || form.get('files');
      if (!entry || typeof entry !== 'object' || !('arrayBuffer' in entry)) {
        return badRequest('Multipart PATCH expects a "file" field to replace the image.');
      }
      const file = entry as File;
      const result = await replaceFileBytes(schema, id, {
        buffer: Buffer.from(await file.arrayBuffer()),
        filename: file.name || `upload-${Date.now()}`,
        mimeType: file.type || 'application/octet-stream',
      });
      if (!result) return NextResponse.json({ success: false, error: 'Media file not found' }, { status: 404 });
      void user;
      return NextResponse.json(result);
    }
    const body = await req.json().catch(() => null);
    if (!body) return badRequest('Invalid request body');
    if (body.action === 'restore') {
      const result = await restoreFile(schema, id);
      if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 404 });
      return NextResponse.json({ success: true, restored: true, file: await fetchFileDetails(schema, id) });
    }
    return patchFileMetadata(schema, id, body);
  } catch (err: any) {
    return mediaError(err, 'Update failed');
  }
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  return PATCH(req, ctx);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = await parseId(params);
    if (!id) return badRequest('Invalid media id');
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '');
    await ensureSchema();
    const schema = await probeSchema();

    if (action === 'restore') {
      const { error } = await authorize('edit');
      if (error) return error;
      const result = await restoreFile(schema, id);
      if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 404 });
      return NextResponse.json({
        success: true,
        restored: true,
        already_live: Boolean(result.already),
        file: await fetchFileDetails(schema, id),
      });
    }
    if (action === 'retry' || action === 'retry_optimization' || action === 'optimize' || action === 'reoptimize') {
      const { error } = await authorize('edit');
      if (error) return error;
      const existing = await fetchFileRow(schema, id);
      if (!existing) return NextResponse.json({ success: false, error: 'Media file not found' }, { status: 404 });
      const processing = await processFile(schema, id, { force: body?.force !== false });
      return NextResponse.json({
        success: processing.ok,
        processing_status: processing.status,
        ...(processing.error ? { error: processing.error } : {}),
        file: await fetchFileDetails(schema, id),
      });
    }
    if (action === 'duplicate') {
      const { user, error } = await authorize('upload');
      if (error) return error;
      const result = await duplicateFile(schema, id, user?.id ? Number(user.id) : null);
      if (!result) return NextResponse.json({ success: false, error: 'Media file not found' }, { status: 404 });
      return NextResponse.json(result);
    }
    if (action === 'trash' || action === 'delete') {
      const { error } = await authorize('delete');
      if (error) return error;
      const result = await trashFile(schema, id);
      if (!result.ok) {
        return NextResponse.json(
          { success: false, error: result.error },
          { status: result.error?.includes('not found') ? 404 : 409 }
        );
      }
      return NextResponse.json({
        success: true,
        trashed: true,
        ...(await referencesPayload(schema, id)),
        file: await fetchFileDetails(schema, id),
      });
    }
    return badRequest(`Unknown action "${action}". Expected restore, retry_optimization, duplicate or trash.`);
  } catch (err: any) {
    return mediaError(err, 'Request failed');
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = await parseId(params);
    if (!id) return badRequest('Invalid media id');
    const permanent =
      req.nextUrl.searchParams.get('permanent') === '1' ||
      req.nextUrl.searchParams.get('permanent') === 'true';
    const { error } = await authorize(permanent ? 'permanentDelete' : 'delete');
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();
    if (permanent) {
      const result = await permanentDeleteFile(schema, id);
      if (!result.ok) {
        return NextResponse.json(
          { success: false, error: result.error, ...(result.usage ? { usage: result.usage } : {}) },
          { status: result.status }
        );
      }
      return NextResponse.json({ success: true, deleted: true, permanent: true });
    }
    const result = await trashFile(schema, id);
    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: result.error?.includes('not found') ? 404 : 409 }
      );
    }
    return NextResponse.json({
      success: true,
      trashed: true,
      already_trashed: Boolean(result.already),
      ...(await referencesPayload(schema, id)),
      file: await fetchFileDetails(schema, id),
    });
  } catch (err: any) {
    return mediaError(err, 'Delete failed');
  }
}
