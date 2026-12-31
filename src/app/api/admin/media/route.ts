import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  permissionsPayload,
  mediaError,
  badRequest,
  ensureSchema,
  probeSchema,
  parseListParams,
  listFiles,
  folderNav,
  sectionCounts,
  uploadOne,
  MAX_UPLOAD_FILES,
  trashFile,
  restoreFile,
  permanentDeleteFile,
  processFile,
  fetchFileDetails,
  patchFileMetadata,
  referencesPayload,
  mediaLibAny,
} from './_shared';
import { runBulk } from './bulk/_bulk';

export const dynamic = 'force-dynamic';

// ---------------------------------------------------------------------------
// Admin media library.
//   GET    list: ?section=all|product|category|brand|banners|sliders|logos|
//          blog|general|recent|unused|trash &search= &folder_id= &folder_path=
//          &format= &status= &usage=used|unused &min_size=&max_size=
//          &min_width=&max_width=&min_height=&max_height= &date_from=&date_to=
//          &product_id=&brand_id=&category_id= &sort= &page=&per_page=
//          (legacy folder browse preserved: no section/search = root/folder
//          grid with child folders + breadcrumb)
//   POST   upload (multipart files[] or JSON dataUrl(s)) / create_folder /
//          restore / retry / bulk actions — see handlers below.
//   PATCH  bulk alias {ids, action, ...} (canonical: POST /bulk)
//   PUT    legacy rename {kind: 'file'|'folder', id, name}
//   DELETE ?file_id=&permanent=1 | ?folder_id= (legacy params preserved;
//          file delete is now a soft trash unless permanent=1)
// ---------------------------------------------------------------------------

export async function GET(req: NextRequest) {
  try {
    const started = Date.now();
    const { user, error } = await authorize('view');
    if (error) return error;
    // Schema ensure runs in the background: DDL/index checks must not
    // block (or kill) the list. probeSchema adapts to current columns.
    void ensureSchema();
    const schema = await probeSchema();
    const sp = req.nextUrl.searchParams;
    const params = parseListParams(sp);
    // Section counts need the full 24-table reference scan and the UI
    // does not read them — opt-in only (?counts=1), never on list load.
    const [listing, nav, counts] = await Promise.all([
      listFiles(schema, params),
      folderNav(schema, params.folderId, params.search),
      sp.get('counts') === '1' ? sectionCounts(schema) : Promise.resolve(null),
    ]);
    return NextResponse.json({
      success: true,
      section: params.section,
      search_mode: Boolean(params.search),
      breadcrumb: nav.breadcrumb,
      folders: nav.folders,
      root_file_count: nav.root_file_count,
      files: listing.files,
      total: listing.total,
      total_bytes: listing.total_bytes,
      page: listing.page,
      pages: listing.pages,
      per_page: listing.per_page,
      section_counts: counts,
      timing_ms: Date.now() - started,
      ...permissionsPayload(user),
    });
  } catch (err: any) {
    return mediaError(err, 'Failed to load media');
  }
}

