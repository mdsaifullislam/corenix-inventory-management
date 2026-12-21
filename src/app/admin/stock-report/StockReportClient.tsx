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
  StockCategoryOption,
  StockFilter,
  StockReportRow,
  StockReportSummary,
} from '@/lib/stock-report';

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
  const [fromDate, setFromDate] = useState(() => {
    const t = new Date().toISOString().slice(0, 10);
    return `${t.slice(0, 8)}01`;
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [includePrices, setIncludePrices] = useState(true);

  const [summary, setSummary] = useState<StockReportSummary | null>(null);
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
        fromDate,
        toDate,
      });
      if (categoryId) qs.set('categoryId', String(categoryId));
      if (branchId) qs.set('branchId', String(branchId));
      const res = await fetch(`/api/admin/stock-report?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load stock report');
      setCategories(data.categories || []);
      setBranches(data.branches || []);
      setSummary(data.summary);
      setRows(data.rows || []);
      setTotalRows(data.totalRows || 0);
      setPreviewCapped(!!data.previewCapped);
      setTruncated(!!data.truncated);
    } catch (e: any) {
      setError(e.message || 'Failed to load stock report');
    } finally {
      setLoading(false);
    }
  }, [categoryId, branchId, filter, includeSerials, fromDate, toDate]);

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

  const groupedRows = useMemo(() => {
    const groups: { name: string; brands: { name: string; rows: StockReportRow[] }[] }[] = [];
    for (const row of rows) {
      let group = groups[groups.length - 1];
      if (!group || group.name !== row.groupCategoryName) {
        group = { name: row.groupCategoryName, brands: [] };
        groups.push(group);
      }
      let brand = group.brands[group.brands.length - 1];
      if (!brand || brand.name !== row.brandName) {
        brand = { name: row.brandName, rows: [] };
        group.brands.push(brand);
      }
      brand.rows.push(row);
    }
    return groups;
  }, [rows]);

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
        fromDate,
        toDate,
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
  // a portrait page holds ~7 products (header repeated per category),
  // without serials ~20. Grouped reports also waste part-pages per
  // category, so this stays an estimate, labelled as such.
  const estimatedPages = totalRows
    ? Math.max(1, Math.ceil(totalRows / (includeSerials ? 7 : 24)))
    : 0;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <div
            className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider mb-1"
            style={{ color: 'var(--pa-primary)' }}
          >
            <ClipboardList className="w-4 h-4" />
            <span>Inventory</span>
          </div>
          <h1 className="text-2xl font-black" style={{ color: 'var(--pa-text)' }}>
            Stock Report
          </h1>
          <p className="text-xs mt-1" style={{ color: 'var(--pa-text-muted)' }}>
            Stock Report (Category & Brand Wise) — opening, in, out, closing, rate and stock value.
            Selecting a category includes all its subcategories.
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

        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <label className="block">
            <span className="paces-label block mb-1.5">Period from</span>
            <input
              type="date"
              value={fromDate}
              max={toDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="paces-input px-3 py-2 text-[13px]"
            />
          </label>
          <label className="block">
            <span className="paces-label block mb-1.5">As on (to)</span>
            <input
              type="date"
              value={toDate}
              min={fromDate}
              onChange={(e) => setToDate(e.target.value)}
              className="paces-input px-3 py-2 text-[13px]"
            />
          </label>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pb-2">
            <Toggle label="Include serial numbers" checked={includeSerials} onChange={setIncludeSerials} />
            <Toggle label="Include prices" checked={includePrices} onChange={setIncludePrices} />
          </div>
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
              className="text-lg font-black mt-1.5 paces-tabular"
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
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left" style={{ background: 'var(--pa-surface-2, rgba(0,0,0,0.03))' }}>
                  <th className="px-3 py-2.5 font-bold w-10 text-center">Sl.</th>
                  <th className="px-3 py-2.5 font-bold">Item Code</th>
                  <th className="px-3 py-2.5 font-bold">Item Name</th>
                  {includeSerials && <th className="px-3 py-2.5 font-bold">Serial Numbers</th>}
                  <th className="px-3 py-2.5 font-bold text-center">Unit</th>
                  <th className="px-3 py-2.5 font-bold text-right">Opening</th>
                  <th className="px-3 py-2.5 font-bold text-right">In</th>
                  <th className="px-3 py-2.5 font-bold text-right">Out</th>
                  <th className="px-3 py-2.5 font-bold text-right">Closing</th>
                  {includePrices && <th className="px-3 py-2.5 font-bold text-right">Rate</th>}
                  {includePrices && <th className="px-3 py-2.5 font-bold text-right">Stock Value</th>}
                </tr>
              </thead>
              <tbody>
                {groupedRows.map((group) => {
                  const groupRows = group.brands.flatMap((b) => b.rows);
                  return (
                    <React.Fragment key={group.name}>
                      <tr style={{ background: 'var(--pa-primary-soft, rgba(99,102,241,0.10))' }}>
                        <td colSpan={7 + (includeSerials ? 1 : 0) + (includePrices ? 2 : 0)} className="px-3 py-2 font-black" style={{ color: 'var(--pa-text)' }}>
                          Category: {group.name}
                          <span className="font-medium opacity-60">
                            {' '}· {groupRows.length} products
                          </span>
                        </td>
                      </tr>
                      {group.brands.map((brand) => (
                        <React.Fragment key={brand.name}>
                          <tr>
                            <td colSpan={7 + (includeSerials ? 1 : 0) + (includePrices ? 2 : 0)} className="px-3 py-1.5 italic font-bold" style={{ color: 'var(--pa-text-muted)' }}>
                              Brand: {brand.name}
                            </td>
                          </tr>
                          {brand.rows.map((row) => {
                            rowIndex += 1;
                            const shownSerials = row.serials.slice(0, PREVIEW_SERIALS);
                            const extraSerials = row.serials.length - shownSerials.length;
                            return (
                              <tr key={row.id} className="border-t align-top" style={{ borderColor: 'var(--pa-border)', color: 'var(--pa-text)' }}>
                                <td className="px-3 py-2 text-center opacity-60 paces-tabular">{rowIndex}</td>
                                <td className="px-3 py-2 whitespace-nowrap">{row.sku || '—'}</td>
                                <td className="px-3 py-2">
                                  <div className="font-medium">{row.name}</div>
                                  {row.categoryName && row.categoryName !== group.name && (
                                    <div className="text-[11px] opacity-60">{row.categoryName}</div>
                                  )}
                                </td>
                                {includeSerials && (
                                  <td className="px-3 py-2 text-xs break-words max-w-[300px]">
                                    {row.serials.length ? (
                                      <>{shownSerials.join(', ')}{extraSerials > 0 && <span className="opacity-60">, +{extraSerials} more</span>}</>
                                    ) : (<span className="opacity-50">—</span>)}
                                  </td>
                                )}
                                <td className="px-3 py-2 text-center">{row.unit}</td>
                                <td className="px-3 py-2 text-right paces-tabular">{row.openingQty.toLocaleString('en-IN')}</td>
                                <td className="px-3 py-2 text-right paces-tabular">{row.inQty.toLocaleString('en-IN')}</td>
                                <td className="px-3 py-2 text-right paces-tabular">{row.outQty.toLocaleString('en-IN')}</td>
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
                          <tr className="border-t font-bold" style={{ borderColor: 'var(--pa-border)', color: 'var(--pa-text)' }}>
                            <td colSpan={3 + (includeSerials ? 1 : 0)} className="px-3 py-2 text-right">Brand Subtotal — {brand.name}</td>
                            <td />
                            <td className="px-3 py-2 text-right paces-tabular">{brand.rows.reduce((a, r) => a + r.openingQty, 0).toLocaleString('en-IN')}</td>
                            <td className="px-3 py-2 text-right paces-tabular">{brand.rows.reduce((a, r) => a + r.inQty, 0).toLocaleString('en-IN')}</td>
                            <td className="px-3 py-2 text-right paces-tabular">{brand.rows.reduce((a, r) => a + r.outQty, 0).toLocaleString('en-IN')}</td>
                            <td className="px-3 py-2 text-right paces-tabular">{brand.rows.reduce((a, r) => a + r.qty, 0).toLocaleString('en-IN')}</td>
                            {includePrices && <td />}
                            {includePrices && (
                              <td className="px-3 py-2 text-right paces-tabular">{formatTaka(brand.rows.reduce((a, r) => a + r.value, 0))}</td>
                            )}
                          </tr>
                        </React.Fragment>
                      ))}
                      <tr className="border-t-2 font-black" style={{ borderColor: 'var(--pa-border)', color: 'var(--pa-text)', background: 'var(--pa-surface-2, rgba(0,0,0,0.03))' }}>
                        <td colSpan={3 + (includeSerials ? 1 : 0)} className="px-3 py-2 text-right">Category Total — {group.name}</td>
                        <td />
                        <td className="px-3 py-2 text-right paces-tabular">{groupRows.reduce((a, r) => a + r.openingQty, 0).toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 text-right paces-tabular">{groupRows.reduce((a, r) => a + r.inQty, 0).toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 text-right paces-tabular">{groupRows.reduce((a, r) => a + r.outQty, 0).toLocaleString('en-IN')}</td>
                        <td className="px-3 py-2 text-right paces-tabular">{groupRows.reduce((a, r) => a + r.qty, 0).toLocaleString('en-IN')}</td>
                        {includePrices && <td />}
                        {includePrices && (
                          <td className="px-3 py-2 text-right paces-tabular">{formatTaka(groupRows.reduce((a, r) => a + r.value, 0))}</td>
                        )}
                      </tr>
                    </React.Fragment>
                  );
                })}
              </tbody>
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
