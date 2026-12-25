'use client';


import React, { useState, useEffect, useRef } from 'react';
import { adminAlert } from '@/lib/admin-events';
import { effectivePrice } from '@/lib/pricing';
import { effectiveStockStatus, isInventorySynced } from '@/lib/inventory-sync-shared';
import { useProductSearch } from '@/components/admin/useProductSearch';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Plus,
  Search,
  Edit3,
  Trash2,
  X,
  ChevronDown,
  Check,
  Loader2,
  AlertCircle,
  Archive,
} from 'lucide-react';

export interface ProductItem {
  id: number;
  name: string;
  slug: string;
  sku: string;
  barcode?: string | null;
  model?: string | null;
  mpn?: string | null;
  brand_id: number;
  category_id: number;
  brand_name: string;
  category_name: string;
  primary_image?: string | null;
  overview?: string | null;
  key_features_json?: unknown;
  specification_count?: number | string | null;
  meta_title?: string | null;
  meta_desc?: string | null;
  focus_keyword?: string | null;
  purchase_cost: number;
  selling_price: number;
  discount_price?: number | null;
  special_price?: number | null;
  total_stock?: number | null;
  stock_status?: string | null;
  sync_with_inventory?: boolean | number | string | null;
  custom_stock_qty?: number | string | null;
  status?: string | null;
  seo_score?: number | null;
  is_featured?: number | boolean;
  is_hot?: number | boolean;
  is_new?: number | boolean;
  is_sale?: number | boolean;
  is_pc_builder?: number | boolean;
  created_at?: string;
}

export interface ProductListCounts {
  all: number;
  trending: number;
  hotDeals: number;
  pcBuilder: number;
  missingDetails: number;
}

interface Props {
  initialProducts: ProductItem[];
  initialTotal: number;
  initialCounts: ProductListCounts;
  initialCategories: string[];
  initialBrands: string[];
}

type SearchFieldFilter = 'all' | 'name' | 'model' | 'sku' | 'barcode';
type HighlightFilter = 'all' | 'trending' | 'hot_deals' | 'pc_builder' | 'missing_details';

function getMissingDetails(product: ProductItem): string[] {
  const missing: string[] = [];
  if (!product.primary_image?.trim()) missing.push('Product image');
  if (!product.overview?.trim()) missing.push('Overview');

  let hasKeyFeature = false;
  try {
    const rawFeatures = product.key_features_json;
    const features = typeof rawFeatures === 'string'
      ? JSON.parse(rawFeatures || '[]')
      : rawFeatures;

    const hasContent = (value: unknown): boolean => {
      if (typeof value === 'string') return value.trim().length > 0;
      if (Array.isArray(value)) return value.some(hasContent);
      if (value && typeof value === 'object') {
        return Object.values(value).some(hasContent);
      }
      return false;
    };

    hasKeyFeature = hasContent(features);
  } catch {
    hasKeyFeature = typeof product.key_features_json === 'string'
      && product.key_features_json.trim().length > 0;
  }
  if (!hasKeyFeature) missing.push('Key features');
  if (Number(product.specification_count || 0) < 1) missing.push('Specifications');
  if (!product.meta_title?.trim()) missing.push('SEO title');
  if (!product.meta_desc?.trim()) missing.push('SEO description');
  if (!product.focus_keyword?.trim()) missing.push('SEO focus keyword');
  return missing;
}

