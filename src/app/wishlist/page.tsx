'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Heart, Trash2 } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ProductCard from '@/components/products/ProductCard';
import type { Product } from '@/lib/types';
import {
  clearWishlist,
  getWishlistIds,
  onWishlistChanged,
  removeFromWishlist,
} from '@/lib/wishlist-store';

export default function WishlistPage() {
  const [ids, setIds] = useState<number[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setIds(getWishlistIds());
    return onWishlistChanged(setIds);
  }, []);

  useEffect(() => {
    if (ids.length === 0) {
      setProducts([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/products/wishlist?ids=${ids.join(',')}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Could not load your wishlist.');
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setProducts(Array.isArray(data.products) ? data.products : []);
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message || 'Could not load your wishlist.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ids]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 font-sans text-slate-800 dark:bg-navy-950 dark:text-slate-100">
      <Navbar />
      <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-6 sm:px-4">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-xl font-extrabold text-slate-900 dark:text-white">
            <Heart className="h-5 w-5 fill-rose-500 text-rose-500" />
            My Wishlist
            {products.length > 0 && (
              <span className="text-sm font-semibold text-slate-500">({products.length})</span>
            )}
          </h1>
          {ids.length > 0 && (
            <button
              type="button"
              onClick={clearWishlist}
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
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 lg:gap-5">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-96 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
              />
            ))}
          </div>
        ) : products.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-16 text-center dark:border-slate-700 dark:bg-slate-900">
            <Heart className="mx-auto h-10 w-10 text-slate-300 dark:text-slate-600" />
            <p className="mt-3 text-base font-bold text-slate-800 dark:text-white">
              Your wishlist is empty
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Press the heart on any product and it will be saved here.
            </p>
            <Link
              href="/products"
              className="mt-4 inline-block rounded-lg bg-[#047857] px-4 py-2 text-sm font-bold text-white hover:bg-[#065f46]"
            >
              Browse products
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 lg:gap-5">
            {products.map((p) => (
              <div key={p.id} className="flex flex-col gap-2">
                <ProductCard product={p} />
                <button
                  type="button"
                  onClick={() => removeFromWishlist(p.id)}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:border-rose-300 hover:text-rose-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-rose-800 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove from wishlist
                </button>
              </div>
            ))}
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
