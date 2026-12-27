'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  ShoppingCart,
  Check,
  PhoneCall,
  Clock,
  Bell,
  Heart,
  ArrowLeftRight,
  Lock,
} from 'lucide-react';
import { Product } from '@/lib/types';
import { useCart } from '@/context/CartContext';
import { useProductVariant } from './ProductVariantContext';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { showToast } from '@/components/Toast';
import { usePriceBlur } from '@/components/offers/usePriceBlur';
import { effectivePrice } from '@/lib/pricing';
import { effectiveStockStatus } from '@/lib/inventory-sync-shared';
import { COMPARE_MAX, getCompareIds, onCompareChanged, toggleCompare } from '@/lib/compare-store';
import { getWishlistIds, onWishlistChanged, toggleWishlist } from '@/lib/wishlist-store';
import { useFeatures } from '@/components/FeatureProvider';

// The buy/action block of the product page. It renders in the right-hand
// info column, directly under the Key Features box.
export default function ProductActionButtons({
  product,
  liveSpecialPrice,
  blurPrice = false,
  revealAt = null,
}: {
  product: Product;
  // Fresh (uncached) winning scheduled special price from the product page.
  // undefined = not supplied, fall back to product.special_price; null = none live.
  liveSpecialPrice?: number | null;
  // Upcoming campaign teaser: purchase stays disabled until prices reveal.
  blurPrice?: boolean;
  revealAt?: string | null;
}) {
  const features = useFeatures();
  const priceBlurred = usePriceBlur(blurPrice, revealAt);
  const { addToCart } = useCart();
  const variant = useProductVariant();
  const [added, setAdded] = useState(false);
  const [isWishlisted, setIsWishlisted] = useState(false);
  const [isCompared, setIsCompared] = useState(false);
  const [compareCount, setCompareCount] = useState(0);
  // Notify-me (restock / launch) interactive dialog state
  const [notifyKind, setNotifyKind] = useState<'restock' | 'launch' | null>(null);
  const [notifyContact, setNotifyContact] = useState('');
  const [notifySending, setNotifySending] = useState(false);
  const [notified, setNotified] = useState(false);

  const submitNotify = async () => {
    if (!notifyKind || notifySending) return;
    setNotifySending(true);
    try {
      const res = await fetch('/api/stock-notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: product.id, contact: notifyContact, kind: notifyKind }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Could not save your request. Please try again.', 'error');
        return;
      }
      setNotified(true);
      setNotifyKind(null);
      showToast(
        notifyKind === 'launch'
          ? `Done! We'll notify you at ${notifyContact} the moment "${product.name}" launches.`
          : `Done! We'll notify you at ${notifyContact} as soon as "${product.name}" is back in stock.`,
        'success'
      );
    } catch {
      showToast('Could not save your request. Please check your connection and try again.', 'error');
    } finally {
      setNotifySending(false);
    }
  };

  const regularPrice = Number(product.selling_price || 0);
  // One price rule (lib/pricing): a live scheduled special price wins over
  // the plain discount, and either counts only below the regular price —
  // so the cart charges exactly the price shown. (The old inline copy
  // ignored a valid discount whenever an invalid special existed.)
  const specialPrice = liveSpecialPrice !== undefined ? liveSpecialPrice : product.special_price;
  const basePrice = effectivePrice(regularPrice, product.discount_price, specialPrice);
  const hasDiscount = basePrice > 0 && basePrice < regularPrice;
  const variantAdjustment = variant?.totalAdjustment ?? 0;
  const currentPrice = Math.max(0, basePrice + variantAdjustment);
  const effectiveRegularPrice = hasDiscount ? regularPrice + variantAdjustment : regularPrice;

  const stockStatusStr = effectiveStockStatus(product).toLowerCase();
  const isPreOrder = stockStatusStr.includes('pre') || stockStatusStr.includes('book');
  const isUpcoming = stockStatusStr.includes('upcoming') || stockStatusStr.includes('coming');
  // No usable price = Call for Price, whatever the stock status says:
  // never offer Add/Buy at ৳0.
  const isCallForPrice = stockStatusStr.includes('call') || currentPrice <= 0;
  const isOutOfStock = !isPreOrder && !isUpcoming && stockStatusStr.includes('out');
  const purchasable = !priceBlurred && !isCallForPrice && !isOutOfStock && !isUpcoming;

  useEffect(() => {
    setIsWishlisted(getWishlistIds().includes(product.id));
    const offWishlist = onWishlistChanged((ids) => setIsWishlisted(ids.includes(product.id)));
    const sync = (ids: number[]) => {
      setIsCompared(ids.includes(product.id));
      setCompareCount(ids.length);
    };
    sync(getCompareIds());
    const offCompare = onCompareChanged(sync);
    return () => { offWishlist(); offCompare(); };
  }, [product.id]);

  const buildCartItem = () => {
    const hasVariant = variant && variant.selectedVariants.length > 0;
    return {
      id: hasVariant ? `${product.id}-${variant.variantKey}` : product.id,
      productId: Number(product.id) || undefined,
      variantAdjustment: hasVariant ? variantAdjustment : undefined,
      name: hasVariant ? `${product.name} (${variant.optionsText})` : product.name,
      slug: product.slug,
      sku: hasVariant && variant.skuSuffix ? `${product.sku}-${variant.skuSuffix}` : product.sku,
      price: currentPrice,
      originalPrice: hasDiscount ? effectiveRegularPrice : undefined,
      image: variant?.activeImage || product.primary_image || '',
      warranty: product.warranty_period,
      specs: hasVariant ? variant.optionsText : undefined,
    };
  };

  const handleAddToCart = () => {
    if (!purchasable) return;
    addToCart(buildCartItem());
    setAdded(true);
    setTimeout(() => setAdded(false), 2500);
  };

  const handleBuyNow = () => {
    if (!purchasable) return;
    addToCart(buildCartItem());
    window.location.href = '/checkout';
  };

  const handleWishlistToggle = () => {
    setIsWishlisted(toggleWishlist(product.id).added);
  };

  const handleCompareToggle = () => {
    const result = toggleCompare(product.id);
    if (result.full) {
      showToast(`Compare list is full (${COMPARE_MAX} products). Remove one first.`, 'error');
      return;
    }
    setIsCompared(result.added);
    setCompareCount(result.ids.length);
  };

  return (
    <div className="flex flex-col gap-3 lg:gap-2.5 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2">
      {/* Row 1: Wishlist + Add to Cart + Buy Now */}
      <div className="flex gap-2">
        {features.wishlist && (
          <button
            type="button"
            onClick={handleWishlistToggle}
            className={`flex items-center gap-2 px-4 lg:px-3 xl:px-4 [@media(min-width:1024px)_and_(max-height:920px)]:px-3 h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg border font-semibold text-sm transition-all flex-shrink-0 ${
              isWishlisted
                ? 'border-rose-300 bg-rose-50 text-rose-600 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-400'
                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500'
            }`}
          >
            <Heart className={`w-4 h-4 ${isWishlisted ? 'fill-current text-rose-500' : ''}`} />
            <span>Add to Wishlist</span>
          </button>
        )}

        {isCallForPrice ? (
          <a
            href="tel:09600267364"
            className="flex-1 h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg bg-[#047857] hover:bg-[#1B32A8] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
          >
            <PhoneCall className="w-4 h-4" />
            <span>Call for Price</span>
          </a>
        ) : isUpcoming ? (
          <button
            type="button"
            onClick={() => (notified ? undefined : setNotifyKind('launch'))}
            className="flex-1 h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg bg-[#047857] hover:bg-[#1B32A8] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
          >
            <span>Notify on Release</span>
          </button>
        ) : isOutOfStock ? (
          <button
            type="button"
            onClick={() => (notified ? undefined : setNotifyKind('restock'))}
            className={`flex-1 h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg font-bold text-sm flex items-center justify-center gap-2 transition-colors ${
              notified
                ? 'bg-emerald-600 text-white cursor-default'
                : 'border border-slate-300 dark:border-slate-600 bg-white dark:bg-navy-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
            }`}
          >
            {notified ? <Check className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
            <span>{notified ? "You're on the List" : 'Notify Me'}</span>
          </button>
        ) : priceBlurred ? (
          <button
            type="button"
            disabled
            aria-disabled="true"
            title="Price revealed when the offer starts"
            className="flex-1 h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-bold text-sm flex items-center justify-center gap-2 cursor-not-allowed"
          >
            <Lock className="w-4 h-4" aria-hidden="true" />
            <span>Price reveals at launch</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={handleAddToCart}
              className={`flex-1 h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg font-bold text-sm flex items-center justify-center gap-2 transition-colors ${
                added
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-[#047857] hover:bg-[#1B32A8] text-white'
              }`}
            >
              {added ? <Check className="w-4 h-4" /> : isPreOrder ? <Clock className="w-4 h-4" /> : <ShoppingCart className="w-4 h-4" />}
              <span>{added ? 'Added!' : isPreOrder ? 'Pre-Order' : 'Add To Cart'}</span>
            </button>

            <button
              type="button"
              onClick={handleBuyNow}
              className="flex-1 h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg bg-[#B8400A] hover:bg-[#93340D] active:bg-[#772D0F] text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <span>{isPreOrder ? 'Book Now' : 'Buy Now'}</span>
            </button>
          </>
        )}
      </div>

      {/* Compare: full-width bordered button so it is easy to see */}
      {features.compare && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleCompareToggle}
            aria-pressed={isCompared}
            className={`flex h-10 flex-1 items-center justify-center gap-2 rounded-lg border text-sm font-bold transition-colors ${
              isCompared
                ? 'border-[#047857] bg-[#047857]/5 text-[#047857] dark:border-[#34D399] dark:text-[#34D399]'
                : 'border-slate-300 bg-white text-slate-700 hover:border-[#047857] hover:text-[#047857] dark:border-slate-600 dark:bg-navy-900 dark:text-slate-200'
            }`}
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>{isCompared ? 'In Compare — tap to remove' : 'Add to Compare'}</span>
          </button>
          {compareCount >= 2 && (
            <Link
              href="/compare"
              className="flex h-10 shrink-0 items-center justify-center rounded-lg bg-[#047857] px-4 text-sm font-bold text-white hover:bg-[#065f46]"
            >
              Compare ({compareCount})
            </Link>
          )}
        </div>
      )}

      {/* PC Builder link */}
      {features.pc_builder && !!product.is_pc_builder && !isOutOfStock && !isCallForPrice && !isUpcoming && (
        <Link
          href={`/pc-builder?select=${product.pc_builder_component}&pid=${product.id}`}
          className="w-full py-2.5 [@media(min-width:1024px)_and_(max-height:920px)]:py-2 px-4 rounded-lg border border-[#047857]/30 dark:border-[#34D399]/30 bg-[#047857]/5 dark:bg-[#34D399]/5 text-[#047857] dark:text-[#34D399] font-bold text-xs flex items-center justify-center gap-2 hover:bg-[#047857]/10 transition-colors"
        >
          <span>Add to Custom PC Build ({product.pc_builder_component?.toUpperCase()})</span>
        </Link>
      )}

      {/* Notify-me dialog (restock / launch) — the request is really saved */}
      {notifyKind &&
        createPortal(
          <div className="fixed inset-0 z-[125] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/50" onClick={() => !notifySending && setNotifyKind(null)} />
            <div className="relative w-full max-w-sm rounded-xl bg-white dark:bg-navy-900 shadow-2xl border border-slate-200 dark:border-slate-700 p-5">
              <button
                type="button"
                onClick={() => setNotifyKind(null)}
                className="absolute top-3 right-3 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-2 mb-1.5">
                <Bell className="w-5 h-5 text-[#047857] dark:text-[#34D399]" />
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  {notifyKind === 'launch' ? 'Notify on Release' : 'Notify Me When Available'}
                </h3>
              </div>
              <p className="text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {notifyKind === 'launch' ? (
                  <>Enter your email or mobile number and we'll let you know the moment <strong className="text-slate-700 dark:text-slate-200">{product.name}</strong> launches.</>
                ) : (
                  <>Enter your email or mobile number and we'll let you know as soon as <strong className="text-slate-700 dark:text-slate-200">{product.name}</strong> is back in stock.</>
                )}
              </p>
              <input
                autoFocus
                value={notifyContact}
                onChange={(e) => setNotifyContact(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void submitNotify(); }}
                placeholder="Email or mobile number"
                className="mt-3 w-full h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-navy-950 px-3 text-sm text-slate-800 dark:text-slate-100 outline-none focus:border-[#047857]"
              />
              <button
                type="button"
                disabled={notifySending || notifyContact.trim().length < 5}
                onClick={() => void submitNotify()}
                className="mt-3 w-full h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 rounded-lg bg-[#047857] hover:bg-[#1B32A8] disabled:opacity-50 text-white font-bold text-sm cursor-pointer"
              >
                {notifySending ? 'Saving…' : 'Notify Me'}
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
