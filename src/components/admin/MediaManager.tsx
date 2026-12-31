'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowUp, Award, Check, ChevronRight, Clock, Copy, CopyPlus, Download,
  ExternalLink, Eye, EyeOff, FileDown, Folder, FolderInput, FolderOpen, FolderPlus,
  GalleryHorizontal, HardDrive, Home, Image as ImageIcon, Layers, LayoutGrid, List,
  Loader2, Megaphone, Newspaper, Package, Pencil, RefreshCw, Replace, RotateCcw,
  Search, Sparkles, Tag, Trash2, Undo2, Upload, Wand2, X,
} from 'lucide-react';
import { adminAlert } from '@/lib/admin-events';

/* ------------------------------------------------------------------ types */

type Raw = Record<string, any>;

interface MediaFolderItem {
  id: number;
  name: string;
  slug?: string;
  parent_id?: number | null;
  file_count?: number;
  child_count?: number;
  path?: string;
  section?: string;
}

interface MediaFileItem {
  id: number;
  filename: string;
  originalFilename?: string;
  optimizedFilename?: string;
  mimeType?: string;
  format?: string;
  sizeBytes?: number;
  originalSizeBytes?: number;
  optimizedSizeBytes?: number;
  width?: number | null;
  height?: number | null;
  folderId?: number | null;
  folderPath?: string;
  altText?: string;
  url: string;
  originalUrl?: string;
  optimizedUrl?: string;
  thumbUrl?: string;
  status?: string;
  usageCount?: number;
  usedIn?: string;
  productName?: string;
  productId?: number | string;
  sku?: string;
  categoryName?: string;
  brandName?: string;
  section?: string;
  variants?: number;
  webpReady?: boolean;
  servedFormat?: string;
  compressionPercent?: number;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string;
  raw: Raw;
}

interface Stats {
  totalImages?: number;
  totalStorage?: number;
  storageSaved?: number;
  variants?: number;
  pending?: number;
  failed?: number;
  unused?: number;
  noAlt?: number;
  byFormat?: Array<{ format: string; count: number; size?: number }>;
}

interface UploadItem {
  key: string;
  name: string;
  progress: number;
  status: 'uploading' | 'processing' | 'done' | 'failed';
  error?: string;
}

type Section =
  | 'all' | 'product' | 'category' | 'brand' | 'banners' | 'sliders'
  | 'logos' | 'blog' | 'general' | 'recent' | 'unused' | 'trash';

const SECTIONS: Array<{ key: Section; label: string; icon: React.ElementType }> = [
  { key: 'all', label: 'All Media', icon: LayoutGrid },
  { key: 'product', label: 'Products', icon: Package },
  { key: 'category', label: 'Categories', icon: Layers },
  { key: 'brand', label: 'Brands', icon: Tag },
  { key: 'banners', label: 'Banners', icon: Megaphone },
  { key: 'sliders', label: 'Sliders', icon: GalleryHorizontal },
  { key: 'logos', label: 'Logos', icon: Award },
  { key: 'blog', label: 'Blog', icon: Newspaper },
  { key: 'general', label: 'General', icon: FolderOpen },
  { key: 'recent', label: 'Recent', icon: Clock },
  { key: 'unused', label: 'Unused', icon: EyeOff },
  { key: 'trash', label: 'Trash', icon: Trash2 },
];

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name_asc', label: 'Name A–Z' },
  { value: 'name_desc', label: 'Name Z–A' },
  { value: 'size_desc', label: 'Largest first' },
  { value: 'size_asc', label: 'Smallest first' },
];
const FORMATS = ['', 'webp', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'avif'];
const STATUSES = ['', 'ready', 'processing', 'pending', 'failed', 'trashed'];
const USAGES = [
  { value: '', label: 'Any usage' },
  { value: 'used', label: 'Used' },
  { value: 'unused', label: 'Unused' },
  { value: 'no_alt', label: 'Missing alt text' },
];

/* ------------------------------------------------------- defensive parsing */

const num = (...vals: any[]): number | undefined => {
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
};
const str = (...vals: any[]): string | undefined => {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v;
    if (typeof v === 'number') return String(v);
  }
  return undefined;
};

function normalizeFile(r: Raw): MediaFileItem {
  const id = num(r.id) ?? 0;
  const url = str(r.optimized_url, r.url, r.file_url, r.path) || `/api/media/${id}`;
  const mime = str(r.mime_type, r.mimeType, r.content_type);
  const format =
    str(r.format, r.extension, r.ext) ||
    (mime ? mime.split('/')[1] : undefined) ||
    (str(r.filename)?.split('.').pop() || undefined);
  const originalSize = num(r.original_size_bytes, r.original_size, r.source_size_bytes);
  const optimizedSize = num(r.optimized_size_bytes, r.optimized_size, r.size_bytes, r.file_size, r.size);
  let compression = num(r.compression_percent, r.compression_pct, r.savings_percent, r.saved_percent);
  if (compression === undefined && originalSize && optimizedSize && originalSize > optimizedSize) {
    compression = Math.round((1 - optimizedSize / originalSize) * 100);
  }
  const variantsRaw = r.variants ?? r.variant_count ?? r.variants_count;
  return {
    id,
    filename: str(r.filename, r.name, r.optimized_filename, r.original_filename) || `media-${id}`,
    originalFilename: str(r.original_filename, r.original_name, r.source_filename),
    optimizedFilename: str(r.optimized_filename, r.optimized_name),
    mimeType: mime,
    format: format?.toLowerCase().replace('jpeg', 'jpg'),
    sizeBytes: num(r.size_bytes, r.file_size, r.size),
    originalSizeBytes: originalSize,
    optimizedSizeBytes: optimizedSize,
    width: num(r.width, r.optimized_width, r.original_width) ?? null,
    height: num(r.height, r.optimized_height, r.original_height) ?? null,
    folderId: num(r.folder_id, r.folderId) ?? null,
    folderPath: str(r.folder_path, r.folderPath, r.folder_name),
    altText: str(r.alt_text, r.altText, r.alt),
    url,
    originalUrl: str(r.original_url, r.source_url),
    optimizedUrl: str(r.optimized_url),
    thumbUrl: str(r.thumb_url, r.thumbnail_url, r.thumbnail, r.thumb),
    status: str(r.status, r.processing_status, r.state)?.toLowerCase(),
    usageCount: num(r.usage_count, r.used_count, r.usage, r.references),
    usedIn: str(r.used_in, r.usedIn, r.usage_label),
    productName: str(r.product_name, r.product?.name),
    productId: r.product_id ?? r.product?.id,
    sku: str(r.sku, r.product_sku, r.product?.sku),
    categoryName: str(r.category_name, r.category?.name),
    brandName: str(r.brand_name, r.brand?.name),
    section: str(r.section, r.type, r.kind),
    variants: Array.isArray(variantsRaw) ? variantsRaw.length : num(variantsRaw),
    webpReady: typeof r.webp_ready === 'boolean' ? r.webp_ready : undefined,
    servedFormat: str(r.served_format),
    compressionPercent: compression,
    createdAt: str(r.created_at, r.createdAt, r.uploaded_at),
    updatedAt: str(r.updated_at, r.updatedAt),
    deletedAt: str(r.deleted_at, r.deletedAt, r.trashed_at),
    raw: r,
  };
}

function normalizeFolder(r: Raw): MediaFolderItem {
  return {
    id: num(r.id) ?? 0,
    name: str(r.name, r.title, r.slug) || 'Folder',
    slug: str(r.slug),
    parent_id: num(r.parent_id, r.parentId) ?? null,
    file_count: num(r.file_count, r.files_count, r.media_count, r.count),
    child_count: num(r.child_count, r.children_count, r.subfolder_count),
    path: str(r.path, r.folder_path),
    section: str(r.section),
  };
}

function normalizeStats(r: Raw | null | undefined): Stats | null {
  if (!r || typeof r !== 'object') return null;
  const s: Raw = (r.stats as Raw) || r;
  let byFormat: Stats['byFormat'];
  const bf = s.by_format ?? s.byFormat ?? s.formats;
  if (Array.isArray(bf)) {
    byFormat = bf
      .map((x: any) => ({
        format: str(x.format, x.name, x.ext) || '?',
        count: num(x.count, x.total) ?? 0,
        size: num(x.size_bytes, x.size, x.storage),
      }))
      .filter((x) => x.count > 0);
  } else if (bf && typeof bf === 'object') {
    byFormat = Object.entries(bf).map(([format, v]: [string, any]) => ({
      format,
      count: typeof v === 'object' ? num(v.count, v.total) ?? 0 : num(v) ?? 0,
      size: typeof v === 'object' ? num(v.size_bytes, v.size) : undefined,
    })).filter((x) => x.count > 0);
  }
  const stats: Stats = {
    totalImages: num(s.total_images, s.totalImages, s.total_files, s.total, s.images),
    totalStorage: num(s.total_storage_bytes, s.total_storage, s.storage_bytes, s.total_size_bytes, s.total_size),
    storageSaved: num(s.storage_saved_bytes, s.storage_saved, s.saved_bytes, s.bytes_saved),
    variants: num(s.total_variants, s.variants, s.variant_count),
    pending: num(s.pending, s.pending_count, s.processing, s.processing_count),
    failed: num(s.failed, s.failed_count, s.errors),
    unused: num(s.unused, s.unused_count),
    noAlt: num(s.no_alt, s.no_alt_count, s.missing_alt, s.missing_alt_count),
    byFormat: byFormat?.length ? byFormat : undefined,
  };
  return Object.values(stats).some((v) => v !== undefined) ? stats : null;
}

/* ------------------------------------------------------------------ helpers */

