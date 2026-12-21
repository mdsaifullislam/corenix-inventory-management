'use client';

import { useEffect, useState } from 'react';

/**
 * Price teaser blur for upcoming offer campaigns: prices stay blurred
 * until the campaign start time, then reveal on their own (1s tick, no
 * refresh needed). Before mount we trust the server's `blurPrice` flag so
 * SSR HTML and first client render match; after mount the clock decides,
 * which also un-blurs a cached page served just after launch.
 */
export function usePriceBlur(
  blurPrice?: boolean,
  revealAt?: string | null
): boolean {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (!blurPrice || !revealAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [blurPrice, revealAt]);

  if (!blurPrice) return false;
  if (!revealAt) return true;
  const start = new Date(revealAt).getTime();
  if (Number.isNaN(start)) return true;
  return now === null ? true : now < start;
}
