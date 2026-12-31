'use client';

import { useNow } from './useNow';
import { useFeatures } from '@/components/FeatureProvider';

/**
 * Price teaser blur inside an upcoming offer section only: prices stay
 * blurred until the campaign start time, then reveal on their own
 * (1s tick, no refresh needed). Before mount we trust the server's `blurPrice` flag so
 * SSR HTML and first client render match; after mount the clock decides,
 * which also un-blurs a cached page served just after launch.
 */
export function usePriceBlur(
  blurPrice?: boolean,
  revealAt?: string | null
): boolean {
  const features = useFeatures();
  const now = useNow(Boolean(blurPrice && revealAt));

  if (!features.offers) return false; // offers toggle off: no campaign teaser
  if (!blurPrice) return false;
  if (!revealAt) return true;
  const start = new Date(revealAt).getTime();
  if (Number.isNaN(start)) return true;
  return now === null ? true : now < start;
}
