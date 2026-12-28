'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { Product } from '@/lib/types';
import { useProductVariant } from './ProductVariantContext';
import OptimizedImage from '@/components/OptimizedImage';

interface Props {
  product: Product;
  allImages?: Array<{ image_url: string; alt_text?: string; is_primary: boolean }>;
  // Images attached to product options (e.g. a color variation photo). They
  // are added to the gallery alongside the product's own photos.
  optionImages?: string[];
  // Admin-customizable ad banner under the gallery (Admin → Site
  // Settings → Product Page Ad). Null/empty image = nothing shown.
  ads?: Array<{ imageUrl: string; linkUrl?: string; alt?: string }>;
}

// Left column of the product page: the photo gallery — thumbnails in a
// vertical column on the left of the main photo, and the admin ad banner
// underneath where the thumbnails used to be.
// The buy/action buttons live in ProductActionButtons (right column).
// Selecting an option with its own image shows that image as the main
// photo; clicking any thumbnail shows that photo instead.
export default function ProductDetailActions({ product, allImages = [], optionImages = [], ads = [] }: Props) {
  const variant = useProductVariant();
  // '' means "no thumbnail clicked" — fall back to the option photo / primary
  const [selectedImage, setSelectedImage] = useState<string>('');
  const [isZoomed, setIsZoomed] = useState(false);
  const [adIndex,setAdIndex]=useState(0); const [adPaused,setAdPaused]=useState(false);
  useEffect(()=>{ if(ads.length<2||adPaused) return; const t=setInterval(()=>setAdIndex(i=>(i+1)%ads.length),5000); return ()=>clearInterval(t); },[ads.length,adPaused]);
  const ad=ads[Math.min(adIndex,Math.max(ads.length-1,0))];

  const productImages = allImages.length > 0 ? allImages : (
    product.primary_image ? [{ image_url: product.primary_image, is_primary: true }] : []
  );
  const seen = new Set(productImages.map((img) => img.image_url));
  const extraOptionImages = optionImages.filter((url) => url && !seen.has(url));
  const images = [
    ...productImages,
    ...extraOptionImages.map((url) => ({ image_url: url, alt_text: 'Option photo', is_primary: false })),
  ];

  // When the customer picks an option, its photo takes over the main view
  useEffect(() => {
    setSelectedImage('');
  }, [variant?.activeImage]);

  const displayImage = selectedImage || variant?.activeImage || images[0]?.image_url || '';

  // Lightbox navigation cycles the gallery photos. The displayed photo may
  // be a variant image outside the list (index -1) — arrows then start
  // from the first/last gallery photo.
  const zoomIndex = images.findIndex((img) => img.image_url === displayImage);
  const stepZoom = useCallback((dir: 1 | -1) => {
    if (images.length < 2) return;
    const next = zoomIndex === -1
      ? (dir === 1 ? 0 : images.length - 1)
      : (zoomIndex + dir + images.length) % images.length;
    setSelectedImage(images[next].image_url);
  }, [images, zoomIndex]);

  // While the lightbox is open: lock body scroll, Esc closes, arrows move.
  useEffect(() => {
    if (!isZoomed) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsZoomed(false);
      else if (e.key === 'ArrowRight') stepZoom(1);
      else if (e.key === 'ArrowLeft') stepZoom(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isZoomed, stepZoom]);

  const adImage = ad?.imageUrl?.trim() ? (
    <OptimizedImage
      src={ad.imageUrl}
      alt={ad.alt || 'Advertisement'}
      width={1200}
      height={200}
      sizes="(max-width: 1024px) 92vw, 560px"
      className="h-full w-full object-cover"
    />
  ) : null;

  return (
    <div className="flex flex-col gap-3 lg:gap-2.5 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2">
      <div className="flex gap-2.5 lg:gap-3 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2">
        {/* ── Thumbnails: vertical column on the left of the main photo ── */}
        {images.length > 1 && (
          <div
            aria-label="Product photos"
            className="flex w-14 shrink-0 flex-col gap-2 overflow-y-auto pr-0.5 sm:w-16 lg:w-[68px] [@media(min-width:1024px)_and_(max-height:920px)]:w-14 max-h-[calc(100vw-7rem)] sm:max-h-[520px] lg:max-h-[380px] xl:max-h-[400px] 2xl:max-h-[420px] [@media(min-width:1024px)_and_(max-height:920px)]:max-h-[320px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {images.map((img, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Photo ${i + 1}`}
                aria-pressed={displayImage === img.image_url}
                onClick={() => setSelectedImage(img.image_url)}
                className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 bg-white transition-all dark:bg-slate-900 sm:h-16 sm:w-16 lg:h-[68px] lg:w-[68px] [@media(min-width:1024px)_and_(max-height:920px)]:h-14 [@media(min-width:1024px)_and_(max-height:920px)]:w-14 ${
                  displayImage === img.image_url
                    ? 'border-[#047857] dark:border-[#34D399]'
                    : 'border-slate-200 hover:border-slate-400 dark:border-slate-700'
                }`}
              >
                <OptimizedImage
                  src={img.image_url}
                  alt={img.alt_text || product.name}
                  width={72}
                  height={72}
                  sizes="72px"
                  className="h-full w-full object-contain p-1"
                />
              </button>
            ))}
          </div>
        )}

        {/* ── Main Photo ── */}
        <div
          className="relative min-w-0 flex-1 aspect-square lg:aspect-auto lg:h-[380px] xl:h-[400px] 2xl:h-[420px] [@media(min-width:1024px)_and_(max-height:920px)]:h-[320px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden cursor-zoom-in group"
          onClick={() => setIsZoomed(true)}
        >
          <OptimizedImage
            src={displayImage || '/logo-icon.png'}
            alt={product.name}
            width={800}
            height={800}
            sizes="(max-width: 1024px) 75vw, (max-width: 1536px) 460px, 500px"
            priority
            className="w-4/5 h-4/5 lg:w-[92%] lg:h-[92%] object-contain"
          />
          <button
            type="button"
            aria-label="Zoom photo"
            className="absolute bottom-3 right-3 w-8 h-8 rounded-lg bg-white/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white"
            onClick={(e) => { e.stopPropagation(); setIsZoomed(true); }}
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* ── Ad banner where the thumbnails used to be. Empty = nothing. ── */}
      {adImage && (
        <div className="relative" onMouseEnter={()=>setAdPaused(true)} onMouseLeave={()=>setAdPaused(false)} onFocus={()=>setAdPaused(true)} onBlur={()=>setAdPaused(false)}>
        {ad?.linkUrl?.trim() ? (
          <a
            href={ad.linkUrl}
            {...(/^https?:\/\//i.test(ad.linkUrl) ? { target: '_blank', rel: 'noopener noreferrer sponsored' } : {})}
            aria-label={ad.alt || 'Advertisement'}
            className="block aspect-[5/1] w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 sm:aspect-[6/1]"
          >
            {adImage}
          </a>
        ) : (
          <div className="aspect-[5/1] w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 sm:aspect-[6/1]">
            {adImage}
          </div>
        )}
        {ads.length>1 && <div className="absolute bottom-1.5 left-1/2 flex -translate-x-1/2 gap-1">{ads.map((_,i)=><button key={i} type="button" aria-label={`Ad ${i+1}`} onClick={()=>setAdIndex(i)} className={`h-1.5 rounded-full ${i===adIndex?'w-4 bg-white':'w-1.5 bg-white/60'}`} />)}</div>}
        </div>
      )}

      {/* Zoom Lightbox — portalled to <body>: rendered inline it sits
          inside the sticky gallery / overflow-clip product panel, whose
          stacking context traps its z-index below the sticky header
          (z-50), the flip countdown and the WhatsApp button. At body
          level z-[9999] covers the whole viewport, header included. */}
      {isZoomed && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${product.name} photo`}
          className="fixed inset-0 z-[9999] bg-black/85 flex items-center justify-center p-4 sm:p-8 cursor-zoom-out"
          onClick={() => setIsZoomed(false)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={displayImage || ''}
            alt={product.name}
            className="h-auto w-auto max-h-[92vh] max-w-[92vw] object-contain bg-white rounded-xl p-4 shadow-2xl cursor-default"
            decoding="async"
            onClick={(e) => e.stopPropagation()}
          />

          <button
            type="button"
            aria-label="Close"
            onClick={() => setIsZoomed(false)}
            className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70"
          >
            <X className="h-6 w-6" />
          </button>

          {images.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous photo"
                onClick={(e) => { e.stopPropagation(); stepZoom(-1); }}
                className="absolute left-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 sm:left-5"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
              <button
                type="button"
                aria-label="Next photo"
                onClick={(e) => { e.stopPropagation(); stepZoom(1); }}
                className="absolute right-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 sm:right-5"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
              {zoomIndex !== -1 && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-md bg-black/50 px-2.5 py-1 text-xs font-semibold text-white">
                  {zoomIndex + 1} / {images.length}
                </div>
              )}
            </>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
