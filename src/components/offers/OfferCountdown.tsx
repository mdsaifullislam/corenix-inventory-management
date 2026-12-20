'use client';

import React, { useEffect, useState } from 'react';
import { Timer } from 'lucide-react';

interface OfferCountdownProps {
  startsAt: string | null;
  endsAt: string | null;
  variant?: 'banner' | 'compact';
  campaignName?: string;
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

/**
 * Campaign timer for an offer section.
 * Before the start time it counts down to the start ("Starts in"),
 * while live it counts down to the end ("Ends in").
 */
export default function OfferCountdown({ startsAt, endsAt, variant = 'banner', campaignName }: OfferCountdownProps) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  if (!startsAt && !endsAt) return null;

  const start = startsAt ? new Date(startsAt).getTime() : null;
  const end = endsAt ? new Date(endsAt).getTime() : null;
  const current = now ?? Date.now();

  let label: string | null = null;
  let target: number | null = null;
  if (start !== null && current < start) {
    label = 'Starts in';
    target = start;
  } else if (end !== null && current < end) {
    label = 'Ends in';
    target = end;
  } else if (end !== null && current >= end) {
    label = 'Offer ended';
  }

  if (!label) return null;

  if (variant === 'compact') {
    if (target === null) return null;
    const diffMs = Math.max(0, target - current);
    const d = Math.floor(diffMs / 86_400_000);
    const h = Math.floor((diffMs % 86_400_000) / 3_600_000);
    const m = Math.floor((diffMs % 3_600_000) / 60_000);
    const sec = Math.floor((diffMs % 60_000) / 1000);
    const upcomingCompact = label === 'Starts in';
    return (
      <div
        className={`mt-1.5 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-bold tabular-nums ${
          upcomingCompact
            ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
            : 'bg-orange-50 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300'
        }`}
        role="timer"
        aria-label={`${label} ${d} days ${h} hours ${m} minutes ${sec} seconds`}
      >
        <Timer className="h-3.5 w-3.5 shrink-0" />
        <span>
          {campaignName ? `${campaignName} · ` : ''}{label} {d > 0 ? `${d}d ` : ''}{pad(h)}:{pad(m)}:{pad(sec)}
        </span>
      </div>
    );
  }

  const diff = target !== null ? Math.max(0, target - current) : 0;
  const days = Math.floor(diff / 86_400_000);
  const hours = Math.floor((diff % 86_400_000) / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  const seconds = Math.floor((diff % 60_000) / 1000);
  const upcoming = label === 'Starts in';

  return (
    <div
      className={`mt-4 inline-flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 ${
        upcoming
          ? 'border-sky-200 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/40'
          : 'border-orange-200 bg-orange-50 dark:border-orange-800 dark:bg-orange-950/40'
      }`}
      role="timer"
      aria-label={target !== null ? `${label} ${days} days ${hours} hours ${minutes} minutes` : label}
    >
      <span
        className={`flex items-center gap-1.5 text-xs font-black uppercase tracking-wider ${
          upcoming ? 'text-sky-700 dark:text-sky-300' : 'text-orange-700 dark:text-orange-300'
        }`}
      >
        <Timer className="h-4 w-4" />
        {campaignName ? `${campaignName} · ${label}` : label}
      </span>
      {target !== null && (
        <span className="flex items-center gap-1.5" aria-hidden="true">
          {[
            { value: pad(days), unit: 'Days' },
            { value: pad(hours), unit: 'Hrs' },
            { value: pad(minutes), unit: 'Min' },
            { value: pad(seconds), unit: 'Sec' },
          ].map((part, index) => (
            <React.Fragment key={part.unit}>
              {index > 0 && <span className="font-black text-slate-400">:</span>}
              <span className="flex flex-col items-center">
                <span className="min-w-10 rounded-md bg-slate-900 px-1.5 py-1 text-center text-base font-black tabular-nums text-white dark:bg-white dark:text-slate-900">
                  {part.value}
                </span>
                <span className="mt-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {part.unit}
                </span>
              </span>
            </React.Fragment>
          ))}
        </span>
      )}
    </div>
  );
}