function formatSize(bytes?: number | null) {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
function formatDate(v?: string) {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toLocaleString();
}
const thumbSrc = (f: MediaFileItem) =>
  f.thumbUrl || `${f.url}${f.url.includes('?') ? '&' : '?'}variant=thumb&format=webp`;
const isTrashed = (f: MediaFileItem, section: Section) =>
  section === 'trash' || Boolean(f.deletedAt) || f.status === 'trashed' || f.status === 'deleted';
const isFailed = (f: MediaFileItem) => f.status === 'failed' || f.status === 'error';
const isProcessing = (f: MediaFileItem) =>
  f.status === 'processing' || f.status === 'pending' || f.status === 'queued';

async function apiJson(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: Raw }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    let data: Raw = {};
    try { data = await res.json(); } catch { /* non-JSON (legacy 404 page) */ }
    if (!res.ok && !data.error) data = { ...data, error: `Media API error (HTTP ${res.status} on ${url}) — server returned a non-JSON error page; check the terminal running npm run start.` };
    return { ok: res.ok && data.success !== false, status: res.status, data };
  } catch (err: any) {
    const timedOut = err?.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: {
        error: timedOut
          ? `Media API timed out after 30s (${url}). The server/database is overloaded or a query is stuck — check the terminal running npm run start for the slow query, then press Refresh.`
          : `Media API connection failed (${url}: ${err?.message || 'network error'}). The server process is not responding — it crashed, is restarting, or is still building. Check the terminal running npm run start, wait for Ready, then press Refresh.`,
      },
    };
  } finally {
    window.clearTimeout(timer);
  }
}
const jsonInit = (method: string, body: Raw): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const btn =
  'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer whitespace-nowrap transition-colors';
const btnPrimary =
  'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-brand-400 hover:bg-brand-500 text-white dark:text-navy-950 shadow-md disabled:opacity-40 cursor-pointer whitespace-nowrap transition-colors';
const btnDanger =
  'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40 cursor-pointer whitespace-nowrap transition-colors';
const inputCls =
  'border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-xs bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-400/50';
const selectCls = `${inputCls} cursor-pointer`;

/* ---------------------------------------------------------------- component */

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  secondaryLabel?: string;
  onSecondary?: () => void | Promise<void>;
}
interface TextDialogState {
  title: string;
  label: string;
  initial: string;
  placeholder?: string;
  submitLabel: string;
  onSubmit: (value: string) => void | Promise<void>;
}