function toId(value: any): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function handleUpload(req: NextRequest): Promise<NextResponse> {
  const { user, error } = await authorize('upload');
  if (error) return error;
  await ensureSchema();
  const schema = await probeSchema();
  const contentType = req.headers.get('content-type') || '';

  const shared: Record<string, any> = {};
  const inputs: Array<{ buffer: Buffer; filename: string; mimeType: string; altText?: string | null }> = [];

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    for (const key of ['folder_id', 'folderId', 'folder_path', 'folder', 'product_id', 'productId',
      'category_id', 'categoryId', 'category_slug', 'category', 'brand_id', 'brandId',
      'brand_slug', 'brand', 'section', 'alt_text', 'alt', 'allow_duplicate']) {
      const v = form.get(key);
      if (v !== null && typeof v === 'string' && v !== '') shared[key] = v;
    }
    const files = [...form.getAll('files'), ...form.getAll('file'), ...form.getAll('files[]')];
    for (const entry of files) {
      if (entry && typeof entry === 'object' && 'arrayBuffer' in entry) {
        const file = entry as File;
        inputs.push({
          buffer: Buffer.from(await file.arrayBuffer()),
          filename: file.name || `upload-${Date.now()}`,
          mimeType: file.type || 'application/octet-stream',
        });
      }
    }
    if (!inputs.length) return badRequest('No files were uploaded (expected form field "files" or "file").');
  } else {
    const body = await req.json().catch(() => null);
    if (!body) return badRequest('Invalid request body');
    Object.assign(shared, body);
    const items = Array.isArray(body.files) ? body.files : [body];
    for (const item of items) {
      const dataUrl = String(item?.dataUrl || item?.data_url || '');
      const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (!match) {
        if (items.length === 1) return badRequest('Invalid image data (expected a base64 dataUrl)');
        inputs.push({ buffer: Buffer.alloc(0), filename: String(item?.filename || 'upload'), mimeType: '' });
        continue;
      }
      inputs.push({
        buffer: Buffer.from(match[2], 'base64'),
        filename: String(item?.filename || body.filename || `upload-${Date.now()}`),
        mimeType: match[1],
        altText: item?.alt_text || item?.alt || null,
      });
    }
  }

  if (inputs.length > MAX_UPLOAD_FILES) {
    return badRequest(`Too many files: maximum ${MAX_UPLOAD_FILES} per upload.`);
  }

  // Slug context (MediaPicker/ProductForm send category_slug/brand_slug,
  // and ProductForm's legacy `folder` field carries the category slug).
  const { query: dbQuery } = await import('@/lib/db');
  const slugId = async (table: string, slug: any): Promise<number | null> => {
    if (!slug || typeof slug !== 'string') return null;
    const rows = await dbQuery<any[]>(`SELECT id FROM ${table} WHERE slug = ? LIMIT 1`, [slug]);
    return rows?.[0] ? Number(rows[0].id) : null;
  };
  // An id key sent as 0 means "cleared in the current form" and wins
  // over both slug context and the saved product row.
  const categoryExplicit = 'category_id' in shared || 'categoryId' in shared;
  const brandExplicit = 'brand_id' in shared || 'brandId' in shared;
  let categoryId = toId(shared.category_id ?? shared.categoryId);
  let brandId = toId(shared.brand_id ?? shared.brandId);
  if (!categoryId && !categoryExplicit) categoryId = await slugId('categories', shared.category_slug || shared.category);
  if (!brandId && !brandExplicit) brandId = await slugId('brands', shared.brand_slug || shared.brand);
  let folderPath: string | null = shared.folder_path || shared.folderPath || null;
  const productId = toId(shared.product_id ?? shared.productId);
  if (!folderPath && shared.folder && !productId) {
    const folderCategoryId = await slugId('categories', shared.folder);
    if (folderCategoryId) {
      if (!categoryId && !categoryExplicit) categoryId = folderCategoryId;
    } else if (!['product', 'products', 'general'].includes(String(shared.folder))) {
      folderPath = String(shared.folder);
    }
  }
  const base = {
    folderId: toId(shared.folder_id ?? shared.folderId),
    folderPath,
    productId,
    categoryId,
    brandId,
    categoryExplicit,
    brandExplicit,
    section: shared.section || null,
    allowDuplicate: shared.allow_duplicate === true || shared.allow_duplicate === '1' || shared.allowDuplicate === true,
    uploadedBy: user?.id ? Number(user.id) : null,
  };

  const results: any[] = [];
  for (const input of inputs) {
    try {
      results.push(
        await uploadOne(schema, {
          ...input,
          ...base,
          // With product context the generated SEO alt beats the
          // humanized-filename alt the picker/ProductForm always send.
          altText: base.productId ? null : input.altText || shared.alt_text || shared.alt || null,
        })
      );
    } catch (err: any) {
      results.push({ success: false, filename: input.filename, error: err?.message || 'Upload failed' });
    }
  }
  const succeeded = results.filter((r) => r.success);
  const failed = results.filter((r) => !r.success);
  if (!succeeded.length) {
    return NextResponse.json(
      { success: false, error: failed[0]?.error || 'Upload failed', results },
      { status: 400 }
    );
  }
  // Legacy single-upload shape stays at the top level (id/url) alongside
  // the multi-upload results array.
  const first = succeeded[0];
  return NextResponse.json(
    {
      success: true,
      id: first.id,
      url: first.url,
      filename: first.filename,
      folder_id: first.folder_id ?? first.file?.folder_id ?? null,
      folder_path: first.folder_path ?? first.file?.folder_path ?? null,
      duplicate: Boolean(first.duplicate),
      processing_status: first.processing_status,
      uploaded: succeeded.filter((r) => !r.duplicate).length,
      duplicates: succeeded.filter((r) => r.duplicate).length,
      failed: failed.length,
      results,
      files: succeeded.map((r) => r.file).filter(Boolean),
    },
    { status: failed.length ? 207 : 200 }
  );
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || '';
    if (contentType.includes('multipart/form-data')) return handleUpload(req);

    // Peek at the action without consuming the body twice: clone for JSON.
    const body = await req.clone().json().catch(() => null);
    const action = String(body?.action || 'upload');

    if (action === 'upload') return handleUpload(req);

    if (action === 'create_folder') {
      const { error } = await authorize('manageFolders');
      if (error) return error;
      await ensureSchema();
      const name = String(body?.name || '').trim();
      if (!name) return badRequest('Folder name is required');
      const parentId = body?.parent_id ? Number(body.parent_id) : null;
      const created = await mediaLibAny.createMediaFolder(name, parentId);
      return NextResponse.json({ success: true, ...created });
    }

    if (action === 'restore' || action === 'retry' || action === 'retry_optimization' || action === 'optimize') {
      const id = toId(body?.id ?? body?.file_id);
      if (!id) return badRequest('A valid media id is required');
      const { error } = await authorize('edit');
      if (error) return error;
      await ensureSchema();
      const schema = await probeSchema();
      if (action === 'restore') {
        const result = await restoreFile(schema, id);
        if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: 404 });
        return NextResponse.json({ success: true, restored: true, file: await fetchFileDetails(schema, id) });
      }
      const processing = await processFile(schema, id, { force: body?.force !== false });
      return NextResponse.json({
        success: processing.ok,
        processing_status: processing.status,
        ...(processing.error ? { error: processing.error } : {}),
        file: await fetchFileDetails(schema, id),
      });
    }

    if (action === 'bulk' || Array.isArray(body?.ids)) {
      return runBulk(req, body);
    }

    return badRequest(`Unknown action "${action}"`);
  } catch (err: any) {
    return mediaError(err, 'Request failed');
  }
}

