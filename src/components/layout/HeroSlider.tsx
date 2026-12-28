'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import OptimizedImage from '@/components/OptimizedImage';

export interface Banner {
  id: number;
  title: string;
  subtitle?: string;
  description?: string;
  image_url: string;
  // Only collage cards link out; hero slides render no link wrapper.
  // The home page passes just the fields each area renders, so the
  // rest of the banners row never enters the client payload.
  link_url?: string | null;
  cta2_text?: string;
  cta2_link?: string;
  badge_text?: string;
}

interface HeroSliderProps {
  initialBanners?: Banner[];
  initialCollageBanners?: Banner[];
}

export default function HeroSlider({
  initialBanners = [],
  initialCollageBanners = [],
}: HeroSliderProps) {
  // DB banners only: no hard-coded fallback slides. Empty = render nothing
  // for that area (the fetch below may still fill it client-side).
  const [banners, setBanners] = useState<Banner[]>(
    initialBanners.filter((b) => b.image_url)
  );
  const [collageBanners, setCollageBanners] = useState<Banner[]>(
    initialCollageBanners.filter((b) => b.image_url)
  );
  const [current, setCurrent] = useState(0);
  // Which slide's successor may mount. The successor sits in-viewport
  // (opacity 0), so loading="lazy" does not defer it: mounting it at
  // first paint makes slide 2 compete with the LCP slide for bandwidth.
  // Warm it 1s into the 3s slide window instead — still ready well
  // before rotation, after the LCP image has had the pipe to itself.
  const [warmNextFor, setWarmNextFor] = useState<number | null>(null);
  useEffect(() => {
    if (banners.length <= 1) return;
    const timer = setTimeout(() => setWarmNextFor(current), 1000);
    return () => clearTimeout(timer);
  }, [current, banners.length]);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const progressRef = useRef<NodeJS.Timeout | null>(null);
  const SLIDE_DURATION = 3000;

  // Auto-fetch if no initial banners provided
  useEffect(() => {
    if (initialBanners.length === 0) {
      fetch('/api/banners?position=hero')
        .then((r) => r.json())
        .then((d) => {
          if (d.success && Array.isArray(d.banners)) {
            setBanners(d.banners.filter((b: Banner) => b.image_url));
          }
        })
        .catch(() => {});
    }

    if (initialCollageBanners.length === 0) {
      fetch('/api/banners?position=hero_collage')
        .then((r) => r.json())
        .then((d) => {
          if (d.success && Array.isArray(d.banners)) {
            setCollageBanners(d.banners.filter((b: Banner) => b.image_url));
          }
        })
        .catch(() => {});
    }
  }, [initialBanners.length, initialCollageBanners.length]);

  const goTo = useCallback(
    (index: number) => {
      if (isTransitioning || banners.length <= 1) return;
      setIsTransitioning(true);
      setTimeout(() => {
        setCurrent(index);
        setIsTransitioning(false);
      }, 350);
    },
    [isTransitioning, banners.length]
  );

  const next = useCallback(() => {
    goTo((current + 1) % banners.length);
  }, [current, banners.length, goTo]);

  const prev = useCallback(() => {
    goTo((current - 1 + banners.length) % banners.length);
  }, [current, banners.length, goTo]);

  // Auto-advance timer
  useEffect(() => {
    if (banners.length <= 1 || isPaused) return;
    progressRef.current = setTimeout(next, SLIDE_DURATION);
    return () => {
      if (progressRef.current) clearTimeout(progressRef.current);
    };
  }, [current, isPaused, banners.length, next]);

  // Keyboard navigation
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'ArrowRight') next();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [next, prev]);

  // Touch/swipe support
  const handleTouchStart = (e: React.TouchEvent) => setTouchStart(e.touches[0].clientX);
  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStart === null) return;
    const delta = touchStart - e.changedTouches[0].clientX;
    if (Math.abs(delta) > 50) delta > 0 ? next() : prev();
    setTouchStart(null);
  };

  const banner = banners[current] || banners[0];
  const displayCollageBanners: Banner[] = collageBanners.slice(0, 2);
  const hasSlider = banners.length > 0 && Boolean(banner);
  const hasCollage = displayCollageBanners.length > 0;

  // No DB banners at all: clean empty, no placeholder imagery.
  if (!hasSlider && !hasCollage) return null;

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-4 sm:py-5">
      <div className={`grid w-full min-w-0 grid-cols-1 items-stretch gap-3.5 sm:gap-4 lg:h-[390px] xl:h-[450px] ${hasSlider && hasCollage ? 'lg:grid-cols-12' : 'lg:grid-cols-1'}`}>
        {/* ========================================================================= */}
        {/* LEFT HALF / AREA: INTERACTIVE SLIDER CAROUSEL                            */}
        {/* ========================================================================= */}
        {hasSlider && banner && (
        <div
          className={`relative flex min-w-0 min-h-0 w-full flex-col justify-between overflow-hidden rounded-lg border border-slate-200 bg-navy-950 aspect-[16/10] sm:aspect-[16/9] lg:aspect-auto lg:h-full dark:border-slate-800 ${hasCollage ? 'lg:col-span-7 xl:col-span-8' : ''}`}
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          aria-label="Hero banner carousel"
        >
          {/* Slides Images & Gradient Overlays */}
          {banners.map((b, i) => (
            <div
              key={b.id || i}
              className="absolute inset-0 transition-opacity duration-700 ease-in-out"
              style={{ opacity: i === current ? 1 : 0, zIndex: i === current ? 2 : 1 }}
              aria-hidden={i !== current}
            >
              {/* Only the current slide and (after a 1s warm-up delay)
                  its successor are mounted to avoid eager downloads. */}
              {(i === current ||
                (warmNextFor === current &&
                  i === (current + 1) % banners.length)) && (
                <div
                className="absolute inset-[-2px] overflow-hidden bg-navy-950"
                style={{
                  animation: i === current
                    ? `${i % 2 === 0 ? 'heroZoomIn' : 'heroZoomOut'} ${SLIDE_DURATION}ms ease-out both`
                    : 'none',
                  transformOrigin: 'center center',
                  willChange: i === current ? 'transform' : 'auto',
                  backfaceVisibility: 'hidden',
                  WebkitBackfaceVisibility: 'hidden',
                  contain: 'paint',
                }}
                >
                  {/* LCP: only slide 0 gets priority/preload; the rest lazy. */}
                  <OptimizedImage
                    src={b.image_url}
                    alt=""
                    fill
                    priority={i === 0}
                    sizes="(max-width: 1024px) calc(100vw - 2rem), (max-width: 1280px) 56vw, (max-width: 1440px) 64vw, 940px"
                    className="object-cover object-center"
                  />
                </div>
              )}
              {/* Ultra light subtle vignette only for soft text legibility, NO heavy black blur */}
              <div className="absolute inset-0 bg-gradient-to-r from-black/30 via-transparent to-transparent" />
            </div>
          ))}

          {/* Slide Content */}
          <div className="relative z-10 flex h-full flex-1 flex-col justify-between p-5 sm:p-10 md:p-12">
            {/* Top Slide Badge */}
            <div className="flex items-center">
              {banner.badge_text && (
                <div className="inline-flex max-w-full items-center truncate rounded-md border border-white/25 bg-black/60 px-3 py-1 text-xs font-bold text-white">
                  <span>{banner.badge_text}</span>
                </div>
              )}
            </div>

            {/* Middle Main Titles */}
            <div
              className="my-auto max-w-xl py-4 sm:py-6"
              style={{
                opacity: isTransitioning ? 0 : 1,
                transition: 'opacity 0.35s ease',
              }}
            >
              {/* Subtitle */}
              {banner.subtitle && (
                <div className="mb-2.5 truncate text-xs font-bold text-white/90 drop-shadow-md sm:text-sm">
                  {banner.subtitle}
                </div>
              )}

              {/* Title */}
              <h1 className="mb-2 text-xl font-black leading-[1.1] tracking-tight text-white drop-shadow-[0_2px_16px_rgba(0,0,0,0.8)] sm:mb-3 sm:text-3xl sm:leading-[1.15] md:text-4xl lg:text-5xl">
                {banner.title}
              </h1>

              {/* Description */}
              {banner.description && (
                <p className="hidden max-w-lg text-xs leading-relaxed text-slate-200 drop-shadow-md sm:line-clamp-3 sm:block sm:text-sm">
                  {banner.description}
                </p>
              )}

              {/* CTAs */}
              <div className="mt-4 flex flex-wrap items-center gap-2 sm:mt-6 sm:gap-3">
                {banner.cta2_text && banner.cta2_link && (
                  <Link
                    href={banner.cta2_link}
                    className="rounded-md border border-white/40 bg-black/40 px-3 py-2.5 text-xs font-bold text-white transition-colors hover:bg-black/60 sm:px-5 sm:py-3 sm:text-sm"
                  >
                    <span>{banner.cta2_text}</span>
                  </Link>
                )}
              </div>
            </div>

            {/* Bottom Progress Bar & Slide Dots */}
            {banners.length > 1 && (
              <div className="flex items-center gap-2 pt-2">
                {banners.map((_, i) => (
                  <button
                    key={i}
                    onClick={() => goTo(i)}
                    className="relative h-1 cursor-pointer overflow-hidden rounded transition-all duration-300 focus:outline-none"
                    style={{
                      width: i === current ? '36px' : '14px',
                      backgroundColor: i === current ? '#ffffff' : 'rgba(255,255,255,0.35)',
                    }}
                    aria-label={`Go to slide ${i + 1}`}
                  >
                    {i === current && !isPaused && (
                      <span
                        className="absolute inset-y-0 left-0 bg-white/70 rounded"
                        style={{
                          animation: `slideProgress ${SLIDE_DURATION}ms linear forwards`,
                          width: '100%',
                        }}
                      />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

        </div>
        )}

        {/* ========================================================================= */}
        {/* RIGHT HALF / AREA: 2 COLLAGE PROMOTIONAL PICTURES (LINK ONLY, NO BLUR)   */}
        {/* ========================================================================= */}
        {hasCollage && (
        <div className={`grid min-w-0 min-h-0 w-full grid-cols-2 gap-2.5 sm:gap-4 lg:h-full ${hasSlider ? 'lg:col-span-5 xl:col-span-4 lg:flex lg:flex-col' : ''}`}>
          {displayCollageBanners.map((promo, idx) => {
            const cardClassName =
              'group relative block w-full min-w-0 max-w-full aspect-[4/3] sm:aspect-[16/9] lg:aspect-auto min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-200 bg-navy-950 transition-colors hover:border-brand-400 dark:border-slate-800 dark:hover:border-brand-500/60';
            const image = (
              <OptimizedImage
                src={promo.image_url}
                alt={promo.title || 'Promotion'}
                fill
                sizes="(max-width: 1024px) calc(50vw - 1.5rem), (max-width: 1280px) 40vw, (max-width: 1440px) 32vw, 460px"
                className="object-cover object-center"
              />
            );
            // No link in the DB = plain image, no invented destination.
            return promo.link_url ? (
              <Link key={promo.id || idx} href={promo.link_url} className={cardClassName}>
                {image}
              </Link>
            ) : (
              <div key={promo.id || idx} className={cardClassName}>
                {image}
              </div>
            );
          })}
        </div>
        )}
      </div>

      {/* Progress Animation Style */}
      <style jsx>{`
        @keyframes slideProgress {
          from {
            transform: scaleX(0);
            transform-origin: left;
          }
          to {
            transform: scaleX(1);
            transform-origin: left;
          }
        }

        @keyframes heroZoomIn {
          from {
            transform: translate3d(0, 0, 0) scale(1);
          }
          to {
            transform: translate3d(0, 0, 0) scale(1.04);
          }
        }

        @keyframes heroZoomOut {
          from {
            transform: translate3d(0, 0, 0) scale(1.04);
          }
          to {
            transform: translate3d(0, 0, 0) scale(1);
          }
        }
      `}</style>
    </div>
  );
}
