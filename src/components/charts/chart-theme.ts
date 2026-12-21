/**
 * ApexCharts theme bridge for the Paces-style admin shell.
 *
 * Reads the `--pa-*` CSS variables (src/styles/themes/tokens.css, scoped to
 * `.paces-admin`) at runtime and turns them into a base ApexOptions object,
 * so charts recolor instantly when the admin skin / colour scheme changes.
 * Caller options are deep-merged over the base (plain objects merge, arrays
 * and functions replace).
 */

import type { ApexOptions } from 'apexcharts';

export type ChartType =
  | 'line'
  | 'area'
  | 'bar'
  | 'pie'
  | 'donut'
  | 'radialBar'
  | 'scatter'
  | 'bubble'
  | 'heatmap'
  | 'candlestick'
  | 'boxPlot'
  | 'radar'
  | 'polarArea'
  | 'rangeBar'
  | 'rangeArea'
  | 'treemap';

export interface ChartPalette {
  primary: string;
  primary300: string;
  primary400: string;
  primary500: string;
  primary700: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  grid: string;
  label: string;
  text: string;
  surface: string;
  border: string;
  /** Series colour order used by every chart. */
  series: string[];
}

/** Matches tokens.css light defaults; used before mount / if vars missing. */
export const FALLBACK_PALETTE: ChartPalette = {
  primary: '#4f46e5',
  primary300: '#a5b4fc',
  primary400: '#818cf8',
  primary500: '#6366f1',
  primary700: '#4338ca',
  success: '#16a34a',
  warning: '#d97706',
  danger: '#dc2626',
  info: '#0284c7',
  grid: '#e6eaf2',
  label: '#94a3b8',
  text: '#1e293b',
  surface: '#ffffff',
  border: '#e6eaf2',
  series: ['#4f46e5', '#0284c7', '#16a34a', '#d97706', '#dc2626', '#818cf8', '#a5b4fc'],
};

/** Read the live `--pa-*` variables from the admin shell element. */
export function readChartPalette(): ChartPalette {
  if (typeof document === 'undefined') return FALLBACK_PALETTE;
  const el = document.querySelector('.paces-admin') ?? document.documentElement;
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => {
    const value = cs.getPropertyValue(name).trim();
    return value || fallback;
  };
  const f = FALLBACK_PALETTE;
  const primary = v('--pa-primary', f.primary);
  const primary300 = v('--pa-primary-300', f.primary300);
  const primary400 = v('--pa-primary-400', f.primary400);
  const primary500 = v('--pa-primary-500', f.primary500);
  const primary700 = v('--pa-primary-700', f.primary700);
  const success = v('--pa-success', f.success);
  const warning = v('--pa-warning', f.warning);
  const danger = v('--pa-danger', f.danger);
  const info = v('--pa-info', f.info);
  return {
    primary,
    primary300,
    primary400,
    primary500,
    primary700,
    success,
    warning,
    danger,
    info,
    grid: v('--pa-chart-grid', f.grid),
    label: v('--pa-chart-label', f.label),
    text: v('--pa-text', f.text),
    surface: v('--pa-surface', f.surface),
    border: v('--pa-border', f.border),
    series: [primary, info, success, warning, danger, primary400, primary300],
  };
}

const NO_TOOLBAR_TYPES: ChartType[] = ['pie', 'donut', 'radialBar', 'polarArea'];

/**
 * Base options shared by every admin chart. `exportName` becomes the
 * downloaded file name for the toolbar PNG/SVG/CSV export.
 */
export function buildBaseOptions(
  type: ChartType,
  palette: ChartPalette,
  resolvedScheme: 'light' | 'dark',
  opts: { sparkline?: boolean; exportName?: string } = {}
): ApexOptions {
  const sparkline = opts.sparkline ?? false;
  const showToolbar = !sparkline && !NO_TOOLBAR_TYPES.includes(type);
  const filename = opts.exportName ?? 'chart';
  const isAreaLike = type === 'area' || type === 'rangeArea';

  return {
    chart: {
      type,
      fontFamily: 'inherit',
      foreColor: palette.label,
      background: 'transparent',
      toolbar: {
        show: showToolbar,
        tools: {
          download: true,
          selection: false,
          zoom: false,
          zoomin: false,
          zoomout: false,
          pan: false,
          reset: false,
        },
        export: {
          csv: { filename },
          svg: { filename },
          png: { filename },
        },
      },
      zoom: { enabled: false },
      animations: { enabled: true, speed: 450 },
      ...(sparkline ? { sparkline: { enabled: true } } : {}),
    },
    colors: palette.series,
    dataLabels: { enabled: false },
    stroke: {
      width: type === 'bar' ? 0 : 2,
      curve: type === 'line' || isAreaLike ? 'smooth' : 'straight',
      lineCap: 'round',
    },
    fill: isAreaLike
      ? {
          type: 'gradient',
          gradient: {
            shadeIntensity: 1,
            opacityFrom: 0.45,
            opacityTo: 0.05,
            stops: [0, 100],
          },
        }
      : { opacity: 1 },
    grid: {
      borderColor: palette.grid,
      strokeDashArray: 4,
      xaxis: { lines: { show: false } },
      yaxis: { lines: { show: true } },
      padding: { top: 0, right: 12, bottom: 0, left: 8 },
    },
    xaxis: {
      axisBorder: { show: false },
      axisTicks: { show: false },
      labels: { style: { colors: palette.label, fontSize: '12px' } },
      tooltip: { enabled: false },
    },
    yaxis: {
      labels: { style: { colors: [palette.label], fontSize: '12px' } },
    },
    legend: {
      position: 'top',
      horizontalAlign: 'right',
      fontSize: '13px',
      labels: { colors: palette.text },
      markers: { size: 6, shape: 'circle', offsetX: -2 },
      itemMargin: { horizontal: 10, vertical: 4 },
    },
    tooltip: { theme: resolvedScheme },
    plotOptions: {
      bar: { borderRadius: 4, borderRadiusApplication: 'end', columnWidth: '55%' },
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Deep-merge caller options over base options. Plain objects merge
 * recursively; arrays, functions and primitives from the caller replace.
 */
export function mergeChartOptions(
  base: ApexOptions,
  override?: ApexOptions
): ApexOptions {
  if (!override) return base;
  const merge = (b: unknown, o: unknown): unknown => {
    if (o === undefined) return b;
    if (isPlainObject(b) && isPlainObject(o)) {
      const out: Record<string, unknown> = { ...b };
      for (const key of Object.keys(o)) {
        out[key] = key in b ? merge(b[key], o[key]) : o[key];
      }
      return out;
    }
    return o;
  };
  return merge(base, override) as ApexOptions;
}
