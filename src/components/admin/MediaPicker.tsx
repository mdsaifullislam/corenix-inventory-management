'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, Folder, ChevronRight, Home, Upload, Search, FolderPlus, Pencil, Trash2, Check, Loader2 } from 'lucide-react';
import { confirmDialog } from '@/components/Toast';
import { adminAlert } from '@/lib/admin-events';

interface FolderItem {
  id: number;
  name: string;
  parent_id: number | null;
  path?: string;
  file_count?: number;
  child_count?: number;
}

interface FileItem {
  id: number;
  filename: string;
  folder_path?: string;
  // Optional fields a newer media API may return; all read defensively.
  url?: string;
  alt_text?: string | null;
  alt?: string | null;
  thumb_url?: string;
  variants?: Record<string, string> | null;
  width?: number | null;
  height?: number | null;
}

/** One picked image. `url` is the canonical stored URL (what product_images
 *  keeps); alt_text is returned so callers can seed per-image alt editing. */
export interface MediaSelection {
  id: number | null;
  url: string;
  filename: string;
  alt_text: string;
}

export interface MediaPickerProps {
  open: boolean;
  onClose: () => void;
  /** Single-select callback (existing callers). Also fired once per image
   *  is NOT done in multi mode — use onSelectMany there. */
  onSelect: (url: string, item: MediaSelection) => void;
  /** Multi-select mode: click toggles, footer confirms with onSelectMany
   *  (falls back to calling onSelect for each item). */
  multiSelect?: boolean;
  onSelectMany?: (items: MediaSelection[]) => void;
  /** Product context for uploads: sent to the media API and, when set,
   *  uploads auto-file under the product section/folder. */
  productId?: number | null;
  /** Current form ids; 0 means explicitly cleared. */
  categoryId?: number | null;
  brandId?: number | null;
  categorySlug?: string | null;
  brandSlug?: string | null;
  section?: string;
  title?: string;
}

