import React from 'react';
import Link from 'next/link';
import { Check, ChevronRight, X } from 'lucide-react';

/**
 * Shared storefront filter styling — Techland-style layout in the store's
 * own green: Filters + Clear All header, Availability and Price Range open
 * at the top, Brands/spec groups collapsed with a > chevron, and a full
 * Clear All button at the bottom. One look for category, shop and search.
 */

export function FilterCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-md bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
      {children}
    </div>
  );
}

export function FilterHeader({ clearHref }: { clearHref?: string | null }) {
  return (
    <div className="flex items-center justify-between px-5 py-4">
      <span className="text-base font-bold text-slate-900 dark:text-white">Filters</span>
      {clearHref && (
        <Link
          href={clearHref}
          scroll={false}
          className="text-[13px] font-medium text-[#047857] dark:text-[#34D399] hover:underline"
        >
          Clear All
        </Link>
      )}
    </div>
  );
}

/** Collapsible group — native <details>, open by default, chevron rotates. */
export function FilterGroup({
  title,
  selectedCount = 0,
  defaultOpen = false,
  scroll = false,
  /** Availability / Price Range sit open with no chevron, like the reference. */
  alwaysOpen = false,
  children,
}: {
  title: string;
  selectedCount?: number;
  defaultOpen?: boolean;
  scroll?: boolean;
  alwaysOpen?: boolean;
  children: React.ReactNode;
}) {
  const heading = (
    <span className="text-[15px] font-bold text-slate-900 dark:text-white">
      {title}
      {selectedCount > 0 && (
        <span className="ml-1.5 text-[11px] font-semibold text-[#047857] dark:text-[#34D399]">
          {selectedCount} selected
        </span>
      )}
    </span>
  );
  const body = (
    <div className={`mt-3 ${scroll ? 'max-h-64 overflow-y-auto pr-1 -mr-1' : ''}`}>{children}</div>
  );
  if (alwaysOpen) {
    return (
      <div className="px-5 py-4">
        {heading}
        {body}
      </div>
    );
  }
  return (
    <details open={defaultOpen || selectedCount > 0} className="group px-5 py-4">
      <summary className="flex items-center justify-between cursor-pointer list-none [&::-webkit-details-marker]:hidden select-none">
        {heading}
        <ChevronRight className="w-4 h-4 text-slate-500 transition-transform group-open:rotate-90" />
      </summary>
      {body}
    </details>
  );
}

/** Full-width Clear All button at the bottom of the filter card. */
export function FilterClearAllButton({ href }: { href: string }) {
  return (
    <div className="px-5 py-4">
      <Link
        href={href}
        scroll={false}
        className="block w-full py-3 rounded-md bg-[#047857] hover:bg-[#065F46] dark:bg-[#34D399] dark:hover:bg-[#6EE7B7] text-white dark:text-navy-950 text-sm font-bold text-center transition-colors"
      >
        Clear All
      </Link>
    </div>
  );
}

/** One checkbox row. The whole row is the toggle link. */
export function FilterOption({
  href,
  label,
  count,
  active,
}: {
  href: string;
  label: string;
  count?: number;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-pressed={active}
      className="flex items-center gap-2.5 py-[6px] rounded-md transition-colors"
    >
      <span
        className={`w-[18px] h-[18px] rounded-[3px] border flex items-center justify-center shrink-0 transition-colors ${
          active
            ? 'bg-[#047857] border-[#047857] dark:bg-[#34D399] dark:border-[#34D399]'
            : 'bg-white dark:bg-transparent border-slate-300 dark:border-slate-600'
        }`}
      >
        {active && <Check className="w-3 h-3 text-white dark:text-navy-950" strokeWidth={3.5} />}
      </span>
      <span
        className={`flex-1 min-w-0 truncate text-sm leading-snug ${
          active
            ? 'font-semibold text-slate-900 dark:text-white'
            : 'text-slate-600 dark:text-slate-300'
        }`}
      >
        {label}
      </span>
      {/* Reference style shows no counts; keep the prop for callers. */}
      {count !== undefined && <span className="sr-only">{count} products</span>}
    </Link>
  );
}

export type FilterChip = { label: string; href: string };

/** Active filter chips shown above the product grid. */
export function FilterChips({ chips, clearHref }: { chips: FilterChip[]; clearHref: string }) {
  // Duplicate selections in the URL (brand=msi,msi) must never render
  // two chips with the same React key.
  const uniqueChips = [...new Map(chips.map((chip) => [`${chip.label}-${chip.href}`, chip])).values()];
  if (uniqueChips.length === 0) return null;
  return (
    <div className="flex items-center flex-wrap gap-1.5">
      {uniqueChips.map((chip) => (
        <Link
          key={`${chip.label}-${chip.href}`}
          href={chip.href}
          scroll={false}
          className="inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1 rounded-full bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500 transition-colors"
        >
          {chip.label}
          <X className="w-3.5 h-3.5 text-slate-400" />
        </Link>
      ))}
      <Link
        href={clearHref}
        scroll={false}
        className="text-xs font-semibold text-[#047857] dark:text-[#34D399] hover:underline px-1"
      >
        Clear all
      </Link>
    </div>
  );
}

/** Plain segmented sort control — bordered track, active segment filled. */
export function SortBar({
  options,
}: {
  options: Array<{ label: string; href: string; active: boolean }>;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">Sort</span>
      <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-navy-900 p-0.5">
        {options.map((o) => (
          <Link
            key={`${o.label}-${o.href}`}
            href={o.href}
            scroll={false}
            className={`px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
              o.active
                ? 'bg-[#047857] text-white dark:bg-[#34D399] dark:text-navy-950'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {o.label}
          </Link>
        ))}
      </div>
    </div>
  );
}
