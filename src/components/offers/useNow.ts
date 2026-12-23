'use client';

import { useEffect, useState } from 'react';

/**
 * One shared 1-second ticker for every countdown / price-blur on the page.
 * Previously each card in a campaign ran its own setInterval (24 cards =
 * 24 timers + 24 re-renders per second). Subscribers share a single
 * interval that stops when the last one unmounts.
 */
const subscribers = new Set<(now: number) => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(fn: (now: number) => void): () => void {
  subscribers.add(fn);
  if (!timer) {
    timer = setInterval(() => {
      const now = Date.now();
      subscribers.forEach((s) => s(now));
    }, 1000);
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** Current time, ticking every second while `active`. Null before mount. */
export function useNow(active = true): number | null {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    return subscribe(setNow);
  }, [active]);

  return now;
}
