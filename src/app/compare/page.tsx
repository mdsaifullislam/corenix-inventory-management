'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeftRight, X } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import OptimizedImage from '@/components/OptimizedImage';
import { formatTaka } from '@/lib/pricing';
import { clearCompare, getCompareIds, onCompareChanged, removeFromCompare } from '@/lib/compare-store';

type CompareProduct = {
  id: number;
  name: string;
  slug: string;
  sku: string | null;
  model: string | null;
  brand: string | null;
  category: string | null;
  warranty: string | null;
  image: string | null;
  price: number | null;
  regularPrice: number | null;
  stockStatus: string;
  specs: { label: string; value: string }[];
};

export default function ComparePage() {
  const [ids, setIds] = useState<number[]>([]);
  const [products, setProducts] = useState<CompareProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setIds(getCompareIds());
    return onCompareChanged(setIds);
  }, []);

  useEffect(() => {
    if (ids.length === 0) {
      setProducts([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/products/compare?ids=${ids.join(',')}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Could not load compare products.');
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setProducts(Array.isArray(data.products) ? data.products : []);
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message || 'Could not load compare products.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ids]);

  // Union of spec labels, in first-seen order, so rows line up.
  const specLabels = useMemo(() => {
    const labels: string[] = [];
    for (const p of products) {
      for (const s of p.specs) {
        if (!labels.some((l) => l.toLowerCase() === s.label.toLowerCase())) labels.push(s.label);
      }
    }
    return labels;
  }, [products]);

  const specValue = (p: CompareProduct, label: string) =>
    p.specs.find((s) => s.label.toLowerCase() === label.toLowerCase())?.value || '—';

  const basicRows: { label: string; value: (p: CompareProduct) => React.ReactNode }[] = [
    {
      label: 'Price',
      value: (p) =>
        p.price ? (
          <span>
            <span className="font-extrabold text-[#047857]">{formatTaka(p.price)}</span>
            {p.regularPrice && p.regularPrice > p.price && (
              <span className="ml-2 text-slate-400 line-through">{formatTaka(p.regularPrice)}</span>
            )}
          </span>
        ) : (
          'Call for price'
        ),
    },
    {
      label: 'Stock',
      value: (p) => (
        <span className={p.stockStatus.toLowerCase().includes('out') ? 'font-semibold text-rose-600' : 'font-semibold text-emerald-600'}>
          {p.stockStatus}
        </span>
      ),
    },
    { label: 'Brand', value: (p) => p.brand || '—' },
    { label: 'Category', value: (p) => p.category || '—' },
    { label: 'Model', value: (p) => p.model || '—' },
    { label: 'SKU', value: (p) => p.sku || '—' },
    { label: 'Warranty', value: (p) => p.warranty || '—' },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 font-sans text-slate-800 dark:bg-navy-950 dark:text-slate-100">
      <Navbar />
      <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-6 sm:px-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-xl font-extrabold text-slate-900 dark:text-white">
            <ArrowLeftRight className="h-5 w-5 text-[#047857]" />
            Compare Products
            {products.length > 0 && <span className="text-sm font-semibold text-slate-500">({products.length})</span>}
          </h1>
          {ids.length > 0 && (
            <button
              type="button"
              onClick={clearCompare}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:border-slate-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"
            >
              Clear all
            </button>
          )}
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-16 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900">
            Loading compare…
          </div>
        ) : products.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
            <p className="text-base font-bold text-slate-800 dark:text-white">No products in compare yet</p>
            <p className="mt-1 text-sm text-slate-500">
              Press <strong>Add to Compare</strong> on any product card or product page, then come back here.
            </p>
            <Link
              href="/products"
              className="mt-4 inline-block rounded-lg bg-[#047857] px-4 py-2 text-sm font-bold text-white hover:bg-[#065f46]"
            >
              Browse products
            </Link>
          </div>
        ) : (
          <>
            {products.length === 1 && (
              <p className="mb-3 text-sm font-medium text-slate-500">
                Add at least one more product to compare side by side.
              </p>
            )}
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
              <table className="w-full min-w-[640px] border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700">
                    <th className="w-36 p-3 text-left align-top text-xs font-bold uppercase tracking-wide text-slate-400">
                      Product
                    </th>
                    {products.map((p) => (
                      <th key={p.id} className="min-w-[200px] p-3 text-left align-top">
                        <div className="flex items-start justify-between gap-2">
                          <Link href={`/${p.slug}`} className="block">
                            {p.image && (
                              <OptimizedImage
                                src={p.image}
                                alt={p.name}
                                width={160}
                                height={160}
                                className="mb-2 h-32 w-full object-contain"
                              />
                            )}
                            <span className="font-bold leading-snug text-slate-900 hover:text-[#047857] dark:text-white">
                              {p.name}
                            </span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => removeFromCompare(p.id)}
                            aria-label={`Remove ${p.name} from compare`}
                            className="shrink-0 rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-rose-300 hover:text-rose-600 dark:border-slate-600"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {basicRows.map((row) => (
                    <tr key={row.label} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="bg-slate-50 p-3 font-semibold text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                        {row.label}
                      </td>
                      {products.map((p) => (
                        <td key={p.id} className="p-3 align-top text-slate-800 dark:text-slate-100">
                          {row.value(p)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {specLabels.length > 0 && (
                    <tr className="border-b border-slate-200 dark:border-slate-700">
                      <td
                        colSpan={products.length + 1}
                        className="bg-slate-100 px-3 py-2 text-xs font-extrabold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        Specifications
                      </td>
                    </tr>
                  )}
                  {specLabels.map((label) => (
                    <tr key={label} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="bg-slate-50 p-3 font-semibold text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                        {label}
                      </td>
                      {products.map((p) => (
                        <td key={p.id} className="p-3 align-top text-slate-800 dark:text-slate-100">
                          {specValue(p, label)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
