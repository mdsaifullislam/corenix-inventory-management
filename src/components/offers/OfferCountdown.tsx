'use client';

import React, { useEffect, useRef } from 'react';
import { useNow } from './useNow';
import { useRouter } from 'next/navigation';
import { Timer } from 'lucide-react';
import { useFeatures } from '@/components/FeatureProvider';
import { parseOfferTime } from '@/lib/offer-time';

interface OfferCountdownProps {
  startsAt: string | null;
  endsAt: string | null;
  variant?: 'banner' | 'compact' | 'fit';
  campaignName?: string;
  /** 'special' = green scheduled-special-price clock; default offer colors. */
  tone?: 'offer' | 'special';
}

function pad(value: number) {
  return String(value).padStart(2, '0');
}

/**
 * Campaign timer for an offer section.
 * Before the start time it counts down to the start ("Starts in"),
 * while live it counts down to the end ("Ends in").
 */
export default function OfferCountdown({ startsAt, endsAt, variant = 'banner', campaignName, tone = 'offer' }: OfferCountdownProps) {
  const features = useFeatures();
  const now = useNow();
  // Offers toggle hides campaign clocks; the green special-price clock stays.
  if (tone === 'offer' && !features.offers) return null;

  if (!startsAt && !endsAt) return null;

  const start = parseOfferTime(startsAt);
  const end = parseOfferTime(endsAt);
  // Before mount (SSR + first client render) show placeholder digits so the
  // server HTML matches hydration; real ticking starts in useEffect.
  const mounted = now !== null;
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
    const diffMs = mounted ? Math.max(0, target - current) : 0;
    const d = Math.floor(diffMs / 86_400_000);
    const h = Math.floor((diffMs % 86_400_000) / 3_600_000);
    const m = Math.floor((diffMs % 3_600_000) / 60_000);
    const sec = Math.floor((diffMs % 60_000) / 1000);
    const upcomingCompact = label === 'Starts in';
    return (
      <div
        className={`mt-1.5 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-bold tabular-nums ${
          upcomingCompact
            ? tone === 'special'
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
              : 'bg-green-50 text-green-700 dark:bg-green-950/50 dark:text-green-300'
            : tone === 'special'
              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
              : 'bg-orange-50 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300'
        }`}
        role="timer"
        aria-label={mounted ? `${label} ${d} days ${h} hours ${m} minutes ${sec} seconds` : label}
      >
        <Timer className="h-3.5 w-3.5 shrink-0" />
        <span>
          {campaignName ? `${campaignName} · ` : ''}{label} {d > 0 ? `${d}d ` : ''}{pad(h)}:{pad(m)}:{pad(sec)}
        </span>
      </div>
    );
  }

  if (variant === 'fit') {
    if (target === null) return null;
    const diffMs = mounted ? Math.max(0, target - current) : 0;
    const d = Math.floor(diffMs / 86_400_000);
    const h = Math.floor((diffMs % 86_400_000) / 3_600_000);
    const m = Math.floor((diffMs % 3_600_000) / 60_000);
    const sec = Math.floor((diffMs % 60_000) / 1000);
    const upcomingFit = label === 'Starts in';
    const parts = [
      { value: mounted ? pad(d) : '--', unit: 'Days' },
      { value: mounted ? pad(h) : '--', unit: 'Hrs' },
      { value: mounted ? pad(m) : '--', unit: 'Min' },
      { value: mounted ? pad(sec) : '--', unit: 'Sec' },
    ];
    return (
      <div className={`flex h-9 min-w-0 items-center gap-2 overflow-hidden rounded-lg border px-2.5 sm:gap-3 sm:px-3 ${tone === 'special' || upcomingFit ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/40' : 'border-orange-200 bg-orange-50 dark:border-orange-800 dark:bg-orange-950/40'}`} role="timer" aria-label={mounted ? `${campaignName ? campaignName + ' ' : ''}${label} ${d} days ${h} hours ${m} minutes ${sec} seconds` : label}>
        <span className={`flex min-w-0 flex-1 items-center gap-1.5 truncate text-[11px] font-black uppercase sm:text-xs ${tone === 'special' || upcomingFit ? 'text-emerald-700 dark:text-emerald-300' : 'text-orange-700 dark:text-orange-300'}`}>
          <Timer className="h-4 w-4 shrink-0" />
          <span className="truncate">{campaignName ? `${campaignName} · ${label}` : label}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 sm:gap-1.5" aria-hidden="true">
          {parts.map((part) => (
            <span key={part.unit} className="flex flex-col items-center leading-none">
              <span className={`flex h-5 min-w-7 items-center justify-center rounded px-1 text-sm font-black tabular-nums text-white ${tone === 'special' || upcomingFit ? 'bg-green-700' : 'bg-orange-700'}`}>{part.value}</span>
              <span className="mt-0.5 text-[8px] font-bold uppercase text-slate-500 dark:text-slate-400">{part.unit}</span>
            </span>
          ))}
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

  const units = [
    { value: mounted ? pad(days) : '--', unit: 'Days' },
    { value: mounted ? pad(hours) : '--', unit: 'Hours' },
    { value: mounted ? pad(minutes) : '--', unit: 'Minutes' },
    { value: mounted ? pad(seconds) : '--', unit: 'Seconds' },
  ];

  return (
    <div className="mt-4 [@media(min-width:1024px)_and_(max-height:920px)]:mt-0" role="timer" aria-label={mounted ? `${campaignName ? campaignName + ' ' : ''}${label} ${days} days ${hours} hours ${minutes} minutes ${seconds} seconds` : `${campaignName ? campaignName + ' ' : ''}${label}`}>
      <div
        className={`mb-2 lg:mb-1.5 [@media(min-width:1024px)_and_(max-height:920px)]:mb-1 flex items-center gap-1.5 text-xs [@media(min-width:1024px)_and_(max-height:920px)]:text-[11px] font-black uppercase ${
          tone === 'special'
            ? 'text-emerald-700 dark:text-emerald-300'
            : upcoming
              ? 'text-green-700 dark:text-green-300'
              : 'text-orange-700 dark:text-orange-300'
        }`}
      >
        <Timer className="h-4 w-4 [@media(min-width:1024px)_and_(max-height:920px)]:h-3.5 [@media(min-width:1024px)_and_(max-height:920px)]:w-3.5" />
        {campaignName ? `${campaignName} · ${label}` : label}
      </div>
      {target !== null && (
        <div className="flex items-start gap-2 sm:gap-3 lg:gap-2 2xl:gap-3 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2" aria-hidden="true">
          {units.map((part) => (
            <div key={part.unit} className="flex flex-col items-center">
              <div className="flex gap-1">
                {part.value.split('').map((digit, i) => (
                  <span
                    key={i}
                    className={`relative flex h-14 w-10 items-center justify-center overflow-hidden rounded-lg text-3xl font-black tabular-nums text-white sm:h-16 sm:w-12 sm:text-4xl lg:h-14 lg:w-10 lg:text-3xl 2xl:h-16 2xl:w-12 2xl:text-4xl [@media(min-width:1024px)_and_(max-height:920px)]:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:w-8 [@media(min-width:1024px)_and_(max-height:920px)]:text-2xl [@media(min-width:1024px)_and_(max-height:920px)]:rounded-md ${
                      upcoming
                        ? tone === 'special'
                          ? 'bg-green-700'
                          : 'bg-green-700'
                        : tone === 'special'
                          ? 'bg-green-700'
                          : 'bg-orange-700'
                    }`}
                  >
                    {digit}
                    <span className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-black/40" />
                    <span className="pointer-events-none absolute left-0 top-1/2 h-2 w-1 -translate-y-1/2 bg-white/50" />
                    <span className="pointer-events-none absolute right-0 top-1/2 h-2 w-1 -translate-y-1/2 bg-white/50" />
                  </span>
                ))}
              </div>
              <span className="mt-1.5 [@media(min-width:1024px)_and_(max-height:920px)]:mt-1 text-[10px] [@media(min-width:1024px)_and_(max-height:920px)]:text-[9px] font-bold uppercase text-slate-500 dark:text-slate-400">
                {part.unit}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * When an upcoming campaign starts, refresh the route once so server-rendered
 * parts (EMI link, buy buttons, badges) catch up with the client-side price
 * reveal. Renders nothing.
 */
export function OfferRevealRefresh({ startsAt }: { startsAt: string | null }) {
  const features = useFeatures();
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (!features.offers || !startsAt) return;
    const start = parseOfferTime(startsAt);
    if (start === null) return;
    // Soft navigation can serve a router-cached pre-launch page after the
    // start time; refresh once on mount in that case, and retry a few
    // times at launch so a single failed refresh cannot leave prices
    // blurred until a manual reload.
    let attempts = 0;
    const refresh = () => {
      attempts += 1;
      router.refresh();
      if (attempts >= 3) {
        done.current = true;
        clearInterval(timer);
      }
    };
    if (start <= Date.now()) {
      if (!done.current) {
        done.current = true;
        router.refresh();
      }
      return;
    }
    const timer = setInterval(() => {
      if (Date.now() >= start) refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [startsAt, router, features.offers]);

  return null;
}
