'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { SlidersHorizontal, X } from 'lucide-react';

/**
 * Filter sidebar shell: a plain column on desktop, a slide-in drawer with
 * a "Filters (n)" button on mobile. Children are rendered once — the same
 * server-rendered filter card moves between the two layouts by CSS.
 */
export default function FilterDrawer({
  activeCount = 0,
  clearHref,
  children,
}: {
  activeCount?: number;
  clearHref?: string | null;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <div className="lg:col-span-3">
      {/* Mobile trigger */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="lg:hidden w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-800 dark:text-slate-100"
      >
        <SlidersHorizontal className="w-4 h-4" />
        Filters
        {activeCount > 0 && (
          <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-[#047857] text-white text-[11px] font-bold">
            {activeCount}
          </span>
        )}
      </button>

      {/* Backdrop */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[86vw] max-w-sm overflow-y-auto bg-slate-50 dark:bg-navy-950 p-3 pb-0 transition-transform duration-200 lg:static lg:z-auto lg:w-auto lg:max-w-none lg:overflow-visible lg:bg-transparent lg:p-0 lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Product filters"
      >
        <div className="flex items-center justify-between px-1 pb-2 lg:hidden">
          <span className="text-sm font-bold text-slate-900 dark:text-white">Filters</span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close filters"
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {children}

        {/* Mobile footer actions */}
        <div className="sticky bottom-0 -mx-3 mt-3 px-3 py-3 bg-white dark:bg-navy-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 lg:hidden">
          {clearHref ? (
            <Link
              href={clearHref}
              scroll={false}
              onClick={() => setOpen(false)}
              className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200"
            >
              Clear all
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex-1 px-4 py-2.5 rounded-lg bg-[#047857] dark:bg-[#34D399] text-white dark:text-navy-950 text-sm font-bold"
          >
            Show results
          </button>
        </div>
      </aside>
    </div>
  );
}
