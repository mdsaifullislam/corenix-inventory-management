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
}

// Left column of the product page: the photo gallery — main photo on top,
// all photos (product photos + option photos) as thumbnails underneath.
// The buy/action buttons live in ProductActionButtons (right column).
// Selecting an option with its own image shows that image as the main
// photo; clicking any thumbnail shows that photo instead.
export default function ProductDetailActions({ product, allImages = [], optionImages = [] }: Props) {
  const variant = useProductVariant();
  // '' means "no thumbnail clicked" — fall back to the option photo / primary
  const [selectedImage, setSelectedImage] = useState<string>('');
  const [isZoomed, setIsZoomed] = useState(false);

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

  return (
    <div className="flex flex-col gap-3 lg:gap-2.5 [@media(min-width:1024px)_and_(max-height:920px)]:gap-2">
      {/* ── Main Photo ── */}
      <div
        className="relative w-full aspect-square lg:aspect-auto lg:h-[420px] xl:h-[470px] 2xl:aspect-square 2xl:h-auto [@media(min-width:1024px)_and_(max-height:920px)]:aspect-auto [@media(min-width:1024px)_and_(max-height:920px)]:h-[350px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center overflow-hidden cursor-zoom-in group"
        onClick={() => setIsZoomed(true)}
      >
        {/* Earn Points ribbon */}
        <div className="absolute -left-8 top-6 w-32 flex items-center justify-center z-10 pointer-events-none" style={{ transform: 'rotate(-45deg)' }}>
          <div className="bg-[#B8400A] text-white font-bold text-[9px] tracking-wider uppercase py-1 px-6 shadow-md whitespace-nowrap">
            EARN 200 POINTS
          </div>
        </div>

        <OptimizedImage
          src={displayImage || 'https://images.unsplash.com/photo-1587202372775-e229f172b9d7?auto=format&fit=crop&w=800&q=80'}
          alt={product.name}
          width={800}
          height={800}
          sizes="(max-width: 1024px) 80vw, (max-width: 1536px) 500px, 560px"
          priority
          className="w-4/5 h-4/5 lg:w-[88%] lg:h-[88%] object-contain group-hover:scale-105 transition-transform duration-300"
        />

        {/* Zoom button */}
        <button
          type="button"
          className="absolute bottom-3 right-3 w-8 h-8 rounded-lg bg-white/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-white shadow-sm"
          onClick={(e) => { e.stopPropagation(); setIsZoomed(true); }}
        >
          <Maximize2 className="w-4 h-4" />
        </button>
      </div>

      {/* ── Thumbnails under the main photo (product photos + option photos) ── */}
      {images.length > 1 && (
        <div className="flex gap-2 [@media(min-width:1024px)_and_(max-height:920px)]:gap-1.5 flex-wrap">
          {images.map((img, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setSelectedImage(img.image_url)}
              className={`w-[72px] h-[72px] lg:w-16 lg:h-16 xl:w-[68px] xl:h-[68px] [@media(min-width:1024px)_and_(max-height:920px)]:w-12 [@media(min-width:1024px)_and_(max-height:920px)]:h-12 rounded-lg border-2 overflow-hidden bg-white dark:bg-slate-900 flex items-center justify-center transition-all ${
                displayImage === img.image_url
                  ? 'border-[#2340D0] dark:border-[#4F6BEA]'
                  : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
              }`}
            >
              <OptimizedImage
                src={img.image_url}
                alt={img.alt_text || product.name}
                width={72}
                height={72}
                sizes="72px"
                className="w-full h-full object-contain p-1"
              />
            </button>
          ))}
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
            className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/25"
          >
            <X className="h-6 w-6" />
          </button>

          {images.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous photo"
                onClick={(e) => { e.stopPropagation(); stepZoom(-1); }}
                className="absolute left-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/25 sm:left-5"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
              <button
                type="button"
                aria-label="Next photo"
                onClick={(e) => { e.stopPropagation(); stepZoom(1); }}
                className="absolute right-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white backdrop-blur transition-colors hover:bg-white/25 sm:right-5"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
              {zoomIndex !== -1 && (
                <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white backdrop-blur">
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
