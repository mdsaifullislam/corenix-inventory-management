'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronDown, ChevronRight, Folder, Menu as MenuIcon } from 'lucide-react';
import { useMenu } from '@/components/MenuProvider';
import type { SubCategory, TopCategory } from '@/lib/categories-data';

const subsOf = (cat: TopCategory) => (cat.columns ? cat.columns.flat() : cat.items || []);

const MAX_BRANDS = 6;

/** Dedupe + alphabetise brand links so every group reads in a tidy order. */
const brandsOf = (sub: SubCategory) => {
  const seen = new Set<string>();
  return (sub.children || [])
    .filter((child) => {
      const key = `${child.href || child.slug}|${child.name.toLowerCase()}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};

/**
 * Split subcategories into contiguous, height-balanced columns. Weight
 * estimates each group's rendered height (title + capped brand-chip rows),
 * so a column full of brand-heavy groups doesn't run far past the others.
 * Contiguous keeps the DB order reading top-to-bottom, column by column.
 */
function balancedColumns(subs: SubCategory[], columnCount: number): SubCategory[][] {
  if (columnCount <= 1 || subs.length <= columnCount) return [subs];
  const weight = (sub: SubCategory) =>
    2 + Math.ceil(Math.min(brandsOf(sub).length, MAX_BRANDS) / 2);
  const total = subs.reduce((sum, sub) => sum + weight(sub), 0);
  const target = total / columnCount;
  const columns: SubCategory[][] = [];
  let current: SubCategory[] = [];
  let currentWeight = 0;
  subs.forEach((sub, index) => {
    const remaining = subs.length - index;
    const columnsLeft = columnCount - columns.length;
    if (
      current.length > 0 &&
      columnsLeft > 1 &&
      remaining >= columnsLeft - 1 &&
      currentWeight + weight(sub) / 2 > target
    ) {
      columns.push(current);
      current = [];
      currentWeight = 0;
    }
    current.push(sub);
    currentWeight += weight(sub);
  });
  if (current.length > 0) columns.push(current);
  return columns;
}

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
// Memoized: Navbar re-renders on every search keystroke, and this
// subtree (closed: one button) has no props to change. Menu-tree
// context updates and its own open/hover state still re-render it.
function CategoryNav() {
  const categories = useMenu();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  // expandedSubs = "+N more" (show every brand); collapsedSubs = chevron
  // collapse (hide the brand chips entirely). Brands show by default.
  const [expandedSubs, setExpandedSubs] = useState<Set<string>>(new Set());
  const [collapsedSubs, setCollapsedSubs] = useState<Set<string>>(new Set());
  const toggleSubBrands = (key: string) =>
    setExpandedSubs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const toggleSubCollapsed = (key: string) => {
    setCollapsedSubs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    // Reopening starts from the first MAX_BRANDS again, not "+N more" state.
    setExpandedSubs((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };
  const wrapRef = useRef<HTMLDivElement>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const active = categories.find((c) => c.slug === activeSlug) || categories[0] || null;
  // subsOf flat()s multi-column trees into a new array; memoize so the
  // column/brand memos below key on the category, not on each render.
  const activeSubs = useMemo(() => (active ? subsOf(active) : []), [active]);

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

  // Column balancing + per-sub brand dedupe/sort only matter while the
  // panel is open. Previously both ran on every render — including
  // every Navbar search keystroke with the menu closed — and brandsOf
  // re-sorted on each expand/collapse toggle inside the panel.
  const columns = useMemo(() => {
    if (!open) return [];
    const columnCount = activeSubs.length > 8 ? 3 : activeSubs.length > 4 ? 2 : 1;
    return balancedColumns(activeSubs, columnCount);
  }, [open, activeSubs]);
  const brandsBySub = useMemo(() => {
    const map = new Map<SubCategory, ReturnType<typeof brandsOf>>();
    if (open) for (const sub of activeSubs) map.set(sub, brandsOf(sub));
    return map;
  }, [open, activeSubs]);

  if (categories.length === 0) return null;

  return (
    <nav
      className="relative z-40 hidden border-b border-t border-slate-200/90 bg-white shadow-[0_2px_8px_rgba(15,23,42,0.06)] select-none dark:border-slate-800/90 dark:bg-navy-950 lg:block"
      aria-label="Product categories"
    >
      <div className="relative mx-auto max-w-[1440px] px-4">
        <div
          ref={wrapRef}
          className="relative"
          // Hovering the bar/panel never opens the menu — only the
          // "Shop by Category" button below does. Re-entering the wrap
          // just cancels a pending close while the panel is open.
          onMouseEnter={clearLeaveTimer}
          onMouseLeave={handleMouseLeave}
        >
          <div className="flex min-h-[44px] items-center gap-1">
            <button
              type="button"
              onMouseEnter={openMenu}
              onClick={handleButtonClick}
              aria-expanded={open}
              aria-haspopup="true"
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-bold text-white transition-colors min-[1600px]:hidden ${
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

            {/*
              Laptop widths (<1600px): only the Shop by Category button,
              opening the mega menu exactly as before. Larger PC/desktop
              widths: root categories also sit in the horizontal bar —
              hovering one opens the mega panel on that category, clicking
              goes to the category page.
            */}
            <ul className="hidden min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden min-[1600px]:flex">
              {categories.map((cat) => {
                const isActive = open && active?.slug === cat.slug;
                return (
                  <li key={cat.slug} className="shrink-0">
                    <Link
                      href={`/${cat.slug}`}
                      prefetch={false}
                      onMouseEnter={() => {
                        clearLeaveTimer();
                        setActiveSlug(cat.slug);
                        setOpen(true);
                      }}
                      onFocus={() => {
                        setActiveSlug(cat.slug);
                        setOpen(true);
                      }}
                      onClick={closeMenu}
                      aria-expanded={isActive}
                      className={`block whitespace-nowrap px-3 py-2.5 text-[13.5px] transition-colors ${
                        isActive
                          ? 'font-bold text-brand-700 dark:text-brand-400'
                          : 'font-medium text-slate-700 hover:text-brand-700 dark:text-slate-200 dark:hover:text-brand-400'
                      }`}
                    >
                      {cat.name}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>

          {open && active && (
            <div className="absolute left-0 top-full z-50 w-[min(1180px,calc(100vw-2rem))] border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-navy-950 min-[1600px]:w-full">
              <div className="flex h-[min(620px,calc(100dvh-168px))] min-h-[min(440px,calc(100dvh-168px))]">
                {/* Left: root categories (laptop mega menu; on larger PC
                    widths the roots are in the bar, so the rail hides and
                    subcategories take the full panel width) */}
                <div className="flex w-[248px] shrink-0 flex-col border-r border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-navy-900/60 min-[1600px]:hidden">
                  <div className="px-4 pb-2 pt-3.5 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    All Categories
                  </div>
                  <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-gutter:stable]">
                    {categories.map((cat) => {
                      const isActive = cat.slug === active.slug;
                      return (
                        <li key={cat.slug}>
                          <button
                            type="button"
                            onMouseEnter={() => setActiveSlug(cat.slug)}
                            onFocus={() => setActiveSlug(cat.slug)}
                            onClick={() => setActiveSlug(cat.slug)}
                            aria-expanded={isActive}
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
                    <span className="flex shrink-0 items-center gap-3">
                      {activeSubs.length > 0 && (
                        <span className="text-[12px] font-medium text-slate-400 dark:text-slate-500">
                          {activeSubs.filter((s) => s.kind !== 'brands').length} subcategories
                        </span>
                      )}
                      <Link
                        href={`/${active.slug}`}
                        onClick={closeMenu}
                        className="text-[12.5px] font-semibold text-brand-700 hover:underline dark:text-brand-400"
                      >
                        View all
                      </Link>
                    </span>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5 [scrollbar-gutter:stable]">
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
                      <div className="flex items-start">
                        {columns.map((column, columnIdx) => (
                          <div
                            key={columnIdx}
                            className={`min-w-0 flex-1 space-y-5 ${
                              columnIdx > 0
                                ? 'border-l border-slate-100 pl-6 dark:border-slate-800/70'
                                : ''
                            } ${columnIdx < columns.length - 1 ? 'pr-6' : ''}`}
                          >
                            {column.map((sub, subIdx) => {
                              const brands = brandsBySub.get(sub) || [];
                              const subKey = `${active.slug}:${sub.slug}-${subIdx}`;
                              const isExpanded = expandedSubs.has(subKey);
                              const isCollapsed = collapsedSubs.has(subKey);
                              const shown = isExpanded ? brands : brands.slice(0, MAX_BRANDS);
                              const extra = brands.length - MAX_BRANDS;
                              return (
                                <div key={`${sub.slug}-${subIdx}`} className="min-w-0">
                                  <div className="flex items-center gap-0.5">
                                    {brands.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() => toggleSubCollapsed(subKey)}
                                        aria-expanded={!isCollapsed}
                                        aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${sub.name} brands`}
                                        className="-ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded text-brand-600 transition-colors hover:bg-brand-50 hover:text-brand-700 dark:text-brand-400 dark:hover:bg-navy-900"
                                      >
                                        <ChevronRight
                                          className={`h-4 w-4 transition-transform duration-200 ${isCollapsed ? '' : 'rotate-90'}`}
                                          aria-hidden="true"
                                        />
                                      </button>
                                    ) : (
                                      <span className="-ml-1 flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true">
                                        <ChevronRight className="h-4 w-4 text-slate-300 dark:text-slate-600" />
                                      </span>
                                    )}
                                    <Link
                                      href={sub.href || `/${sub.slug}`}
                                      prefetch={false}
                                      onClick={closeMenu}
                                      className="min-w-0 text-[14px] font-bold leading-snug text-slate-800 transition-colors hover:text-brand-700 dark:text-slate-100 dark:hover:text-brand-400"
                                    >
                                      {sub.name}
                                    </Link>
                                  </div>
                                  {!isCollapsed && shown.length > 0 && (
                                    <div className="mt-2 flex flex-wrap gap-1.5 pl-[22px]">
                                      {shown.map((child, childIdx) => (
                                        <Link
                                          key={`${child.href || child.slug}-${childIdx}`}
                                          href={child.href || `/${child.slug}`}
                                          prefetch={false}
                                          onClick={closeMenu}
                                          className="max-w-full truncate rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[12px] font-medium leading-tight text-slate-600 transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 dark:border-slate-800 dark:bg-navy-900/60 dark:text-slate-300 dark:hover:border-brand-700 dark:hover:bg-navy-900 dark:hover:text-brand-400"
                                        >
                                          {child.name}
                                        </Link>
                                      ))}
                                      {extra > 0 && (
                                        <button
                                          type="button"
                                          onClick={() => toggleSubBrands(subKey)}
                                          aria-expanded={isExpanded}
                                          aria-label={`${isExpanded ? 'Show fewer' : `Show ${extra} more`} ${sub.name} brands`}
                                          className="rounded px-1.5 py-1 text-[12px] font-semibold leading-tight text-brand-700 transition-colors hover:bg-brand-50 hover:underline dark:text-brand-400 dark:hover:bg-navy-900"
                                        >
                                          {isExpanded ? 'Show less' : `+${extra} more`}
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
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

export default React.memo(CategoryNav);
