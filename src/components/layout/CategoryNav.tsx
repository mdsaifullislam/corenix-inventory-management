'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronDown, ChevronRight, Folder, Menu as MenuIcon } from 'lucide-react';
import { useMenu } from '@/components/MenuProvider';
import type { TopCategory } from '@/lib/categories-data';

const subsOf = (cat: TopCategory) => (cat.columns ? cat.columns.flat() : cat.items || []);

/**
 * Storefront category mega menu.
 *
 * The tree itself is built server-side from the DB categories
 * (src/lib/menu.ts): featured roots, their subcategories, and brand
 * children only where published products actually exist. This component
 * only presents that tree — a "Shop by Category" button opening a panel
 * with the root list on the left (hover/click to switch) and the active
 * root's subcategories in chevron columns on the right.
 */
export default function CategoryNav() {
  const categories = useMenu();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const active = categories.find((c) => c.slug === activeSlug) || categories[0] || null;
  const activeSubs = active ? subsOf(active) : [];

  const clearLeaveTimer = () => {
    if (leaveTimerRef.current) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  };

  const openMenu = () => {
    clearLeaveTimer();
    setOpen(true);
    setActiveSlug((prev) =>
      prev && categories.some((c) => c.slug === prev) ? prev : categories[0]?.slug ?? null
    );
  };

  const closeMenu = () => {
    clearLeaveTimer();
    setOpen(false);
    setPinned(false);
  };

  const handleMouseLeave = () => {
    if (pinned) return;
    leaveTimerRef.current = setTimeout(() => setOpen(false), 180);
  };

  const handleButtonClick = () => {
    if (open && pinned) {
      closeMenu();
    } else {
      openMenu();
      setPinned(true);
    }
  };

  // Click outside / Escape closes a pinned panel.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => clearLeaveTimer, []);

  if (categories.length === 0) return null;

  const subColumns =
    activeSubs.length > 14
      ? 'sm:grid-cols-2 xl:grid-cols-3'
      : activeSubs.length > 5
        ? 'sm:grid-cols-2'
        : 'sm:grid-cols-1';

  return (
    <nav
      className="relative z-40 hidden border-b border-t border-slate-200/90 bg-white select-none dark:border-slate-800/90 dark:bg-navy-950 lg:block"
      aria-label="Product categories"
    >
      <div className="relative mx-auto max-w-[1440px] px-4">
        <div
          ref={wrapRef}
          className="relative"
          onMouseEnter={openMenu}
          onMouseLeave={handleMouseLeave}
        >
          <div className="flex min-h-[44px] items-center">
            <button
              type="button"
              onClick={handleButtonClick}
              aria-expanded={open}
              aria-haspopup="true"
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-bold text-white transition-colors ${
                open ? 'bg-brand-700' : 'bg-brand-600 hover:bg-brand-700'
              }`}
            >
              <MenuIcon className="h-4 w-4" aria-hidden="true" />
              <span>Shop by Category</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>

          {open && active && (
            <div className="absolute left-0 top-full z-50 w-[min(1120px,calc(100vw-2rem))] border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-navy-950">
              <div className="flex h-[min(560px,calc(100dvh-190px))] min-h-[420px]">
                {/* Left: root categories */}
                <div className="flex w-[272px] shrink-0 flex-col border-r border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-navy-900/60">
                  <div className="px-4 pb-2 pt-3.5 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    All Categories
                  </div>
                  <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
                    {categories.map((cat) => {
                      const isActive = cat.slug === active.slug;
                      return (
                        <li key={cat.slug}>
                          <button
                            type="button"
                            onMouseEnter={() => setActiveSlug(cat.slug)}
                            onFocus={() => setActiveSlug(cat.slug)}
                            onClick={() => setActiveSlug(cat.slug)}
                            aria-current={isActive ? 'true' : undefined}
                            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2.5 text-left text-[13.5px] leading-snug transition-colors ${
                              isActive
                                ? 'bg-white font-bold text-brand-700 shadow-sm dark:bg-navy-950 dark:text-brand-400'
                                : 'font-medium text-slate-700 hover:bg-white hover:text-brand-700 dark:text-slate-200 dark:hover:bg-navy-950 dark:hover:text-brand-400'
                            }`}
                          >
                            <Folder
                              className={`h-[18px] w-[18px] shrink-0 ${isActive ? 'text-brand-600 dark:text-brand-400' : 'text-slate-400 dark:text-slate-500'}`}
                              aria-hidden="true"
                            />
                            <span className="min-w-0 flex-1">{cat.name}</span>
                            <ChevronRight
                              className={`h-4 w-4 shrink-0 ${isActive ? 'text-brand-600 dark:text-brand-400' : 'text-slate-300 dark:text-slate-600'}`}
                              aria-hidden="true"
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <Link
                    href="/products"
                    onClick={closeMenu}
                    className="flex shrink-0 items-center gap-1.5 border-t border-slate-200 px-4 py-3 text-[13px] font-bold text-slate-800 transition-colors hover:text-brand-700 dark:border-slate-800 dark:text-slate-100 dark:hover:text-brand-400"
                  >
                    View All Products
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {/* Right: active root's subcategories */}
                <div className="flex min-w-0 flex-1 flex-col bg-white dark:bg-navy-950">
                  <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
                    <Link
                      href={`/${active.slug}`}
                      onClick={closeMenu}
                      className="truncate text-[17px] font-black text-slate-900 transition-colors hover:text-brand-700 dark:text-white dark:hover:text-brand-400"
                    >
                      {active.name}
                    </Link>
                    <Link
                      href={`/${active.slug}`}
                      onClick={closeMenu}
                      className="shrink-0 text-[12.5px] font-semibold text-brand-700 hover:underline dark:text-brand-400"
                    >
                      View all
                    </Link>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
                    {activeSubs.length === 0 ? (
                      <p className="text-sm text-slate-500 dark:text-slate-400">
                        No subcategories here yet.{' '}
                        <Link
                          href={`/${active.slug}`}
                          onClick={closeMenu}
                          className="font-semibold text-brand-700 hover:underline dark:text-brand-400"
                        >
                          Browse {active.name}
                        </Link>
                      </p>
                    ) : (
                      <div className={`grid grid-cols-1 content-start gap-x-10 gap-y-4 ${subColumns}`}>
                        {activeSubs.map((sub, subIdx) => (
                          <div key={`${sub.slug}-${subIdx}`} className="min-w-0">
                            <Link
                              href={`/${sub.slug}`}
                              prefetch={false}
                              onClick={closeMenu}
                              className="group flex items-start gap-1.5 text-[14px] font-semibold leading-snug text-slate-800 transition-colors hover:text-brand-700 dark:text-slate-100 dark:hover:text-brand-400"
                            >
                              <ChevronRight
                                className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition-colors group-hover:text-brand-600 dark:text-slate-500 dark:group-hover:text-brand-400"
                                aria-hidden="true"
                              />
                              <span>{sub.name}</span>
                            </Link>
                            {sub.children && sub.children.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 pl-[22px]">
                                {sub.children.map((child, childIdx) => (
                                  <Link
                                    key={`${child.href || child.slug}-${childIdx}`}
                                    href={child.href || `/${child.slug}`}
                                    prefetch={false}
                                    onClick={closeMenu}
                                    className="text-[12.5px] leading-snug text-slate-500 transition-colors hover:text-brand-700 dark:text-slate-400 dark:hover:text-brand-400"
                                  >
                                    {child.name}
                                  </Link>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