export default function ProductsManager({
  initialProducts,
  initialTotal,
  initialCounts,
  initialCategories,
  initialBrands,
}: Props) {
  // Perf round 3: `products` is ONE server page (48 rows), not the whole
  // catalogue. Search/filters/pagination run in SQL via
  // /api/products?fields=list&page=…; `total` is the filtered count and
  // `counts`/facets are catalogue-wide. The SSR first page seeds all of
  // it, so opening the screen needs no extra fetch. (Previously the full
  // ~1,415-row list background-downloaded after first paint.)
  const [products, setProducts] = useState<ProductItem[]>(initialProducts);
  const [total, setTotal] = useState(initialTotal);
  const [counts, setCounts] = useState<ProductListCounts>(initialCounts);
  const [categoriesList, setCategoriesList] = useState<string[]>(initialCategories);
  const [brandsList, setBrandsList] = useState<string[]>(initialBrands);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');
  const [listPage, setListPage] = useState(1);
  const LIST_PAGE_SIZE = 48;
  const [searchField, setSearchField] = useState<SearchFieldFilter>('all');
  const [highlightFilter, setHighlightFilter] = useState<HighlightFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<string>('all');

  // Fetch the current page whenever search/filters/page change (or a
  // mutation bumps refreshKey). Typing debounces 300ms; pager/filter
  // clicks fetch immediately; stale responses are aborted.
  const filterKey = [searchQuery, searchField, highlightFilter, categoryFilter, brandFilter, stockFilter].join('|');
  const prevFilterKey = useRef(filterKey);
  const prevSearchQuery = useRef(searchQuery);
  // SSR rendered page 1 unfiltered; remember that request so mount (and
  // StrictMode's double effect in dev) does not refetch it.
  const lastRequestKey = useRef(`${filterKey}|1|0`);
  useEffect(() => {
    if (prevFilterKey.current !== filterKey) {
      prevFilterKey.current = filterKey;
      // A filter change always returns to page 1 — set it and let the
      // next effect run fetch, instead of fetching the old page first.
      if (listPage !== 1) {
        setListPage(1);
        return;
      }
    }
    const requestKey = `${filterKey}|${listPage}|${refreshKey}`;
    if (requestKey === lastRequestKey.current) return;
    lastRequestKey.current = requestKey;
    const controller = new AbortController();
    const delay = prevSearchQuery.current !== searchQuery ? 300 : 0;
    prevSearchQuery.current = searchQuery;
    setListLoading(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          fields: 'list',
          page: String(listPage),
          limit: String(LIST_PAGE_SIZE),
          field: searchField,
          highlight: highlightFilter,
          category: categoryFilter,
          brand: brandFilter,
          status: stockFilter,
        });
        if (searchQuery.trim()) params.set('q', searchQuery.trim());
        const res = await fetch(`/api/products?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) throw new Error(data.error || 'Unable to load products.');
        setProducts(Array.isArray(data.products) ? data.products : []);
        setTotal(Number(data.total) || 0);
        if (data.counts) setCounts(data.counts);
        if (Array.isArray(data.categories)) setCategoriesList(data.categories);
        if (Array.isArray(data.brands)) setBrandsList(data.brands);
        setListError('');
        // Rows deleted/archived under us can leave the page past the end.
        if (Number(data.total) > 0 && listPage > Number(data.totalPages)) {
          setListPage(Number(data.totalPages));
        }
      } catch (err: any) {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        lastRequestKey.current = '';
        setListError(err.message || 'Unable to load products.');
      } finally {
        if (!controller.signal.aborted) setListLoading(false);
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, listPage, refreshKey]);

  const [copiedSku, setCopiedSku] = useState<string | null>(null);
  const [updatingFlag, setUpdatingFlag] = useState<{ id: number; field: 'is_featured' | 'is_hot' } | null>(null);
  const [updatingStockStatusId, setUpdatingStockStatusId] = useState<number | null>(null);
  const [updatingSyncId, setUpdatingSyncId] = useState<number | null>(null);
  const showToast = (text: string, type: 'success' | 'error' | 'warning' | 'info' = 'success') =>
    adminAlert({ type, title: text.replace(/ ?[⭐]/g, '') });
  // Bulk multi-select state
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkWorking, setBulkWorking] = useState(false);
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false);
  const [showBulkArchiveModal, setShowBulkArchiveModal] = useState(false);
  const [blockedAfterDelete, setBlockedAfterDelete] = useState<{ id: number; name: string }[]>([]);
  // Redirect option shared by the bulk delete/archive modals
  const [redirectChoice, setRedirectChoice] = useState<'none' | 'home' | 'product'>('none');
  const [redirectProductSlug, setRedirectProductSlug] = useState('');
  const [redirectProductName, setRedirectProductName] = useState('');
  // Redirect target search runs on the server (30 rows as you type)
  // instead of filtering the whole downloaded catalogue. List variant =
  // drafts included, archived excluded, as the old picker behaved.
  const redirectPicker = useProductSearch({ variant: 'list', pageSize: 30, requireTerm: true });
  const redirectSearch = redirectPicker.search;
  const setRedirectSearch = redirectPicker.setSearch;
  // URL Redirects manager
  const [showRedirectsModal, setShowRedirectsModal] = useState(false);
  const [redirectsList, setRedirectsList] = useState<{ id: number; source_slug: string; target_url: string }[]>([]);
  const [redirectsLoading, setRedirectsLoading] = useState(false);
  // Archived & Deleted viewer
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [archiveTab, setArchiveTab] = useState<'archived' | 'deleted'>('archived');
  const [archiveData, setArchiveData] = useState<{
    archived: { id: number; name: string; sku: string; slug: string; updated_at: string; redirect_target: string | null }[];
    deleted: { product_id: number | null; name: string | null; sku: string | null; slug: string; deleted_at: string; redirect_target: string | null; source: string }[];
  }>({ archived: [], deleted: [] });
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [confirmDeleteArchivedId, setConfirmDeleteArchivedId] = useState<number | null>(null);
  const [archiveSearch, setArchiveSearch] = useState('');
  const [archiveSelectedIds, setArchiveSelectedIds] = useState<number[]>([]);
  const [archiveBulkWorking, setArchiveBulkWorking] = useState(false);
  const [confirmBulkDeleteArchived, setConfirmBulkDeleteArchived] = useState(false);

  // Category/brand dropdowns and highlight counts come from the server
  // (catalogue-wide). The dropdowns previously only listed brands and
  // categories present in the first 48 SSR rows; they are complete now.
  const trendingCount = counts.trending;
  const hotDealsCount = counts.hotDeals;
  const pcBuilderCount = counts.pcBuilder;
  const missingDetailsCount = counts.missingDetails;

  // Copy SKU helper
  const handleCopySku = (sku: string) => {
    navigator.clipboard.writeText(sku);
    setCopiedSku(sku);
    setTimeout(() => setCopiedSku(null), 2000);
  };

  // Toggle Featured/Trending or Hot Deal directly
  const handleToggleFlag = async (productId: number, field: 'is_featured' | 'is_hot', currentValue: boolean | number | undefined) => {
    const targetProduct = products.find(p => p.id === productId);
    if (!targetProduct) return;

    const newValue = !Boolean(currentValue);
    setUpdatingFlag({ id: productId, field });
    const countKey = field === 'is_featured' ? 'trending' : 'hotDeals';
    setCounts(prev => ({ ...prev, [countKey]: Math.max(0, prev[countKey] + (newValue ? 1 : -1)) }));

    // Optimistic UI update
    setProducts(prev =>
      prev.map(p => {
        if (p.id === productId) {
          return { ...p, [field]: newValue };
        }
        return p;
      })
    );

    try {
      const res = await fetch(`/api/products/${productId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: newValue }),
      });

      if (!res.ok) {
        throw new Error('Failed to update promotion status');
      }
      // Under the matching highlight filter the row leaves the list.
      if (
        (field === 'is_featured' && highlightFilter === 'trending') ||
        (field === 'is_hot' && highlightFilter === 'hot_deals')
      ) {
        setRefreshKey(k => k + 1);
      }

      const label = field === 'is_featured' ? 'Trending Status' : 'Hot Deal Status';
      showToast(`"${targetProduct.name.slice(0, 24)}..." ${label} is now ${newValue ? 'ACTIVE ⭐' : 'OFF'}`);
    } catch (err: any) {
      // Rollback
      setCounts(prev => ({ ...prev, [countKey]: Math.max(0, prev[countKey] + (newValue ? -1 : 1)) }));
      setProducts(prev =>
        prev.map(p => {
          if (p.id === productId) {
            return { ...p, [field]: currentValue };
          }
          return p;
        })
      );
      showToast('Error updating status: ' + err.message, 'error');
    } finally {
      setUpdatingFlag(null);
    }
  };

  // Change product stock status directly
  const handleUpdateStockStatus = async (productId: number, newStockStatus: string) => {
    const targetProduct = products.find(p => p.id === productId);
    if (!targetProduct) return;
    const oldStatus = targetProduct.stock_status || 'In Stock';

    setUpdatingStockStatusId(productId);
    // Optimistic UI update
    setProducts(prev =>
      prev.map(p => {
        if (p.id === productId) {
          return { ...p, stock_status: newStockStatus };
        }
        return p;
      })
    );

    try {
      const res = await fetch(`/api/products/${productId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stock_status: newStockStatus }),
      });

      if (!res.ok) {
        throw new Error('Failed to update product stock status');
      }
      // Under a stock-status filter the row may leave the list.
      if (stockFilter !== 'all') setRefreshKey(k => k + 1);

      showToast(`"${targetProduct.name.slice(0, 22)}..." status changed to "${newStockStatus}"`);
    } catch (err: any) {
      // Rollback
      setProducts(prev =>
        prev.map(p => {
          if (p.id === productId) {
            return { ...p, stock_status: oldStatus };
          }
          return p;
        })
      );
      showToast('Error updating stock status: ' + err.message, 'error');
    } finally {
      setUpdatingStockStatusId(null);
    }
  };

  // Toggle "Sync with website" (single row or bulk selection).
  // Internal inventory always updates on purchase; synced = website
  // shows real stock/status, not synced (default) = website shows
  // manual status + custom stock number when set.
  const handleToggleInventorySync = async (ids: number[], sync: boolean) => {
    if (!ids.length) return;
    if (ids.length === 1) setUpdatingSyncId(ids[0]);
    else setBulkWorking(true);
    const previous = new Map(products.map(p => [p.id, p.sync_with_inventory]));
    setProducts(prev => prev.map(p => (ids.includes(p.id) ? { ...p, sync_with_inventory: sync } : p)));
    try {
      const res = await fetch('/api/admin/products/inventory-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, sync }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to update website sync');
      showToast(
        ids.length === 1
          ? sync
            ? 'Synced with website — website now shows real stock quantity/status'
            : 'Not synced — website shows manual status/custom number; internal inventory still updates on purchase'
          : `${ids.length} products ${sync ? 'synced with website' : 'not synced (website shows manual status/custom number)'}`
      );
      if (stockFilter !== 'all') setRefreshKey(k => k + 1);
    } catch (err: any) {
      setProducts(prev =>
        prev.map(p => (ids.includes(p.id) ? { ...p, sync_with_inventory: previous.get(p.id) } : p))
      );
      showToast('Error updating website sync: ' + err.message, 'error');
    } finally {
      setUpdatingSyncId(null);
      setBulkWorking(false);
    }
  };

  // Search/filters/pagination are server-side now; `products` is the
  // current page and `total` the filtered count.
  const totalListPages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
  const safeListPage = Math.min(listPage, totalListPages);
  const pagedProducts = products;

  // ── Bulk multi-select helpers ──
  // BEHAVIOUR CHANGE (perf round 3): select-all now selects only the
  // current page (48 rows), not every filtered product in the catalogue
  // — the browser no longer holds the full filtered list. Selections
  // still accumulate across pages/filters until cleared or acted on.
  const allPageSelected =
    pagedProducts.length > 0 && pagedProducts.every(p => selectedIds.includes(p.id));
  const somePageSelected = pagedProducts.some(p => selectedIds.includes(p.id));

  const toggleSelectProduct = (id: number) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleSelectAllPage = () => {
    if (allPageSelected) {
      const pageIdSet = new Set(pagedProducts.map(p => p.id));
      setSelectedIds(prev => prev.filter(id => !pageIdSet.has(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...pagedProducts.map(p => p.id)])));
    }
  };

  const runBulkAction = async (action: 'archive' | 'delete' | 'restore', ids: number[], redirectTo?: string) => {
    const res = await fetch('/api/products/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ids, ...(redirectTo ? { redirectTo } : {}) }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Bulk action failed');
    return data as { processedIds: number[]; blocked: { id: number; name: string }[]; approvalRequired?: boolean; requestedIds?: number[] };
  };

  const bulkRedirectTarget = (): string => {
    if (redirectChoice === 'home') return '/';
    if (redirectChoice === 'product' && redirectProductSlug) return `/${redirectProductSlug}`;
    return '';
  };

  const resetRedirectPicker = () => {
    setRedirectChoice('none');
    setRedirectProductSlug('');
    setRedirectProductName('');
    setRedirectSearch('');
  };

  const handleBulkArchive = async (ids: number[], redirectTo?: string) => {
    if (ids.length === 0) return;
    setBulkWorking(true);
    try {
      const data = await runBulkAction('archive', ids, redirectTo);
      setRefreshKey(k => k + 1);
      setSelectedIds(prev => prev.filter(id => !data.processedIds.includes(id)));
      setBlockedAfterDelete(prev => prev.filter(b => !data.processedIds.includes(b.id)));
      setShowBulkArchiveModal(false);
      resetRedirectPicker();
      showToast(`${data.processedIds.length} product(s) archived`);
    } catch (err: any) {
      showToast('Error archiving products: ' + err.message, 'error');
    } finally {
      setBulkWorking(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setBulkWorking(true);
    try {
      const data = await runBulkAction('delete', selectedIds, bulkRedirectTarget() || undefined);
      if (data.approvalRequired) {
        setSelectedIds([]);
        setShowBulkDeleteModal(false);
        resetRedirectPicker();
        adminAlert({
          type: 'warning',
          title: 'Delete requests sent',
          message: 'Only the Super Admin can delete permanently — the requests are waiting under Purchase Approvals.',
        });
        return;
      }
      setRefreshKey(k => k + 1);
      setSelectedIds([]);
      setShowBulkDeleteModal(false);
      resetRedirectPicker();
      if (data.blocked.length > 0) {
        setBlockedAfterDelete(data.blocked);
      } else {
        showToast(`${data.processedIds.length} product(s) deleted permanently`);
      }
    } catch (err: any) {
      showToast('Error deleting products: ' + err.message, 'error');
    } finally {
      setBulkWorking(false);
    }
  };

  // ── URL Redirects manager ──
  const loadRedirects = async () => {
    setRedirectsLoading(true);
    try {
      const res = await fetch('/api/products/redirects');
      const data = await res.json();
      setRedirectsList(data.redirects || []);
    } catch {
      setRedirectsList([]);
    } finally {
      setRedirectsLoading(false);
    }
  };

  const openRedirectsManager = () => {
    setShowRedirectsModal(true);
    loadRedirects();
  };

  const handleRemoveRedirect = async (id: number) => {
    try {
      const res = await fetch(`/api/products/redirects?id=${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove redirect');
      setRedirectsList(prev => prev.filter(r => r.id !== id));
      showToast('Redirect removed');
    } catch (err: any) {
      showToast('Error removing redirect: ' + err.message, 'error');
    }
  };

  // ── Archived & Deleted viewer ──
  const loadArchiveData = async () => {
    setArchiveLoading(true);
    try {
      const res = await fetch('/api/products/archive-list');
      const data = await res.json();
      setArchiveData({ archived: data.archived || [], deleted: data.deleted || [] });
    } catch {
      setArchiveData({ archived: [], deleted: [] });
    } finally {
      setArchiveLoading(false);
    }
  };

  const openArchiveViewer = () => {
    setShowArchiveModal(true);
    setConfirmDeleteArchivedId(null);
    setArchiveSearch('');
    setArchiveSelectedIds([]);
    setConfirmBulkDeleteArchived(false);
    loadArchiveData();
  };

  const handleRestoreArchived = async (id: number) => {
    try {
      const res = await fetch(`/api/products/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'published' }),
      });
      if (!res.ok) throw new Error('Failed to restore product');
      setArchiveData(prev => ({ ...prev, archived: prev.archived.filter(p => p.id !== id) }));
      setRefreshKey(k => k + 1);
      showToast('Product restored and published again');
    } catch (err: any) {
      showToast('Error restoring product: ' + err.message, 'error');
    }
  };

  const handleDeleteArchived = async (id: number) => {
    try {
      const res = await fetch(`/api/products/${id}?permanent=1`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete product');
      setConfirmDeleteArchivedId(null);
      if (data.approvalRequired) {
        adminAlert({
          type: 'warning',
          title: 'Delete request sent',
          message: 'Only the Super Admin can delete permanently — the request is waiting under Purchase Approvals.',
        });
        return;
      }
      showToast('Product deleted permanently');
      loadArchiveData();
      setRefreshKey(k => k + 1);
    } catch (err: any) {
      showToast(err.message, 'info');
    }
  };

  const toggleArchiveSelected = (id: number) =>
    setArchiveSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  const chunkIds = (arr: number[], size: number) => {
    const out: number[][] = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  };

  const handleBulkRestoreArchived = async () => {
    if (archiveSelectedIds.length === 0) return;
    setArchiveBulkWorking(true);
    try {
      const processed: number[] = [];
      for (const chunk of chunkIds(archiveSelectedIds, 500)) {
        const data = await runBulkAction('restore', chunk);
        processed.push(...data.processedIds);
      }
      setArchiveSelectedIds([]);
      setRefreshKey(k => k + 1);
      showToast(`${processed.length} product(s) restored and published`);
      loadArchiveData();
    } catch (err: any) {
      showToast('Error restoring products: ' + err.message, 'error');
    } finally {
      setArchiveBulkWorking(false);
    }
  };

  const handleBulkDeleteArchived = async () => {
    if (archiveSelectedIds.length === 0) return;
    setArchiveBulkWorking(true);
    try {
      const processed: number[] = [];
      const blocked: { id: number; name: string }[] = [];
      for (const chunk of chunkIds(archiveSelectedIds, 500)) {
        const data = await runBulkAction('delete', chunk);
        if (data.approvalRequired) {
          setArchiveSelectedIds([]);
          setConfirmBulkDeleteArchived(false);
          adminAlert({
            type: 'warning',
            title: 'Delete requests sent',
            message: 'Only the Super Admin can delete permanently — the requests are waiting under Purchase Approvals.',
          });
          return;
        }
        processed.push(...data.processedIds);
        blocked.push(...(data.blocked || []));
      }
      setRefreshKey(k => k + 1);
      setArchiveSelectedIds([]);
      setConfirmBulkDeleteArchived(false);
      if (blocked.length > 0) {
        adminAlert({
          type: 'warning',
          title: `${processed.length} deleted, ${blocked.length} blocked`,
          message: 'Products with order history cannot be deleted permanently — they stay archived.',
        });
      } else {
        showToast(`${processed.length} product(s) deleted permanently`);
      }
      loadArchiveData();
    } catch (err: any) {
      showToast('Error deleting products: ' + err.message, 'error');
    } finally {
      setArchiveBulkWorking(false);
    }
  };

  const fmtDate = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return isNaN(d.getTime())
      ? '—'
      : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  const archiveQuery = archiveSearch.trim().toLowerCase();
  const archiveMatches = (p: any) =>
    !archiveQuery ||
    (p.name || '').toLowerCase().includes(archiveQuery) ||
    (p.sku || '').toLowerCase().includes(archiveQuery) ||
    (p.slug || '').toLowerCase().includes(archiveQuery);
  const filteredArchived = archiveData.archived.filter(archiveMatches);
  const filteredDeleted = archiveData.deleted.filter(archiveMatches);

  // Shared redirect-target picker used by the bulk delete & archive modals
  const renderRedirectPicker = () => (
    <div className="rounded-xl bg-slate-50 dark:bg-navy-950/60 border border-slate-200 dark:border-slate-800 px-4 py-3 space-y-2.5">
      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
        Redirect the old product URLs (optional)
      </label>
      <select
        value={redirectChoice}
        onChange={(e) => setRedirectChoice(e.target.value as 'none' | 'home' | 'product')}
        className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
      >
        <option value="none">No redirect — show 404 page</option>
        <option value="home">Redirect to Homepage</option>
        <option value="product">Redirect to another product…</option>
      </select>
      {redirectChoice === 'product' && (
        <div className="space-y-2">
          {redirectProductSlug ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2">
              <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="flex-1 min-w-0 truncate text-xs font-bold text-emerald-800 dark:text-emerald-200">
                {redirectProductName || redirectProductSlug}
              </span>
              <button
                type="button"
                onClick={() => {
                  setRedirectProductSlug('');
                  setRedirectProductName('');
                  setRedirectSearch('');
                }}
                className="shrink-0 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 underline cursor-pointer"
              >
                Change
              </button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={redirectSearch}
                  onChange={(e) => setRedirectSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const first = redirectPicker.products.find(
                        p => !selectedIds.includes(p.id) && p.status !== 'archived' && p.slug
                      );
                      if (first?.slug) {
                        setRedirectProductSlug(first.slug);
                        setRedirectProductName(first.name);
                      }
                    }
                  }}
                  placeholder="Search product by name, SKU or brand — type & press Enter to jump"
                  className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-brand-500"
                />
              </div>
              {redirectSearch.trim() && (
                <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                  {redirectPicker.products
                    .filter(p => !selectedIds.includes(p.id) && p.status !== 'archived' && p.slug)
                    .slice(0, 30)
                    .map(p => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setRedirectProductSlug(p.slug || '');
                          setRedirectProductName(p.name);
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-brand-50 dark:hover:bg-brand-950/40 transition-colors cursor-pointer"
                      >
                        <span className="block truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {p.name}
                        </span>
                        <span className="block truncate text-[10px] font-mono text-slate-400">
                          {p.sku} · /{p.slug}
                        </span>
                      </button>
                    ))}
                  {redirectPicker.searching ? (
                    <p className="px-3 py-2.5 text-xs text-slate-500">Searching…</p>
                  ) : redirectPicker.products.filter(
                      p => !selectedIds.includes(p.id) && p.status !== 'archived' && p.slug
                    ).length === 0 ? (
                    <p className="px-3 py-2.5 text-xs text-slate-500">No product matches “{redirectSearch}”.</p>
                  ) : null}
                </div>
              )}
            </>
          )}
        </div>
      )}
      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        Visitors and search engines opening an old product URL will be sent to the chosen page instead of a 404.
      </p>
    </div>
  );

  // Helper to highlight matching text
  const highlightMatch = (text: string | null | undefined, query: string) => {
    if (!text) return text || '';
    if (!query.trim()) return text;

    const q = query.toLowerCase().trim();
    const idx = text.toLowerCase().indexOf(q);
    if (idx === -1) return text;

    return (
      <>
        {text.slice(0, idx)}
        <mark className="bg-amber-400/40 text-amber-950 dark:text-amber-200 px-0.5 rounded font-bold">
          {text.slice(idx, idx + q.length)}
        </mark>
        {text.slice(idx + q.length)}
      </>
    );
  };

  const isFiltered = Boolean(
    searchQuery ||
    searchField !== 'all' ||
    highlightFilter !== 'all' ||
    categoryFilter !== 'all' ||
    brandFilter !== 'all' ||
    stockFilter !== 'all'
  );

  const resetFilters = () => {
    setSearchQuery('');
    setSearchField('all');
    setHighlightFilter('all');
    setCategoryFilter('all');
    setBrandFilter('all');
    setStockFilter('all');
  };

  return (
    <div className="space-y-3">
      {/* Header: title, plain counts, actions */}
      <div className="flex items-center justify-between flex-wrap gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">All Products</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {counts.all.toLocaleString()} products · {trendingCount} featured · {hotDealsCount} hot deals · {pcBuilderCount} PC Builder · {missingDetailsCount} missing details
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openRedirectsManager}
            className="whitespace-nowrap px-3 py-2 rounded-md text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white transition-colors cursor-pointer"
          >
            URL Redirects
          </button>
          <button
            type="button"
            onClick={openArchiveViewer}
            className="whitespace-nowrap px-3 py-2 rounded-md text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white transition-colors cursor-pointer"
          >
            Archived &amp; Deleted
          </button>
          <Link
            href="/admin/products/create"
            className="shrink-0 whitespace-nowrap px-3.5 py-2 rounded-md bg-brand-600 hover:bg-brand-500 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Product</span>
          </Link>
        </div>
      </div>

      {/* Toolbar: search + filters in one row */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-1 min-w-[260px] max-w-xl items-stretch">
          <select
            value={searchField}
            onChange={e => setSearchField(e.target.value as SearchFieldFilter)}
            aria-label="Search field"
            className="bg-white dark:bg-navy-900 border border-r-0 border-slate-300 dark:border-slate-700 rounded-l-md px-2 py-2 text-slate-600 dark:text-slate-300 text-xs focus:outline-none focus:border-brand-500 cursor-pointer"
          >
            <option value="all">All fields</option>
            <option value="name">Name</option>
            <option value="model">Model</option>
            <option value="sku">SKU</option>
            <option value="barcode">Barcode</option>
          </select>
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={
                searchField === 'name' ? 'Search by product name'
                : searchField === 'model' ? 'Search by model number'
                : searchField === 'sku' ? 'Search by SKU code'
                : searchField === 'barcode' ? 'Scan or enter barcode / EAN'
                : 'Search name, model, SKU or barcode'
              }
              className="w-full bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 rounded-r-md pl-8 pr-8 py-2 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-500 text-xs"
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white" title="Clear search">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} aria-label="Category" className="bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 rounded-md px-2 py-2 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-brand-500 cursor-pointer max-w-[180px]">
          <option value="all">All Categories ({categoriesList.length})</option>
          {categoriesList.map(cat => (<option key={cat} value={cat}>{cat}</option>))}
        </select>
        <select value={brandFilter} onChange={e => setBrandFilter(e.target.value)} aria-label="Brand" className="bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 rounded-md px-2 py-2 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-brand-500 cursor-pointer max-w-[160px]">
          <option value="all">All Brands ({brandsList.length})</option>
          {brandsList.map(b => (<option key={b} value={b}>{b}</option>))}
        </select>
        <select value={stockFilter} onChange={e => setStockFilter(e.target.value)} aria-label="Status" className="bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 rounded-md px-2 py-2 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-brand-500 cursor-pointer">
          <option value="all">All Statuses</option>
          <option value="In Stock">In Stock</option>
          <option value="Out Of Stock">Out Of Stock</option>
          <option value="Pre-Order">Pre-Order</option>
          <option value="Up Coming">Up Coming</option>
          <option value="2-3 Days">2-3 Days</option>
          <option value="Call for Price">Call for Price</option>
        </select>
        <select value={highlightFilter} onChange={e => setHighlightFilter(e.target.value as HighlightFilter)} aria-label="Show" className="bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 rounded-md px-2 py-2 text-slate-700 dark:text-slate-300 text-xs focus:outline-none focus:border-brand-500 cursor-pointer">
          <option value="all">Show: All</option>
          <option value="trending">Featured ({trendingCount})</option>
          <option value="hot_deals">Hot Deals ({hotDealsCount})</option>
          <option value="pc_builder">PC Builder ({pcBuilderCount})</option>
          <option value="missing_details">Missing Details ({missingDetailsCount})</option>
        </select>
        {isFiltered && (
          <button type="button" onClick={resetFilters} className="px-2 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white flex items-center gap-1 transition-colors cursor-pointer">
            <X className="w-3.5 h-3.5" /> Reset
          </button>
        )}
        <span className="ml-auto text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
          Showing <strong className="text-slate-800 dark:text-slate-100">{total === 0 ? 0 : (safeListPage - 1) * LIST_PAGE_SIZE + 1}–{(safeListPage - 1) * LIST_PAGE_SIZE + pagedProducts.length}</strong> of {total.toLocaleString()}
          {listLoading && <span> · loading…</span>}
          {listError && <span className="text-rose-600 dark:text-rose-400"> · {listError}</span>}
        </span>
      </div>

      {/* ── PRODUCTS TABLE ── */}
      <div className="rounded-md bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 space-y-3 px-3 py-2">
        {/* Bulk selection toolbar */}
        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 dark:border-slate-800 px-1 py-2">
            <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
              {selectedIds.length} product{selectedIds.length === 1 ? '' : 's'} selected
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => handleToggleInventorySync(selectedIds, true)}
                disabled={bulkWorking}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                title="Synced with website: website shows the real stock quantity/status automatically (0 = Out of Stock, above 0 = In Stock)"
              >
                Sync with website
              </button>
              <button
                type="button"
                onClick={() => handleToggleInventorySync(selectedIds, false)}
                disabled={bulkWorking}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                title="Not synced (default): website shows manual status + custom stock number when set; internal inventory still updates on purchase"
              >
                Not synced
              </button>
              <button
                type="button"
                onClick={() => setShowBulkArchiveModal(true)}
                disabled={bulkWorking}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Archive Selected</span>
              </button>
              <button
                type="button"
                onClick={() => setShowBulkDeleteModal(true)}
                disabled={bulkWorking}
                className="px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Selected</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                disabled={bulkWorking}
                className="px-3.5 py-2 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* Products that could not be permanently deleted (order history) */}
        {blockedAfterDelete.length > 0 && (
          <div className="border-b border-rose-200 dark:border-rose-900 px-1 py-2 space-y-2">
            <p className="text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4" />
              {blockedAfterDelete.length} product(s) could not be deleted permanently because they have order,
              purchase, RMA or transfer history:
            </p>
            <ul className="text-xs text-rose-600 dark:text-rose-300 list-disc pl-5 space-y-0.5 max-h-32 overflow-y-auto">
              {blockedAfterDelete.map(b => (
                <li key={b.id}>
                  {b.name} <span className="font-mono">(#{b.id})</span>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleBulkArchive(blockedAfterDelete.map(b => b.id))}
                disabled={bulkWorking}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Archive these instead</span>
              </button>
              <button
                type="button"
                onClick={() => setBlockedAfterDelete([])}
                className="px-3.5 py-2 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold transition-colors cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {pagedProducts.length === 0 && !listLoading ? (
          <div className="text-center py-10 space-y-2">
            
            <h3 className="text-base font-bold text-slate-900 dark:text-white">No products match your search or filter</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              No results found for &ldquo;{searchQuery || highlightFilter}&rdquo;. Try adjusting search filters or category.
            </p>
            {isFiltered && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-3 py-1.5 rounded-md bg-brand-600 text-white font-semibold text-xs hover:bg-brand-500 transition-colors"
              >
                Clear Search &amp; Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse table-fixed">
              <colgroup>
                <col style={{ width: '3%' }} />
                <col style={{ width: highlightFilter === 'missing_details' ? '24%' : '31%' }} />
                {highlightFilter === 'missing_details' && <col style={{ width: '13%' }} />}
                <col style={{ width: '11%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '8%' }} />
                <col style={{ width: '9%' }} />
                <col style={{ width: '6%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '6%' }} />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-semibold">
                  <th className="py-2 px-2 w-10">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = !allPageSelected && somePageSelected;
                      }}
                      onChange={toggleSelectAllPage}
                      className="w-4 h-4 rounded accent-brand-500 cursor-pointer align-middle"
                      title="Select all products on this page"
                    />
                  </th>
                  <th className="py-2 px-2">Product</th>
                  {highlightFilter === 'missing_details' && <th className="py-2 px-2">Missing Details</th>}
                  <th className="py-2 px-2 text-center">Status</th>
                  <th className="py-2 px-2">Category</th>
                  <th className="py-2 px-2">Brand</th>
                  <th className="py-2 px-2 text-right whitespace-nowrap">Price</th>
                  <th className="py-2 px-2 text-center">Stock</th>
                  <th className="py-2 px-2 text-center" title="Synced: website shows real stock quantity/status. Not synced (default): website shows manual status + custom stock number when set. Internal inventory always updates on purchase.">Sync with website</th>
                  <th className="py-2 px-2 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {pagedProducts.map((p, idx) => {
                  const isTrending = Boolean(p.is_featured);
                  const isHot = Boolean(p.is_hot);
                  const isTrendingUpdating = updatingFlag?.id === p.id && updatingFlag.field === 'is_featured';
                  const isHotUpdating = updatingFlag?.id === p.id && updatingFlag.field === 'is_hot';
                  const missingDetails = getMissingDetails(p);

                  return (
                    <tr key={`admin-prod-${p.id}-${idx}`} className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${selectedIds.includes(p.id) ? 'bg-brand-50/60 dark:bg-brand-950/30' : ''}`}>
                      {/* Bulk select */}
                      <td className="py-2 px-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(p.id)}
                          onChange={() => toggleSelectProduct(p.id)}
                          className="w-4 h-4 rounded accent-brand-500 cursor-pointer align-middle"
                          title={`Select ${p.name}`}
                        />
                      </td>

                      {/* Name, Image & SKU */}
                      <td className="py-2 px-2">
                        <div className="flex items-center gap-3">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={
                              p.primary_image ||
                              'https://images.unsplash.com/photo-158720237277-e229f172b9d7?auto=format&fit=crop&w=100&q=80'
                            }
                            alt={p.name}
                            width={40}
                            height={40}
                            className="w-9 h-9 object-contain flex-shrink-0"
                            loading="lazy"
                            decoding="async"
                          />
                          <div className="min-w-0 flex-1">
                            <Link
                              href={`/admin/products/${p.id}/edit`}
                              className="font-semibold text-slate-900 dark:text-white block truncate hover:text-brand-600 dark:hover:text-brand-400 transition-colors"
                              title={`Edit ${p.name}`}
                            >
                              {highlightMatch(p.name, searchQuery)}
                            </Link>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono flex items-center gap-1">
                                <span className="text-slate-400 dark:text-slate-500">SKU:</span>
                                <strong>{highlightMatch(p.sku, searchQuery)}</strong>
                              </span>
                              {p.is_pc_builder ? (
                                <span className="text-[10px] text-slate-400 dark:text-slate-500">· PC Builder</span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </td>

                      {highlightFilter === 'missing_details' && (
                        <td className="py-2 px-2">
                          <p className="text-[11px] leading-relaxed text-orange-700 dark:text-orange-400">{missingDetails.join(', ')}</p>
                          <Link
                            href={`/admin/products/${p.id}/edit`}
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:underline dark:text-brand-400"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Complete details
                          </Link>
                        </td>
                      )}

                      {/* Stock Status (interactive quick selector, plain text + dot) */}
                      <td className="py-2 px-2">
                        <div className="relative flex items-center gap-1.5">
                          <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            effectiveStockStatus(p) === 'Out Of Stock' ? 'bg-rose-500'
                            : effectiveStockStatus(p) === 'Pre-Order' || effectiveStockStatus(p) === 'Up Coming' || effectiveStockStatus(p) === '2-3 Days' ? 'bg-amber-500'
                            : effectiveStockStatus(p) === 'Call for Price' ? 'bg-slate-400'
                            : 'bg-emerald-500'
                          }`} />
                          <select
                            value={effectiveStockStatus(p)}
                            onChange={e => handleUpdateStockStatus(p.id, e.target.value)}
                            disabled={updatingStockStatusId === p.id || isInventorySynced(p.sync_with_inventory)}
                            title={isInventorySynced(p.sync_with_inventory) ? `Synced with website — status follows real inventory (manual status: ${p.stock_status || 'In Stock'})` : 'Change website stock status'}
                            className="w-full min-w-0 bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 appearance-none pr-4 cursor-pointer focus:outline-none disabled:opacity-50"
                          >
                            <option value="In Stock">In Stock</option>
                            <option value="Out Of Stock">Out Of Stock</option>
                            <option value="Pre-Order">Pre-Order</option>
                            <option value="Up Coming">Up Coming</option>
                            <option value="2-3 Days">2-3 Days</option>
                            <option value="Call for Price">Call for Price</option>
                          </select>
                          <span className="pointer-events-none absolute right-0 flex items-center">
                            {updatingStockStatusId === p.id
                              ? <Loader2 className="w-3 h-3 animate-spin text-slate-400" />
                              : <ChevronDown className="w-3 h-3 text-slate-400" />}
                          </span>
                        </div>
                      </td>


                      {/* Category */}
                      <td className="py-2 px-2 text-slate-700 dark:text-slate-300 font-medium truncate">
                        {highlightMatch(p.category_name, searchQuery)}
                      </td>

                      {/* Brand */}
                      <td className="py-2 px-2">
<span className="text-slate-700 dark:text-slate-300">{highlightMatch(p.brand_name, searchQuery)}</span>
                      </td>

                      {/* Price: special/selling on top, cost underneath */}
                      <td className="py-2 px-2 text-right whitespace-nowrap">
                        <span className="font-bold text-slate-900 dark:text-white block">
                          ৳{effectivePrice(p.selling_price, p.discount_price, p.special_price).toLocaleString()}
                        </span>
                        <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono block whitespace-nowrap">
                          Cost ৳{Number(p.purchase_cost).toLocaleString()}
                        </span>
                      </td>

                      {/* Total Stock — always the real internal inventory */}
                      <td className="py-2 px-2 text-center">
                        <span className={`whitespace-nowrap tabular-nums ${(p.total_stock || 0) > 0 ? 'text-slate-700 dark:text-slate-200' : 'font-semibold text-rose-600 dark:text-rose-400'}`}>
                          {p.total_stock || 0} units
                        </span>
                        {!isInventorySynced(p.sync_with_inventory) && p.custom_stock_qty !== null && p.custom_stock_qty !== undefined && (
                          <span className="block text-[10px] text-slate-400 dark:text-slate-500 whitespace-nowrap" title="Custom stock number shown on the website (not synced)">
                            Web: {p.custom_stock_qty}
                          </span>
                        )}
                      </td>

                      {/* Sync with website toggle (default: not synced) */}
                      <td className="py-2 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleToggleInventorySync([p.id], !isInventorySynced(p.sync_with_inventory))}
                          disabled={updatingSyncId === p.id}
                          title={isInventorySynced(p.sync_with_inventory)
                            ? 'Synced with website: website shows real stock quantity/status (0 = Out of Stock, above 0 = In Stock). Click to unsync (website shows manual status/custom number).'
                            : 'Not synced: website shows manual status + custom stock number when set; internal inventory still updates on purchase. Click to sync with website.'}
                          className={`whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                            isInventorySynced(p.sync_with_inventory)
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : 'border-slate-300 text-slate-500 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
                          }`}
                        >
                          {updatingSyncId === p.id ? '…' : isInventorySynced(p.sync_with_inventory) ? 'Synced' : 'Not synced'}
                        </button>
                      </td>

                      {/* Actions */}
                      <td className="py-2 px-2 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {/* Edit Product */}
                          <Link
                            href={`/admin/products/${p.id}/edit`}
                            className="p-1.5 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
                            title="Edit product"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </Link>

                          </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination — 48 products per page */}
        {totalListPages > 1 && (
          <div className="flex items-center justify-center gap-1 flex-wrap border-t border-slate-100 dark:border-slate-800 pt-2">
            {safeListPage > 1 && (
              <button type="button" onClick={() => setListPage(safeListPage - 1)} className="px-2.5 py-1.5 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">Prev</button>
            )}
            {Array.from({ length: totalListPages }, (_, i) => i + 1).filter((n) => n === 1 || n === totalListPages || Math.abs(n - safeListPage) <= 2).reduce<Array<number | '…'>>((acc, n, i, arr) => { if (i > 0 && n - (arr[i - 1] as number) > 1) acc.push('…'); acc.push(n); return acc; }, []).map((n, i) => n === '…' ? (
              <span key={`agap-${i}`} className="px-2 text-slate-400 text-xs">…</span>
            ) : (
              <button key={n} type="button" onClick={() => setListPage(n as number)} className={`px-2.5 py-1.5 rounded text-xs tabular-nums ${n === safeListPage ? 'bg-brand-600 text-white font-semibold' : 'font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>{n}</button>
            ))}
            {safeListPage < totalListPages && (
              <button type="button" onClick={() => setListPage(safeListPage + 1)} className="px-2.5 py-1.5 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">Next</button>
            )}
          </div>
        )}
      </div>

      {/* Archived & Deleted Viewer Modal */}
      {showArchiveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm px-4">
          <div className="w-full max-w-2xl rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Archived &amp; Deleted Products</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Products that are archived or permanently deleted, and where each product&apos;s old URL redirects to.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowArchiveModal(false)}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setArchiveTab('archived'); setArchiveSelectedIds([]); setConfirmBulkDeleteArchived(false); }}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  archiveTab === 'archived'
                    ? 'bg-amber-500 text-white'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300'
                }`}
              >
                Archived ({archiveData.archived.length})
              </button>
              <button
                type="button"
                onClick={() => { setArchiveTab('deleted'); setArchiveSelectedIds([]); setConfirmBulkDeleteArchived(false); }}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  archiveTab === 'deleted'
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300'
                }`}
              >
                Deleted ({archiveData.deleted.length})
              </button>
            </div>

            {/* Search */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={archiveSearch}
                onChange={e => setArchiveSearch(e.target.value)}
                placeholder="Search by product name, SKU or URL slug..."
                className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-navy-950/60 pl-9 pr-9 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-brand-500"
              />
              {archiveSearch && (
                <button
                  type="button"
                  onClick={() => setArchiveSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Selection bar (archived tab) */}
            {archiveTab === 'archived' && filteredArchived.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-navy-950/60 px-3 py-2">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={filteredArchived.every(p => archiveSelectedIds.includes(p.id))}
                    onChange={() => {
                      const ids = filteredArchived.map(p => p.id);
                      const allSelected = ids.every(id => archiveSelectedIds.includes(id));
                      setArchiveSelectedIds(prev =>
                        allSelected ? prev.filter(id => !ids.includes(id)) : Array.from(new Set([...prev, ...ids]))
                      );
                      setConfirmBulkDeleteArchived(false);
                    }}
                    className="w-4 h-4 rounded accent-brand-600 cursor-pointer"
                  />
                  Select all {archiveQuery ? `matching (${filteredArchived.length})` : `(${filteredArchived.length})`}
                </label>
                {archiveSelectedIds.length > 0 && (
                  <>
                    <span className="text-[11px] font-bold text-brand-600 dark:text-brand-400">
                      {archiveSelectedIds.length} selected
                    </span>
                    <span className="flex-1" />
                    <button
                      type="button"
                      onClick={handleBulkRestoreArchived}
                      disabled={archiveBulkWorking}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {archiveBulkWorking ? 'Working...' : `Restore Selected (${archiveSelectedIds.length})`}
                    </button>
                    {confirmBulkDeleteArchived ? (
                      <button
                        type="button"
                        onClick={handleBulkDeleteArchived}
                        disabled={archiveBulkWorking}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {archiveBulkWorking ? 'Deleting...' : `Confirm Delete ${archiveSelectedIds.length}?`}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmBulkDeleteArchived(true)}
                        disabled={archiveBulkWorking}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        Delete Selected ({archiveSelectedIds.length})
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="overflow-y-auto space-y-2 pr-1">
              {archiveLoading ? (
                <div className="flex items-center justify-center py-10">
                  <Loader2 className="w-6 h-6 animate-spin text-brand-500" />
                </div>
              ) : archiveTab === 'archived' ? (
                filteredArchived.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-10">
                    {archiveQuery ? 'No archived products match your search.' : 'No archived products right now.'}
                  </p>
                ) : (
                  filteredArchived.map(p => (
                    <div
                      key={p.id}
                      className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-navy-950/50 px-3.5 py-2.5"
                    >
                      <input
                        type="checkbox"
                        checked={archiveSelectedIds.includes(p.id)}
                        onChange={() => toggleArchiveSelected(p.id)}
                        className="w-4 h-4 rounded accent-brand-600 shrink-0 cursor-pointer"
                        aria-label={`Select ${p.name}`}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold text-slate-800 dark:text-slate-100">{p.name}</p>
                        <p className="truncate text-[11px] font-mono text-slate-400">
                          {p.sku} · /{p.slug}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Archived: {fmtDate(p.updated_at)} ·{' '}
                          {p.redirect_target ? (
                            <span className="font-mono text-emerald-600 dark:text-emerald-400">
                              Redirects → {p.redirect_target}
                            </span>
                          ) : (
                            <span className="text-slate-400">No redirect</span>
                          )}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => router.push(`/admin/products/${p.id}/edit`)}
                          className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRestoreArchived(p.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                        >
                          Restore
                        </button>
                        {confirmDeleteArchivedId === p.id ? (
                          <button
                            type="button"
                            onClick={() => handleDeleteArchived(p.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-[11px] font-bold transition-colors cursor-pointer"
                          >
                            Confirm Delete?
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteArchivedId(p.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )
              ) : filteredDeleted.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-10">
                  {archiveQuery
                    ? 'No deleted products match your search.'
                    : 'No permanently deleted products recorded yet. Deletions from now on will appear here.'}
                </p>
              ) : (
                filteredDeleted.map((p, i) => (
                  <div
                    key={`${p.slug}-${i}`}
                    className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-navy-950/50 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold text-slate-800 dark:text-slate-100">
                        {p.name || p.slug}
                        {p.source === 'redirect' && (
                          <span className="ml-2 rounded bg-slate-200 dark:bg-slate-700 px-1.5 py-0.5 text-[9px] font-bold text-slate-500 dark:text-slate-300">
                            KNOWN FROM ITS REDIRECT
                          </span>
                        )}
                      </p>
                      <p className="truncate text-[11px] font-mono text-slate-400">
                        {p.sku ? `${p.sku} · ` : ''}/{p.slug}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Deleted: {fmtDate(p.deleted_at)} ·{' '}
                        {p.redirect_target ? (
                          <span className="font-mono text-emerald-600 dark:text-emerald-400">
                            Redirects → {p.redirect_target}
                          </span>
                        ) : (
                          <span className="text-slate-400">No redirect</span>
                        )}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bulk Archive Confirmation Modal */}
      {showBulkArchiveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm px-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 flex items-center justify-center">
                <Archive className="w-5 h-5 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Archive {selectedIds.length} product{selectedIds.length === 1 ? '' : 's'}?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  The selected products will be hidden from the store. Their data and history stay saved, and they can
                  be published again later.
                </p>
              </div>
            </div>
            {renderRedirectPicker()}
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowBulkArchiveModal(false);
                  resetRedirectPicker();
                }}
                disabled={bulkWorking}
                className="shrink-0 whitespace-nowrap px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleBulkArchive(selectedIds, bulkRedirectTarget() || undefined)}
                disabled={bulkWorking}
                className="flex-1 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {bulkWorking ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Archiving...</span>
                  </>
                ) : (
                  <>
                    <Archive className="w-4 h-4" />
                    <span>Archive {selectedIds.length} Product{selectedIds.length === 1 ? '' : 's'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* URL Redirects Manager Modal */}
      {showRedirectsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm px-4">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">URL Redirects</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Old product URLs that send visitors to another page instead of a 404. Created when you delete or
                  archive a product with a redirect target.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRedirectsModal(false)}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto space-y-2 pr-1">
              {redirectsLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="w-6 h-6 animate-spin text-brand-500" />
                </div>
              ) : redirectsList.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center py-8">
                  No redirects yet. Delete or archive a product and choose a redirect target to create one.
                </p>
              ) : (
                redirectsList.map(r => (
                  <div
                    key={r.id}
                    className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-navy-950/50 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-mono text-rose-500 truncate">/{r.source_slug}</p>
                      <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400 truncate">
                        → {r.target_url}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveRedirect(r.id)}
                      className="shrink-0 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {showBulkDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm px-4">
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="shrink-0 w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 flex items-center justify-center">
                <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Delete {selectedIds.length} product{selectedIds.length === 1 ? '' : 's'} permanently?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  The selected products will be removed with all their images, specifications, SEO data, stock and
                  serial records. This cannot be undone.
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Products with order, purchase, RMA or transfer history cannot be permanently deleted — those will be
              listed afterwards so you can archive them instead.
            </p>
            {renderRedirectPicker()}
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowBulkDeleteModal(false);
                  resetRedirectPicker();
                }}
                disabled={bulkWorking}
                className="shrink-0 whitespace-nowrap px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkDelete}
                disabled={bulkWorking}
                className="flex-1 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {bulkWorking ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>Delete {selectedIds.length} Permanently</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
