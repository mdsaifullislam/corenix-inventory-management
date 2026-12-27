'use client';

import React, { useEffect, useState } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { COMPARE_MAX, getCompareIds, onCompareChanged, toggleCompare } from '@/lib/compare-store';
import { showToast } from '@/components/Toast';
import { useFeatures } from '@/components/FeatureProvider';

/**
 * The one Add to Compare button, shared by every product-card variant
 * (grid cards, related-products sidebar, search/recent rows, PC Builder
 * picker) so the option can never be missing from a surface again.
 * `compact` = small inline button for list rows; default = full-width
 * labeled button for grid cards.
 */
export default function CompareButton({
  productId,
  compact = false,
  className = '',
}: {
  productId: number;
  compact?: boolean;
  className?: string;
}) {
  const features = useFeatures();
  const [isCompared, setIsCompared] = useState(false);

  useEffect(() => {
    setIsCompared(getCompareIds().includes(productId));
    return onCompareChanged((ids) => setIsCompared(ids.includes(productId)));
  }, [productId]);

  const handleToggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const result = toggleCompare(productId);
    if (result.full) {
      showToast(`Compare list is full (${COMPARE_MAX} products). Remove one first.`, 'error');
      return;
    }
    setIsCompared(result.added);
  };

  if (!features.compare) return null;
  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-pressed={isCompared}
      title={isCompared ? 'Remove from compare' : 'Add to compare'}
      className={`flex items-center justify-center gap-1.5 rounded-lg border font-bold transition-colors ${
        compact ? 'shrink-0 px-2.5 py-1.5 text-[11px]' : 'w-full px-3 py-2 text-xs'
      } ${
        isCompared
          ? 'border-[#047857] bg-[#047857]/5 text-[#047857] dark:border-[#34D399] dark:text-[#34D399]'
          : 'border-slate-300 text-slate-600 hover:border-[#047857] hover:text-[#047857] dark:border-slate-600 dark:text-slate-300'
      } ${className}`}
    >
      <ArrowLeftRight className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
      {isCompared ? (compact ? 'In Compare' : 'In Compare — tap to remove') : 'Add to Compare'}
    </button>
  );
}
