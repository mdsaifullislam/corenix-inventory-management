import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  mediaError,
  badRequest,
  ensureSchema,
  mediaLibAny,
} from '../../_shared';

export const dynamic = 'force-dynamic';

// PATCH  /api/admin/media/folders/<id> {name}  rename a folder
// DELETE /api/admin/media/folders/<id>         delete an empty, non-system folder
async function parseId(params: Promise<{ id: string }>): Promise<number | null> {
  const { id } = await params;
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error } = await authorize('manageFolders');
    if (error) return error;
    const id = await parseId(params);
    if (!id) return badRequest('Invalid folder id');
    const body = await req.json().catch(() => null);
    const name = String(body?.name || '').trim();
    if (!name) return badRequest('Folder name is required');
    await ensureSchema();
    const ok = await mediaLibAny.renameMediaFolder(id, name);
    if (!ok) return NextResponse.json({ success: false, error: 'Folder not found' }, { status: 404 });
    return NextResponse.json({ success: true, id, name });
  } catch (err: any) {
    return mediaError(err, 'Rename failed');
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { error } = await authorize('manageFolders');
    if (error) return error;
    const id = await parseId(params);
    if (!id) return badRequest('Invalid folder id');
    await ensureSchema();
    const folder = await mediaLibAny.getFolderById(id);
    if (!folder) return NextResponse.json({ success: false, error: 'Folder not found' }, { status: 404 });
    if (Number(folder.is_system) === 1) {
      return NextResponse.json({ success: false, error: 'System folders cannot be deleted.' }, { status: 403 });
    }
    const result = await mediaLibAny.deleteMediaFolder(id);
    if (result === 'not_empty') {
      return NextResponse.json(
        { success: false, error: 'Folder is not empty. Move or delete its images and subfolders first.' },
        { status: 400 }
      );
    }
    if (result === 'not_found') {
      return NextResponse.json({ success: false, error: 'Folder not found' }, { status: 404 });
    }
    return NextResponse.json({ success: true, deleted: true });
  } catch (err: any) {
    return mediaError(err, 'Delete failed');
  }
}
