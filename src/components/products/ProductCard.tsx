'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import OptimizedImage from '@/components/OptimizedImage';
import { Check, Heart, Lock, ShoppingCart } from 'lucide-react';
import { Product } from '@/lib/types';
import OfferCountdown from '@/components/offers/OfferCountdown';
import { usePriceBlur } from '@/components/offers/usePriceBlur';
import { useEmiConfig } from '@/components/EmiConfigProvider';
import { emiAvailable, hasZeroChargeEmi } from '@/lib/emi-config-shared';
import { effectiveStockStatus } from '@/lib/inventory-sync-shared';
import { effectivePrice } from '@/lib/pricing';
import { useCart } from '@/context/CartContext';
import { getWishlistIds, onWishlistChanged, toggleWishlist } from '@/lib/wishlist-store';
import { useFeatures } from '@/components/FeatureProvider';

interface ProductCardProps {
  product: Product;
  offerStartsAt?: string | null;
  offerEndsAt?: string | null;
  /** Offer section only: blur the price until that campaign starts.
   *  Outside the offer section this stays false, so the same product
   *  shows its normal price everywhere else. */
  blurPrice?: boolean;
  /** True only inside the offer section (/offer/[slug]): the campaign
   *  countdown strip shows there, never on cards outside it. */
  inOfferSection?: boolean;
}

