import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import sharp from 'sharp';
import {
  listMedia,
  searchMedia,
  folderBreadcrumb,
  createMediaFolder,
  renameMediaFolder,
  renameMediaFile,
  deleteMediaFile,
  deleteMediaFolder,
  storeMediaFile,
} from '@/lib/media';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

// DB errors must surface (500 + message), never as an empty library:
// query() swallows SELECT errors into [], so listMedia/searchMedia use
// queryOrThrow and land here. Permission denied (postgres-owned tables,
// app user without grants — same root cause as partner_invoices) gets a
// concrete fix hint for the admin UI banner.
function mediaErrorResponse(error: any, fallback: string): NextResponse {
  const message = error?.message || fallback;
  const isPermission = error?.code === '42501' || /permission denied/i.test(message);
  return NextResponse.json(
    {
      success: false,
      error: message,
      ...(isPermission
        ? {
            hint: 'The app database user has no permission on the media tables. Run: .\\scripts\\run-sql.ps1 scripts\\fix-all-table-permissions.sql — then refresh.',
          }
        : {}),
    },
    { status: 500 }
  );
}

export const dynamic = 'force-dynamic';

// Browse the Image Manager: child folders + files of a folder (staff only,
// protected by the admin middleware like every /api/admin route).
export async function GET(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const sp = req.nextUrl.searchParams;
    const folderParam = sp.get('folder_id');
    const folderId = folderParam ? Number(folderParam) : null;
    const search = (sp.get('search') || '').trim();
    const page = Number(sp.get('page') || 1);
    if (search) {
      // Jump search: look across every folder, not just the open one.
      const results = await searchMedia(search, page);
      return NextResponse.json({ success: true, search_mode: true, breadcrumb: [], ...results });
    }
    const [listing, breadcrumb] = await Promise.all([
      listMedia(folderId, '', page),
      folderBreadcrumb(folderId),
    ]);
    return NextResponse.json({ success: true, breadcrumb, ...listing });
  } catch (error: any) {
    return mediaErrorResponse(error, 'Failed to load media');
  }
}

// Create a folder {name, parent_id} or upload an image {folder_id, filename, dataUrl}.
export async function POST(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    if (body?.action === 'create_folder') {
      const name = String(body.name || '').trim();
      if (!name) return NextResponse.json({ success: false, error: 'Folder name is required' }, { status: 400 });
      const parentId = body.parent_id ? Number(body.parent_id) : null;
      const created = await createMediaFolder(name, parentId);
      return NextResponse.json({ success: true, ...created });
    }
    if (body?.action === 'upload') {
      const dataUrl = String(body.dataUrl || '');
      const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!match) return NextResponse.json({ success: false, error: 'Invalid image data' }, { status: 400 });
      const mime = match[1];
      if (!mime.startsWith('image/')) {
        return NextResponse.json({ success: false, error: 'Only image files are accepted' }, { status: 400 });
      }
      let buffer = Buffer.from(match[2], 'base64');
      if (buffer.length > 8 * 1024 * 1024) {
        return NextResponse.json({ success: false, error: 'File too large. Maximum allowed size is 8 MB.' }, { status: 400 });
      }
      let outMime = mime;
      let width: number | null = null;
      let height: number | null = null;
      if (mime !== 'image/svg+xml') {
        buffer = await sharp(buffer, { animated: false })
          .resize({ width: 1600, withoutEnlargement: true, fit: 'inside' })
          .webp({ quality: 82 })
          .toBuffer();
        outMime = 'image/webp';
        const meta = await sharp(buffer).metadata();
        width = meta.width ?? null;
        height = meta.height ?? null;
      }
      const stored = await storeMediaFile({
        folderId: body.folder_id ? Number(body.folder_id) : null,
        filename: String(body.filename || `upload-${Date.now()}`),
        mimeType: outMime,
        buffer,
        width,
        height,
      });
      return NextResponse.json({ success: true, ...stored });
    }
    return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
  } catch (error: any) {
    return mediaErrorResponse(error, 'Request failed');
  }
}

// Delete a file (?file_id=) or an empty folder (?folder_id=).
export async function DELETE(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const sp = req.nextUrl.searchParams;
    const fileId = sp.get('file_id');
    const folderId = sp.get('folder_id');
    if (fileId) {
      await deleteMediaFile(Number(fileId));
      return NextResponse.json({ success: true });
    }
    if (folderId) {
      const result = await deleteMediaFolder(Number(folderId));
      if (result === 'not_empty') {
        return NextResponse.json(
          { success: false, error: 'Folder is not empty. Move or delete its images and subfolders first.' },
          { status: 400 }
        );
      }
      if (result === 'not_found') {
        return NextResponse.json({ success: false, error: 'Folder not found' }, { status: 404 });
      }
      return NextResponse.json({ success: true });
    }
    return NextResponse.json({ success: false, error: 'Nothing to delete' }, { status: 400 });
  } catch (error: any) {
    return mediaErrorResponse(error, 'Delete failed');
  }
}


// Rename a folder {kind: 'folder', id, name} or a file {kind: 'file', id, name}.
export async function PUT(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json();
    const id = Number(body?.id);
    const name = String(body?.name || '').trim();
    if (!Number.isInteger(id) || id <= 0 || !name) {
      return NextResponse.json({ success: false, error: 'A valid id and name are required' }, { status: 400 });
    }
    const ok = body?.kind === 'file'
      ? await renameMediaFile(id, name)
      : await renameMediaFolder(id, name);
    if (!ok) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return mediaErrorResponse(error, 'Rename failed');
  }
}
