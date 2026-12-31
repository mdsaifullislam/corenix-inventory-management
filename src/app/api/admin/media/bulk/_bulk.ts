import { NextRequest, NextResponse } from 'next/server';
import {
  authorize,
  mediaError,
  badRequest,
  ensureSchema,
  probeSchema,
  fetchFileRow,
  serializeFile,
  updateFileFields,
  ensureFolderChain,
  allFolders,
  folderPathMap,
  associationContext,
  resolveFolderPath,
  duplicateFile,
  trashFile,
  restoreFile,
  permanentDeleteFile,
  processFile,
  type MediaAction,
} from '../_shared';
import { query } from '@/lib/db';

// Bulk media actions. No zip library exists in package.json (and no new
// deps), so action=download returns a manifest of URLs instead of an
// archive; the UI can fetch each URL or hand the manifest to the user.
export async function runBulk(req: NextRequest, bodyIn?: any): Promise<NextResponse> {
  try {
    const body = bodyIn ?? (await req.json().catch(() => null));
    if (!body) return badRequest('Invalid request body');
    const ids: number[] = [...new Set<number>((Array.isArray(body.ids) ? body.ids : Array.isArray(body.file_ids) ? body.file_ids : [])
      .map((v: any) => Number(v))
      .filter((n: number) => Number.isInteger(n) && n > 0))];
    const action = String(body.action || '').toLowerCase();
    if (!ids.length) return badRequest('ids must be a non-empty array of media ids');
    if (ids.length > 200) return badRequest('Too many ids: maximum 200 per bulk request.');

    const permission: Record<string, MediaAction> = {
      delete: 'delete',
      trash: 'delete',
      permanent_delete: 'permanentDelete',
      'permanent-delete': 'permanentDelete',
      purge: 'permanentDelete',
      restore: 'edit',
      move: 'edit',
      optimize: 'edit',
      retry: 'edit',
      duplicate: 'upload',
      retry_optimization: 'edit',
      alt: 'edit',
      set_alt: 'edit',
      associate: 'edit',
      download: 'view',
    };
    const needed = permission[action];
    if (!needed) {
      return badRequest(
        `Unknown bulk action "${action}". Expected delete, permanent_delete, restore, move, optimize, retry, duplicate, alt, associate or download.`
      );
    }
    const { error } = await authorize(needed);
    if (error) return error;
    await ensureSchema();
    const schema = await probeSchema();

    const results: any[] = [];
    let succeeded = 0;

    // Pre-resolve shared targets once.
    let moveFolderId: number | null | undefined;
    let moveFolderPath: string | null = null;
    if (action === 'move') {
      if (body.folder_path !== undefined || body.folderPath !== undefined) {
        const path = String(body.folder_path ?? body.folderPath ?? '').replace(/^\/+|\/+$/g, '');
        moveFolderId = path ? await ensureFolderChain(path) : null;
        moveFolderPath = path ? `/${path}` : null;
      } else if (
        body.folder_id !== undefined || body.folderId !== undefined ||
        body.destination_folder_id !== undefined || body.destinationFolderId !== undefined
      ) {
        const folderId =
          body.folder_id ?? body.folderId ?? body.destination_folder_id ?? body.destinationFolderId;
        if (folderId !== null && folderId !== '') {
          if (!Number.isInteger(Number(folderId)) || Number(folderId) <= 0) {
            return badRequest(`Folder ${folderId} not found`);
          }
          const rows = await query<any[]>(`SELECT id FROM media_folders WHERE id = ?`, [Number(folderId)]);
          if (!rows?.length) return badRequest(`Folder ${folderId} not found`);
          moveFolderId = Number(folderId);
          // folder_path must follow folder_id (PATCH single-file move does
          // this); leaving it null made the moved file lose its path for
          // section/search/serialize heuristics.
          const path = folderPathMap(await allFolders(schema)).get(moveFolderId);
          moveFolderPath = path ? `/${path}` : null;
        } else {
          moveFolderId = null;
          moveFolderPath = null;
        }
      } else {
        return badRequest('move requires folder_id or folder_path');
      }
    }
    let assocCtx = null;
    if (action === 'associate') {
      assocCtx = await associationContext(schema, {
        productId: body.product_id ?? body.productId ?? null,
        categoryId: body.category_id ?? body.categoryId ?? null,
        brandId: body.brand_id ?? body.brandId ?? null,
        categoryExplicit: body.category_id !== undefined || body.categoryId !== undefined,
        brandExplicit: body.brand_id !== undefined || body.brandId !== undefined,
        section: body.section ?? null,
      });
      if ((body.product_id ?? body.productId) && !assocCtx.product) {
        return badRequest(`Product ${body.product_id ?? body.productId} not found`);
      }
    }
    if ((action === 'alt' || action === 'set_alt') && !schema.altCol) {
      return NextResponse.json(
        {
          success: false,
          error: 'Alt text cannot be stored yet: media_files has no alt_text column. Run scripts/add-media-system.sql first.',
        },
        { status: 409 }
      );
    }

    for (const id of ids) {
      try {
        if (action === 'delete' || action === 'trash') {
          const r = await trashFile(schema, id);
          results.push({ id, success: r.ok, ...(r.ok ? { trashed: true } : { error: r.error }) });
          if (r.ok) succeeded++;
        } else if (action === 'permanent_delete' || action === 'permanent-delete' || action === 'purge') {
          const r = await permanentDeleteFile(schema, id);
          results.push({
            id,
            success: r.ok,
            ...(r.ok ? { deleted: true, permanent: true } : { error: r.error, usage: r.usage }),
          });
          if (r.ok) succeeded++;
        } else if (action === 'restore') {
          const r = await restoreFile(schema, id);
          results.push({ id, success: r.ok, ...(r.ok ? { restored: true } : { error: r.error }) });
          if (r.ok) succeeded++;
        } else if (action === 'move') {
          const row = await fetchFileRow(schema, id);
          if (!row) { results.push({ id, success: false, error: 'Media file not found' }); continue; }
          const fields: Record<string, any> = { folder_id: moveFolderId ?? null };
          if (schema.folderPathCol) fields[schema.folderPathCol] = moveFolderPath;
          await updateFileFields(schema, id, fields);
          results.push({ id, success: true, folder_id: moveFolderId ?? null, folder_path: moveFolderPath });
          succeeded++;
        } else if (action === 'optimize' || action === 'retry_optimization' || action === 'retry') {
          const row = await fetchFileRow(schema, id);
          if (!row) { results.push({ id, success: false, error: 'Media file not found' }); continue; }
          const processing = await processFile(schema, id, { force: body.force !== false });
          results.push({
            id,
            success: processing.ok,
            processing_status: processing.status,
            ...(processing.error ? { error: processing.error } : {}),
          });
          if (processing.ok) succeeded++;
        } else if (action === 'duplicate') {
          const dup = await duplicateFile(schema, id);
          if (!dup) { results.push({ id, success: false, error: 'Media file not found' }); continue; }
          results.push({ id, success: true, new_id: dup.id, url: dup.url });
          succeeded++;
        } else if (action === 'alt' || action === 'set_alt') {
          const row = await fetchFileRow(schema, id);
          if (!row) { results.push({ id, success: false, error: 'Media file not found' }); continue; }
          // {alt_text} applies to all; {alt_texts: {id: text}} per file.
          const perFile = body.alt_texts?.[id] ?? body.alt_texts?.[String(id)];
          const alt = perFile ?? body.alt_text ?? body.alt ?? '';
          await updateFileFields(schema, id, { [schema.altCol!]: String(alt).slice(0, 500) });
          results.push({ id, success: true, alt_text: String(alt).slice(0, 500) });
          succeeded++;
        } else if (action === 'associate') {
          const row = await fetchFileRow(schema, id);
          if (!row) { results.push({ id, success: false, error: 'Media file not found' }); continue; }
          const fields: Record<string, any> = {};
          if (schema.productCol && (body.product_id !== undefined || body.productId !== undefined)) {
            fields[schema.productCol] = assocCtx!.productId;
          }
          if (schema.categoryCol && (body.category_id !== undefined || body.categoryId !== undefined)) {
            fields[schema.categoryCol] = assocCtx!.categoryId;
          }
          if (schema.brandCol && (body.brand_id !== undefined || body.brandId !== undefined)) {
            fields[schema.brandCol] = assocCtx!.brandId;
          }
          if (schema.sectionCol && body.section !== undefined) fields[schema.sectionCol] = body.section || null;
          // No association columns in the schema: association = filing
          // into the product/category/brand auto folder.
          let filedPath: string | null = null;
          if (assocCtx!.productId || assocCtx!.categoryId || assocCtx!.brandId || assocCtx!.section) {
            filedPath = await resolveFolderPath(assocCtx!);
            fields.folder_id = await ensureFolderChain(filedPath);
            if (schema.folderPathCol) fields[schema.folderPathCol] = `/${filedPath}`;
          }
          const { applied, skipped } = await updateFileFields(schema, id, fields);
          results.push({
            id,
            success: true,
            applied,
            ...(filedPath ? { folder_path: `/${filedPath}` } : {}),
            ...(skipped.length ? { skipped_fields: skipped } : {}),
          });
          succeeded++;
        } else if (action === 'download') {
          const row = await fetchFileRow(schema, id);
          if (!row) { results.push({ id, success: false, error: 'Media file not found' }); continue; }
          const file = serializeFile(schema, row);
          results.push({
            id,
            success: true,
            filename: file.filename,
            url: file.url,
            download_url: file.url,
            variant_urls: file.variant_urls,
            mime_type: file.mime_type,
            size_bytes: file.size_bytes,
          });
          succeeded++;
        }
      } catch (err: any) {
        results.push({ id, success: false, error: err?.message || 'Bulk action failed' });
      }
    }

    for (const r of results) r.ok = Boolean(r.success);
    const failed = results.length - succeeded;
    return NextResponse.json(
      {
        success: failed === 0,
        action,
        total: ids.length,
        succeeded,
        failed,
        results,
        ...(action === 'download'
          ? {
              manifest: results.filter((r) => r.success),
              total_bytes: results.reduce((sum, r) => sum + Number(r.size_bytes || 0), 0),
              note: 'No zip library is installed, so download returns a URL manifest instead of an archive.',
            }
          : {}),
      },
      { status: failed && succeeded ? 207 : failed ? 400 : 200 }
    );
  } catch (err: any) {
    return mediaError(err, 'Bulk action failed');
  }
}
