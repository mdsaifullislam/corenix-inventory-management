'use client';

import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Heart } from 'lucide-react';
import { useFeatures } from '@/components/FeatureProvider';
import { showToast } from '@/components/Toast';
import { COMPARE_MAX, getCompareIds, onCompareChanged, toggleCompare } from '@/lib/compare-store';
import { getWishlistIds, onWishlistChanged, toggleWishlist } from '@/lib/wishlist-store';

export default function ProductTitleActions({ productId }: { productId: number }) {
  const features = useFeatures();
  const [isWishlisted, setIsWishlisted] = useState(false);
  const [isCompared, setIsCompared] = useState(false);
  const [compareCount, setCompareCount] = useState(0);

  useEffect(() => {
    setIsWishlisted(getWishlistIds().includes(productId));
    const offWishlist = onWishlistChanged((ids) => setIsWishlisted(ids.includes(productId)));
    const syncCompare = (ids: number[]) => {
      setIsCompared(ids.includes(productId));
      setCompareCount(ids.length);
    };
    syncCompare(getCompareIds());
    const offCompare = onCompareChanged(syncCompare);
    return () => { offWishlist(); offCompare(); };
  }, [productId]);

  if (!features.wishlist && !features.compare) return null;

  const iconButton = 'relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#047857] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-navy-900';

  return (
    <div className="flex shrink-0 items-center gap-2 pt-0.5">
      {features.wishlist && (
        <button
          type="button"
          onClick={() => setIsWishlisted(toggleWishlist(productId).added)}
          aria-pressed={isWishlisted}
          aria-label={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
          title={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
          className={`${iconButton} ${isWishlisted
            ? 'border-rose-300 bg-rose-50 text-rose-600 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-400'
            : 'border-slate-300 bg-white text-slate-600 hover:border-rose-300 hover:text-rose-500 dark:border-slate-600 dark:bg-navy-900 dark:text-slate-300'}`}
        >
          <Heart className={`h-5 w-5 ${isWishlisted ? 'fill-current' : ''}`} aria-hidden="true" />
        </button>
      )}
      {features.compare && (
        <button
          type="button"
          onClick={() => {
            const result = toggleCompare(productId);
            if (result.full) {
              showToast(`Compare list is full (${COMPARE_MAX} products). Remove one first.`, 'error');
              return;
            }
            setIsCompared(result.added);
            setCompareCount(result.ids.length);
          }}
          aria-pressed={isCompared}
          aria-label={isCompared ? 'Remove from compare' : 'Add to compare'}
          title={isCompared ? 'Remove from compare' : 'Add to compare'}
          className={`${iconButton} ${isCompared
            ? 'border-[#047857] bg-[#047857]/5 text-[#047857] dark:border-[#34D399] dark:text-[#34D399]'
            : 'border-slate-300 bg-white text-slate-600 hover:border-[#047857] hover:text-[#047857] dark:border-slate-600 dark:bg-navy-900 dark:text-slate-300'}`}
        >
          <ArrowLeftRight className="h-5 w-5" aria-hidden="true" />
          {compareCount > 0 && (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#047857] px-1 text-[10px] font-bold leading-none text-white" aria-hidden="true">
              {compareCount}
            </span>
          )}
        </button>
      )}
    </div>
  );
}
