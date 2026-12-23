'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X, Folder, ChevronRight, Home, Upload, Search, FolderPlus, Pencil, Trash2, Check } from 'lucide-react';
import { confirmDialog } from '@/components/Toast';
import { adminAlert } from '@/lib/admin-events';

interface FolderItem {
  id: number;
  name: string;
  parent_id: number | null;
  path?: string;
}
interface FileItem {
  id: number;
  filename: string;
  folder_path?: string;
}

// Compact Image Manager picker used inside the product form: browse the
// category folders, upload a new photo into the current folder, or click an
// existing photo to use it.
export default function MediaPicker({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (url: string) => void;
}) {
  const [folderId, setFolderId] = useState<number | null>(null);
  const [breadcrumb, setBreadcrumb] = useState<FolderItem[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const searchMode = search.length > 0;
  const [pages, setPages] = useState(1);
  const [loadError, setLoadError] = useState<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [newFolderName, setNewFolderName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'folder' | 'file'; id: number; name: string } | null>(null);

  const load = useCallback(async () => {
    if (!open) return;
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    else if (folderId) params.set('folder_id', String(folderId));
    params.set('page', String(page));
    try {
      const res = await fetch(`/api/admin/media?${params.toString()}`);
      const data = await res.json();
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
    }
  }, [open, folderId, page, search]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!open) return null;

  const openFolder = (id: number | null) => {
    setFolderId(id);
    setPage(1);
    setSearch('');
    setSearchInput('');
  };

  const handleUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    for (const file of Array.from(fileList)) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await fetch('/api/admin/media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upload', folder_id: folderId, filename: file.name, dataUrl }),
      });
    }
    if (uploadRef.current) uploadRef.current.value = '';
    void load();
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
    void load();
  };

  const tileActions = (kind: 'folder' | 'file', id: number, name: string) => (
    <span className="absolute right-0.5 top-0.5 hidden gap-1 group-hover:flex">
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

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-black text-slate-900 dark:text-white">Image Manager</h3>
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
              onClick={() => uploadRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Upload here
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
                window.clearTimeout((window as any).__pickerSearchTimer);
                (window as any).__pickerSearchTimer = window.setTimeout(() => {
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
          {searchMode && <span className="font-semibold text-sky-600">Search results for “{search}” — click a folder to jump to it, or an image to use it</span>}
          {!searchMode && breadcrumb.map((f) => (
            <span key={f.id} className="flex items-center gap-1">
              <ChevronRight className="w-3 h-3" />
              <button type="button" onClick={() => openFolder(f.id)} className="font-semibold hover:text-sky-600 cursor-pointer">
                {f.name}
              </button>
            </span>
          ))}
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
              </button>
              {tileActions('folder', f.id, f.name)}
            </div>
          ))}
          {files.map((file) => (
            <div key={file.id} className="relative text-center group">
              <button
                type="button"
                onClick={() => {
                  onSelect(`/api/media/${file.id}`);
                  onClose();
                }}
                className="w-full cursor-pointer"
                title={`Use ${file.filename}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/media/${file.id}`} alt={file.filename} className="w-full h-16 object-contain rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 group-hover:border-sky-500" loading="lazy" />
                {renaming?.kind === 'file' && renaming.id === file.id ? (
                  renameInput
                ) : (
                  <span className="block text-[10px] text-slate-500 truncate mt-0.5">{file.filename}</span>
                )}
                {searchMode && file.folder_path && <span className="block text-[9px] text-slate-400 truncate">{file.folder_path}</span>}
              </button>
              {tileActions('file', file.id, file.filename)}
            </div>
          ))}
          {!loadError && folders.length === 0 && files.length === 0 && (
            <p className="col-span-full text-center text-[11px] text-slate-400 py-10">{searchMode ? 'No folders or images match your search.' : 'This folder is empty — upload a photo to store it here.'}</p>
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
      </div>
    </div>
  );
}