/**
 * PATCH {id, alt_text?, filename?, folder_id?, product_id?, …} edits one
 * file (MEDIA_SYSTEM.md §5.2); PATCH {ids: [...], action} is the bulk alias.
 */
export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return badRequest('Invalid request body');
    if (Array.isArray(body.ids)) return runBulk(req, body);
    const id = toId(body.id ?? body.file_id ?? req.nextUrl.searchParams.get('id'));
    if (!id) {
      return badRequest('PATCH expects {id, ...metadata} for one file or {ids: [...], action} for bulk.');
    }
    const { error } = await authorize('edit');
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();
    return patchFileMetadata(schema, id, body);
  } catch (err: any) {
    return mediaError(err, 'Update failed');
  }
}

// Legacy rename: {kind: 'folder'|'file', id, name}.
export async function PUT(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const id = toId(body?.id);
    const name = String(body?.name || '').trim();
    if (!id || !name) return badRequest('A valid id and name are required');
    const { error } = await authorize(body?.kind === 'folder' ? 'manageFolders' : 'edit');
    if (error) return error;
    await ensureSchema();
    const ok =
      body?.kind === 'file'
        ? await mediaLibAny.renameMediaFile(id, name)
        : await mediaLibAny.renameMediaFolder(id, name);
    if (!ok) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return mediaError(err, 'Rename failed');
  }
}

// Delete a file (?file_id=, soft trash; &permanent=1 = purge, Super Admin,
// blocked while referenced) or an empty folder (?folder_id=).
export async function DELETE(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const fileId = toId(sp.get('file_id') || sp.get('id'));
    const folderId = toId(sp.get('folder_id'));
    const permanent = sp.get('permanent') === '1' || sp.get('permanent') === 'true';

    if (fileId) {
      const { error } = await authorize(permanent ? 'permanentDelete' : 'delete');
      if (error) return error;
      await ensureSchema();
      const schema = await probeSchema();
      if (permanent) {
        const result = await permanentDeleteFile(schema, fileId);
        if (!result.ok) {
          return NextResponse.json(
            { success: false, error: result.error, ...(result.usage ? { usage: result.usage } : {}) },
            { status: result.status }
          );
        }
        return NextResponse.json({ success: true, deleted: true, permanent: true });
      }
      const result = await trashFile(schema, fileId);
      if (!result.ok) {
        const status = result.error?.includes('not found') ? 404 : 409;
        return NextResponse.json({ success: false, error: result.error }, { status });
      }
      return NextResponse.json({
        success: true,
        trashed: true,
        already_trashed: Boolean(result.already),
        ...(await referencesPayload(schema, fileId)),
        file: await fetchFileDetails(schema, fileId),
      });
    }

    if (folderId) {
      const { error } = await authorize('manageFolders');
      if (error) return error;
      await ensureSchema();
      const schema = await probeSchema();
      // System folders (Products, Banners, category tree…) are load-bearing
      // for auto-filing and must not be deleted through the API.
      const folder = await mediaLibAny.getFolderById(folderId);
      if (!folder) return NextResponse.json({ success: false, error: 'Folder not found' }, { status: 404 });
      if (Number(folder.is_system) === 1) {
        return NextResponse.json(
          { success: false, error: 'System folders cannot be deleted.' },
          { status: 403 }
        );
      }
      void schema;
      const result = await mediaLibAny.deleteMediaFolder(folderId);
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
    }

    return badRequest('Nothing to delete: pass ?file_id= or ?folder_id=');
  } catch (err: any) {
    return mediaError(err, 'Delete failed');
  }
}
