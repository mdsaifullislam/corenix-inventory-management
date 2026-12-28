'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { usePriceBlur } from '@/components/offers/usePriceBlur';
import { useProductVariant } from './ProductVariantContext';
import OptimizedImage from '@/components/OptimizedImage';
import { isColorGroup, swatchColor } from '@/lib/color-swatches';

function fmt(n: number): string {
  return `৳${Math.round(n).toLocaleString()}`;
}

function adjustmentLabel(adj: number): string | null {
  if (!adj) return null;
  return adj > 0 ? `+${fmt(adj)}` : `−${fmt(Math.abs(adj))}`;
}

/** Color / Type etc. selectors, rendered under Key Features. Price and
    cart buttons read the same variant context, so adjustments still
    update the price above and the charged price. */
export default function ProductOptionSelectors({ blurPrice = false, revealAt = null }: { blurPrice?: boolean; revealAt?: string | null }) {
  const variant = useProductVariant();
  const priceBlurred = usePriceBlur(blurPrice, revealAt);
  if (!variant || variant.options.length === 0) return null;
  return (
        <div className="flex flex-col gap-4 lg:gap-3 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2">
          {variant.options.map((group) => {
            const selectedId = variant.selected[group.id];
            const colorGroup = isColorGroup(group.name);
            return (
              <div key={group.id}>
                <div className="flex items-baseline gap-2 mb-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">{group.name}</span>
                  {selectedId != null && (
                    <span className="text-sm text-slate-500 dark:text-slate-400">
                      : {group.values.find((v) => v.id === selectedId)?.label}
                    </span>
                  )}
                  {!group.is_required && <span className="text-[11px] text-slate-400">(optional)</span>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {!group.is_required && (
                    <button
                      type="button"
                      onClick={() => variant.select(group.id, null)}
                      className={`px-3 h-9 ${colorGroup ? 'rounded-full px-4' : 'rounded-lg'} border text-sm font-medium transition-all ${
                        selectedId == null
                          ? 'border-[#047857] bg-[#047857]/5 text-[#047857] dark:border-[#34D399] dark:text-[#34D399]'
                          : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-slate-400'
                      }`}
                    >
                      None
                    </button>
                  )}
                  {group.values.map((v) => {
                    const isActive = selectedId === v.id;
                    const adj = adjustmentLabel(Number(v.price_adjustment) || 0);
                    const outOfStock = v.quantity !== null && v.quantity !== undefined && v.quantity <= 0;
                    if (outOfStock) {
                      return (
                        <button
                          key={v.id}
                          type="button"
                          disabled
                          className={`flex items-center gap-2 pl-3 pr-3 h-9 ${colorGroup ? 'rounded-full pl-2 pr-4' : 'rounded-lg'} border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-sm font-medium text-slate-400 dark:text-slate-500 cursor-not-allowed line-through`}
                          title="Out of stock"
                        >
                          {colorGroup && <span className="w-5 h-5 rounded-full border border-black/10 opacity-50 shrink-0" style={{ backgroundColor: swatchColor(v.label, v.color_hex) }} />}
                          <span>{v.label}</span>
                          <span className="text-[10px] font-bold no-underline px-1.5 py-0.5 rounded bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400" style={{ textDecoration: 'none' }}>
                            Out of Stock
                          </span>
                        </button>
                      );
                    }
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => variant.select(group.id, group.is_required ? v.id : isActive ? null : v.id)}
                        aria-pressed={isActive}
                        className={colorGroup
                          ? `flex items-center gap-2 pl-2 pr-4 h-10 rounded-full border bg-white dark:bg-navy-900 text-sm font-medium text-slate-700 dark:text-slate-200 transition-all ${
                              isActive
                                ? 'border-slate-900 dark:border-white ring-1 ring-slate-900 dark:ring-white'
                                : 'border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                            }`
                          : `flex items-center gap-1.5 pl-3 pr-3 h-9 rounded-lg border text-sm font-medium transition-all ${
                              isActive
                                ? 'border-[#047857] bg-[#047857] text-white dark:border-[#34D399] dark:bg-[#34D399]'
                                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 hover:border-[#047857] hover:text-[#047857] dark:hover:border-[#34D399]'
                            }`}
                      >
                        {colorGroup ? (
                          <span className="w-5 h-5 rounded-full border border-black/10 shrink-0" style={{ backgroundColor: swatchColor(v.label, v.color_hex) }} />
                        ) : (
                          <>
                            {v.image_url && (
                              <OptimizedImage src={v.image_url} alt={v.label} width={20} height={20} sizes="20px" className="w-5 h-5 rounded object-cover -ml-1" />
                            )}
                            {isActive && <Check className="w-3.5 h-3.5" />}
                          </>
                        )}
                        <span>{v.label}</span>
                        {adj && (
                          <span
                            aria-hidden={priceBlurred || undefined}
                            className={`text-xs font-bold ${priceBlurred ? 'select-none blur-[4px]' : ''} ${isActive && !colorGroup ? 'text-white/85' : Number(v.price_adjustment) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}
                          >
                            {adj}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
  );
}
