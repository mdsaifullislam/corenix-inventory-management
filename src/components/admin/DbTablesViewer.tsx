'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search,
  Loader2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Lock,
  Eye,
  Pencil,
  ArrowUp,
  ArrowDown,
  Table2,
  Columns3,
  KeyRound,
  Check,
  Network,
  ScrollText,
  Zap,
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

interface TreeColumn {
  name: string;
  type: string;
  nullable: boolean;
  isPrimaryKey: boolean;
}

interface TreeDetail {
  columns: TreeColumn[];
  constraints: Array<{ name: string; type: string; definition?: string }>;
  indexes: Array<{ name: string; definition?: string }>;
  policies: Array<{ name: string; detail?: string }>;
  rules: Array<{ name: string; definition?: string }>;
  triggers: Array<{ name: string; detail?: string }>;
}

type TreeGroupKey = 'columns' | 'constraints' | 'indexes' | 'policies' | 'rules' | 'triggers';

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

  // pgAdmin tree state
  const [rootOpen, setRootOpen] = useState(true);
  const [expandedTables, setExpandedTables] = useState<Set<string>>(new Set());
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [treeCache, setTreeCache] = useState<Record<string, TreeDetail>>({});
  const [treeLoading, setTreeLoading] = useState<Set<string>>(new Set());
  const [treeError, setTreeError] = useState<Record<string, string>>({});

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

  const loadTree = useCallback(
    async (name: string) => {
      if (treeCache[name] || treeLoading.has(name)) return;
      setTreeLoading((prev) => new Set(prev).add(name));
      try {
        const res = await fetch(`/api/admin/db-tables?tree=${encodeURIComponent(name)}`);
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json.error || 'Could not load table detail.');
        setTreeCache((prev) => ({ ...prev, [name]: json }));
      } catch (e: any) {
        setTreeError((prev) => ({ ...prev, [name]: e.message || 'Could not load table detail.' }));
      } finally {
        setTreeLoading((prev) => {
          const next = new Set(prev);
          next.delete(name);
          return next;
        });
      }
    },
    [treeCache, treeLoading]
  );

  const expandTable = useCallback(
    (name: string) => {
      setExpandedTables((prev) => new Set(prev).add(name));
      loadTree(name);
    },
    [loadTree]
  );

  const toggleTableExpand = (name: string) => {
    if (expandedTables.has(name)) {
      setExpandedTables((prev) => {
        const next = new Set(prev);
        next.delete(name);
        return next;
      });
    } else {
      expandTable(name);
    }
  };

  const toggleGroup = (table: string, group: TreeGroupKey) => {
    const key = `${table}:${group}`;
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const pickTable = (name: string) => {
    setSelected(name);
    setPage(1);
    setSearchInput('');
    setSearch('');
    setSort(null);
    expandTable(name);
  };

  // Auto-expand the initially selected table once.
  const autoExpandedRef = useRef(false);
  useEffect(() => {
    if (selected && !autoExpandedRef.current) {
      autoExpandedRef.current = true;
      expandTable(selected);
    }
  }, [selected, expandTable]);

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
    <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
      {/* pgAdmin-style tree sidebar */}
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
          <div className="max-h-[70vh] overflow-y-auto overflow-x-hidden pr-0.5 text-[13px]">
            {/* Root */}
            <button
              type="button"
              onClick={() => setRootOpen((v) => !v)}
              aria-expanded={rootOpen}
              className="w-full flex items-center gap-1 rounded px-1 py-1 text-left font-semibold hover:bg-[color-mix(in_srgb,var(--pa-primary)_8%,transparent)]"
              style={{ color: 'var(--pa-text)' }}
            >
              {rootOpen ? (
                <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" aria-hidden="true" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" aria-hidden="true" />
              )}
              <Table2 className="w-4 h-4 shrink-0" style={{ color: '#3b82f6' }} aria-hidden="true" />
              <span>Tables ({tables.length})</span>
              <span className="ms-auto text-[11px] font-normal" style={{ color: 'var(--pa-text-muted)' }}>
                row counts approx.
              </span>
            </button>

            {rootOpen && (
              <ul className="ms-[13px] border-l ps-1" style={{ borderColor: 'var(--pa-border)' }} aria-label="Database tables">
                {visibleTables.map((t) => {
                  const active = t.name === selected;
                  const expanded = expandedTables.has(t.name);
                  const detail = treeCache[t.name];
                  const groups: Array<{
                    key: TreeGroupKey;
                    label: string;
                    count: number | null;
                    icon: React.ReactNode;
                  }> = [
                    {
                      key: 'columns', label: 'Columns',
                      count: detail ? detail.columns.length : t.columnCount,
                      icon: <Columns3 className="w-4 h-4 shrink-0" style={{ color: '#0d9488' }} aria-hidden="true" />,
                    },
                    {
                      key: 'constraints', label: 'Constraints',
                      count: detail ? detail.constraints.length : null,
                      icon: <span className="shrink-0 font-black text-[11px] leading-none" style={{ color: '#dc2626' }} aria-hidden="true">▶◀</span>,
                    },
                    {
                      key: 'indexes', label: 'Indexes',
                      count: detail ? detail.indexes.length : null,
                      icon: <Network className="w-4 h-4 shrink-0" style={{ color: '#2563eb' }} aria-hidden="true" />,
                    },
                    {
                      key: 'policies', label: 'RLS Policies',
                      count: detail ? detail.policies.length : null,
                      icon: <Lock className="w-4 h-4 shrink-0" style={{ color: '#16a34a' }} aria-hidden="true" />,
                    },
                    {
                      key: 'rules', label: 'Rules',
                      count: detail ? detail.rules.length : null,
                      icon: <ScrollText className="w-4 h-4 shrink-0" style={{ color: '#d97706' }} aria-hidden="true" />,
                    },
                    {
                      key: 'triggers', label: 'Triggers',
                      count: detail ? detail.triggers.length : null,
                      icon: <Zap className="w-4 h-4 shrink-0" style={{ color: '#0d9488' }} aria-hidden="true" />,
                    },
                  ];
                  return (
                    <li key={t.name}>
                      <div
                        className="flex items-center gap-1 rounded px-1 py-[3px]"
                        style={
                          active
                            ? { background: 'color-mix(in srgb, var(--pa-primary) 16%, var(--pa-surface))' }
                            : undefined
                        }
                      >
                        <button
                          type="button"
                          onClick={() => toggleTableExpand(t.name)}
                          aria-expanded={expanded}
                          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${t.name}`}
                          className="shrink-0 rounded p-0.5 hover:bg-[color-mix(in_srgb,var(--pa-primary)_10%,transparent)]"
                        >
                          {expanded ? (
                            <ChevronDown className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />
                          )}
                        </button>
                        <Table2 className="w-4 h-4 shrink-0" style={{ color: '#3b82f6' }} aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => pickTable(t.name)}
                          aria-current={active ? 'true' : undefined}
                          className={`min-w-0 flex-1 truncate text-left ${active ? 'font-bold' : 'font-medium'}`}
                          style={{ color: 'var(--pa-text)' }}
                          title={t.name}
                        >
                          {t.name}
                        </button>
                        <span className="shrink-0 text-[11px] tabular-nums" style={{ color: 'var(--pa-text-muted)' }}>
                          ~{t.approxRows.toLocaleString()}
                        </span>
                      </div>

                      {expanded && (
                        <ul className="ms-[22px] border-l ps-1" style={{ borderColor: 'var(--pa-border)' }}>
                          {treeLoading.has(t.name) && !detail ? (
                            <li className="flex items-center gap-1.5 px-1 py-1" style={{ color: 'var(--pa-text-muted)' }}>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
                            </li>
                          ) : treeError[t.name] && !detail ? (
                            <li className="px-1 py-1" style={{ color: 'var(--pa-danger)' }}>
                              {treeError[t.name]}
                            </li>
                          ) : (
                            groups.map((g) => {
                              const gKey = `${t.name}:${g.key}`;
                              const gOpen = expandedGroups.has(gKey);
                              const items: React.ReactNode[] = !detail
                                ? []
                                : g.key === 'columns'
                                  ? detail.columns.map((c) => (
                                      <span key={c.name} className="flex items-center gap-1.5 min-w-0">
                                        <Columns3
                                          className="w-3.5 h-3.5 shrink-0"
                                          style={{ color: c.isPrimaryKey ? '#dc2626' : '#0d9488' }}
                                          aria-hidden="true"
                                        />
                                        <span className="truncate">
                                          {c.name}
                                          {c.isPrimaryKey && (
                                            <KeyRound className="w-3 h-3 inline ms-1" style={{ color: '#d97706' }} aria-label="Primary key" />
                                          )}
                                          <span style={{ color: 'var(--pa-text-muted)' }}> {c.type}</span>
                                          {!c.nullable && !c.isPrimaryKey && (
                                            <span className="text-[11px]" style={{ color: 'var(--pa-text-muted)' }}> · not null</span>
                                          )}
                                        </span>
                                      </span>
                                    ))
                                  : g.key === 'constraints'
                                    ? detail.constraints.map((c) => (
                                        <span key={c.name} className="flex items-center gap-1.5 min-w-0" title={c.definition}>
                                          {c.type === 'c' ? (
                                            <Check className="w-3.5 h-3.5 shrink-0" style={{ color: '#16a34a' }} aria-hidden="true" />
                                          ) : (
                                            <KeyRound
                                              className="w-3.5 h-3.5 shrink-0"
                                              style={{ color: c.type === 'p' ? '#d97706' : '#64748b' }}
                                              aria-hidden="true"
                                            />
                                          )}
                                          <span className="truncate">{c.name}</span>
                                        </span>
                                      ))
                                    : (detail[g.key] as Array<{ name: string; detail?: string; definition?: string }>).map((item) => (
                                        <span key={item.name} className="flex items-center gap-1.5 min-w-0" title={item.definition || item.detail}>
                                          <span className="truncate">{item.name}</span>
                                          {item.detail && (
                                            <span className="truncate text-[11px]" style={{ color: 'var(--pa-text-muted)' }}>
                                              {item.detail}
                                            </span>
                                          )}
                                        </span>
                                      ));
                              return (
                                <li key={g.key}>
                                  <button
                                    type="button"
                                    onClick={() => toggleGroup(t.name, g.key)}
                                    aria-expanded={gOpen}
                                    className="w-full flex items-center gap-1 rounded px-1 py-[3px] text-left hover:bg-[color-mix(in_srgb,var(--pa-primary)_8%,transparent)]"
                                    style={{ color: 'var(--pa-text)' }}
                                  >
                                    {gOpen ? (
                                      <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" aria-hidden="true" />
                                    ) : (
                                      <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" aria-hidden="true" />
                                    )}
                                    {g.icon}
                                    <span className="truncate">
                                      {g.label}
                                      {g.count !== null && ` (${g.count})`}
                                    </span>
                                  </button>
                                  {gOpen && (
                                    <ul className="ms-[22px] border-l ps-2 py-0.5 space-y-[2px]" style={{ borderColor: 'var(--pa-border)' }}>
                                      {items.length > 0 ? (
                                        items.map((node, i) => (
                                          <li key={i} className="min-w-0">
                                            {node}
                                          </li>
                                        ))
                                      ) : (
                                        <li className="italic" style={{ color: 'var(--pa-text-muted)' }}>
                                          none
                                        </li>
                                      )}
                                    </ul>
                                  )}
                                </li>
                              );
                            })
                          )}
                        </ul>
                      )}
                    </li>
                  );
                })}
                {visibleTables.length === 0 && (
                  <li className="px-1 py-3" style={{ color: 'var(--pa-text-muted)' }}>
                    No tables match “{tableFilter}”.
                  </li>
                )}
              </ul>
            )}
          </div>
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
