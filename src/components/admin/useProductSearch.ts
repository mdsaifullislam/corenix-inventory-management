'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface PickerProduct {
  id: number;
  name: string;
  sku: string;
  primary_image?: string;
  brand_name?: string;
  selling_price?: number;
  discount_price?: number | null;
  stock_status?: string;
  total_stock?: number | null;
}

const PAGE_SIZE = 200;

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
export function useProductSearch() {
  const [products, setProducts] = useState<PickerProduct[]>([]);
  const [knownById, setKnownById] = useState<Map<number, PickerProduct>>(new Map());
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(true);
  const [searchError, setSearchError] = useState('');
  const firstRun = useRef(true);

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
    const controller = new AbortController();
    // First load and clearing the box fetch immediately; typing debounces.
    const delay = firstRun.current || !term ? 0 : 300;
    firstRun.current = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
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
  }, [search, mergeKnown]);

  return {
    products,
    knownById,
    search,
    setSearch,
    searching,
    searchError,
    seedKnown,
    fetchKnownByIds,
    pageSize: PAGE_SIZE,
  };
}
