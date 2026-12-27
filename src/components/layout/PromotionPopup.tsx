'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import OptimizedImage from '@/components/OptimizedImage';
import { X } from 'lucide-react';
import { useFeatures } from '@/components/FeatureProvider';

interface PromotionPopupProps {
  bannerId?: number;
  imageUrl?: string;
  href?: string;
  alt?: string;
}

export default function PromotionPopup({ bannerId, imageUrl, href = '#', alt = 'Promotional offer' }: PromotionPopupProps) {
  const features = useFeatures();
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!features.popup || !imageUrl || !bannerId || sessionStorage.getItem(`corenix-promotion-dismissed-${bannerId}`) === 'true') return;

    setIsOpen(true);
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = '';
    };
  }, [imageUrl]);

  const closePopup = () => {
    if (bannerId) {
      sessionStorage.setItem(`corenix-promotion-dismissed-${bannerId}`, 'true');
    }
    setIsOpen(false);
    document.body.style.overflow = '';
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePopup();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  if (!features.popup || !isOpen || !imageUrl) return null;

  const image = (
    // No priority: the popup mounts after the hero, and a preload here would
    // compete with the hero LCP image. Eager is enough once it is open.
    // fill + object-cover: the image covers the whole modal edge to edge.
    // object-contain letterboxed it inside the white box, which showed as
    // white bars on the sides whenever the image ratio was not the box ratio.
    <OptimizedImage
      src={imageUrl}
      alt={alt}
      fill
      loading="eager"
      sizes="(max-width: 896px) calc(100vw - 2rem), 896px"
      className="object-cover object-center"
    />
  );

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Special promotion"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closePopup();
      }}
    >
      {/* Fixed 16:9 modal, width also capped by viewport height so the
          whole popup always fits on screen. No white box behind the image:
          the dark background only shows while the image is loading. */}
      <div className="relative aspect-video w-[min(94vw,56rem,calc(82vh*16/9))] animate-fadeIn overflow-hidden rounded-lg bg-slate-950 shadow-2xl">
        {href && href !== '#' ? (
          <Link href={href} onClick={closePopup} className="absolute inset-0 block">
            {image}
          </Link>
        ) : (
          <div className="absolute inset-0">{image}</div>
        )}

        <button
          type="button"
          onClick={closePopup}
          className="absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-lg bg-slate-800/90 text-white shadow-lg transition-colors hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          aria-label="Close promotion"
        >
          <X className="h-6 w-6" />
        </button>
      </div>
    </div>
  );
}
