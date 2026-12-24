'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Boxes,
  ChevronDown,
  ClipboardList,
  Loader2,
  Package,
  PackageX,
  Printer,
  Search,
  TriangleAlert,
  Wallet,
} from 'lucide-react';
import { showToast } from '@/components/Toast';
import { postPdfInBrowser } from '@/lib/pdf/open-pdf';
import { formatTaka } from '@/lib/quote-config';
import type {
  StockBranchColumn,
  StockCategoryOption,
  StockFilter,
  StockReportRow,
  StockReportSummary,
} from '@/lib/stock-report';
import {
  branchQtyOf,
  groupStockReportRows,
  type StockBranchQty,
} from '@/lib/stock-report-grouping';

interface BranchOption {
  id: number;
  name: string;
  code: string;
}

const FILTERS: { value: StockFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'in', label: 'In stock' },
  { value: 'out', label: 'Out of stock' },
  { value: 'low', label: 'Low stock' },
];

const PREVIEW_SERIALS = 10;
/** Serials shown inside one branch column cell in the preview. */
const PREVIEW_SERIALS_PER_BRANCH = 10;

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 cursor-pointer select-none text-[13px] font-medium" style={{ color: 'var(--pa-text)' }}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
        style={{ background: checked ? 'var(--pa-primary)' : 'var(--pa-border)' }}
      >
        <span
          className="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all"
          style={{ left: checked ? 18 : 2 }}
        />
      </button>
      {label}
    </label>
  );
}

