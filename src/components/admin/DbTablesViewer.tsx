'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Database,
  Search,
  Loader2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Lock,
  Eye,
  Pencil,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';

interface TableInfo {
  name: string;
  approxRows: number;
  columnCount: number;
}

interface ColumnInfo {
  name: string;
  type: string;
  dataType?: string;
  masked: boolean;
  isPrimaryKey?: boolean;
}

const NUMERIC_TYPES = new Set([
  'integer', 'bigint', 'smallint', 'numeric', 'double precision', 'real', 'money',
]);

interface Cell {
  v: string | number | boolean | null;
  truncated?: boolean;
  masked?: boolean;
}

interface TableData {
  table: string;
  columns: ColumnInfo[];
  rows: Cell[][];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

const PAGE_SIZES = [25, 50, 100];

export default function DbTablesViewer() {
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [tablesLoading, setTablesLoading] = useState(true);
  const [tablesError, setTablesError] = useState('');
  const [tableFilter, setTableFilter] = useState('');

  const [selected, setSelected] = useState<string>('');
  const [data, setData] = useState<TableData | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ column: string; dir: 'asc' | 'desc' } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // Table list (once).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/admin/db-tables?list=1');
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || 'Could not load tables.');
        if (cancelled) return;
        setTables(json.tables || []);
        if (json.tables?.length) setSelected(json.tables[0].name);
      } catch (e: any) {
        if (!cancelled) setTablesError(e.message || 'Could not load tables.');
      } finally {
        if (!cancelled) setTablesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounce the row search box.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadData = useCallback(async () => {
    if (!selected) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setDataLoading(true);
    setDataError('');
    try {
      const qs = new URLSearchParams({
        table: selected,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (search) qs.set('search', search);
      if (sort) { qs.set('sort', sort.column); qs.set('dir', sort.dir); }
      const res = await fetch(`/api/admin/db-tables?${qs.toString()}`, {
        signal: controller.signal,
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not load rows.');
      setData(json);
    } catch (e: any) {
      if (e.name !== 'AbortError') {
        setDataError(e.message || 'Could not load rows.');
        setData(null);
      }
    } finally {
      if (!controller.signal.aborted) setDataLoading(false);
    }
  }, [selected, page, pageSize, search, sort]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const pickTable = (name: string) => {
    setSelected(name);
    setPage(1);
    setSearchInput('');
    setSearch('');
    setSort(null);
  };

  const toggleSort = (column: string) => {
    setPage(1);
    setSort((prev) =>
      prev?.column === column
        ? prev.dir === 'asc'
          ? { column, dir: 'desc' }
          : null
        : { column, dir: 'asc' }
    );
  };

  const visibleTables = tables.filter((t) =>
    t.name.toLowerCase().includes(tableFilter.trim().toLowerCase())
  );

  const from = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const to = data ? Math.min(data.page * data.pageSize, data.total) : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)] items-start">
      {/* Table list */}
      <div className="paces-card p-3 min-w-0">
        <div className="relative mb-2">
          <Search
            className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50"
            aria-hidden="true"
          />
          <input
            value={tableFilter}
            onChange={(e) => setTableFilter(e.target.value)}
            placeholder="Filter tables…"
            aria-label="Filter tables"
            className="paces-input w-full pl-8 pr-2 py-2 text-sm"
          />
        </div>

        {tablesLoading ? (
          <p className="flex items-center gap-2 text-sm py-4 px-1" style={{ color: 'var(--pa-text-muted)' }}>
            <Loader2 className="w-4 h-4 animate-spin" /> Loading tables…
          </p>
        ) : tablesError ? (
          <p className="flex items-start gap-1.5 text-sm py-3 px-1" style={{ color: 'var(--pa-danger)' }}>
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {tablesError}
          </p>
        ) : (
          <>
            <p className="paces-label px-1 pb-1.5">
              {visibleTables.length} of {tables.length} tables · row counts approx.
            </p>
            <ul className="max-h-[60vh] overflow-y-auto space-y-0.5 pr-0.5" aria-label="Database tables">
              {visibleTables.map((t) => {
                const active = t.name === selected;
                return (
                  <li key={t.name}>
                    <button
                      type="button"
                      onClick={() => pickTable(t.name)}
                      aria-current={active ? 'true' : undefined}
                      className="w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors"
                      style={
                        active
                          ? { background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }
                          : { color: 'var(--pa-text)' }
                      }
                    >
                      <Database className="w-3.5 h-3.5 shrink-0 opacity-60" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate font-mono ${active ? 'font-bold' : 'font-medium'}`}>
                          {t.name}
                        </span>
                        <span className="block text-[11px] opacity-60">
                          ~{t.approxRows.toLocaleString()} rows · {t.columnCount} cols
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
              {visibleTables.length === 0 && (
                <li className="text-sm px-1 py-3" style={{ color: 'var(--pa-text-muted)' }}>
                  No tables match “{tableFilter}”.
                </li>
              )}
            </ul>
          </>
        )}
      </div>

      {/* Data grid */}
      <div className="paces-card min-w-0 overflow-hidden">
        <div
          className="flex flex-wrap items-center gap-2 px-4 py-3 border-b"
          style={{ borderColor: 'var(--pa-border)' }}
        >
          <h2 className="paces-card-title font-mono truncate">{selected || 'Select a table'}</h2>
          {data && (
            <span
              className="paces-badge"
              style={{ background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }}
            >
              {data.total.toLocaleString()} rows
            </span>
          )}
          <span
            className="paces-badge"
            style={{ background: 'var(--pa-warning-soft)', color: 'var(--pa-warning)' }}
          >
            <Eye className="w-3 h-3" /> Read-only
          </span>

          <div className="ms-auto flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50"
                aria-hidden="true"
              />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search rows…"
                aria-label="Search rows"
                className="paces-input pl-8 pr-2 py-1.5 text-sm w-48"
              />
            </div>
            <label className="flex items-center gap-1.5 text-[13px]" style={{ color: 'var(--pa-text-muted)' }}>
              Rows
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                aria-label="Rows per page"
                className="paces-input px-2 py-1.5 text-sm"
              >
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {dataError ? (
          <p className="flex items-start gap-1.5 text-sm px-4 py-6" style={{ color: 'var(--pa-danger)' }}>
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {dataError}
          </p>
        ) : !selected ? (
          <p className="text-sm px-4 py-6" style={{ color: 'var(--pa-text-muted)' }}>
            Pick a table on the left to see its data.
          </p>
        ) : (
          <>
            <div className="relative overflow-x-auto max-h-[65vh] overflow-y-auto">
              {dataLoading && (
                <div
                  className="absolute inset-0 z-10 flex items-center justify-center gap-2 text-sm"
                  style={{ background: 'color-mix(in srgb, var(--pa-surface) 70%, transparent)' }}
                >
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading rows…
                </div>
              )}
              {/* pgAdmin-style grid */}
              <table
                className="min-w-full text-[13px] border-collapse"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                <thead>
                  <tr>
                    <th
                      className="sticky top-0 left-0 z-[2] w-12 min-w-12 px-2 py-1.5 border"
                      style={{
                        background: 'color-mix(in srgb, var(--pa-primary) 22%, var(--pa-surface))',
                        borderColor: 'color-mix(in srgb, var(--pa-primary) 30%, var(--pa-surface))',
                      }}
                      aria-label="Row number"
                    />
                    {(data?.columns || []).map((col) => {
                      const sorted = sort?.column === col.name;
                      return (
                        <th
                          key={col.name}
                          className="sticky top-0 z-[1] text-left px-2.5 py-1.5 border align-top whitespace-nowrap"
                          style={{
                            background: 'color-mix(in srgb, var(--pa-primary) 18%, var(--pa-surface))',
                            borderColor: 'color-mix(in srgb, var(--pa-primary) 30%, var(--pa-surface))',
                            color: 'var(--pa-text)',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => toggleSort(col.name)}
                            className="block w-full text-left cursor-pointer"
                            title={`Sort by ${col.name}`}
                            aria-label={`Sort by ${col.name}`}
                          >
                            <span className="flex items-start justify-between gap-3">
                              <span className="font-bold leading-tight">
                                {col.name}
                                {col.masked && (
                                  <Lock className="w-3 h-3 inline ms-1 opacity-60" aria-label="Masked" />
                                )}
                              </span>
                              {sorted ? (
                                sort.dir === 'asc' ? (
                                  <ArrowUp className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                ) : (
                                  <ArrowDown className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                )
                              ) : (
                                <Pencil className="w-3.5 h-3.5 shrink-0 mt-0.5 opacity-70" aria-hidden="true" />
                              )}
                            </span>
                            <span className="block text-[12px] font-normal leading-tight opacity-80">
                              {col.isPrimaryKey ? `[PK] ${col.type}` : col.type}
                            </span>
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {(data?.rows || []).map((row, ri) => (
                    <tr
                      key={ri}
                      style={
                        ri % 2 === 1
                          ? { background: 'color-mix(in srgb, var(--pa-primary) 6%, var(--pa-surface))' }
                          : { background: 'var(--pa-surface)' }
                      }
                    >
                      <td
                        className="sticky left-0 z-[1] w-12 min-w-12 px-2 py-1 border text-center align-middle"
                        style={{
                          background: 'color-mix(in srgb, var(--pa-primary) 14%, var(--pa-surface))',
                          borderColor: 'color-mix(in srgb, var(--pa-primary) 25%, var(--pa-surface))',
                          color: 'var(--pa-text-2)',
                        }}
                      >
                        {data ? (data.page - 1) * data.pageSize + ri + 1 : ri + 1}
                      </td>
                      {row.map((cell, ci) => {
                        const numeric = NUMERIC_TYPES.has(data?.columns[ci]?.dataType || '');
                        return (
                          <td
                            key={ci}
                            className={`px-2.5 py-1 border align-middle max-w-[360px] ${numeric ? 'text-right' : 'text-left'}`}
                            style={{
                              borderColor: 'color-mix(in srgb, var(--pa-primary) 18%, var(--pa-surface))',
                            }}
                            title={
                              cell.truncated
                                ? 'Value truncated for display'
                                : cell.v === null
                                  ? undefined
                                  : String(cell.v)
                            }
                          >
                            {cell.v === null ? (
                              <span className="italic" style={{ color: 'var(--pa-text-muted)' }}>
                                NULL
                              </span>
                            ) : (
                              <span className="block truncate">
                                {String(cell.v)}
                                {cell.truncated && (
                                  <span style={{ color: 'var(--pa-warning)' }}> (truncated)</span>
                                )}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {data && data.rows.length === 0 && !dataLoading && (
                    <tr>
                      <td
                        colSpan={Math.max(1, data.columns.length) + 1}
                        className="px-3 py-6 text-center border"
                        style={{
                          color: 'var(--pa-text-muted)',
                          borderColor: 'color-mix(in srgb, var(--pa-primary) 18%, var(--pa-surface))',
                        }}
                      >
                        {search ? `No rows match “${search}”.` : 'This table is empty.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div
              className="flex flex-wrap items-center gap-2 px-4 py-3 border-t text-[13px]"
              style={{ borderColor: 'var(--pa-border)', color: 'var(--pa-text-muted)' }}
            >
              <span className="paces-tabular">
                {data
                  ? `Showing ${from.toLocaleString()}–${to.toLocaleString()} of ${data.total.toLocaleString()} rows`
                  : '—'}
              </span>
              <div className="ms-auto flex items-center gap-2">
                <button
                  type="button"
                  disabled={!data || data.page <= 1 || dataLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="paces-input inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" /> Prev
                </button>
                <span className="paces-tabular">
                  Page {data?.page ?? 1} of {data?.totalPages ?? 1}
                </span>
                <button
                  type="button"
                  disabled={!data || data.page >= data.totalPages || dataLoading}
                  onClick={() => setPage((p) => p + 1)}
                  className="paces-input inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold disabled:opacity-40"
                >
                  Next <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