function humanizeFilename(name: string): string {
  return name
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Canonical picked URL: bare /api/media/<id> auto-serves WebP. Strip a
 *  ?format=original pin if an older/cached API payload still hands one
 *  out — storing it would keep the un-optimised original on the site. */
function canonicalUrl(url: string): string {
  return url.replace(/^(\/api\/media\/\d+)\?format=original$/, '$1');
}

function fileUrl(file: FileItem): string {
  return canonicalUrl(file.url || `/api/media/${file.id}`);
}

/** Thumbnail variant URL: prefer an explicit variant from the API, else ask
 *  the media route for ?variant=thumb (older route ignores the query and
 *  serves the original, and onError below falls back to the plain URL). */
function thumbUrl(file: FileItem): string {
  if (file.thumb_url) return file.thumb_url;
  if (file.variants?.thumb) return file.variants.thumb;
  const url = fileUrl(file);
  return /^\/api\/media\/\d+$/.test(url) ? `${url}?variant=thumb` : url;
}

function toSelection(file: FileItem): MediaSelection {
  return {
    id: file.id ?? null,
    url: fileUrl(file),
    filename: file.filename || '',
    alt_text: (file.alt_text || file.alt || humanizeFilename(file.filename || '')).trim(),
  };
}

/** Pull a selection out of an upload response, whatever shape it takes:
 *  {id,url} (current), {file:{...}}, {files:[...]} (first), {data:{...}}. */
function selectionFromUpload(data: any, fallbackName: string): MediaSelection | null {
  const node = data?.file || data?.data || (Array.isArray(data?.files) ? data.files[0] : null) || data;
  if (!node) return null;
  const id = Number(node.id) || null;
  const url = canonicalUrl(typeof node.url === 'string' && node.url ? node.url : id ? `/api/media/${id}` : '');
  if (!url) return null;
  const filename = node.filename || fallbackName;
  return {
    id,
    url,
    filename,
    alt_text: String(node.alt_text || node.alt || humanizeFilename(filename)).trim(),
  };
}

// Compact Image Manager picker used inside admin forms: browse/search the
// category folders, upload into the current folder (or the product folder
// when productId is given), click an image to use it — or, in multiSelect
// mode, tick several across folders/pages and confirm once.
export default function MediaPicker({
  open,
  onClose,
  onSelect,
  multiSelect = false,
  onSelectMany,
  productId,
  categoryId,
  brandId,
  categorySlug,
  brandSlug,
  section,
  title,
}: MediaPickerProps) {
  const [folderId, setFolderId] = useState<number | null>(null);
  const [breadcrumb, setBreadcrumb] = useState<FolderItem[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const searchMode = search.length > 0;
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const searchTimer = useRef<number | undefined>(undefined);
  const [uploading, setUploading] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [newFolderName, setNewFolderName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'folder' | 'file'; id: number; name: string } | null>(null);
  // Multi-select tray, keyed by URL so it survives folder/search/page hops
  // and the same image can never be picked twice.
  const [selected, setSelected] = useState<Map<string, MediaSelection>>(new Map());

  const load = useCallback(async () => {
    if (!open) return;
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    else if (folderId) params.set('folder_id', String(folderId));
    params.set('page', String(page));
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/media?${params.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setLoadError(
          [data.error || `Failed to load media (HTTP ${res.status})`, data.hint].filter(Boolean).join(' ')
        );
      } else {
        setLoadError(null);
        setFolders(data.folders || []);
        setFiles(data.files || []);
        setBreadcrumb(data.breadcrumb || []);
        setPages(data.pages || 1);
      }
    } catch {
      setLoadError('Could not reach the media API. Check the server is running, then reopen the picker.');
    } finally {
      setLoading(false);
    }
  }, [open, folderId, page, search]);

  useEffect(() => {
    void load();
  }, [load]);

  // Fresh tray each time the picker is opened.
  useEffect(() => {
    if (open) setSelected(new Map());
  }, [open]);

  if (!open) return null;

  const openFolder = (id: number | null) => {
    setFolderId(id);
    setPage(1);
    setSearch('');
    setSearchInput('');
  };

  const pickFile = (file: FileItem) => {
    const item = toSelection(file);
    if (!multiSelect) {
      onSelect(item.url, item);
      onClose();
      return;
    }
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(item.url)) next.delete(item.url);
      else next.set(item.url, item);
      return next;
    });
  };

  const confirmMulti = () => {
    const items = Array.from(selected.values());
    if (!items.length) return;
    if (onSelectMany) onSelectMany(items);
    else items.forEach((item) => onSelect(item.url, item));
    onClose();
  };

  /**
   * Upload one file. Preferred route is multipart POST /api/admin/media
   * carrying the product/category/brand context (section "product" when a
   * productId is known, so the API can auto-file it). If that route does
   * not accept multipart yet (explicit error response), fall back to the
   * existing JSON dataUrl upload shape. A network failure does NOT fall
   * back — the first request may have stored the file, and retrying would
   * duplicate it in the library.
   */
  const uploadOne = async (file: File): Promise<MediaSelection | null> => {
    const effectiveSection = section || (productId ? 'product' : undefined);
    const fd = new FormData();
    fd.append('file', file);
    if (folderId) fd.append('folder_id', String(folderId));
    if (productId) {
      fd.append('productId', String(productId));
      fd.append('product_id', String(productId));
    }
    if (effectiveSection) fd.append('section', effectiveSection);
    if (productId && !folderId) fd.append('folder', 'product');
    if (categoryId !== undefined && categoryId !== null) fd.append('category_id', String(categoryId));
    if (brandId !== undefined && brandId !== null) fd.append('brand_id', String(brandId));
    if (categorySlug) {
      fd.append('category', categorySlug);
      fd.append('category_slug', categorySlug);
    }
    if (brandSlug) {
      fd.append('brand', brandSlug);
      fd.append('brand_slug', brandSlug);
    }
    fd.append('alt_text', humanizeFilename(file.name));
    try {
      const res = await fetch('/api/admin/media', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success !== false) {
        const item = selectionFromUpload(data, file.name);
        if (item) return item;
      }
      // Explicit rejection (e.g. old API parsing multipart as JSON) → fall
      // through to the legacy shape below.
    } catch {
      adminAlert({ type: 'error', title: 'Upload', message: `Could not upload "${file.name}" — network error.` });
      return null;
    }

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const res = await fetch('/api/admin/media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'upload',
          folder_id: folderId,
          filename: file.name,
          dataUrl,
          // Context for a newer API; the current one ignores extra fields.
          ...(productId ? { productId, product_id: productId } : {}),
          ...(categoryId !== undefined && categoryId !== null ? { category_id: categoryId } : {}),
          ...(brandId !== undefined && brandId !== null ? { brand_id: brandId } : {}),
          ...(effectiveSection ? { section: effectiveSection } : {}),
          ...(categorySlug ? { category_slug: categorySlug } : {}),
          ...(brandSlug ? { brand_slug: brandSlug } : {}),
          alt_text: humanizeFilename(file.name),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        adminAlert({
          type: 'error',
          title: 'Upload',
          message: data.error || `Could not upload "${file.name}" (HTTP ${res.status}).`,
        });
        return null;
      }
      return selectionFromUpload(data, file.name);
    } catch {
      adminAlert({ type: 'error', title: 'Upload', message: `Could not upload "${file.name}".` });
      return null;
    }
  };

  const handleUpload = async (fileList: FileList | File[] | null) => {
    const list = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
    if (!list.length) return;
    setUploading((n) => n + list.length);
    const uploaded: MediaSelection[] = [];
    try {
      // Parallel, but keep the picked order for the selection tray.
      const results = await Promise.all(list.map((f) => uploadOne(f)));
      for (const item of results) if (item) uploaded.push(item);
    } finally {
      setUploading((n) => Math.max(0, n - list.length));
      if (uploadRef.current) uploadRef.current.value = '';
    }
    if (!uploaded.length) return;
    if (multiSelect) {
      setSelected((prev) => {
        const next = new Map(prev);
        for (const item of uploaded) if (!next.has(item.url)) next.set(item.url, item);
        return next;
      });
      void load();
    } else if (uploaded.length === 1) {
      // Single upload in single mode = use it straight away.
      onSelect(uploaded[0].url, uploaded[0]);
      onClose();
    } else {
      void load();
    }
  };

  const createFolder = async () => {
    const name = (newFolderName || '').trim();
    if (!name) return;
    const res = await fetch('/api/admin/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create_folder', name, parent_id: folderId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      adminAlert({ type: 'error', title: 'Folder', message: data.error || 'Could not create the folder.' });
      return;
    }
    setNewFolderName(null);
    void load();
  };

  const renameItem = async () => {
    if (!renaming || !renaming.name.trim()) return;
    const res = await fetch('/api/admin/media', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: renaming.kind, id: renaming.id, name: renaming.name.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      adminAlert({ type: 'error', title: 'Rename', message: data.error || 'Could not rename.' });
      return;
    }
    setRenaming(null);
    void load();
  };

  const deleteItem = async (kind: 'folder' | 'file', id: number, name: string) => {
    const ok = await confirmDialog(
      kind === 'folder'
        ? `Delete the folder "${name}"? Only empty folders can be deleted.`
        : `Delete the image "${name}"? Products using it will lose the image.`
    );
    if (!ok) return;
    const res = await fetch(`/api/admin/media?${kind === 'file' ? 'file_id' : 'folder_id'}=${id}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      adminAlert({ type: 'error', title: 'Delete', message: data.error || 'Could not delete.' });
      return;
    }
    adminAlert({ type: 'success', title: 'Deleted', message: `"${name}" removed.` });
    setSelected((prev) => {
      const next = new Map(prev);
      for (const [url, item] of next) if (item.id === id) next.delete(url);
      return next;
    });
    void load();
  };

  const tileActions = (kind: 'folder' | 'file', id: number, name: string) => (
    <span className="absolute right-0.5 top-0.5 z-10 hidden gap-1 group-hover:flex">
      <span
        role="button"
        tabIndex={0}
        title={`Rename ${name}`}
        onClick={(e) => {
          e.stopPropagation();
          setRenaming({ kind, id, name });
        }}
        className="rounded-md bg-white/95 p-1 text-slate-600 shadow hover:text-sky-600 dark:bg-slate-800 dark:text-slate-300"
      >
        <Pencil className="h-3 w-3" />
      </span>
      <span
        role="button"
        tabIndex={0}
        title={`Delete ${name}`}
        onClick={(e) => {
          e.stopPropagation();
          void deleteItem(kind, id, name);
        }}
        className="rounded-md bg-white/95 p-1 text-slate-600 shadow hover:text-red-600 dark:bg-slate-800 dark:text-slate-300"
      >
        <Trash2 className="h-3 w-3" />
      </span>
    </span>
  );

  const renameInput = (
    <span className="mt-0.5 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <input
        autoFocus
        value={renaming?.name || ''}
        onChange={(e) => setRenaming((current) => (current ? { ...current, name: e.target.value } : current))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void renameItem();
          if (e.key === 'Escape') setRenaming(null);
        }}
        className="w-full min-w-0 rounded border border-sky-400 px-1 py-0.5 text-[11px] text-slate-900 outline-none dark:bg-slate-800 dark:text-white"
      />
      <span
        role="button"
        tabIndex={0}
        title="Save name"
        onClick={() => void renameItem()}
        className="shrink-0 rounded bg-sky-600 p-1 text-white hover:bg-sky-500"
      >
        <Check className="h-3 w-3" />
      </span>
    </span>
  );

  const selectedItems = Array.from(selected.values());

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className={`w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-xl bg-white dark:bg-navy-900 border shadow-2xl p-5 ${
          dragOver ? 'border-sky-500 ring-2 ring-sky-500/40' : 'border-slate-200 dark:border-slate-700'
        }`}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files.length) void handleUpload(e.dataTransfer.files);
        }}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            {title || 'Image Manager'}
            {multiSelect && <span className="ml-2 text-[11px] font-bold text-sky-600">select multiple</span>}
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setNewFolderName('')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-bold cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" /> New folder
            </button>
            <button
              type="button"
              disabled={uploading > 0}
              onClick={() => uploadRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
            >
              {uploading > 0 ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {uploading > 0 ? `Uploading ${uploading}…` : productId && !folderId ? 'Upload to product' : 'Upload here'}
            </button>
            <input ref={uploadRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void handleUpload(e.target.files)} />
            <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 mb-3">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={searchInput}
              onChange={(e) => {
                const v = e.target.value;
                setSearchInput(v);
                window.clearTimeout(searchTimer.current);
                searchTimer.current = window.setTimeout(() => {
                  setSearch(v.trim());
                  setPage(1);
                }, 400);
              }}
              placeholder="Search all folders and images… (try a product name)"
              className="w-full border border-slate-300 dark:border-slate-600 rounded-lg pl-8 pr-8 py-2 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-sky-500"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => openFolder(folderId)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {newFolderName !== null && (
          <div className="flex items-center gap-2 mb-3">
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void createFolder();
                if (e.key === 'Escape') setNewFolderName(null);
              }}
              placeholder={folderId ? 'New subfolder name' : 'New folder name'}
              className="flex-1 border border-sky-400 rounded-lg px-3 py-2 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void createFolder()}
              className="px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold cursor-pointer"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setNewFolderName(null)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-[11px] font-bold cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap mb-3">
          <button type="button" onClick={() => openFolder(null)} className="flex items-center gap-1 font-semibold hover:text-sky-600 cursor-pointer">
            <Home className="w-3 h-3" /> Image Manager
          </button>
          {searchMode && (
            <span className="font-semibold text-sky-600">
              Search results for “{search}” — click a folder to jump to it, or an image to {multiSelect ? 'tick it' : 'use it'}
            </span>
          )}
          {!searchMode && breadcrumb.map((f) => (
            <span key={f.id} className="flex items-center gap-1">
              <ChevronRight className="w-3 h-3" />
              <button type="button" onClick={() => openFolder(f.id)} className="font-semibold hover:text-sky-600 cursor-pointer">
                {f.name}
              </button>
            </span>
          ))}
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500 ml-1" />}
        </div>

        {loadError && (
          <div className="mb-3 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-[11px] text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
            <span className="font-bold">Image Manager could not load — this is an error, not an empty library.</span>{' '}
            {loadError}
          </div>
        )}

        <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
          {folders.map((f) => (
            <div key={f.id} className="relative text-center group">
              <button type="button" onClick={() => openFolder(f.id)} className="w-full cursor-pointer">
                <Folder className="w-12 h-12 mx-auto text-sky-500 fill-sky-400/70 group-hover:text-sky-600" strokeWidth={1} />
                {renaming?.kind === 'folder' && renaming.id === f.id ? (
                  renameInput
                ) : (
                  <span className="block text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">{f.name}</span>
                )}
                {searchMode && f.path && <span className="block text-[9px] text-slate-400 truncate">{f.path}</span>}
                {!searchMode && typeof f.file_count === 'number' && (
                  <span className="block text-[9px] text-slate-400">{f.file_count} image{f.file_count === 1 ? '' : 's'}</span>
                )}
              </button>
              {tileActions('folder', f.id, f.name)}
            </div>
          ))}
          {files.map((file) => {
            const item = toSelection(file);
            const isPicked = selected.has(item.url);
            return (
              <div key={file.id} className="relative text-center group">
                <button
                  type="button"
                  onClick={() => pickFile(file)}
                  className="w-full cursor-pointer"
                  title={multiSelect ? `${isPicked ? 'Untick' : 'Tick'} ${file.filename}` : `Use ${file.filename}`}
                  aria-pressed={multiSelect ? isPicked : undefined}
                >
                  <span className="relative block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={thumbUrl(file)}
                      alt={item.alt_text || file.filename}
                      className={`w-full h-16 object-contain rounded-lg bg-slate-50 dark:bg-slate-800 border group-hover:border-sky-500 ${
                        isPicked ? 'border-sky-500 ring-2 ring-sky-500/50' : 'border-slate-200 dark:border-slate-700'
                      }`}
                      loading="lazy"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (img.dataset.fallback !== '1') {
                          img.dataset.fallback = '1';
                          img.src = item.url;
                        }
                      }}
                    />
                    {multiSelect && (
                      <span
                        className={`absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded border ${
                          isPicked ? 'border-sky-600 bg-sky-600 text-white' : 'border-slate-300 bg-white/90 text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </span>
                  {renaming?.kind === 'file' && renaming.id === file.id ? (
                    renameInput
                  ) : (
                    <span className="block text-[10px] text-slate-500 truncate mt-0.5">{file.filename}</span>
                  )}
                  {searchMode && file.folder_path && <span className="block text-[9px] text-slate-400 truncate">{file.folder_path}</span>}
                </button>
                {tileActions('file', file.id, file.filename)}
              </div>
            );
          })}
          {!loadError && !loading && folders.length === 0 && files.length === 0 && (
            <p className="col-span-full text-center text-[11px] text-slate-400 py-10">
              {searchMode ? 'No folders or images match your search.' : 'This folder is empty — upload or drop a photo to store it here.'}
            </p>
          )}
        </div>

        {pages > 1 && (
          <div className="flex items-center justify-center gap-2 pt-4">
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1 text-[11px] font-bold rounded-lg border border-slate-300 dark:border-slate-600 disabled:opacity-40 cursor-pointer">
              PREV
            </button>
            <span className="text-[11px] text-slate-500">
              {page} / {pages}
            </span>
            <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="px-3 py-1 text-[11px] font-bold rounded-lg border border-slate-300 dark:border-slate-600 disabled:opacity-40 cursor-pointer">
              NEXT
            </button>
          </div>
        )}

        {multiSelect && (
          <div className="sticky bottom-0 mt-4 -mb-1 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-navy-900 pt-3">
            {selectedItems.length > 0 && (
              <div className="mb-3 flex max-h-28 flex-col gap-1.5 overflow-y-auto">
                {selectedItems.map((item) => (
                  <div key={item.url} className="flex items-center gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={/^\/api\/media\/\d+$/.test(item.url) ? `${item.url}?variant=thumb` : item.url}
                      alt=""
                      className="h-8 w-8 shrink-0 rounded-md border border-slate-200 object-contain dark:border-slate-700"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (img.dataset.fallback !== '1') {
                          img.dataset.fallback = '1';
                          img.src = item.url;
                        }
                      }}
                    />
                    <input
                      value={item.alt_text}
                      onChange={(e) =>
                        setSelected((prev) => {
                          const next = new Map(prev);
                          const cur = next.get(item.url);
                          if (cur) next.set(item.url, { ...cur, alt_text: e.target.value });
                          return next;
                        })
                      }
                      placeholder="Alt text"
                      title={`Alt text for ${item.filename}`}
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-[11px] text-slate-900 outline-none focus:border-sky-500 dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                    />
                    <button
                      type="button"
                      title={`Remove ${item.filename} from selection`}
                      onClick={() =>
                        setSelected((prev) => {
                          const next = new Map(prev);
                          next.delete(item.url);
                          return next;
                        })
                      }
                      className="shrink-0 p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                {selectedItems.length} selected
                {selectedItems.length > 0 && (
                  <button type="button" onClick={() => setSelected(new Map())} className="ml-2 font-semibold text-slate-400 hover:text-red-600 cursor-pointer">
                    Clear
                  </button>
                )}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-600 text-[11px] font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedItems.length === 0}
                  onClick={confirmMulti}
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-40"
                >
                  Add {selectedItems.length || ''} image{selectedItems.length === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
