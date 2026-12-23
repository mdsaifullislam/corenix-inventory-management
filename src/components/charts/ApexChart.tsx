'use client';

/**
 * Theme-aware ApexCharts wrapper for the admin shell.
 *
 * - react-apexcharts is loaded via next/dynamic (ssr: false) behind a
 *   fixed-height skeleton, so there is no layout shift while it loads.
 *   The ~1 MB ApexCharts chunk is only fetched once the chart nears the
 *   viewport (IntersectionObserver, 300px margin), so below-fold charts
 *   cost nothing on initial dashboard load.
 * - Colours come from the `--pa-*` CSS variables (see chart-theme.ts) and
 *   are re-read whenever the admin skin / resolved scheme changes.
 * - Width tracks the container via ResizeObserver.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { ApexOptions } from 'apexcharts';
import { useAdminTheme } from '@/lib/theme-store';
import {
  FALLBACK_PALETTE,
  buildBaseOptions,
  mergeChartOptions,
  readChartPalette,
  type ChartPalette,
  type ChartType,
} from './chart-theme';

const ReactApexChart = dynamic(() => import('react-apexcharts'), {
  ssr: false,
  loading: () => (
    <div
      aria-hidden="true"
      className="h-full w-full animate-pulse"
      style={{
        background: 'var(--pa-surface-2)',
        borderRadius: 'var(--pa-radius-control)',
      }}
    />
  ),
});

export interface ApexChartProps {
  type: ChartType;
  series: ApexOptions['series'];
  options?: ApexOptions;
  height?: number | string;
  width?: number | string;
  /** Accessible description; also used as the export file name. */
  ariaLabel?: string;
  className?: string;
}

export default function ApexChart({
  type,
  series,
  options,
  height = 320,
  width,
  ariaLabel,
  className,
}: ApexChartProps) {
  const skin = useAdminTheme((s) => s.skin);
  const resolvedScheme = useAdminTheme((s) => s.resolvedScheme);
  const [palette, setPalette] = useState<ChartPalette>(FALLBACK_PALETTE);
  const containerRef = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number | undefined>(undefined);
  // Defer the heavy ApexCharts chunk until the chart is near the viewport.
  const [nearViewport, setNearViewport] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: '300px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Re-read CSS variables after the theme store has applied the new data
  // attributes to <html> (double rAF lets the browser apply the new vars).
  useEffect(() => {
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setPalette(readChartPalette()));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [skin, resolvedScheme]);

  // Responsive width from the container.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const observer = new ResizeObserver((entries) => {
      const w = Math.floor(entries[0]?.contentRect.width ?? 0);
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setMeasuredWidth((prev) => (prev === w ? prev : w));
      });
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  const merged = useMemo(() => {
    const base = buildBaseOptions(type, palette, resolvedScheme, {
      sparkline: Boolean(options?.chart?.sparkline?.enabled),
      exportName: ariaLabel
        ? ariaLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
        : undefined,
    });
    return mergeChartOptions(base, options);
  }, [type, palette, resolvedScheme, options, ariaLabel]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={ariaLabel ?? `${type} chart`}
      className={className}
      style={{ height, width: width ?? '100%', minWidth: 0 }}
    >
      {nearViewport ? (
        <ReactApexChart
          type={type}
          series={series}
          options={merged}
          height={height}
          width={width ?? measuredWidth ?? '100%'}
        />
      ) : (
        <div
          aria-hidden="true"
          className="h-full w-full animate-pulse"
          style={{
            background: 'var(--pa-surface-2)',
            borderRadius: 'var(--pa-radius-control)',
          }}
        />
      )}
    </div>
  );
}
