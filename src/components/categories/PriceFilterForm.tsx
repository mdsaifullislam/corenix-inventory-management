'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useRef, useState } from 'react';

type HiddenField = { name: string; value: string };

/**
 * Techland-style price range: dual-thumb slider (green track + round
 * thumbs) over min/max boxes with a ৳ prefix. Dragging a thumb or pressing
 * Enter in a box applies the range; other active filters ride along as
 * hidden fields so nothing else resets.
 */
export default function PriceFilterForm({
  slug,
  actionPath,
  hiddenFields,
  boundsMin,
  boundsMax,
  minValue,
  maxValue,
}: {
  /** Category slug (legacy) — or pass actionPath for /products, /search. */
  slug?: string;
  actionPath?: string;
  hiddenFields: HiddenField[];
  boundsMin: number;
  boundsMax: number;
  minValue: string;
  maxValue: string;
}) {
  const router = useRouter();
  const lo = Math.max(0, Math.floor(boundsMin));
  const hi = Math.max(lo + 1, Math.ceil(boundsMax));
  const [min, setMin] = useState(minValue ? Number(minValue) : lo);
  const [max, setMax] = useState(maxValue ? Number(maxValue) : hi);
  const dirty = useRef(false);

  // Re-sync when the URL changes under us (chip removed, Clear All, back).
  useEffect(() => {
    setMin(minValue ? Number(minValue) : lo);
    setMax(maxValue ? Number(maxValue) : hi);
    dirty.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minValue, maxValue]);

  const apply = (nextMin: number, nextMax: number) => {
    const params = new URLSearchParams();
    hiddenFields.forEach((f) => params.set(f.name, f.value));
    if (nextMin > lo) params.set('min', String(nextMin));
    if (nextMax < hi) params.set('max', String(nextMax));
    const base = actionPath || `/${slug}`;
    const qs = params.toString();
    router.push(qs ? `${base}?${qs}` : base, { scroll: false });
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    apply(min, max);
  };

  const pct = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const thumb =
    'pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 w-full appearance-none bg-transparent ' +
    '[&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-[18px] [&::-webkit-slider-thumb]:h-[18px] [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#047857] dark:[&::-webkit-slider-thumb]:bg-[#34D399] [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:shadow [&::-webkit-slider-thumb]:cursor-pointer ' +
    '[&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:w-[14px] [&::-moz-range-thumb]:h-[14px] [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[#047857] dark:[&::-moz-range-thumb]:bg-[#34D399] [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:shadow [&::-moz-range-thumb]:cursor-pointer';

  const box =
    'w-full min-w-0 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md pl-7 pr-2.5 py-2 text-sm tabular-nums text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#047857] focus:ring-2 focus:ring-[#047857]/20';

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {/* Dual slider */}
      <div className="relative h-6 mx-1" aria-label="Price range slider">
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700" />
        <div
          className="absolute top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-[#047857] dark:bg-[#34D399]"
          style={{ left: `${pct(min)}%`, right: `${100 - pct(max)}%` }}
        />
        <input
          type="range"
          aria-label="Minimum price"
          min={lo}
          max={hi}
          step={100}
          value={min}
          onChange={(e) => { dirty.current = true; setMin(Math.min(Number(e.target.value), max)); }}
          onMouseUp={() => dirty.current && apply(min, max)}
          onTouchEnd={() => dirty.current && apply(min, max)}
          onKeyUp={() => dirty.current && apply(min, max)}
          className={thumb}
          style={{ zIndex: min > hi - (hi - lo) * 0.1 ? 5 : 3 }}
        />
        <input
          type="range"
          aria-label="Maximum price"
          min={lo}
          max={hi}
          step={100}
          value={max}
          onChange={(e) => { dirty.current = true; setMax(Math.max(Number(e.target.value), min)); }}
          onMouseUp={() => dirty.current && apply(min, max)}
          onTouchEnd={() => dirty.current && apply(min, max)}
          onKeyUp={() => dirty.current && apply(min, max)}
          className={thumb}
          style={{ zIndex: 4 }}
        />
      </div>

      {/* Min / max boxes */}
      <div className="flex items-center gap-3">
        <label className="relative flex-1 min-w-0">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-slate-500">৳</span>
          <input
            type="number"
            name="min"
            min={lo}
            max={hi}
            value={min}
            onChange={(e) => setMin(Math.max(lo, Math.min(Number(e.target.value) || lo, max)))}
            className={box}
            aria-label="Minimum price in taka"
          />
        </label>
        <label className="relative flex-1 min-w-0">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-slate-500">৳</span>
          <input
            type="number"
            name="max"
            min={lo}
            max={hi}
            value={max}
            onChange={(e) => setMax(Math.min(hi, Math.max(Number(e.target.value) || hi, min)))}
            className={box}
            aria-label="Maximum price in taka"
          />
        </label>
      </div>
      <button type="submit" className="sr-only">Apply price range</button>
    </form>
  );
}
