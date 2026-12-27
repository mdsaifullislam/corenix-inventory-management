'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeftRight, X } from 'lucide-react';
import OptimizedImage from '@/components/OptimizedImage';
import {
  COMPARE_MAX,
  clearCompare,
  getCompareIds,
  onCompareChanged,
  removeFromCompare,
} from '@/lib/compare-store';
import { useFeatures } from '@/components/FeatureProvider';

type TrayItem = { id: number; name: string; image: string | null };

/**
 * Fixed bottom bar shown whenever the compare list has items, so the
 * option is always visible and reachable. Hidden in admin and on the
 * compare page itself.
 */
export default function CompareTray() {
  const pathname = usePathname();
  const features = useFeatures();
  const [ids, setIds] = useState<number[]>([]);
  const [items, setItems] = useState<TrayItem[]>([]);

  useEffect(() => {
    setIds(getCompareIds());
    return onCompareChanged(setIds);
  }, []);

  useEffect(() => {
    if (ids.length === 0) {
      setItems([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/products/recent?ids=${ids.join(',')}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && Array.isArray(data.products)) setItems(data.products);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ids]);

  if (!features.compare || ids.length === 0) return null;
  if (pathname?.startsWith('/admin') || pathname === '/compare') return null;

  const byId = new Map(items.map((i) => [i.id, i]));

  return (
    <div className="fixed inset-x-0 bottom-0 z-[90] border-t border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
      <div className="mx-auto flex max-w-7xl items-center gap-3 px-3 py-2.5 sm:px-4">
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
          <ArrowLeftRight className="h-4 w-4 text-[#047857]" />
          Compare ({ids.length}/{COMPARE_MAX})
        </span>

        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
          {ids.map((id) => {
            const item = byId.get(id);
            return (
              <span
                key={id}
                className="flex shrink-0 items-center gap-2 rounded-lg border border-slate-200 py-1 pl-1 pr-1.5 dark:border-slate-700"
              >
                {item?.image ? (
                  <OptimizedImage src={item.image} alt="" width={32} height={32} className="h-8 w-8 rounded object-contain" />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded bg-slate-100 text-[10px] text-slate-400 dark:bg-slate-800">
                    …
                  </span>
                )}
                <span className="hidden max-w-[140px] truncate text-xs font-medium text-slate-700 dark:text-slate-200 sm:block">
                  {item?.name || 'Loading…'}
                </span>
                <button
                  type="button"
                  onClick={() => removeFromCompare(id)}
                  aria-label="Remove from compare"
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            );
          })}
        </div>

        <button
          type="button"
          onClick={clearCompare}
          className="shrink-0 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
        >
          Clear
        </button>
        <Link
          href="/compare"
          className={`shrink-0 rounded-lg px-4 py-2 text-sm font-bold text-white ${
            ids.length < 2 ? 'pointer-events-none bg-slate-300 dark:bg-slate-700' : 'bg-[#047857] hover:bg-[#065f46]'
          }`}
          aria-disabled={ids.length < 2}
        >
          {ids.length < 2 ? 'Add 1 more' : 'Compare Now'}
        </Link>
      </div>
    </div>
  );
}