export default function StockReportClient() {
  const [categories, setCategories] = useState<StockCategoryOption[]>([]);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [branchId, setBranchId] = useState<number | null>(null);
  const [filter, setFilter] = useState<StockFilter>('all');
  const [includeSerials, setIncludeSerials] = useState(false);
  const [includePrices, setIncludePrices] = useState(true);

  const [summary, setSummary] = useState<StockReportSummary | null>(null);
  const [serverBranchColumns, setServerBranchColumns] = useState<StockBranchColumn[]>([]);
  const [rows, setRows] = useState<StockReportRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [previewCapped, setPreviewCapped] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState('');

  const [catOpen, setCatOpen] = useState(false);
  const [catSearch, setCatSearch] = useState('');
  const catRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        filter,
        serials: includeSerials ? '1' : '0',
      });
      if (categoryId) qs.set('categoryId', String(categoryId));
      if (branchId) qs.set('branchId', String(branchId));
      const res = await fetch(`/api/admin/stock-report?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load stock report');
      setCategories(data.categories || []);
      setBranches(data.branches || []);
      setSummary(data.summary);
      setServerBranchColumns(data.branchColumns || []);
      setRows(data.rows || []);
      setTotalRows(data.totalRows || 0);
      setPreviewCapped(!!data.previewCapped);
      setTruncated(!!data.truncated);
    } catch (e: any) {
      setError(e.message || 'Failed to load stock report');
    } finally {
      setLoading(false);
    }
  }, [categoryId, branchId, filter, includeSerials]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (catRef.current && !catRef.current.contains(e.target as Node)) setCatOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const selectedCategory = categories.find((c) => c.id === categoryId) || null;
  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((c) => c.path.toLowerCase().includes(q));
  }, [categories, catSearch]);

  // Root -> item category -> brand (Accessories -> Keyboard ->
  // Logitech); selecting an item category is brand-only. Same shared
  // grouping as the PDF.
  const groupedRows = useMemo(() => groupStockReportRows(rows), [rows]);

  // All Branches: a separate column for each branch (RMA hub excluded
  // server-side). Single branch: no branch columns, one Qty column.
  const branchCols = branchId ? [] : serverBranchColumns;
  const branchMode = branchCols.length > 0;
  const totalCols =
    4 + branchCols.length + (!branchMode && includeSerials ? 1 : 0) + (includePrices ? 2 : 0);

  // Subtotal/total row with per-branch sums aligned under the branch
  // columns (brand, item category, category, grand total).
  const totalRow = (
    label: React.ReactNode,
    totalBranchQty: StockBranchQty[] | undefined,
    totalQty: number,
    totalValue: number,
    className: string,
    style?: React.CSSProperties
  ) => (
    <tr className={className} style={style}>
      <td
        colSpan={2 + (!branchMode && includeSerials ? 1 : 0)}
        className="px-3 py-2 text-right"
      >
        {label}
      </td>
      {branchCols.map((col) => (
        <td key={col.id} className="px-3 py-2 text-right paces-tabular">
          {branchQtyOf(totalBranchQty, col.id).toLocaleString('en-IN')}
        </td>
      ))}
      <td />
      <td className="px-3 py-2 text-right paces-tabular">
        {totalQty.toLocaleString('en-IN')}
      </td>
      {includePrices && <td />}
      {includePrices && (
        <td className="px-3 py-2 text-right paces-tabular">{formatTaka(totalValue)}</td>
      )}
    </tr>
  );

  const handlePrint = async () => {
    if (!totalRows) {
      showToast('No products match the selected filters — nothing to print.', 'warning');
      return;
    }
    setPrinting(true);
    try {
      await postPdfInBrowser('/api/pdf/stock-report', {
        categoryId,
        branchId,
        filter,
        includeSerials,
        includePrices,
      });
      showToast('Stock report PDF opened.', 'success');
    } catch (e: any) {
      showToast(e.message || 'Could not generate the stock report PDF.', 'error');
    } finally {
      setPrinting(false);
    }
  };

  const cards = [
    {
      label: 'Total products',
      value: summary ? summary.totalProducts.toLocaleString('en-IN') : '—',
      icon: Package,
    },
    {
      label: 'Total quantity',
      value: summary ? summary.totalQty.toLocaleString('en-IN') : '—',
      icon: Boxes,
    },
    {
      label: 'Stock value (selling)',
      value: summary ? formatTaka(summary.totalValue) : '—',
      sub: summary ? `Cost ${formatTaka(summary.totalCostValue)}` : undefined,
      icon: Wallet,
    },
    {
      label: 'Out of stock',
      value: summary ? summary.outOfStock.toLocaleString('en-IN') : '—',
      sub: summary ? `${summary.lowStock.toLocaleString('en-IN')} low stock` : undefined,
      icon: PackageX,
    },
  ];

  let rowIndex = 0;

  // Rough page estimate so a huge print is never a surprise: with serials
  // a portrait page holds ~7 products, without serials ~20, and every
  // item category starts on a fresh page (part-pages per item category),
  // so the section count is a floor. Estimate, labelled as such.
  const itemSectionCount = groupedRows.reduce(
    (a, g) => a + Math.max(1, g.items.length),
    0
  );
  const estimatedPages = totalRows
    ? Math.max(
        1,
        itemSectionCount,
        Math.ceil(totalRows / (includeSerials ? 7 : 24))
      )
    : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <div
            className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide mb-1"
            style={{ color: 'var(--pa-primary)' }}
          >
            <ClipboardList className="w-4 h-4" />
            <span>Inventory</span>
          </div>
          <h1 className="text-2xl font-bold" style={{ color: 'var(--pa-text)' }}>
            Stock Report
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--pa-text-muted)' }}>
            {selectedCategory
              ? selectedCategory.depth === 0
                ? `${selectedCategory.name} — item category wise, then brand wise inside each item (e.g. ${selectedCategory.name} → Keyboard → brand): every item category starts on a fresh page in the PDF with a new header, items alphabetical, brand subtotal, item category total, category total, grand total last. Subcategories are included.`
                : `${selectedCategory.name} — brand wise: every ${selectedCategory.name} brand with its items, quantity, rate and stock value. Subcategories are included.`
              : 'All Categories — prints root category wise, then item category, then brand inside each (e.g. Accessories → Keyboard → Logitech): every item category starts on a fresh page in the PDF with a new header, item categories, brands and items alphabetical, subtotals at each level, grand total last. Selecting a root category shows its item categories; selecting an item (e.g. Keyboard) shows that item brand wise.'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {estimatedPages > 30 && !loading && (
            <span className="text-xs text-right" style={{ color: 'var(--pa-text-muted)' }}>
              ~{estimatedPages.toLocaleString('en-IN')} pages ·{' '}
              {totalRows.toLocaleString('en-IN')} products
              <br />
              Large report — generation may take a while.
              <br />
              Re-print within 1 minute is instant (cached).
            </span>
          )}
          <button
            type="button"
            onClick={handlePrint}
          disabled={printing || loading}
          className="px-4 py-2.5 rounded-xl text-white font-bold text-xs flex items-center gap-2 shadow-sm transition-all disabled:opacity-60"
          style={{ background: 'var(--pa-primary)' }}
        >
            {printing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
            <span>{printing ? 'Generating…' : 'Print PDF'}</span>
          </button>
        </div>
      </div>

      {/* Options */}
      <div className="paces-card p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Category searchable dropdown */}
          <div ref={catRef} className="relative">
            <span className="paces-label block mb-1.5">Category</span>
            <button
              type="button"
              onClick={() => setCatOpen((v) => !v)}
              className="paces-input w-full flex items-center justify-between gap-2 px-3 py-2 text-[13px] text-left"
            >
              <span className="truncate">
                {selectedCategory ? selectedCategory.path : 'All Categories'}
              </span>
              <ChevronDown className="w-4 h-4 shrink-0 opacity-60" />
            </button>
            {catOpen && (
              <div
                className="absolute z-30 mt-1 w-full min-w-[280px] rounded-xl border shadow-lg overflow-hidden"
                style={{ background: 'var(--pa-surface)', borderColor: 'var(--pa-border)' }}
              >
                <div className="p-2 border-b" style={{ borderColor: 'var(--pa-border)' }}>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-50" />
                    <input
                      autoFocus
                      value={catSearch}
                      onChange={(e) => setCatSearch(e.target.value)}
                      placeholder="Search categories…"
                      className="paces-input w-full pl-8 pr-3 py-1.5 text-[13px]"
                    />
                  </div>
                </div>
                <ul className="max-h-72 overflow-y-auto py-1 text-[13px]">
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        setCategoryId(null);
                        setCatOpen(false);
                        setCatSearch('');
                      }}
                      className="w-full text-left px-3 py-1.5 font-semibold hover:opacity-80"
                      style={{
                        color: 'var(--pa-text)',
                        background: categoryId === null ? 'var(--pa-primary-soft, rgba(99,102,241,0.12))' : undefined,
                      }}
                    >
                      All Categories
                    </button>
                  </li>
                  {filteredCategories.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setCategoryId(c.id);
                          setCatOpen(false);
                          setCatSearch('');
                        }}
                        className="w-full text-left px-3 py-1.5 hover:opacity-80 truncate"
                        style={{
                          color: 'var(--pa-text)',
                          paddingLeft: 12 + c.depth * 14,
                          background:
                            categoryId === c.id
                              ? 'var(--pa-primary-soft, rgba(99,102,241,0.12))'
                              : undefined,
                        }}
                        title={c.path}
                      >
                        {catSearch ? c.path : c.name}
                      </button>
                    </li>
                  ))}
                  {filteredCategories.length === 0 && (
                    <li className="px-3 py-2 text-xs" style={{ color: 'var(--pa-text-muted)' }}>
                      No category matches “{catSearch}”.
                    </li>
                  )}
                </ul>
              </div>
            )}
          </div>

          {/* Branch */}
          <div>
            <span className="paces-label block mb-1.5">Branch</span>
            <select
              value={branchId ?? ''}
              onChange={(e) => setBranchId(e.target.value ? Number(e.target.value) : null)}
              className="paces-input w-full px-3 py-2 text-[13px]"
            >
              <option value="">All Branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.code ? ` (${b.code})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Stock filter */}
          <div>
            <span className="paces-label block mb-1.5">Stock filter</span>
            <div
              className="flex rounded-xl border overflow-hidden"
              style={{ borderColor: 'var(--pa-border)' }}
            >
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  onClick={() => setFilter(f.value)}
                  className="flex-1 px-2 py-2 text-xs font-semibold transition-colors"
                  style={
                    filter === f.value
                      ? { background: 'var(--pa-primary)', color: '#fff' }
                      : { color: 'var(--pa-text-muted)', background: 'var(--pa-surface)' }
                  }
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Toggle label="Include serial numbers" checked={includeSerials} onChange={setIncludeSerials} />
          <Toggle label="Include prices" checked={includePrices} onChange={setIncludePrices} />
          {!branchId && (
            <span className="text-xs" style={{ color: 'var(--pa-text-muted)' }}>
              All Branches: separate column for each branch (RMA hub excluded)
              {includeSerials ? ', serials under each branch qty' : ''}.
            </span>
          )}
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((card) => (
          <div key={card.label} className="paces-card p-4">
            <div className="flex items-center justify-between">
              <span className="paces-label">{card.label}</span>
              <card.icon className="w-4 h-4 opacity-50" style={{ color: 'var(--pa-primary)' }} />
            </div>
            <div
              className="text-lg font-bold mt-1.5 paces-tabular"
              style={{ color: 'var(--pa-text)' }}
            >
              {card.value}
            </div>
            {card.sub && (
              <div className="text-[11px] mt-0.5 paces-tabular" style={{ color: 'var(--pa-text-muted)' }}>
                {card.sub}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Preview */}
      <div className="paces-card overflow-hidden">
        <div
          className="flex items-center justify-between flex-wrap gap-2 px-4 py-3 border-b"
          style={{ borderColor: 'var(--pa-border)' }}
        >
          <span className="paces-card-title">Preview</span>
          <span className="text-xs paces-tabular" style={{ color: 'var(--pa-text-muted)' }}>
            {loading
              ? 'Loading…'
              : `${totalRows.toLocaleString('en-IN')} products${previewCapped ? ` · showing first ${rows.length}` : ''}`}
          </span>
        </div>

        {error ? (
          <div className="p-6 text-sm flex items-center gap-2" style={{ color: 'var(--pa-danger, #dc2626)' }}>
            <TriangleAlert className="w-4 h-4" /> {error}
          </div>
        ) : loading && rows.length === 0 ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm" style={{ color: 'var(--pa-text-muted)' }}>
            <Loader2 className="w-4 h-4 animate-spin" /> Loading stock…
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm" style={{ color: 'var(--pa-text-muted)' }}>
            No products match the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={`w-full text-[13px] ${branchMode ? 'min-w-[980px]' : ''}`}>
              <thead>
                <tr className="text-left" style={{ background: 'var(--pa-surface-2, rgba(0,0,0,0.03))' }}>
                  <th className="px-3 py-2.5 font-bold w-10 text-center">Sl.</th>
                  <th className="px-3 py-2.5 font-bold">Item Name</th>
                  {branchCols.map((col) => (
                    <th key={col.id} className="px-3 py-2.5 font-bold text-right align-bottom">
                      {col.name}
                      {col.code && (
                        <span className="block text-[10px] font-medium opacity-60">{col.code}</span>
                      )}
                    </th>
                  ))}
                  {!branchMode && includeSerials && (
                    <th className="px-3 py-2.5 font-bold">Serial Numbers</th>
                  )}
                  <th className="px-3 py-2.5 font-bold text-center">Unit</th>
                  <th className="px-3 py-2.5 font-bold text-right">
                    {branchMode ? 'Total Qty' : 'Qty'}
                  </th>
                  {includePrices && <th className="px-3 py-2.5 font-bold text-right">Rate</th>}
                  {includePrices && <th className="px-3 py-2.5 font-bold text-right">Stock Value</th>}
                </tr>
              </thead>
              <tbody>
                {groupedRows.map((group) => {
                  const colSpan = totalCols;
                  const itemCount = group.items.filter((i) => i.name).length;
                  return (
                    <React.Fragment key={group.name}>
                      <tr style={{ background: '#374151' }}>
                        <td colSpan={colSpan} className="px-3 py-2 font-bold text-white">
                          Category: {group.name}
                          <span className="font-medium opacity-60">
                            {' '}· {group.totalProducts} products
                            {itemCount ? ` · ${itemCount} item categories` : ''}
                            {' '}· {group.brands.length} brands
                          </span>
                        </td>
                      </tr>
                      {group.items.map((itemCat, itemIndex) => (
                        <React.Fragment key={itemCat.name || '(brand-only)'}>
                          {/* Every item category starts on a fresh PDF
                              page with a new header — show that break
                              in the preview between item categories. */}
                          {itemIndex > 0 && (
                            <tr aria-hidden="true">
                              <td
                                colSpan={colSpan}
                                className="px-3 pt-3 pb-1 text-center text-[11px] font-medium"
                                style={{
                                  color: 'var(--pa-text-muted)',
                                  borderTop: '3px dashed var(--pa-border)',
                                }}
                              >
                                — page break · {itemCat.name || group.name} starts on a
                                new page in the PDF —
                              </td>
                            </tr>
                          )}
                          {itemCat.name && (
                            <tr style={{ background: '#d1d5db' }}>
                              <td colSpan={colSpan} className="px-3 py-1.5 font-bold" style={{ color: '#111827' }}>
                                {itemCat.name}
                                <span className="font-medium opacity-60">
                                  {' '}· {itemCat.totalProducts} products · {itemCat.brands.length} brands
                                  {' '}· starts on a new page
                                </span>
                              </td>
                            </tr>
                          )}
                          {itemCat.brands.map((brand) => (
                            <React.Fragment key={brand.name}>
                              {/* Brand heading: plain italic text, no bar — brands are not categories */}
                              <tr>
                                <td colSpan={colSpan} className="pl-6 pr-3 pt-2 pb-1 text-[13px] italic font-bold underline decoration-gray-300 underline-offset-4" style={{ color: 'var(--pa-text-muted)' }}>
                                  Brand: {brand.name}
                                </td>
                              </tr>
                              {brand.rows.map((row) => {
                                rowIndex += 1;
                                // Single branch: plain serial list, capped.
                                // All Branches: serials print inside each
                                // branch column cell, under that branch qty.
                                const shownSerials = row.serials.slice(0, PREVIEW_SERIALS);
                                const extraSerials = row.serials.length - shownSerials.length;
                                return (
                                  <tr key={row.id} className="border-t align-top" style={{ borderColor: 'var(--pa-border)', color: 'var(--pa-text)' }}>
                                    <td className="px-3 py-2 text-center opacity-60 paces-tabular">{rowIndex}</td>
                                    <td className="px-3 py-2">
                                      <div className="font-medium">{row.name}</div>
                                      {row.sku && (
                                        <div className="text-[11px] opacity-60">{row.sku}</div>
                                      )}
                                      {row.itemCategoryName && row.categoryName && row.categoryName !== row.itemCategoryName && row.categoryName !== group.name && (
                                        <div className="text-[11px] opacity-60">{row.categoryName}</div>
                                      )}
                                    </td>
                                    {branchCols.map((col) => {
                                      const bQty = branchQtyOf(row.branchQty, col.id);
                                      const bSerials =
                                        row.serialsByBranch?.find((g) => g.branchId === col.id)
                                          ?.serials || [];
                                      const shown = bSerials.slice(
                                        0,
                                        PREVIEW_SERIALS_PER_BRANCH
                                      );
                                      const extra = bSerials.length - shown.length;
                                      return (
                                        <td key={col.id} className="px-3 py-2 align-top">
                                          <div
                                            className={`text-right font-semibold paces-tabular ${bQty ? '' : 'opacity-40'}`}
                                          >
                                            {bQty.toLocaleString('en-IN')}
                                          </div>
                                          {includeSerials && shown.length > 0 && (
                                            <div className="mt-0.5 text-[11px] leading-snug break-words opacity-70">
                                              {shown.join(', ')}
                                              {extra > 0 && (
                                                <span className="opacity-60">
                                                  , +{extra} more
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </td>
                                      );
                                    })}
                                    {!branchMode && includeSerials && (
                                      <td className="px-3 py-2 text-xs break-words max-w-[320px]">
                                        {row.serials.length ? (
                                          <>
                                            {shownSerials.join(', ')}
                                            {extraSerials > 0 && (
                                              <span className="opacity-60">
                                                , +{extraSerials} more
                                              </span>
                                            )}
                                          </>
                                        ) : (
                                          <span className="opacity-50">—</span>
                                        )}
                                      </td>
                                    )}
                                    <td className="px-3 py-2 text-center">{row.unit}</td>
                                    <td className="px-3 py-2 text-right font-semibold paces-tabular">{row.qty.toLocaleString('en-IN')}</td>
                                    {includePrices && (
                                      <td className="px-3 py-2 text-right paces-tabular">{row.unitPrice > 0 ? formatTaka(row.unitPrice) : '—'}</td>
                                    )}
                                    {includePrices && (
                                      <td className="px-3 py-2 text-right font-semibold paces-tabular">{formatTaka(row.value)}</td>
                                    )}
                                  </tr>
                                );
                              })}
                              {totalRow(
                                `Brand Subtotal — ${brand.name}`,
                                brand.totalBranchQty,
                                brand.totalQty,
                                brand.totalValue,
                                'border-t font-bold',
                                { borderColor: 'var(--pa-border)', color: 'var(--pa-text)' }
                              )}
                            </React.Fragment>
                          ))}
                          {itemCat.name &&
                            totalRow(
                              `${itemCat.name} Total`,
                              itemCat.totalBranchQty,
                              itemCat.totalQty,
                              itemCat.totalValue,
                              'border-t font-bold',
                              {
                                borderColor: 'var(--pa-border)',
                                color: 'var(--pa-text)',
                                background: 'var(--pa-surface-2, rgba(0,0,0,0.03))',
                              }
                            )}
                        </React.Fragment>
                      ))}
                      {totalRow(
                        `Category Total — ${group.name}`,
                        group.totalBranchQty,
                        group.totalQty,
                        group.totalValue,
                        'border-t-2 font-bold',
                        {
                          borderColor: 'var(--pa-border)',
                          color: 'var(--pa-text)',
                          background: 'var(--pa-surface-2, rgba(0,0,0,0.05))',
                        }
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
              {summary && (
                <tfoot>
                  {totalRow(
                    <>
                      Grand Total
                      {previewCapped && (
                        <span className="font-medium opacity-60">
                          {' '}(all {totalRows.toLocaleString('en-IN')} products)
                        </span>
                      )}
                    </>,
                    summary.totalBranchQty,
                    summary.totalQty,
                    summary.totalValue,
                    'border-t-2 font-bold text-sm',
                    { borderColor: 'var(--pa-text)', color: 'var(--pa-text)' }
                  )}
                </tfoot>
              )}
            </table>
          </div>
        )}

        {(previewCapped || truncated) && !error && (
          <div
            className="px-4 py-2.5 text-xs border-t"
            style={{ borderColor: 'var(--pa-border)', color: 'var(--pa-text-muted)' }}
          >
            {truncated
              ? 'Report capped at 5,000 products — narrow the category/branch filter. The PDF notes this too.'
              : `Preview shows the first ${rows.length} products; the PDF includes all ${totalRows.toLocaleString('en-IN')}.`}
          </div>
        )}
      </div>
    </div>
  );
}
