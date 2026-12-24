'use client';

import { useEffect } from 'react';
import { shouldCountView, VIEW_DEDUPE_MINUTES } from '@/lib/product-views-shared';

/**
 * Counts one product view per browser session per product per
 * VIEW_DEDUPE_MINUTES. Fires after mount (real browser only, so
 * crawlers/prefetch don't count), fire-and-forget.
 */
export default function ProductViewBeacon({ productId }: { productId: number }) {
  useEffect(() => {
    if (!productId) return;
    const key = `corenix_product_view_${productId}`;
    try {
      const last = Number(sessionStorage.getItem(key) || 0) || null;
      if (!shouldCountView(last, Date.now(), VIEW_DEDUPE_MINUTES)) return;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // sessionStorage unavailable — still count once per mount.
    }
    fetch(`/api/products/${productId}/view`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }).catch(() => {});
  }, [productId]);

  return null;
}
