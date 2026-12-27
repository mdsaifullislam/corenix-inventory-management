'use client';

import { useEffect } from 'react';
import { shouldCountView, VIEW_DEDUPE_MINUTES } from '@/lib/product-views-shared';
import { saveRecentProduct, type RecentProduct } from '@/lib/recent-products';
import { useFeatures } from '@/components/FeatureProvider';

/**
 * Counts one product view per browser session per product per
 * VIEW_DEDUPE_MINUTES. Fires after mount (real browser only, so
 * crawlers/prefetch don't count), fire-and-forget.
 * Also saves the product to Recently Viewed (search dropdown) on
 * every visit, even when the view count itself is deduped.
 */
export default function ProductViewBeacon({
  productId,
  recent,
}: {
  productId: number;
  recent?: Omit<RecentProduct, 'id'>;
}) {
  const features = useFeatures();
  useEffect(() => {
    if (!productId) return;
    if (recent?.slug) saveRecentProduct({ id: productId, ...recent });
    if (!features.visitor_analytics) return; // recently-viewed still saved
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
  }, [productId, features.visitor_analytics]);

  return null;
}
