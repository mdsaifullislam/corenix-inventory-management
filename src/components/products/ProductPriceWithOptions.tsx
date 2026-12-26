'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check, CreditCard, Lock } from 'lucide-react';
import { usePriceBlur } from '@/components/offers/usePriceBlur';
import { useProductVariant } from './ProductVariantContext';
import OptimizedImage from '@/components/OptimizedImage';

interface Props {
  sellingPrice: number;
  discountPrice: number | null;
  stockStatus: string;
  model?: string | null;
  sku?: string | null;
  /** Product name, used in the WhatsApp enquiry message. */
  productName?: string | null;
  /** Upcoming campaign teaser: blur the price until revealAt. */
  blurPrice?: boolean;
  revealAt?: string | null;
  /** EMI calculator link, shown beside WhatsApp in the price row.
      Null when EMI is off / below the admin minimum / price blurred;
      also hidden here when out of stock. */
  emiHref?: string | null;
}

function fmt(n: number): string {
  return `৳${Math.round(n).toLocaleString()}`;
}

function adjustmentLabel(adj: number): string | null {
  if (!adj) return null;
  return adj > 0 ? `+${fmt(adj)}` : `−${fmt(Math.abs(adj))}`;
}

export default function ProductPriceWithOptions({ sellingPrice, discountPrice, stockStatus, model, sku, productName, blurPrice = false, revealAt = null, emiHref = null }: Props) {
  const variant = useProductVariant();
  const priceBlurred = usePriceBlur(blurPrice, revealAt);

  const regularPrice = Number(sellingPrice || 0);
  const rawDiscount = discountPrice !== null && discountPrice !== undefined ? Number(discountPrice) : 0;
  const hasDiscount = !isNaN(rawDiscount) && rawDiscount > 0 && regularPrice > 0 && rawDiscount < regularPrice;
  const basePrice = hasDiscount ? rawDiscount : regularPrice;

  const adjustment = variant?.totalAdjustment ?? 0;
  const currentPrice = Math.max(0, basePrice + adjustment);
  // Out of stock is written big in place of the price (single stock
  // message — the status row above hides its Status segment then).
  // Otherwise the price shows, or Call for Price when no price is set.
  const isOutOfStock = stockStatus === 'Out of Stock';
  const isCallForPrice = !isOutOfStock && (stockStatus === 'Call for Price' || currentPrice <= 0);

  // WhatsApp enquiry, prefilled with the product being viewed. The price is
  // only included when it is actually shown (not blurred / call-for-price),
  // so the message never leaks a hidden teaser price.
  const showPriceInMessage = !priceBlurred && !isCallForPrice && !isOutOfStock && currentPrice > 0;
  const whatsappMessage = [
    `Hello, I'm interested in ${productName || 'this product'}${sku ? ` (SKU: ${sku})` : ''}.`,
    showPriceInMessage ? `Price: ${fmt(currentPrice)}` : null,
  ].filter(Boolean).join(' ');
  // Number comes from Admin → Site Settings (whatsapp_number); the seed
  // default is only the pre-fetch fallback. Blank in admin hides the button.
  const [whatsappNumber, setWhatsappNumber] = useState('8809600267364');
  useEffect(() => {
    let cancelled = false;
    fetch('/api/site-settings')
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d?.success && d.settings) {
          setWhatsappNumber(String(d.settings.whatsapp_number || '').replace(/\D/g, ''));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const whatsappHref = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(whatsappMessage)}`;

  return (
    <div className="flex flex-col gap-4 lg:gap-3 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2">
      {/* Price row + View EMI Options / WhatsApp buttons aligned on the
          right, vertically centred with the price; wraps cleanly when
          the column is narrow. */}
      <div className="flex items-center justify-between gap-x-4 gap-y-2 flex-wrap">
      <div
        aria-hidden={(priceBlurred && !isOutOfStock) || undefined}
        className={`flex flex-1 min-w-0 items-baseline gap-x-3 gap-y-1 flex-wrap ${priceBlurred && !isOutOfStock ? 'pointer-events-none select-none blur-[6px]' : ''}`}
      >
        {isOutOfStock ? (
          <span className="text-4xl md:text-[42px] lg:text-[34px] xl:text-[36px] 2xl:text-[37px] [@media(min-width:1024px)_and_(max-height:920px)]:text-[30px] leading-[1.15] py-0.5 whitespace-nowrap font-extrabold tracking-tight font-price text-rose-600 dark:text-rose-400">Out of Stock</span>
        ) : isCallForPrice ? (
          <span className="text-3xl [@media(min-width:1024px)_and_(max-height:920px)]:text-2xl leading-[1.15] py-0.5 font-extrabold tracking-tight font-price text-[#047857] dark:text-[#34D399]">Call for Price</span>
        ) : (
          <>
            <span className="text-4xl md:text-[42px] lg:text-[34px] xl:text-[36px] 2xl:text-[37px] [@media(min-width:1024px)_and_(max-height:920px)]:text-[30px] leading-[1.15] py-0.5 whitespace-nowrap font-extrabold text-slate-900 dark:text-white tracking-tight font-price tabular-nums">
              {fmt(currentPrice)}
            </span>
            <span className="text-sm [@media(min-width:1024px)_and_(max-height:920px)]:text-xs font-medium text-slate-500 dark:text-slate-400">(Cash Price)</span>
            {hasDiscount && (
              <span className="text-lg md:text-xl lg:text-lg xl:text-xl [@media(min-width:1024px)_and_(max-height:920px)]:text-base leading-[1.15] py-0.5 whitespace-nowrap font-semibold text-slate-400 dark:text-slate-500 line-through font-price tabular-nums">
                {fmt(regularPrice + adjustment)}
              </span>
            )}
            {adjustment !== 0 && (
              <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${adjustment > 0 ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'}`}>
                {adjustment > 0 ? `+${fmt(adjustment)}` : `−${fmt(Math.abs(adjustment))}`} for selected options
              </span>
            )}
          </>
        )}
      </div>
      {/* EMI + WhatsApp, right-aligned in the price row; the pair wraps
          below the price as a unit when a long price leaves no room. */}
      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2.5 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2">
        {emiHref && !priceBlurred && !isOutOfStock && (
          <Link
            href={emiHref}
            aria-label="View EMI options for this product"
            className="inline-flex h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 shrink-0 items-center justify-center gap-2 self-center whitespace-nowrap rounded-full border border-purple-300 bg-purple-50 px-5 lg:px-4 xl:px-5 [@media(min-width:1024px)_and_(max-height:920px)]:px-3.5 text-sm [@media(min-width:1024px)_and_(max-height:920px)]:text-[13px] font-bold text-purple-700 transition-colors hover:border-purple-400 hover:bg-purple-100 dark:border-purple-500/40 dark:bg-purple-500/10 dark:text-purple-300 dark:hover:border-purple-400/60 dark:hover:bg-purple-500/20"
          >
            <CreditCard className="h-5 w-5 [@media(min-width:1024px)_and_(max-height:920px)]:h-4 [@media(min-width:1024px)_and_(max-height:920px)]:w-4" aria-hidden="true" />
            <span>View EMI Options</span>
          </Link>
        )}
        {whatsappNumber && (
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Ask about this product on WhatsApp"
          className="group relative inline-flex h-11 lg:h-10 xl:h-10 [@media(min-width:1024px)_and_(max-height:920px)]:h-9 shrink-0 items-center justify-center gap-2 self-center overflow-hidden rounded-full border border-emerald-600/40 bg-[linear-gradient(180deg,#3be37c_0%,#25D366_45%,#128C7E_100%)] px-5 lg:px-4 xl:px-5 [@media(min-width:1024px)_and_(max-height:920px)]:px-3.5 text-sm [@media(min-width:1024px)_and_(max-height:920px)]:text-[13px] font-bold text-white shadow-[0_8px_18px_-6px_rgba(18,140,126,0.65),inset_0_1px_0_rgba(255,255,255,0.5),inset_0_-2px_5px_rgba(0,0,0,0.18)] ring-1 ring-inset ring-white/25 transition-all duration-200 hover:-translate-y-px hover:brightness-110 hover:shadow-[0_12px_22px_-6px_rgba(18,140,126,0.7),inset_0_1px_0_rgba(255,255,255,0.55),inset_0_-2px_5px_rgba(0,0,0,0.18)] active:translate-y-0 active:brightness-95"
        >
          {/* Glossy shine across the top half */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-1 top-px h-1/2 rounded-full bg-gradient-to-b from-white/40 via-white/15 to-transparent"
          />
          <svg className="relative h-5 w-5 [@media(min-width:1024px)_and_(max-height:920px)]:h-4 [@media(min-width:1024px)_and_(max-height:920px)]:w-4 fill-current drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
          </svg>
          <span className="relative drop-shadow-[0_1px_1px_rgba(0,0,0,0.25)]">WhatsApp</span>
        </a>
        )}
      </div>
      </div>

      {priceBlurred && !isOutOfStock && (
        <>
          <span className="sr-only">Price revealed when the offer starts</span>
          <span className="-mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-[#047857] dark:text-[#34D399]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Price reveals at launch
          </span>
        </>
      )}

      {/* Option selectors — shown directly under the price */}
      {variant && variant.options.length > 0 && (
        <div className="flex flex-col gap-4 lg:gap-3 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2">
          {variant.options.map((group) => {
            const selectedId = variant.selected[group.id];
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
                      className={`px-3 h-9 rounded-lg border text-sm font-medium transition-all ${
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
                          className="flex items-center gap-1.5 pl-3 pr-3 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 text-sm font-medium text-slate-400 dark:text-slate-500 cursor-not-allowed line-through"
                          title="Out of stock"
                        >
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
                        className={`flex items-center gap-1.5 pl-3 pr-3 h-9 rounded-lg border text-sm font-medium transition-all ${
                          isActive
                            ? 'border-[#047857] bg-[#047857] text-white dark:border-[#34D399] dark:bg-[#34D399]'
                            : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-navy-900 text-slate-700 dark:text-slate-200 hover:border-[#047857] hover:text-[#047857] dark:hover:border-[#34D399]'
                        }`}
                      >
                        {v.image_url && (
                          <OptimizedImage src={v.image_url} alt={v.label} width={20} height={20} sizes="20px" className="w-5 h-5 rounded object-cover -ml-1" />
                        )}
                        {isActive && <Check className="w-3.5 h-3.5" />}
                        <span>{v.label}</span>
                        {adj && (
                          <span
                            aria-hidden={priceBlurred || undefined}
                            className={`text-xs font-bold ${priceBlurred ? 'select-none blur-[4px]' : ''} ${isActive ? 'text-white/85' : Number(v.price_adjustment) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}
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
      )}
    </div>
  );
}
