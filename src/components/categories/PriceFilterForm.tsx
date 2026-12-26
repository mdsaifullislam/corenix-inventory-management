'use client';

import { useRouter } from 'next/navigation';
import { FormEvent } from 'react';

type HiddenField = { name: string; value: string };

export default function PriceFilterForm({
  slug,
  hiddenFields,
  minPlaceholder,
  maxPlaceholder,
  minValue,
  maxValue,
  rangeLabel,
}: {
  slug: string;
  hiddenFields: HiddenField[];
  minPlaceholder: string;
  maxPlaceholder: string;
  minValue: string;
  maxValue: string;
  rangeLabel: string;
}) {
  const router = useRouter();

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    hiddenFields.forEach((f) => params.set(f.name, f.value));
    const min = String(fd.get('min') || '').trim();
    const max = String(fd.get('max') || '').trim();
    if (min) params.set('min', min);
    if (max) params.set('max', max);
    const qs = params.toString();
    // scroll: false — stay exactly where the shopper is, like every other filter
    router.push(qs ? `/${slug}?${qs}` : `/${slug}`, { scroll: false });
  };

  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <div className="flex items-center gap-2">
        <label className="flex-1 min-w-0">
          <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Min (৳)</span>
          <input
            type="number"
            name="min"
            min={0}
            defaultValue={minValue}
            placeholder={minPlaceholder}
            className="w-full min-w-0 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-2 text-[13px] tabular-nums text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#047857] focus:ring-2 focus:ring-[#047857]/20"
          />
        </label>
        <span className="text-slate-400 text-xs mt-5">–</span>
        <label className="flex-1 min-w-0">
          <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Max (৳)</span>
          <input
            type="number"
            name="max"
            min={0}
            defaultValue={maxValue}
            placeholder={maxPlaceholder}
            className="w-full min-w-0 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-2 text-[13px] tabular-nums text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#047857] focus:ring-2 focus:ring-[#047857]/20"
          />
        </label>
      </div>
      <button
        type="submit"
        className="w-full py-2 rounded-md bg-[#047857] hover:bg-[#065F46] dark:bg-[#34D399] dark:hover:bg-[#6EE7B7] text-white dark:text-navy-950 text-[13px] font-bold transition-colors"
      >
        Apply
      </button>
      <p className="text-[11px] text-slate-400 dark:text-slate-500">{rangeLabel}</p>
    </form>
  );
}