function ProductCard({ product, offerStartsAt = null, offerEndsAt = null, blurPrice = false, inOfferSection = false }: ProductCardProps) {
  const revealAt = offerStartsAt ?? product.offer_starts_at ?? null;
  // Blur is opt-in from the offer section page only. Cards elsewhere
  // (home, category, search, related, wishlist) never auto-blur just
  // because the product sits in an upcoming campaign — outside the
  // offer section the price shows as-is.
  const timedBlur = usePriceBlur(blurPrice, revealAt);
  const router = useRouter();
  const features = useFeatures();
  const { addToCart } = useCart();
  const [isWishlisted, setIsWishlisted] = useState(false);
  const [added, setAdded] = useState(false);
  const addedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (addedTimerRef.current) clearTimeout(addedTimerRef.current);
  }, []);

  // Wishlist status from the shared store (syncs with navbar badge,
  // product page and /wishlist without a reload).
  useEffect(() => {
    setIsWishlisted(getWishlistIds().includes(product.id));
    return onWishlistChanged((ids) => setIsWishlisted(ids.includes(product.id)));
  }, [product.id]);

  // Pricing calculations: the shared resolver is also what the cart and
  // checkout charge, so the card price and charged price cannot drift.
  const regularPrice = Number(product.selling_price || 0);
  const currentPrice = effectivePrice(
    regularPrice,
    product.discount_price,
    product.special_price
  );
  // Upcoming offer cards arrive with prices stripped server-side, so
  // keep the mask on until the launch refresh delivers real prices
  // instead of flashing "Call for price" at the start second.
  const priceBlurred = timedBlur || (blurPrice && currentPrice <= 0);
  const hasDiscount = currentPrice > 0 && currentPrice < regularPrice;
  const savingsAmount = hasDiscount ? regularPrice - currentPrice : 0;

  // EMI badge follows Admin → EMI Calculator: on/off, minimum price,
  // enabled banks; "0% EMI" only when a bank really charges 0%.
  const emiConfig = useEmiConfig();
  const isEmiEligible = emiAvailable(emiConfig, currentPrice);
  const emiBadgeLabel = hasZeroChargeEmi(emiConfig) ? '0% EMI' : 'EMI Available';

  // Stock status checks
  // Synced products derive status from inventory; not synced (default)
  // the manual status governs even at 0 inventory.
  const stockStatusStr = effectiveStockStatus(product).toLowerCase();
  const isPreOrder = stockStatusStr.includes('pre') || stockStatusStr.includes('book');
  const isUpcoming = stockStatusStr.includes('upcoming') || stockStatusStr.includes('coming');
  // No usable price is Call for Price whatever the status says: never
  // offer Buy/Add at ৳0.
  const isCallForPrice = stockStatusStr.includes('call') || currentPrice <= 0;
  const isOutOfStock = !isPreOrder && !isUpcoming && stockStatusStr.includes('out');
  const purchasable = !priceBlurred && !isCallForPrice && !isOutOfStock && !isUpcoming;
  const unavailableReason = priceBlurred
    ? 'Price reveals at launch'
    : isCallForPrice
      ? 'Call for price'
      : isOutOfStock
        ? 'Out of stock'
        : isUpcoming
          ? 'Upcoming'
          : undefined;

  const buildCartItem = () => ({
    id: product.id,
    productId: Number(product.id) || undefined,
    name: product.name,
    slug: product.slug,
    sku: product.sku,
    price: currentPrice,
    originalPrice: hasDiscount ? regularPrice : undefined,
    image: product.primary_image || '',
    warranty: product.warranty_period,
  });

  const handleAddToCart = () => {
    if (!purchasable) return;
    addToCart(buildCartItem());
    setAdded(true);
    if (addedTimerRef.current) clearTimeout(addedTimerRef.current);
    addedTimerRef.current = setTimeout(() => setAdded(false), 2500);
  };

  const handleBuyNow = () => {
    if (!purchasable) return;
    addToCart(buildCartItem());
    router.push('/checkout');
  };

  // Wishlist toggle
  const handleWishlistToggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsWishlisted(toggleWishlist(product.id).added);
  };


  return (
    <article
      style={{ fontFamily: "'Lato', sans-serif" }}
      className="group relative flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
    >
      {/* EMI Badge (admin-configured) */}
      {isEmiEligible && !priceBlurred && (
        <div className="absolute top-3 left-3 z-10 pointer-events-none">
          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {emiBadgeLabel}
          </span>
        </div>
      )}

      {/* Top action buttons (hidden by default, revealed on hover) */}
      {features.wishlist && (
        <div className="absolute top-3 right-3 z-10 flex gap-1.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100 focus-within:opacity-100">
          <button
            type="button"
            onClick={handleWishlistToggle}
            className={`flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white transition-colors focus-visible:ring-2 focus-visible:ring-slate-400 dark:border-slate-700 dark:bg-slate-800 ${
              isWishlisted
                ? 'border-rose-200 bg-rose-50 text-rose-500 dark:border-rose-900/50 dark:bg-rose-950/40'
                : 'text-slate-500 hover:border-slate-400 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
            title={isWishlisted ? 'Remove from wishlist' : 'Add to wishlist'}
            aria-label="Wishlist"
          >
            <Heart className={`h-4 w-4 ${isWishlisted ? 'fill-current text-rose-500' : ''}`} />
          </button>
        </div>
      )}

      {/* Product Image Area - Uniform fixed height for all cards */}
      <div className="relative flex h-52 sm:h-60 lg:h-52 xl:h-56 2xl:h-60 w-full shrink-0 items-center justify-center overflow-hidden bg-[#f8fafc] p-4 sm:p-5 lg:p-4 dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800/80">
        <Link
          href={`/${product.slug}`}
          className="flex h-full w-full items-center justify-center"
        >
          {(() => {
            const src = product.primary_image || '/logo-icon.png';
            const cls = `max-h-full max-w-full object-contain ${
              isOutOfStock ? 'opacity-60 grayscale-[30%]' : ''
            }`;
            // OptimizedImage: resized WebP, plain img for data:/SVG sources.
            // Image area is height-capped (h-52..60), so ~256px CSS width
            // is the real display size even in 1-column mobile grids.
            return (
              <OptimizedImage
                src={src}
                alt={product.name}
                width={400}
                height={400}
                sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 256px"
                className={cls}
              />
            );
          })()}
        </Link>
      </div>

      {/* Product Information - Evenly distributed flex layout */}
      <div className="flex flex-1 flex-col justify-between p-4 sm:p-5 lg:p-4">
        {product.brand_name && (
          <div className="mb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">
            {product.brand_name}
          </div>
        )}
        {/* Title: Fixed 2-line box so titles always occupy the exact same vertical space */}
        <div className="h-11 sm:h-12 lg:h-11 overflow-hidden mb-2">
          <div className="line-clamp-2 text-sm sm:text-base lg:text-[15px] font-semibold leading-snug text-slate-900 dark:text-white">
            <Link
              href={`/${product.slug}`}
              title={product.name}
              className="text-slate-900 dark:text-white hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
            >
              {product.name}
            </Link>
          </div>
        </div>

        {/* Pricing: Aligned to bottom with reserved height for consistency across discount & non-discount products */}
        <div className="mt-auto flex flex-col justify-end w-full">
          <div
            aria-hidden={priceBlurred || undefined}
            className={priceBlurred ? 'pointer-events-none select-none blur-[8px]' : undefined}
          >
          {priceBlurred ? (
            // Masked placeholder, never the real digits: the amount is
            // stripped from the offer page payload before it reaches
            // the browser, so there is nothing to select or read.
            <div className="flex flex-col items-start gap-1 w-full" aria-hidden="true">
              <div className="text-xl sm:text-[22px] font-extrabold tracking-tight font-price tabular-nums text-[#047857] dark:text-[#34D399]">
                ৳••,•••
              </div>
              <div className="min-h-[24px] flex items-center gap-2">
                <span className="text-sm font-normal text-slate-400 line-through dark:text-slate-500 tabular-nums">
                  ৳••,•••
                </span>
                <span className="inline-flex items-center rounded-md bg-[#EE5F12] px-2 py-0.5 text-xs font-bold text-white">
                  -••%
                </span>
              </div>
            </div>
          ) : isCallForPrice ? (
            <div className="h-[52px] flex items-center">
              <span className="text-xl font-bold text-slate-900 dark:text-white">
                Call for price
              </span>
            </div>
          ) : (
            <div className="flex flex-col items-start gap-1 w-full">
              {/* Main Price */}
              <div className="text-xl sm:text-[22px] font-extrabold tracking-tight font-price tabular-nums text-[#047857] dark:text-[#34D399]">
                ৳{currentPrice.toLocaleString('en-US')}
              </div>

              {/* Sub-row: Strikethrough price + discount pill (min-height keeps height consistent) */}
              <div className="min-h-[24px] flex items-center justify-between gap-2">
                {hasDiscount ? (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="text-sm font-normal text-slate-400 line-through dark:text-slate-500 tabular-nums">
                      ৳{regularPrice.toLocaleString('en-US')}
                    </span>
                    <span className="inline-flex items-center rounded-md bg-[#EE5F12] px-2 py-0.5 text-xs font-bold text-white">
                      -{Math.round((savingsAmount / regularPrice) * 100)}%
                    </span>
                  </div>
                ) : <span />}
                {/* Out of stock shows once, on the button below —
                    no repeated status text here. */}
                {stockStatusStr.includes('in stock') && !isOutOfStock ? (
                  <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">In Stock</span>
                ) : null}
              </div>
            </div>
          )}
          </div>
          {priceBlurred && (
            <>
              <span className="sr-only">Price revealed when the offer starts</span>
              <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-[#047857] dark:text-[#34D399]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Price reveals at launch
              </span>
            </>
          )}
          {/* Campaign clock only inside the offer section. Outside it
              (home, category, search, related…) the card is a normal
              product card: normal price, no campaign strip. */}
          {inOfferSection && (offerStartsAt || offerEndsAt || product.offer_starts_at || product.offer_ends_at) ? (
            <OfferCountdown
              startsAt={offerStartsAt ?? product.offer_starts_at ?? null}
              endsAt={offerEndsAt ?? product.offer_ends_at ?? null}
              campaignName={product.offer_title || undefined}
              variant="compact"
            />
          ) : product.special_ends_at ? (
            <OfferCountdown
              startsAt={null}
              endsAt={product.special_ends_at}
              campaignName="Special Price"
              tone="special"
              variant="compact"
            />
          ) : null}

          {/* Buy / Add to Cart on every card. Compare stays on the
              product page, navbar and compare tray. Out of stock:
              one full-width Out of Stock button instead of both. */}
          {isOutOfStock ? (
            <Link
              href={`/${product.slug}`}
              aria-label={`Out of stock — view ${product.name}`}
              className="mt-3 flex min-h-10 w-full cursor-pointer items-center justify-center rounded-lg bg-slate-200 px-2 py-2 text-[13px] font-bold leading-tight text-slate-500 no-underline transition-colors hover:bg-slate-300 hover:text-slate-700 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-1 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-200"
            >
              Out of Stock
            </Link>
          ) : (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleBuyNow}
              disabled={!purchasable}
              aria-disabled={!purchasable || undefined}
              title={unavailableReason}
              className="flex min-h-10 items-center justify-center rounded-lg bg-[#B8400A] px-1.5 py-2 text-[11px] font-bold leading-tight text-white transition-colors hover:bg-[#93340D] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B8400A] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-400 sm:px-2 sm:text-[13px]"
            >
              Buy Now
            </button>
            <button
              type="button"
              onClick={handleAddToCart}
              disabled={!purchasable}
              aria-disabled={!purchasable || undefined}
              title={unavailableReason}
              className={`flex min-h-10 items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-[11px] font-bold leading-tight text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#047857] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-400 sm:gap-1.5 sm:px-2 sm:text-[13px] ${
                added ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-[#047857] hover:bg-[#065f46]'
              }`}
            >
              {added ? (
                <Check className="hidden h-3.5 w-3.5 shrink-0 min-[400px]:block" aria-hidden="true" />
              ) : (
                <ShoppingCart className="hidden h-3.5 w-3.5 shrink-0 min-[400px]:block" aria-hidden="true" />
              )}
              <span>{added ? 'Added' : 'Add to Cart'}</span>
            </button>
          </div>
          )}
        </div>
      </div>
    </article>
  );
}

// Memoized: listing re-renders (filters, countdown ticks in siblings)
// should not re-render every card.
export default React.memo(ProductCard);