export default function MediaManager() {
  const [section, setSection] = useState<Section>('all');
  const [folderId, setFolderId] = useState<number | null>(null);
  const [breadcrumb, setBreadcrumb] = useState<MediaFolderItem[]>([]);
  const [folders, setFolders] = useState<MediaFolderItem[]>([]);
  const [knownFolders, setKnownFolders] = useState<Map<number, MediaFolderItem>>(new Map());
  const [files, setFiles] = useState<MediaFileItem[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [format, setFormat] = useState('');
  const [status, setStatus] = useState('');
  const [usage, setUsage] = useState('');
  const [sort, setSort] = useState('newest');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [selectedFolders, setSelectedFolders] = useState<Set<number>>(new Set());
  const [activeId, setActiveId] = useState<number | null>(null);
  const [altDraft, setAltDraft] = useState('');
  const [savingAlt, setSavingAlt] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [textDialog, setTextDialog] = useState<TextDialogState | null>(null);
  const [textValue, setTextValue] = useState('');
  const [moveIds, setMoveIds] = useState<number[] | null>(null);
  const [moveFolderId, setMoveFolderId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [fillingAlt, setFillingAlt] = useState(false);
  const [organizing, setOrganizing] = useState(false);
  const [cleaningUnused, setCleaningUnused] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<MediaFileItem | null>(null);

  const active = useMemo(() => files.find((f) => f.id === activeId) || null, [files, activeId]);
  const inTrash = section === 'trash';
  const searching = Boolean(search);

  useEffect(() => {
    const saved = window.localStorage.getItem('media-manager-view');
    if (saved === 'list' || saved === 'grid') setView(saved);
  }, []);
  useEffect(() => {
    window.localStorage.setItem('media-manager-view', view);
  }, [view]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setAltDraft(active?.altText || '');
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const rememberFolders = useCallback((list: MediaFolderItem[]) => {
    if (!list.length) return;
    setKnownFolders((prev) => {
      const next = new Map(prev);
      list.forEach((f) => next.set(f.id, f));
      return next;
    });
  }, []);

  const loadStats = useCallback(async () => {
    const { ok, data } = await apiJson('/api/admin/media/stats');
    if (ok) {
      const s = normalizeStats(data);
      if (s) setStats(s);
    }
    // Absent stats endpoint: cards simply stay hidden.
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    params.set('section', section);
    params.set('page', String(page));
    params.set('sort', sort);
    params.set('per_page', '48');
    if (folderId) {
      params.set('folderId', String(folderId));
      params.set('folder_id', String(folderId)); // legacy param name
    }
    if (search) params.set('search', search);
    if (format) params.set('format', format);
    if (status) params.set('status', status);
    if (usage) params.set('usage', usage);
    let { ok, status: httpStatus, data } = await apiJson(`/api/admin/media?${params.toString()}`);
    if (!ok && httpStatus === 0) {
      // One automatic retry: a restarting/compiling server drops the
      // first fetch; the second usually lands.
      await new Promise((r) => window.setTimeout(r, 1500));
      ({ ok, status: httpStatus, data } = await apiJson(`/api/admin/media?${params.toString()}`));
    }
    if (!ok) {
      // Never render a DB failure as "folder is empty".
      const message = [data.error || `Failed to load media (HTTP ${httpStatus})`, data.hint]
        .filter(Boolean)
        .join(' ');
      setLoadError(message);
      adminAlert({ type: 'error', title: 'Image Manager could not load', message });
    } else {
      setLoadError(null);
      const folderList = (Array.isArray(data.folders) ? data.folders : []).map(normalizeFolder);
      const crumbs = (Array.isArray(data.breadcrumb) ? data.breadcrumb : []).map(normalizeFolder);
      const fileList = (Array.isArray(data.files) ? data.files : []).map(normalizeFile);
      setFolders(folderList);
      setBreadcrumb(crumbs);
      setFiles(fileList);
      rememberFolders([...folderList, ...crumbs]);
      const totalCount = num(data.total, data.total_files, data.count) ?? fileList.length;
      setTotal(totalCount);
      const perPage = num(data.per_page, data.perPage, data.limit, data.page_size) ?? 24;
      setPages(num(data.pages, data.total_pages) ?? Math.max(1, Math.ceil(totalCount / perPage)));
      const embedded = normalizeStats(data.stats ? { stats: data.stats } : null);
      if (embedded) setStats(embedded);
      void loadStats();
      setSelected(new Set());
      setSelectedFolders(new Set());
      setActiveId((prev) => (prev && fileList.some((f) => f.id === prev) ? prev : null));
    }
    setLoading(false);
  }, [section, folderId, search, page, sort, format, status, usage, rememberFolders, loadStats]);

  useEffect(() => { void load(); }, [load]);
  // Stats are lazy: load() triggers them after the list succeeds, so
  // the heavy stats scan never competes with the list request.

  const refresh = useCallback(async () => {
    await load();
    void loadStats();
  }, [load, loadStats]);

  /* ---------------------------------------------------------- navigation */

  const openSection = (s: Section) => {
    setSection(s);
    setFolderId(null);
    setPage(1);
    setActiveId(null);
    setSelected(new Set());
    setSelectedFolders(new Set());
  };
  const openFolder = (id: number | null) => {
    if (section !== 'all' && section !== 'general') setSection('all');
    setFolderId(id);
    setPage(1);
    setSearch('');
    setSearchInput('');
    setActiveId(null);
  };
  const goUp = () => {
    if (breadcrumb.length === 0) return;
    openFolder(breadcrumb.length >= 2 ? breadcrumb[breadcrumb.length - 2].id : null);
  };

  const toggleSelect = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const toggleFolderSelect = (id: number) =>
    setSelectedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const allPageSelected = files.length > 0 && files.every((f) => selected.has(f.id));
  const toggleSelectAll = () =>
    setSelected(allPageSelected ? new Set() : new Set(files.map((f) => f.id)));

  /* ------------------------------------------------------------- mutations
     New contract first, legacy endpoints as fallback so the UI keeps
     working before / after the API upgrade lands. */

  const patchFile = useCallback(async (id: number, body: Raw): Promise<{ ok: boolean; error?: string }> => {
    let r = await apiJson(`/api/admin/media/${id}`, jsonInit('PATCH', body));
    if (!r.ok && [0, 404, 405].includes(r.status)) {
      r = await apiJson(`/api/admin/media?id=${id}`, jsonInit('PATCH', body));
    }
    if (!r.ok && [0, 404, 405].includes(r.status) && (body.filename || body.name)) {
      // Legacy rename: PUT {kind:'file', id, name}
      r = await apiJson('/api/admin/media', jsonInit('PUT', {
        kind: 'file', id, name: body.filename || body.name,
      }));
    }
    return { ok: r.ok, error: r.data.error };
  }, []);

  const deleteFile = useCallback(async (id: number, permanent: boolean): Promise<{ ok: boolean; error?: string }> => {
    const mode = permanent ? 'permanent' : 'trash';
    let r = await apiJson(`/api/admin/media/${id}?mode=${mode}${permanent ? '&permanent=1' : ''}`, { method: 'DELETE' });
    if (!r.ok && [0, 404, 405].includes(r.status)) {
      r = await apiJson(`/api/admin/media?id=${id}&mode=${mode}${permanent ? '&permanent=1' : ''}`, { method: 'DELETE' });
    }
    if (!r.ok && permanent && [0, 404, 405].includes(r.status)) {
      // Legacy hard delete — only ever used for permanent deletion, never
      // as a silent substitute for "move to trash".
      r = await apiJson(`/api/admin/media?file_id=${id}`, { method: 'DELETE' });
    }
    return { ok: r.ok, error: r.data.error };
  }, []);

  const fileAction = useCallback(
    async (id: number, action: 'restore' | 'duplicate' | 'optimize' | 'retry'): Promise<{ ok: boolean; error?: string }> => {
      let r = await apiJson(`/api/admin/media/${id}/${action}`, jsonInit('POST', { id, action }));
      if (!r.ok && [0, 404, 405].includes(r.status)) {
        r = await apiJson(`/api/admin/media/${action}`, jsonInit('POST', { id, ids: [id], action }));
      }
      if (!r.ok && action === 'restore') {
        const p = await patchFile(id, { action: 'restore', status: 'active', deleted_at: null });
        if (p.ok) return p;
      }
      if (!r.ok && [0, 404, 405].includes(r.status)) {
        r = await apiJson('/api/admin/media/bulk', jsonInit('POST', { action, ids: [id], file_ids: [id] }));
      }
      return { ok: r.ok, error: r.data.error };
    },
    [patchFile]
  );

  const bulk = useCallback(
    async (action: string, ids: number[], extra: Raw = {}): Promise<{ ok: boolean; error?: string; done: number }> => {
      if (!ids.length) return { ok: false, done: 0 };
      const r = await apiJson('/api/admin/media/bulk', jsonInit('POST', {
        action, ids, file_ids: ids, ...extra,
      }));
      if (r.ok) return { ok: true, done: num(r.data.updated, r.data.deleted, r.data.count) ?? ids.length };
      if (![0, 404, 405].includes(r.status)) return { ok: false, error: r.data.error, done: 0 };
      // Bulk endpoint not there yet — fall back to per-file calls.
      let done = 0;
      let lastError: string | undefined;
      for (const id of ids) {
        let res: { ok: boolean; error?: string } = { ok: false };
        if (action === 'delete' || action === 'trash') res = await deleteFile(id, false);
        else if (action === 'permanent_delete' || action === 'force_delete') res = await deleteFile(id, true);
        else if (action === 'move') res = await patchFile(id, { folder_id: extra.folder_id ?? null, folderId: extra.folder_id ?? null });
        else if (action === 'alt' || action === 'set_alt') res = await patchFile(id, { alt_text: extra.alt_text, alt: extra.alt_text });
        else if (['restore', 'duplicate', 'optimize', 'retry'].includes(action)) {
          res = await fileAction(id, action as 'restore' | 'duplicate' | 'optimize' | 'retry');
        }
        if (res.ok) done++; else lastError = res.error;
      }
      return { ok: done > 0, error: lastError, done };
    },
    [deleteFile, patchFile, fileAction]
  );

  const runBulk = async (action: string, ids: number[], extra: Raw, successTitle: string) => {
    setBusy(true);
    const res = await bulk(action, ids, extra);
    setBusy(false);
    if (res.ok) {
      adminAlert({ type: 'success', title: successTitle, message: `${res.done} image(s) updated.` });
      setActiveId(null);
      void refresh();
    } else {
      adminAlert({
        type: 'error', title: 'Action failed',
        message: res.error || 'The media API does not support this action yet.',
      });
    }
  };

  const askDeleteFiles = (ids: number[], permanent: boolean) => {
    if (!ids.length) return;
    setConfirm({
      title: permanent ? 'Delete permanently?' : 'Move to trash?',
      message: permanent
        ? `${ids.length} image(s) will be permanently deleted, including all variants. This cannot be undone.`
        : `${ids.length} image(s) will move to Trash. You can restore them from the Trash section.`,
      confirmLabel: permanent ? 'Delete permanently' : 'Move to trash',
      danger: true,
      onConfirm: () =>
        runBulk(permanent ? 'permanent_delete' : 'trash', ids, {},
          permanent ? 'Deleted permanently' : 'Moved to trash'),
    });
  };

  const deleteFolder = async (folder: MediaFolderItem) => {
    const r = await apiJson(`/api/admin/media?folder_id=${folder.id}`, { method: 'DELETE' });
    if (r.ok) {
      adminAlert({ type: 'success', title: 'Folder deleted', message: folder.name });
      void refresh();
    } else {
      adminAlert({ type: 'error', title: 'Could not delete folder', message: r.data.error });
    }
  };
  const askDeleteFolder = (folder: MediaFolderItem) =>
    setConfirm({
      title: 'Delete folder?',
      message: `“${folder.name}” will be deleted. Only empty folders can be deleted — move its images and subfolders first if needed.`,
      confirmLabel: 'Delete folder',
      danger: true,
      onConfirm: () => deleteFolder(folder),
    });

  const openTextDialog = (d: TextDialogState) => {
    setTextValue(d.initial);
    setTextDialog(d);
  };

  const askCreateFolder = () =>
    openTextDialog({
      title: 'New folder', label: 'Folder name', initial: '', placeholder: 'e.g. Graphics Cards',
      submitLabel: 'Create folder',
      onSubmit: async (name) => {
        const r = await apiJson('/api/admin/media', jsonInit('POST', {
          action: 'create_folder', name, parent_id: folderId, parentId: folderId,
          ...(section !== 'all' && section !== 'recent' && section !== 'unused' && section !== 'trash'
            ? { section } : {}),
        }));
        if (r.ok) {
          adminAlert({ type: 'success', title: 'Folder created', message: name });
          void refresh();
        } else {
          adminAlert({ type: 'error', title: 'Could not create folder', message: r.data.error });
        }
      },
    });

  const askRenameFolder = (folder: MediaFolderItem) =>
    openTextDialog({
      title: 'Rename folder', label: 'Folder name', initial: folder.name, submitLabel: 'Rename',
      onSubmit: async (name) => {
        let r = await apiJson(`/api/admin/media/folders/${folder.id}`, jsonInit('PATCH', { name }));
        if (!r.ok && [0, 404, 405].includes(r.status)) {
          r = await apiJson('/api/admin/media', jsonInit('PUT', { kind: 'folder', id: folder.id, name }));
        }
        if (r.ok) {
          adminAlert({ type: 'success', title: 'Folder renamed', message: name });
          void refresh();
        } else {
          adminAlert({ type: 'error', title: 'Could not rename folder', message: r.data.error });
        }
      },
    });

  const askRenameFile = (file: MediaFileItem) =>
    openTextDialog({
      title: 'Rename image', label: 'Filename', initial: file.filename, submitLabel: 'Rename',
      onSubmit: async (name) => {
        const res = await patchFile(file.id, { filename: name, name });
        if (res.ok) {
          adminAlert({ type: 'success', title: 'Image renamed', message: name });
          void refresh();
        } else {
          adminAlert({ type: 'error', title: 'Could not rename image', message: res.error });
        }
      },
    });

  const saveAlt = async () => {
    if (!active) return;
    setSavingAlt(true);
    const res = await patchFile(active.id, { alt_text: altDraft, alt: altDraft });
    setSavingAlt(false);
    if (res.ok) {
      adminAlert({ type: 'success', title: 'Alt text saved', message: active.filename });
      setFiles((prev) => prev.map((f) => (f.id === active.id ? { ...f, altText: altDraft } : f)));
      void loadStats();
    } else {
      adminAlert({ type: 'error', title: 'Could not save alt text', message: res.error || 'Not supported by the media API yet.' });
    }
  };

  /** Preview the missing-alt count, confirm, then write all of them. */
  const askFillMissingAlt = async () => {
    setFillingAlt(true);
    const preview = await apiJson('/api/admin/media/fill-alt');
    setFillingAlt(false);
    if (!preview.ok) {
      adminAlert({
        type: 'error', title: 'Could not check missing alt text',
        message: [preview.data.error, preview.data.hint].filter(Boolean).join(' '),
      });
      return;
    }
    const missing = num(preview.data.missing) ?? 0;
    if (!missing) {
      adminAlert({ type: 'success', title: 'No missing alt text', message: 'Every image already has alt text.' });
      void loadStats();
      return;
    }
    const samples = Array.isArray(preview.data.samples) ? preview.data.samples : [];
    const sampleText = samples
      .map((s: Raw) => `“${s.alt_text}”`)
      .filter(Boolean)
      .join(', ');
    setConfirm({
      title: 'Write missing alt text?',
      message:
        `${missing.toLocaleString()} image(s) have no alt text. Alt will be written from the linked ` +
        `product (with brand/category), otherwise from the cleaned filename/folder. Existing alt ` +
        `text is not changed.${sampleText ? ` Examples: ${sampleText}.` : ''}`,
      confirmLabel: `Write ${missing.toLocaleString()} alt text`,
      onConfirm: async () => {
        setFillingAlt(true);
        const res = await apiJson('/api/admin/media/fill-alt', jsonInit('POST', {}));
        setFillingAlt(false);
        if (res.ok) {
          const updated = num(res.data.updated) ?? 0;
          const remaining = num(res.data.remaining) ?? 0;
          adminAlert({
            type: 'success', title: 'Missing alt text written',
            message: `${updated.toLocaleString()} image(s) updated${remaining ? `, ${remaining.toLocaleString()} still missing` : ''}.`,
          });
          void refresh();
        } else {
          adminAlert({
            type: 'error', title: 'Could not write alt text',
            message: [res.data.error, res.data.hint].filter(Boolean).join(' '),
          });
        }
      },
    });
  };

  /** Preview folder allocation, confirm, then re-file every image. */
  const askOrganizeFolders = async () => {
    setOrganizing(true);
    const preview = await apiJson('/api/admin/media/organize');
    setOrganizing(false);
    if (!preview.ok) {
      adminAlert({
        type: 'error', title: 'Could not check image folders',
        message: [preview.data.error, preview.data.hint].filter(Boolean).join(' '),
      });
      return;
    }
    const toMove = num(preview.data.toMove) ?? 0;
    if (!toMove) {
      adminAlert({ type: 'success', title: 'Folders already organized', message: 'Every image is already in its allocated folder.' });
      return;
    }
    const byTarget = preview.data.byTarget && typeof preview.data.byTarget === 'object'
      ? Object.entries(preview.data.byTarget).map(([k, v]) => `${k}: ${Number(v).toLocaleString()}`).join(', ')
      : '';
    setConfirm({
      title: 'Organize image folders?',
      message:
        `${toMove.toLocaleString()} image(s) will move to their allocated folder — product images to ` +
        `Products/category/brand/product, category images to Categories, brand logos to Brands, ` +
        `banners/blog/logos/general likewise.${byTarget ? ` (${byTarget})` : ''} ` +
        `Image URLs do not change, and manually filed images with no owner stay where they are.`,
      confirmLabel: `Organize ${toMove.toLocaleString()} images`,
      onConfirm: async () => {
        setOrganizing(true);
        const res = await apiJson('/api/admin/media/organize', jsonInit('POST', {}));
        setOrganizing(false);
        if (res.ok) {
          adminAlert({
            type: 'success', title: 'Image folders organized',
            message: `${(num(res.data.moved) ?? 0).toLocaleString()} image(s) moved to their allocated folder.`,
          });
          void refresh();
        } else {
          adminAlert({
            type: 'error', title: 'Could not organize folders',
            message: [res.data.error, res.data.hint].filter(Boolean).join(' '),
          });
        }
      },
    });
  };

  /** Preview unused images (zero references anywhere), confirm, then trash/delete. */
  const askRemoveUnused = async () => {
    setCleaningUnused(true);
    const preview = await apiJson('/api/admin/media/cleanup-unused');
    setCleaningUnused(false);
    if (!preview.ok) {
      adminAlert({
        type: 'error', title: 'Could not check unused images',
        message: [preview.data.error, preview.data.hint].filter(Boolean).join(' '),
      });
      return;
    }
    const unused = num(preview.data.unused) ?? 0;
    const protectedRecent = num(preview.data.protectedRecent) ?? 0;
    const graceDays = num(preview.data.graceDays) ?? 7;
    if (!unused) {
      adminAlert({
        type: 'success', title: 'No unused images',
        message: protectedRecent
          ? `${protectedRecent.toLocaleString()} unreferenced image(s) were uploaded or touched within the last ${graceDays} days, so they are kept for now — they become removable after that grace period if still unused.`
          : 'Every image is referenced somewhere on the site.',
      });
      return;
    }
    const totalBytes = num(preview.data.totalBytes) ?? 0;
    const samples = Array.isArray(preview.data.samples) ? preview.data.samples : [];
    const sampleText = samples
      .slice(0, 5)
      .map((f: Raw) => `${f.filename} (${formatSize(num(f.sizeBytes) ?? 0)})`)
      .join(', ');
    const canPermanent = Boolean(preview.data.permissions?.permanentDelete);
    const run = async (mode: 'trash' | 'delete') => {
      setCleaningUnused(true);
      const res = await apiJson('/api/admin/media/cleanup-unused', jsonInit('POST', { mode }));
      setCleaningUnused(false);
      if (res.ok) {
        const removed = num(res.data.removed) ?? 0;
        adminAlert({
          type: 'success',
          title: mode === 'delete' ? 'Unused images deleted' : 'Unused images moved to trash',
          message: `${removed.toLocaleString()} image(s), ${formatSize(num(res.data.removedBytes) ?? 0)}` +
            (mode === 'trash' ? ' — restore any of them from the Trash section.' : ' permanently removed.'),
        });
        setSelected(new Set());
        void refresh();
      } else {
        adminAlert({
          type: 'error', title: 'Could not remove unused images',
          message: [res.data.error, res.data.hint].filter(Boolean).join(' '),
        });
      }
    };
    setConfirm({
      title: 'Remove unused images?',
      message:
        `${unused.toLocaleString()} image(s) (${formatSize(totalBytes)}) are not referenced anywhere — ` +
        `every table was checked (${(num(preview.data.tablesScanned) ?? 0).toLocaleString()} tables, ` +
        `${(num(preview.data.columnsScanned) ?? 0).toLocaleString()} columns), so no product, category, ` +
        `brand, banner, page or setting uses them.${sampleText ? ` Largest: ${sampleText}.` : ''} ` +
        (protectedRecent
          ? `${protectedRecent.toLocaleString()} recently uploaded/touched image(s) are inside the ${graceDays}-day grace period and will be kept. `
          : '') +
        `Move to trash keeps them recoverable in the Trash section` +
        (canPermanent ? '; delete permanently cannot be undone.' : '.'),
      confirmLabel: `Move ${unused.toLocaleString()} to trash`,
      onConfirm: () => run('trash'),
      ...(canPermanent
        ? { secondaryLabel: 'Delete permanently', onSecondary: () => run('delete') }
        : {}),
    });
  };

  const copyUrl = async (file: MediaFileItem) => {
    const absolute = file.url.startsWith('http') ? file.url : `${window.location.origin}${file.url}`;
    try {
      await navigator.clipboard.writeText(absolute);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = absolute;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    adminAlert({ type: 'success', title: 'URL copied', message: absolute });
  };

  const downloadManifest = (ids: number[]) => {
    const rows = files.filter((f) => ids.includes(f.id));
    const header = 'id,filename,original_filename,format,width,height,size_bytes,original_size_bytes,alt_text,url,folder,product,sku,category,brand,status,created_at';
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((f) => [
      f.id, f.filename, f.originalFilename, f.format, f.width, f.height,
      f.optimizedSizeBytes ?? f.sizeBytes, f.originalSizeBytes, f.altText, f.url,
      f.folderPath, f.productName, f.sku, f.categoryName, f.brandName, f.status, f.createdAt,
    ].map(esc).join(','));
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `media-manifest-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const openMove = async (ids: number[]) => {
    setMoveIds(ids);
    setMoveFolderId('');
    // Pull root folders so the picker is useful even from deep sections.
    const { ok, data } = await apiJson('/api/admin/media?section=all&page=1');
    if (ok && Array.isArray(data.folders)) rememberFolders(data.folders.map(normalizeFolder));
  };

  /* ---------------------------------------------------------------- upload */

  const setUpload = (key: string, patch: Partial<UploadItem>) =>
    setUploads((prev) => prev.map((u) => (u.key === key ? { ...u, ...patch } : u)));

  /** Multipart upload with real progress (new contract). */
  const uploadMultipart = (file: File, key: string, replaceId?: number) =>
    new Promise<{ ok: boolean; status: number; data: Raw }>((resolve) => {
      const form = new FormData();
      form.append('file', file);
      if (folderId) {
        form.append('folderId', String(folderId));
        form.append('folder_id', String(folderId));
      }
      if (!['all', 'recent', 'unused', 'trash'].includes(section)) form.append('section', section);
      if (replaceId) form.append('replace_id', String(replaceId));
      const xhr = new XMLHttpRequest();
      xhr.open('POST', replaceId ? `/api/admin/media/${replaceId}/replace` : '/api/admin/media');
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) setUpload(key, { progress: Math.round((e.loaded / e.total) * 100) });
      };
      xhr.onload = () => {
        let data: Raw = {};
        try { data = JSON.parse(xhr.responseText); } catch { /* legacy */ }
        resolve({ ok: xhr.status >= 200 && xhr.status < 300 && data.success !== false, status: xhr.status, data });
      };
      xhr.onerror = () => resolve({ ok: false, status: 0, data: {} });
      xhr.send(form);
    });

  /** Legacy JSON dataUrl upload — fallback while the multipart API lands. */
  const uploadLegacy = async (file: File): Promise<{ ok: boolean; error?: string }> => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const r = await apiJson('/api/admin/media', jsonInit('POST', {
      action: 'upload', folder_id: folderId, filename: file.name, dataUrl,
      ...(!['all', 'recent', 'unused', 'trash'].includes(section) ? { section } : {}),
    }));
    return { ok: r.ok, error: r.data.error };
  };

  const handleFiles = async (list: FileList | File[] | null) => {
    const incoming = Array.from(list || []).filter((f) => f.type.startsWith('image/'));
    if (!incoming.length) {
      if (list && (list as FileList).length) {
        adminAlert({ type: 'warning', title: 'Images only', message: 'Only image files can be uploaded here.' });
      }
      return;
    }
    let done = 0;
    for (const file of incoming) {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random()}`;
      setUploads((prev) => [{ key, name: file.name, progress: 0, status: 'uploading' as const }, ...prev].slice(0, 12));
      let res = await uploadMultipart(file, key);
      // Legacy API parses the body as JSON and 500s on multipart — that
      // specific failure (not a real upload error) falls back to dataUrl.
      const legacyReject = res.status === 500 &&
        /json|unexpected token|multipart|formdata/i.test(res.data.error || '');
      if (!res.ok && ([0, 400, 404, 405, 415].includes(res.status) || legacyReject)) {
        setUpload(key, { progress: 100, status: 'processing' });
        const legacy = await uploadLegacy(file).catch(() => ({ ok: false, error: 'Upload failed' }));
        res = { ok: legacy.ok, status: legacy.ok ? 200 : 400, data: { error: legacy.error } };
      }
      if (res.ok) {
        done++;
        const returned = res.data.file || res.data;
        const st = str(returned.status, returned.processing_status)?.toLowerCase();
        setUpload(key, {
          progress: 100,
          status: st && ['processing', 'pending', 'queued'].includes(st) ? 'processing' : 'done',
        });
      } else {
        setUpload(key, { status: 'failed', error: res.data.error || 'Upload failed' });
        adminAlert({ type: 'error', title: 'Upload failed', message: res.data.error || file.name });
      }
    }
    if (done > 0) {
      adminAlert({ type: 'success', title: 'Upload complete', message: `${done} image(s) stored.` });
      void refresh();
      // Processing variants finish server-side; one delayed refresh picks
      // up ready status / thumbnails without polling forever.
      window.setTimeout(() => {
        setUploads((prev) => prev.map((u) => (u.status === 'processing' ? { ...u, status: 'done' } : u)));
        void load();
      }, 3000);
    }
    if (uploadRef.current) uploadRef.current.value = '';
  };

  const handleReplace = async (list: FileList | null) => {
    const file = list?.[0];
    const target = replaceTarget.current;
    if (!file || !target) return;
    const key = `replace-${target.id}-${Date.now()}`;
    setUploads((prev) => [{ key, name: `Replace ${target.filename}`, progress: 0, status: 'uploading' as const }, ...prev].slice(0, 12));
    let res = await uploadMultipart(file, key, target.id);
    if (!res.ok && [0, 404, 405].includes(res.status)) {
      // Try PATCH multipart on the file itself.
      const form = new FormData();
      form.append('file', file);
      form.append('action', 'replace');
      const r = await apiJson(`/api/admin/media/${target.id}`, { method: 'PATCH', body: form });
      res = { ok: r.ok, status: r.status, data: r.data };
    }
    setUpload(key, { progress: 100, status: res.ok ? 'done' : 'failed', error: res.data.error });
    if (res.ok) {
      adminAlert({ type: 'success', title: 'Image replaced', message: target.filename });
      void refresh();
    } else {
      adminAlert({ type: 'error', title: 'Replace failed', message: res.data.error || 'Not supported by the media API yet.' });
    }
    if (replaceRef.current) replaceRef.current.value = '';
    replaceTarget.current = null;
  };

  const singleAction = async (file: MediaFileItem, action: 'restore' | 'duplicate' | 'optimize' | 'retry') => {
    setBusy(true);
    const res = await fileAction(file.id, action);
    setBusy(false);
    if (res.ok) {
      adminAlert({
        type: 'success',
        title: { restore: 'Restored', duplicate: 'Duplicated', optimize: 'Optimization queued', retry: 'Retry queued' }[action],
        message: file.filename,
      });
      void refresh();
    } else {
      adminAlert({ type: 'error', title: 'Action failed', message: res.error || 'Not supported by the media API yet.' });
    }
  };

  /* ---------------------------------------------------------------- render */

  const pageNumbers = useMemo(() => {
    const nums: number[] = [];
    for (let n = 1; n <= pages; n++) {
      if (n === 1 || n === pages || Math.abs(n - page) <= 2) nums.push(n);
    }
    return nums;
  }, [pages, page]);

  const statCards: Array<{ label: string; value: string; icon: React.ElementType; tone?: string }> = [];
  if (stats) {
    if (stats.totalImages !== undefined) statCards.push({ label: 'Total images', value: stats.totalImages.toLocaleString(), icon: ImageIcon });
    if (stats.totalStorage !== undefined) statCards.push({ label: 'Storage used', value: formatSize(stats.totalStorage), icon: HardDrive });
    if (stats.storageSaved !== undefined) statCards.push({ label: 'Storage saved', value: formatSize(stats.storageSaved), icon: Sparkles, tone: 'text-emerald-500' });
    if (stats.variants !== undefined) statCards.push({ label: 'Variants', value: stats.variants.toLocaleString(), icon: Layers });
    if (stats.pending !== undefined) statCards.push({ label: 'Processing', value: stats.pending.toLocaleString(), icon: Loader2, tone: 'text-amber-500' });
    if (stats.failed !== undefined) statCards.push({ label: 'Failed', value: stats.failed.toLocaleString(), icon: AlertTriangle, tone: stats.failed ? 'text-rose-500' : undefined });
    if (stats.unused !== undefined) statCards.push({ label: 'Unused', value: stats.unused.toLocaleString(), icon: EyeOff });
    if (stats.noAlt !== undefined) statCards.push({ label: 'Missing alt', value: stats.noAlt.toLocaleString(), icon: Pencil, tone: stats.noAlt ? 'text-amber-500' : undefined });
  }

  const statusBadge = (f: MediaFileItem) => {
    if (isFailed(f)) return <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold">FAILED</span>;
    if (isProcessing(f)) return <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-bold">PROCESSING</span>;
    if (isTrashed(f, section)) return <span className="px-1.5 py-0.5 rounded bg-slate-600 text-white text-[9px] font-bold">TRASH</span>;
    return null;
  };

  const webpBadge = (f: MediaFileItem) => {
    if (f.servedFormat === 'svg' || f.servedFormat === 'gif' || f.format === 'svg' || f.format === 'gif') return null;
    if (isProcessing(f)) return <span className="px-1.5 py-0.5 rounded bg-amber-500 text-white text-[9px] font-bold">WEBP…</span>;
    if (f.webpReady || f.format === 'webp' || f.status === 'done' || f.status === 'completed')
      return <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold" title="Served as WebP automatically; original kept">WEBP ✓</span>;
    return <span className="px-1.5 py-0.5 rounded bg-slate-500 text-white text-[9px] font-bold" title="WebP variant not generated yet">NO WEBP</span>;
  };

  const thumb = (f: MediaFileItem, cls: string) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={thumbSrc(f)}
      alt={f.altText || f.filename}
      loading="lazy"
      className={cls}
      onError={(e) => {
        const el = e.currentTarget;
        if (!el.dataset.fallback) {
          el.dataset.fallback = '1';
          el.src = f.url;
        }
      }}
    />
  );

  return (
    <div
      className="relative space-y-4"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void handleFiles(e.dataTransfer.files);
      }}
    >
      {dragOver && (
        <div className="absolute inset-0 z-30 rounded-xl border-2 border-dashed border-brand-400 bg-brand-400/10 flex items-center justify-center pointer-events-none">
          <p className="text-sm font-bold text-brand-600 dark:text-brand-300 flex items-center gap-2">
            <Upload className="w-5 h-5" /> Drop images to upload{folderId ? ' to this folder' : ''}
          </p>
        </div>
      )}
      <input ref={uploadRef} type="file" accept="image/*" multiple className="hidden"
        onChange={(e) => void handleFiles(e.target.files)} />
      <input ref={replaceRef} type="file" accept="image/*" className="hidden"
        onChange={(e) => void handleReplace(e.target.files)} />

      {/* Storage stats — hidden gracefully until the stats endpoint exists */}
      {statCards.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
          {statCards.map((c) => (
            <div key={c.label} className="p-3 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-sm">
              <c.icon className={`w-4 h-4 ${c.tone || 'text-brand-500 dark:text-brand-400'}`} />
              <p className="mt-1.5 text-base font-bold text-slate-900 dark:text-white leading-none">{c.value}</p>
              <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">{c.label}</p>
            </div>
          ))}
          {stats?.byFormat && (
            <div className="p-3 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-sm col-span-2 sm:col-span-4 xl:col-span-8">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400 mb-1.5">By format</p>
              <div className="flex flex-wrap gap-1.5">
                {stats.byFormat.map((f) => (
                  <button key={f.format} onClick={() => { setFormat(f.format.toLowerCase()); setPage(1); }}
                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-brand-100 dark:hover:bg-slate-700 cursor-pointer">
                    {f.format.toUpperCase()} · {f.count.toLocaleString()}{f.size ? ` · ${formatSize(f.size)}` : ''}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Upload queue */}
      {uploads.length > 0 && (
        <div className="p-3 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Uploads</p>
            <button className="text-[11px] font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
              onClick={() => setUploads((prev) => prev.filter((u) => u.status === 'uploading' || u.status === 'processing'))}>
              Clear finished
            </button>
          </div>
          {uploads.map((u) => (
            <div key={u.key} className="flex items-center gap-3 text-xs">
              {u.status === 'done' ? <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                : u.status === 'failed' ? <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                : <Loader2 className="w-4 h-4 animate-spin text-brand-500 shrink-0" />}
              <span className="w-48 truncate font-medium text-slate-700 dark:text-slate-200" title={u.name}>{u.name}</span>
              <div className="flex-1 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div className={`h-full rounded-full transition-all ${u.status === 'failed' ? 'bg-rose-500' : 'bg-brand-400'}`}
                  style={{ width: `${u.status === 'uploading' ? u.progress : 100}%` }} />
              </div>
              <span className="w-28 text-right text-[11px] text-slate-400">
                {u.status === 'uploading' ? `${u.progress}%`
                  : u.status === 'processing' ? 'Processing…'
                  : u.status === 'failed' ? (u.error || 'Failed') : 'Done'}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col lg:flex-row gap-4 items-start">
        {/* Sections + folder tree */}
        <aside className="w-full lg:w-52 shrink-0 p-3 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          <p className="px-2 pb-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">Library</p>
          <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
            {SECTIONS.map((s) => (
              <button key={s.key} onClick={() => openSection(s.key)}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                  section === s.key
                    ? 'bg-brand-100 text-brand-700 dark:bg-brand-400 dark:text-navy-950'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}>
                <s.icon className="w-4 h-4 shrink-0" /> {s.label}
                {s.key === 'unused' && stats?.unused !== undefined && (
                  <span className="ml-auto text-[10px] opacity-70">{stats.unused}</span>
                )}
                {s.key === 'all' && stats?.totalImages !== undefined && (
                  <span className="ml-auto text-[10px] opacity-70">{stats.totalImages}</span>
                )}
              </button>
            ))}
          </nav>

          <div className="hidden lg:block mt-4 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between px-2 pb-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Folders</p>
              <button onClick={askCreateFolder} title="New folder"
                className="p-1 rounded-lg text-slate-400 hover:text-brand-500 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                <FolderPlus className="w-4 h-4" />
              </button>
            </div>
            <button onClick={() => openFolder(null)}
              className={`flex w-full items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                folderId === null && (section === 'all' || section === 'general')
                  ? 'text-brand-600 dark:text-brand-300 bg-brand-50 dark:bg-slate-800'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
              <Home className="w-3.5 h-3.5" /> Root
            </button>
            {breadcrumb.map((f, i) => (
              <button key={f.id} onClick={() => openFolder(f.id)}
                style={{ paddingLeft: `${10 + (i + 1) * 12}px` }}
                className={`flex w-full items-center gap-1.5 py-1.5 pr-2 rounded-lg text-xs font-semibold cursor-pointer truncate ${
                  f.id === folderId
                    ? 'text-brand-600 dark:text-brand-300 bg-brand-50 dark:bg-slate-800'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                <FolderOpen className="w-3.5 h-3.5 shrink-0" /> <span className="truncate">{f.name}</span>
              </button>
            ))}
            {folders.map((f) => (
              <div key={f.id} className="group flex items-center"
                style={{ paddingLeft: `${10 + (breadcrumb.length + 1) * 12}px` }}>
                <button onClick={() => openFolder(f.id)}
                  className="flex flex-1 min-w-0 items-center gap-1.5 py-1.5 pr-1 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                  <Folder className="w-3.5 h-3.5 shrink-0 text-sky-500" />
                  <span className="truncate">{f.name}</span>
                  {f.file_count !== undefined && <span className="text-[10px] text-slate-400">{f.file_count}</span>}
                </button>
                <button onClick={() => askRenameFolder(f)} title="Rename folder"
                  className="p-1 rounded text-slate-300 hover:text-brand-500 opacity-0 group-hover:opacity-100 cursor-pointer">
                  <Pencil className="w-3 h-3" />
                </button>
                <button onClick={() => askDeleteFolder(f)} title="Delete folder"
                  className="p-1 rounded text-slate-300 hover:text-rose-500 opacity-0 group-hover:opacity-100 cursor-pointer">
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
            {folders.length === 0 && breadcrumb.length === 0 && (
              <p className="px-2.5 py-1 text-[11px] text-slate-400">No subfolders here.</p>
            )}
          </div>
        </aside>

        {/* Main column */}
        <section className="flex-1 min-w-0 w-full p-4 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-sm">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <button onClick={goUp} disabled={breadcrumb.length === 0} className={btn} title="Up one level">
              <ArrowUp className="w-4 h-4" />
            </button>
            <button onClick={() => void refresh()} className={btn} title="Refresh">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button onClick={() => uploadRef.current?.click()} className={btnPrimary} disabled={inTrash}>
              <Upload className="w-4 h-4" /> Upload
            </button>
            <button onClick={askCreateFolder} className={btn}>
              <FolderPlus className="w-4 h-4" /> New folder
            </button>
            <button onClick={() => void askFillMissingAlt()} className={btn} disabled={fillingAlt || inTrash}
              title="Write alt text for every image that has none (from product, filename or folder)">
              {fillingAlt ? <Loader2 className="w-4 h-4 animate-spin" /> : <Pencil className="w-4 h-4" />}
              Write missing alt text{stats?.noAlt ? ` (${stats.noAlt.toLocaleString()})` : ''}
            </button>
            <button onClick={() => void askOrganizeFolders()} className={btn} disabled={organizing || inTrash}
              title="Move every image to its allocated folder (Products/category/brand, Categories, Brands, Banners…)">
              {organizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderInput className="w-4 h-4" />}
              Organize folders
            </button>
            <button onClick={() => void askRemoveUnused()} className={btn} disabled={cleaningUnused || inTrash}
              title="Find images not referenced anywhere (products, categories, brands, banners, pages, settings) and move them to trash">
              {cleaningUnused ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              Remove unused{stats?.unused ? ` (${stats.unused.toLocaleString()})` : ''}
            </button>
            <span className="hidden xl:inline text-[11px] text-slate-400">or drag &amp; drop images anywhere here</span>

            <div className="flex items-center ml-auto gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search filename, alt, SKU…"
                  className={`${inputCls} pl-8 w-52`} />
                {searchInput && (
                  <button onClick={() => setSearchInput('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select value={format} onChange={(e) => { setFormat(e.target.value); setPage(1); }} className={selectCls} title="Format">
                {FORMATS.map((f) => <option key={f} value={f}>{f ? f.toUpperCase() : 'All formats'}</option>)}
              </select>
              <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={selectCls} title="Status">
                {STATUSES.map((s) => <option key={s} value={s}>{s ? s[0].toUpperCase() + s.slice(1) : 'Any status'}</option>)}
              </select>
              <select value={usage} onChange={(e) => { setUsage(e.target.value); setPage(1); }} className={selectCls} title="Usage">
                {USAGES.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
              <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} className={selectCls} title="Sort">
                {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
              <div className="flex rounded-xl border border-slate-300 dark:border-slate-700 overflow-hidden">
                <button onClick={() => setView('grid')} title="Grid view"
                  className={`p-2 cursor-pointer ${view === 'grid' ? 'bg-brand-400 text-white dark:text-navy-950' : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                  <LayoutGrid className="w-4 h-4" />
                </button>
                <button onClick={() => setView('list')} title="List view"
                  className={`p-2 cursor-pointer ${view === 'list' ? 'bg-brand-400 text-white dark:text-navy-950' : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                  <List className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Breadcrumb */}
          <div className="flex items-center gap-1 text-xs py-3 text-slate-500 dark:text-slate-400 flex-wrap">
            <button onClick={() => openSection('all')} className="flex items-center gap-1 font-semibold hover:text-brand-500 cursor-pointer">
              <Home className="w-3.5 h-3.5" /> Image Manager
            </button>
            {section !== 'all' && (
              <span className="flex items-center gap-1">
                <ChevronRight className="w-3 h-3" />
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  {SECTIONS.find((s) => s.key === section)?.label}
                </span>
              </span>
            )}
            {breadcrumb.map((f) => (
              <span key={f.id} className="flex items-center gap-1">
                <ChevronRight className="w-3 h-3" />
                <button onClick={() => openFolder(f.id)} className="font-semibold hover:text-brand-500 cursor-pointer">{f.name}</button>
              </span>
            ))}
            <span className="ml-auto text-[11px]">
              {folders.length > 0 && `${folders.length} folders · `}{total.toLocaleString()} images
              {searching && <> matching “{search}”</>}
            </span>
          </div>

          {loadError && (
            <div className="mb-4 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
              <span className="font-bold">Image Manager could not load — this is an error, not an empty library.</span>{' '}
              {loadError}
            </div>
          )}

          {/* Bulk toolbar */}
          {(selected.size > 0 || selectedFolders.size > 0) && (
            <div className="sticky top-2 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-navy-900 dark:bg-slate-800 text-white px-3 py-2 shadow-sm">
              <span className="text-xs font-bold">
                {selected.size} image(s){selectedFolders.size > 0 && ` · ${selectedFolders.size} folder(s)`} selected
              </span>
              <button className="text-[11px] font-bold underline cursor-pointer" onClick={toggleSelectAll}>
                {allPageSelected ? 'Deselect page' : 'Select page'}
              </button>
              <button className="text-[11px] font-bold underline cursor-pointer"
                onClick={() => { setSelected(new Set()); setSelectedFolders(new Set()); }}>
                Clear
              </button>
              <span className="flex-1" />
              {selected.size > 0 && !inTrash && (
                <>
                  <button disabled={busy} onClick={() => void openMove(Array.from(selected))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold cursor-pointer disabled:opacity-40">
                    <FolderInput className="w-3.5 h-3.5" /> Move
                  </button>
                  <button disabled={busy} onClick={() => void runBulk('optimize', Array.from(selected), {}, 'Optimization queued')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold cursor-pointer disabled:opacity-40">
                    <Wand2 className="w-3.5 h-3.5" /> Optimize
                  </button>
                  <button disabled={busy}
                    onClick={() => openTextDialog({
                      title: 'Set alt text', label: `Alt text for ${selected.size} image(s)`, initial: '',
                      placeholder: 'Describe these images…', submitLabel: 'Save alt text',
                      onSubmit: (v) => runBulk('set_alt', Array.from(selected), { alt_text: v, alt: v }, 'Alt text saved'),
                    })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold cursor-pointer disabled:opacity-40">
                    <Pencil className="w-3.5 h-3.5" /> Alt text
                  </button>
                </>
              )}
              {selected.size > 0 && (
                <button onClick={() => downloadManifest(Array.from(selected))}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold cursor-pointer">
                  <FileDown className="w-3.5 h-3.5" /> Manifest CSV
                </button>
              )}
              {selected.size > 0 && inTrash && (
                <button disabled={busy} onClick={() => void runBulk('restore', Array.from(selected), {}, 'Restored')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-bold cursor-pointer disabled:opacity-40">
                  <Undo2 className="w-3.5 h-3.5" /> Restore
                </button>
              )}
              {selected.size > 0 && (
                <button disabled={busy} onClick={() => askDeleteFiles(Array.from(selected), inTrash)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-[11px] font-bold cursor-pointer disabled:opacity-40">
                  <Trash2 className="w-3.5 h-3.5" /> {inTrash ? 'Delete permanently' : 'Move to trash'}
                </button>
              )}
              {selectedFolders.size > 0 && (
                <button disabled={busy}
                  onClick={() => setConfirm({
                    title: 'Delete folders?',
                    message: `${selectedFolders.size} folder(s) will be deleted. Only empty folders can be deleted.`,
                    confirmLabel: 'Delete folders', danger: true,
                    onConfirm: async () => {
                      for (const id of Array.from(selectedFolders)) {
                        const f = folders.find((x) => x.id === id);
                        if (f) await deleteFolder(f);
                      }
                    },
                  })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-[11px] font-bold cursor-pointer disabled:opacity-40">
                  <Trash2 className="w-3.5 h-3.5" /> Delete folders
                </button>
              )}
            </div>
          )}

          {/* Folders + files */}
          {loading && files.length === 0 && folders.length === 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4 min-h-[240px]">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="animate-pulse">
                  <div className="h-28 rounded-xl bg-slate-100 dark:bg-slate-800" />
                  <div className="mt-2 h-3 rounded bg-slate-100 dark:bg-slate-800" />
                </div>
              ))}
            </div>
          ) : view === 'grid' ? (
            <div className={`grid grid-cols-2 sm:grid-cols-3 ${active ? 'xl:grid-cols-3 2xl:grid-cols-4' : 'xl:grid-cols-4 2xl:grid-cols-5'} gap-4 min-h-[240px] ${loading ? 'opacity-60' : ''}`}>
              {folders.map((f) => (
                <div key={`folder-${f.id}`} className="relative group rounded-xl border border-slate-200 dark:border-slate-700 hover:border-brand-400 transition-colors p-3 text-center">
                  <button onClick={() => openFolder(f.id)} className="w-full cursor-pointer" title={`Open ${f.name}`}>
                    <Folder className="w-14 h-14 mx-auto text-sky-500 fill-sky-400/70 group-hover:text-sky-600 transition-colors" strokeWidth={1} />
                    <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200 truncate px-1 mt-1">{f.name}</span>
                    <span className="block text-[10px] text-slate-400 truncate">
                      {searching && f.path ? f.path
                        : [f.child_count ? `${f.child_count} folders` : '', f.file_count ? `${f.file_count} images` : '']
                            .filter(Boolean).join(' · ') || 'empty'}
                    </span>
                  </button>
                  <input type="checkbox" checked={selectedFolders.has(f.id)}
                    onChange={() => toggleFolderSelect(f.id)}
                    className="absolute top-2 left-2 w-4 h-4 accent-brand-500 cursor-pointer" title="Select folder" />
                  <span className="absolute top-1.5 right-1.5 flex opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onClick={() => askRenameFolder(f)} title="Rename folder"
                      className="p-1 rounded bg-white/90 dark:bg-slate-800 text-slate-500 hover:text-brand-500 cursor-pointer">
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={() => askDeleteFolder(f)} title="Delete folder"
                      className="p-1 rounded bg-white/90 dark:bg-slate-800 text-slate-500 hover:text-rose-500 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </span>
                </div>
              ))}
              {files.map((f) => (
                <div key={f.id}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey) toggleSelect(f.id);
                    else setActiveId(f.id);
                  }}
                  onDoubleClick={() => window.open(f.url, '_blank')}
                  className={`relative group rounded-xl border overflow-hidden cursor-pointer transition-all ${
                    activeId === f.id
                      ? 'border-brand-400 ring-2 ring-brand-400/40'
                      : selected.has(f.id)
                        ? 'border-brand-400'
                        : 'border-slate-200 dark:border-slate-700 hover:border-brand-300'}`}
                  title={f.filename}>
                  <div className="relative h-28 bg-slate-50 dark:bg-slate-800 flex items-center justify-center overflow-hidden">
                    {thumb(f, 'max-w-full max-h-full object-contain')}
                    <span className="absolute top-1.5 right-1.5 flex flex-col items-end gap-1">
                      {statusBadge(f)}
                      {webpBadge(f)}
                      {f.format && (
                        <span className="px-1.5 py-0.5 rounded bg-black/55 text-white text-[9px] font-bold uppercase">{f.format}</span>
                      )}
                    </span>
                    {isProcessing(f) && <Loader2 className="absolute w-5 h-5 animate-spin text-brand-500" />}
                  </div>
                  <div className="p-2">
                    <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">{f.filename}</p>
                    <p className="text-[10px] text-slate-400 truncate">
                      {[f.width && f.height ? `${f.width}×${f.height}` : '',
                        formatSize(f.optimizedSizeBytes ?? f.sizeBytes),
                        f.compressionPercent ? `−${f.compressionPercent}%` : '',
                        searching && f.folderPath ? f.folderPath : '']
                        .filter(Boolean).join(' · ')}
                    </p>
                    <p className="text-[10px] truncate">
                      {!f.altText && <span className="text-amber-500 font-bold">No alt </span>}
                      {f.usageCount !== undefined && (
                        <span className={f.usageCount ? 'text-emerald-500 font-semibold' : 'text-slate-400'}>
                          {f.usageCount ? `Used ×${f.usageCount}` : 'Unused'}
                        </span>
                      )}
                    </p>
                  </div>
                  <input type="checkbox" checked={selected.has(f.id)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSelect(f.id)}
                    className="absolute top-2 left-2 w-4 h-4 accent-brand-500 cursor-pointer" title="Select image" />
                </div>
              ))}
              {!loading && !loadError && folders.length === 0 && files.length === 0 && (
                <div className="col-span-full text-center py-16">
                  <ImageIcon className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
                  <p className="mt-2 text-xs text-slate-400">
                    {searching ? 'No folders or images match your search.'
                      : inTrash ? 'Trash is empty.'
                      : section === 'unused' ? 'No unused images. Everything here is in use.'
                      : 'Nothing here yet. Upload an image or create a subfolder.'}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className={`min-h-[240px] overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
              <table className="w-full text-xs min-w-[640px]">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-wide text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <th className="py-2 pr-2 w-8">
                      <input type="checkbox" checked={allPageSelected} onChange={toggleSelectAll}
                        className="w-4 h-4 accent-brand-500 cursor-pointer" title="Select page" />
                    </th>
                    <th className="py-2 pr-2">Image</th>
                    <th className="py-2 pr-2">Format</th>
                    <th className="py-2 pr-2">Dimensions</th>
                    <th className="py-2 pr-2">Size</th>
                    <th className="py-2 pr-2">Usage</th>
                    <th className="py-2 pr-2">Status</th>
                    <th className="py-2">Uploaded</th>
                  </tr>
                </thead>
                <tbody>
                  {folders.map((f) => (
                    <tr key={`folder-${f.id}`} className="border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <td className="py-2 pr-2">
                        <input type="checkbox" checked={selectedFolders.has(f.id)} onChange={() => toggleFolderSelect(f.id)}
                          className="w-4 h-4 accent-brand-500 cursor-pointer" />
                      </td>
                      <td className="py-2 pr-2">
                        <button onClick={() => openFolder(f.id)} className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200 hover:text-brand-500 cursor-pointer">
                          <Folder className="w-6 h-6 text-sky-500 fill-sky-400/70" strokeWidth={1} /> {f.name}
                        </button>
                      </td>
                      <td className="py-2 pr-2 text-slate-400" colSpan={6}>
                        {searching && f.path ? f.path
                          : [f.child_count ? `${f.child_count} folders` : '', f.file_count ? `${f.file_count} images` : '']
                              .filter(Boolean).join(' · ') || 'empty folder'}
                      </td>
                    </tr>
                  ))}
                  {files.map((f) => (
                    <tr key={f.id} onClick={() => setActiveId(f.id)}
                      className={`border-b border-slate-100 dark:border-slate-800 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                        activeId === f.id ? 'bg-brand-50 dark:bg-slate-800' : ''}`}>
                      <td className="py-2 pr-2">
                        <input type="checkbox" checked={selected.has(f.id)}
                          onClick={(e) => e.stopPropagation()} onChange={() => toggleSelect(f.id)}
                          className="w-4 h-4 accent-brand-500 cursor-pointer" />
                      </td>
                      <td className="py-2 pr-2">
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="w-11 h-11 shrink-0 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center overflow-hidden">
                            {thumb(f, 'max-w-full max-h-full object-contain')}
                          </span>
                          <span className="min-w-0">
                            <span className="block font-semibold text-slate-700 dark:text-slate-200 truncate max-w-[260px]">{f.filename}</span>
                            <span className="block text-[10px] text-slate-400 truncate max-w-[260px]">
                              {f.folderPath || f.productName || (f.altText ? f.altText : 'No alt text')}
                            </span>
                          </span>
                        </span>
                      </td>
                      <td className="py-2 pr-2 uppercase font-bold text-slate-500">{f.format || '—'}</td>
                      <td className="py-2 pr-2 text-slate-500">{f.width && f.height ? `${f.width}×${f.height}` : '—'}</td>
                      <td className="py-2 pr-2 text-slate-500">
                        {formatSize(f.optimizedSizeBytes ?? f.sizeBytes)}
                        {f.compressionPercent ? <span className="text-emerald-500 font-bold"> −{f.compressionPercent}%</span> : null}
                      </td>
                      <td className="py-2 pr-2">
                        {f.usageCount === undefined ? <span className="text-slate-400">—</span>
                          : f.usageCount ? <span className="text-emerald-500 font-semibold">Used ×{f.usageCount}</span>
                          : <span className="text-slate-400">Unused</span>}
                      </td>
                      <td className="py-2 pr-2">{statusBadge(f) || <span className="text-slate-400 capitalize">{f.status || 'ready'}</span>}</td>
                      <td className="py-2 text-slate-400 whitespace-nowrap">{f.createdAt ? new Date(f.createdAt).toLocaleDateString() : '—'}</td>
                    </tr>
                  ))}
                  {!loading && !loadError && folders.length === 0 && files.length === 0 && (
                    <tr><td colSpan={8} className="py-16 text-center text-xs text-slate-400">
                      {searching ? 'No folders or images match your search.' : 'Nothing here yet.'}
                    </td></tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {pages > 1 && (
            <div className="flex items-center justify-center gap-1 pt-5 flex-wrap">
              <button disabled={page <= 1} onClick={() => setPage(page - 1)} className={btn}>PREV</button>
              {pageNumbers.map((n, i) => (
                <React.Fragment key={n}>
                  {i > 0 && pageNumbers[i - 1] < n - 1 && <span className="px-1 text-slate-400">…</span>}
                  <button onClick={() => setPage(n)}
                    className={n === page
                      ? 'px-3 py-2 text-xs font-bold rounded-xl bg-brand-400 text-white dark:text-navy-950 cursor-pointer'
                      : btn}>
                    {n}
                  </button>
                </React.Fragment>
              ))}
              <button disabled={page >= pages} onClick={() => setPage(page + 1)} className={btn}>NEXT</button>
              <span className="ml-2 text-[11px] text-slate-400">Page {page} of {pages}</span>
            </div>
          )}
        </section>

        {/* Details sidebar */}
        {active && (
          <aside className="w-full lg:w-80 shrink-0 p-4 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3 lg:sticky lg:top-4 max-h-[calc(100vh-2rem)] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Image details</p>
              <button onClick={() => setActiveId(null)} className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <a href={active.url} target="_blank" rel="noreferrer"
              className="block rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden">
              {thumb(active, 'w-full max-h-56 object-contain')}
            </a>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white break-all">{active.filename}</p>
              {active.originalFilename && active.originalFilename !== active.filename && (
                <p className="text-[11px] text-slate-400 break-all">Original: {active.originalFilename}</p>
              )}
              {active.optimizedFilename && active.optimizedFilename !== active.filename && (
                <p className="text-[11px] text-slate-400 break-all">Optimized: {active.optimizedFilename}</p>
              )}
              <div className="mt-1.5 flex gap-1.5 flex-wrap">
                {statusBadge(active)}
                {webpBadge(active)}
                {active.format && <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[9px] font-bold uppercase text-slate-600 dark:text-slate-300">{active.format}</span>}
                {active.section && <span className="px-1.5 py-0.5 rounded bg-brand-100 dark:bg-slate-800 text-[9px] font-bold uppercase text-brand-700 dark:text-brand-300">{active.section}</span>}
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[11px]">
              {([
                ['ID', `#${active.id}`],
                ['Dimensions', active.width && active.height ? `${active.width} × ${active.height}` : '—'],
                ['Original size', formatSize(active.originalSizeBytes)],
                ['Optimized size', formatSize(active.optimizedSizeBytes ?? active.sizeBytes)],
                ['Compression', active.compressionPercent ? `−${active.compressionPercent}%` : '—'],
                ['Variants', active.variants !== undefined ? String(active.variants) : '—'],
                ['Served as', active.servedFormat ? active.servedFormat.toUpperCase() : 'WEBP'],
                ['Usage', active.usageCount !== undefined ? (active.usageCount ? `Used ×${active.usageCount}` : 'Unused') : (active.usedIn || '—')],
                ['Folder', active.folderPath || (active.folderId ? `#${active.folderId}` : 'Root')],
                ['Uploaded', formatDate(active.createdAt)],
                ['Updated', formatDate(active.updatedAt)],
                ...(active.deletedAt ? [['Trashed', formatDate(active.deletedAt)] as [string, string]] : []),
                ...(active.productName ? [['Product', active.productName] as [string, string]] : []),
                ...(active.sku ? [['SKU', active.sku] as [string, string]] : []),
                ...(active.categoryName ? [['Category', active.categoryName] as [string, string]] : []),
                ...(active.brandName ? [['Brand', active.brandName] as [string, string]] : []),
              ] as Array<[string, string]>).map(([k, v]) => (
                <div key={k}>
                  <dt className="font-bold uppercase tracking-wide text-[9px] text-slate-400">{k}</dt>
                  <dd className="font-semibold text-slate-700 dark:text-slate-200 break-words">{v}</dd>
                </div>
              ))}
            </dl>

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Alt text</label>
              <textarea value={altDraft} onChange={(e) => setAltDraft(e.target.value)} rows={2}
                placeholder="Describe this image for SEO & accessibility…"
                className={`${inputCls} w-full mt-1 resize-none`} />
              <button onClick={() => void saveAlt()} disabled={savingAlt || altDraft === (active.altText || '')}
                className={`${btnPrimary} mt-1.5 w-full justify-center`}>
                {savingAlt ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                Save alt text
              </button>
            </div>

            <div className="flex gap-1.5">
              <input readOnly value={active.url} className={`${inputCls} flex-1 min-w-0`} onFocus={(e) => e.target.select()} />
              <button onClick={() => void copyUrl(active)} className={btn} title="Copy URL">
                <Copy className="w-3.5 h-3.5" /> Copy
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <a href={active.originalUrl || `${active.url}${active.url.includes('?') ? '&' : '?'}variant=original`}
                target="_blank" rel="noreferrer" className={`${btn} justify-center`}>
                <Eye className="w-3.5 h-3.5" /> Original
              </a>
              <a href={active.optimizedUrl || active.url} target="_blank" rel="noreferrer" className={`${btn} justify-center`}>
                <Sparkles className="w-3.5 h-3.5" /> Optimized
              </a>
              <a href={active.url} download={active.filename} className={`${btn} justify-center`}>
                <Download className="w-3.5 h-3.5" /> Download
              </a>
              <button onClick={() => askRenameFile(active)} className={`${btn} justify-center`}>
                <Pencil className="w-3.5 h-3.5" /> Rename
              </button>
              {!isTrashed(active, section) && (
                <>
                  <button onClick={() => { replaceTarget.current = active; replaceRef.current?.click(); }}
                    className={`${btn} justify-center`}>
                    <Replace className="w-3.5 h-3.5" /> Replace
                  </button>
                  <button disabled={busy} onClick={() => void singleAction(active, 'duplicate')} className={`${btn} justify-center`}>
                    <CopyPlus className="w-3.5 h-3.5" /> Duplicate
                  </button>
                  <button disabled={busy} onClick={() => void singleAction(active, 'optimize')} className={`${btn} justify-center`}>
                    <Wand2 className="w-3.5 h-3.5" /> Optimize
                  </button>
                  <button onClick={() => void openMove([active.id])} className={`${btn} justify-center`}>
                    <FolderInput className="w-3.5 h-3.5" /> Move
                  </button>
                </>
              )}
              {isFailed(active) && (
                <button disabled={busy} onClick={() => void singleAction(active, 'retry')}
                  className={`${btn} justify-center col-span-2 !border-amber-400 text-amber-600 dark:text-amber-400`}>
                  <RotateCcw className="w-3.5 h-3.5" /> Retry processing
                </button>
              )}
              {isTrashed(active, section) ? (
                <>
                  <button disabled={busy} onClick={() => void singleAction(active, 'restore')}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 cursor-pointer">
                    <Undo2 className="w-3.5 h-3.5" /> Restore
                  </button>
                  <button disabled={busy} onClick={() => askDeleteFiles([active.id], true)} className={`${btnDanger} justify-center`}>
                    <Trash2 className="w-3.5 h-3.5" /> Delete forever
                  </button>
                </>
              ) : (
                <button disabled={busy} onClick={() => askDeleteFiles([active.id], false)}
                  className={`${btnDanger} justify-center col-span-2`}>
                  <Trash2 className="w-3.5 h-3.5" /> Move to trash
                </button>
              )}
            </div>
            <a href={active.url} target="_blank" rel="noreferrer"
              className="flex items-center gap-1 text-[11px] font-bold text-brand-600 dark:text-brand-300 hover:underline">
              Open full image <ExternalLink className="w-3 h-3" />
            </a>
          </aside>
        )}
      </div>

      {/* Confirm dialog */}
      {confirm && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setConfirm(null)}>
          <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700/80 rounded-xl w-full max-w-md shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <span className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                confirm.danger ? 'bg-rose-100 dark:bg-rose-950 text-rose-600' : 'bg-brand-100 dark:bg-slate-800 text-brand-600'}`}>
                <AlertTriangle className="w-5 h-5" />
              </span>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{confirm.title}</h3>
            </div>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">{confirm.message}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <button className={btn} onClick={() => setConfirm(null)}>Cancel</button>
              {confirm.secondaryLabel && confirm.onSecondary && (
                <button className={btnDanger}
                  onClick={() => { const c = confirm; setConfirm(null); void c.onSecondary?.(); }}>
                  {confirm.secondaryLabel}
                </button>
              )}
              <button className={confirm.danger ? btnDanger : btnPrimary}
                onClick={() => { const c = confirm; setConfirm(null); void c.onConfirm(); }}>
                {confirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Text input dialog (create / rename / bulk alt) */}
      {textDialog && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setTextDialog(null)}>
          <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700/80 rounded-xl w-full max-w-md shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">{textDialog.title}</h3>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{textDialog.label}</label>
              <input autoFocus value={textValue} onChange={(e) => setTextValue(e.target.value)}
                placeholder={textDialog.placeholder}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && textValue.trim()) {
                    const d = textDialog; setTextDialog(null); void d.onSubmit(textValue.trim());
                  }
                }}
                className={`${inputCls} w-full mt-1`} />
            </div>
            <div className="flex justify-end gap-2">
              <button className={btn} onClick={() => setTextDialog(null)}>Cancel</button>
              <button className={btnPrimary} disabled={!textValue.trim()}
                onClick={() => { const d = textDialog; setTextDialog(null); void d.onSubmit(textValue.trim()); }}>
                {textDialog.submitLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move dialog */}
      {moveIds && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setMoveIds(null)}>
          <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700/80 rounded-xl w-full max-w-md shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Move {moveIds.length} image(s)
            </h3>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Destination folder</label>
              <select value={moveFolderId} onChange={(e) => setMoveFolderId(e.target.value)}
                className={`${selectCls} w-full mt-1`}>
                <option value="">Root (no folder)</option>
                {Array.from(knownFolders.values())
                  .sort((a, b) => (a.path || a.name).localeCompare(b.path || b.name))
                  .map((f) => (
                    <option key={f.id} value={f.id}>{f.path || f.name}</option>
                  ))}
              </select>
              <p className="mt-1.5 text-[11px] text-slate-400">
                Open a folder first if the destination is not listed yet.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button className={btn} onClick={() => setMoveIds(null)}>Cancel</button>
              <button className={btnPrimary} disabled={busy}
                onClick={() => {
                  const ids = moveIds;
                  const dest = moveFolderId ? Number(moveFolderId) : null;
                  setMoveIds(null);
                  void runBulk('move', ids, { folder_id: dest, folderId: dest, destination_folder_id: dest }, 'Moved');
                }}>
                <FolderInput className="w-3.5 h-3.5" /> Move here
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
