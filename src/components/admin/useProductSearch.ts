'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface PickerProduct {
  id: number;
  name: string;
  sku: string;
  slug?: string;
  primary_image?: string;
  brand_name?: string;
  category_name?: string;
  model?: string;
  barcode?: string;
  selling_price?: number;
  discount_price?: number | null;
  /** Staff list mode only — never present in public search rows. */
  purchase_cost?: number;
  stock_status?: string;
  status?: string;
  total_stock?: number | null;
  /** Available stock at branchStockId, when that filter is active. */
  branch_stock?: number | null;
}

const PAGE_SIZE = 200;

export interface UseProductSearchOptions {
  /**
   * 'list' = staff-only fields=list mode (includes purchase_cost and
   * draft products, excludes archived) — for pickers that prefill cost,
   * e.g. Purchases invoice lines. Default 'public' = published only,
   * no cost fields.
   */
  variant?: 'public' | 'list';
  /** Rows per search page. Default 200; suggestion dropdowns use less. */
  pageSize?: number;
  /**
   * Fetch only once a search term exists (no initial page load) — for
   * type-to-search dropdowns that show nothing before typing.
   */
  requireTerm?: boolean;
  /**
   * Staff list mode only: return only products with available stock at
   * this branch, with branch_stock on each row. 0 means a branch is
   * required but none is selected yet, so search returns nothing rather
   * than falling back to the whole catalogue. Null/undefined = no
   * branch-stock filter (e.g. purchase lines).
   */
  branchStockId?: number | null;
}

/**
 * Server-side product search for admin pickers.
 *
 * Previously the pickers downloaded the whole catalogue
 * (/api/products?limit=5000 — 1,400+ rows with per-row lateral joins)
 * before showing anything, so the grid sat empty with no feedback while
 * that request crawled, and typing filtered an empty list.
 *
 * Now: first 200 products on mount, debounced server search
 * (/api/products?q=…&limit=200) as you type, stale responses aborted.
 * Every product ever seen (search results + seeded selected products) is
 * kept in `knownById`, so the selected list keeps its names even when a
 * selected product is not in the current search results.
 */
export function useProductSearch(options: UseProductSearchOptions = {}) {
  const { variant = 'public', pageSize = PAGE_SIZE, requireTerm = false, branchStockId = null } = options;
  const [products, setProducts] = useState<PickerProduct[]>([]);
  const [knownById, setKnownById] = useState<Map<number, PickerProduct>>(new Map());
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(!requireTerm);
  const [searchError, setSearchError] = useState('');
  const firstRun = useRef(true);
  const previousBranchStockId = useRef(branchStockId);

  useEffect(() => {
    if (previousBranchStockId.current !== branchStockId) {
      previousBranchStockId.current = branchStockId;
      // Never leave the previous branch's products on screen while the
      // replacement search is debouncing / loading.
      setProducts([]);
    }
  }, [branchStockId]);

  const mergeKnown = useCallback((items: PickerProduct[]) => {
    if (!items.length) return;
    setKnownById((prev) => {
      const next = new Map(prev);
      for (const item of items) {
        const id = Number(item.id);
        // Fresh search rows win; seeded stubs only fill gaps.
        next.set(id, { ...next.get(id), ...item, id });
      }
      return next;
    });
  }, []);

  /** Remember already-selected products (e.g. from a section) by name. */
  const seedKnown = useCallback(
    (items: { id?: number; product_id?: number; name: string; sku: string; primary_image?: string }[]) => {
      mergeKnown(
        items.map((item) => ({
          id: Number(item.id ?? item.product_id),
          name: item.name,
          sku: item.sku,
          primary_image: item.primary_image,
        }))
      );
    },
    [mergeKnown]
  );

  /** Fetch specific products by id (selected ones outside search results). */
  const fetchKnownByIds = useCallback(
    async (ids: number[]) => {
      const wanted = [...new Set(ids.map(Number).filter((id) => id > 0))];
      if (!wanted.length) return;
      try {
        const res = await fetch(`/api/products?ids=${wanted.join(',')}&limit=${Math.min(wanted.length, 500)}`, {
          cache: 'no-store',
        });
        const data = await res.json();
        if (res.ok) mergeKnown(data.products || []);
      } catch {
        // Names fall back to "Product #id" — selection itself still works.
      }
    },
    [mergeKnown]
  );

  useEffect(() => {
    const term = search.trim();
    if (branchStockId === 0) {
      firstRun.current = false;
      setProducts([]);
      setSearching(false);
      setSearchError('');
      return;
    }
    if (requireTerm && !term) {
      // Type-to-search dropdown: nothing to fetch or show yet.
      firstRun.current = false;
      setProducts([]);
      setSearching(false);
      setSearchError('');
      return;
    }
    const controller = new AbortController();
    // First load and clearing the box fetch immediately; typing debounces.
    const delay = firstRun.current || !term ? 0 : 300;
    firstRun.current = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ limit: String(pageSize) });
        if (variant === 'list') params.set('fields', 'list');
        if (variant === 'list' && branchStockId && branchStockId > 0) {
          params.set('branch_stock_id', String(Math.trunc(branchStockId)));
        }
        if (term) params.set('q', term);
        const res = await fetch(`/api/products?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) throw new Error(data.error || 'Unable to load products.');
        const rows: PickerProduct[] = data.products || [];
        setProducts(rows);
        mergeKnown(rows);
        setSearchError('');
      } catch (error: any) {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        setProducts([]);
        setSearchError(error.message || 'Unable to load products.');
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, mergeKnown, variant, pageSize, requireTerm, branchStockId]);

  return {
    products,
    knownById,
    search,
    setSearch,
    searching,
    searchError,
    seedKnown,
    fetchKnownByIds,
    pageSize,
  };
}
