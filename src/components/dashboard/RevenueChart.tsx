'use client';

/**
 * Revenue trend chart with 7D / 30D / 90D / 12M range switching.
 *
 * SAMPLE time series: the server page passes only aggregate totals, no
 * daily history. The curve is generated deterministically (seeded PRNG,
 * no Math.random at render) and scaled so each range sums to a plausible
 * share of the REAL total revenue; when branch sales exist, the total is
 * split across locations by their REAL share of branch sales. Replace
 * `buildSampleSeries` with real daily aggregates when available.
 */

import React, { useMemo, useState } from 'react';
import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import type { BranchBreakdownRow } from './types';
import { CHART_COLORS, formatBDT, formatBDTCompact, toNumber } from './format';

type RangeKey = '7D' | '30D' | '90D' | '12M';

const RANGES: Record<
  RangeKey,
  { points: number; shareOfTotal: number; seed: number; unit: string }
> = {
  '7D': { points: 7, shareOfTotal: 0.06, seed: 7001, unit: 'day' },
  '30D': { points: 30, shareOfTotal: 0.22, seed: 30011, unit: 'day' },
  '90D': { points: 13, shareOfTotal: 0.55, seed: 90013, unit: 'week' },
  '12M': { points: 12, shareOfTotal: 1, seed: 120017, unit: 'month' },
};

const RANGE_KEYS = Object.keys(RANGES) as RangeKey[];

/** mulberry32 — tiny deterministic PRNG so SSR and client agree. */
function seededRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** SAMPLE curve: gentle upward trend + weekly seasonality + seeded noise. */
function buildSampleCurve(points: number, targetSum: number, seed: number): number[] {
  const rand = seededRandom(seed);
  const weights = Array.from({ length: points }, (_, i) => {
    const trend = 0.72 + (0.55 * i) / Math.max(points - 1, 1);
    const seasonal = 1 + 0.18 * Math.sin((i / 7) * Math.PI * 2);
    const noise = 0.82 + rand() * 0.36;
    return trend * seasonal * noise;
  });
  const weightSum = weights.reduce((s, w) => s + w, 0) || 1;
  return weights.map((w) => Math.round((w / weightSum) * targetSum));
}

function buildCategories(range: RangeKey, points: number): string[] {
  const now = new Date();
  const fmtDay = (d: Date) =>
    d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  if (range === '12M') {
    return Array.from({ length: points }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (points - 1 - i), 1);
      return d.toLocaleDateString('en-GB', { month: 'short' });
    });
  }
  if (range === '90D') {
    return Array.from({ length: points }, (_, i) => {
      const d = new Date(now);
      d.setDate(d.getDate() - (points - 1 - i) * 7);
      return fmtDay(d);
    });
  }
  return Array.from({ length: points }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - (points - 1 - i));
    return range === '7D'
      ? d.toLocaleDateString('en-GB', { weekday: 'short' })
      : fmtDay(d);
  });
}

export default function RevenueChart({
  branchBreakdown,
  totalRevenue,
}: {
  branchBreakdown: BranchBreakdownRow[];
  totalRevenue: number;
}) {
  const [range, setRange] = useState<RangeKey>('30D');

  const { series, categories, rangeTotal, peak, average } = useMemo(() => {
    const cfg = RANGES[range];
    // Scale around the real total; fall back to a round sample base at zero.
    const base = totalRevenue > 0 ? totalRevenue : 1_000_000;
    const targetSum = base * cfg.shareOfTotal;
    const curve = buildSampleCurve(cfg.points, targetSum, cfg.seed);

    // Split by REAL branch share when branch sales exist (top 4 locations).
    const branches = [...branchBreakdown]
      .map((b) => ({ name: b.name, sales: toNumber(b.total_sales) }))
      .filter((b) => b.sales > 0)
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 4);
    const branchTotal = branches.reduce((s, b) => s + b.sales, 0);

    const chartSeries =
      branches.length > 1 && branchTotal > 0
        ? branches.map((b) => ({
            name: b.name,
            data: curve.map((v) => Math.round(v * (b.sales / branchTotal))),
          }))
        : [{ name: 'Revenue', data: curve }];

    return {
      series: chartSeries,
      categories: buildCategories(range, cfg.points),
      rangeTotal: curve.reduce((s, v) => s + v, 0),
      peak: Math.max(...curve),
      average: Math.round(targetSum / cfg.points),
    };
  }, [range, branchBreakdown, totalRevenue]);

  return (
    <ChartCard
      title="How is revenue trending?"
      subtitle="Sample curve only — daily sales history is not wired up yet. Scaled to the real total below."
      className="h-full"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span
            className="paces-tabular text-xl font-bold"
            style={{ color: 'var(--pa-text)' }}
          >
            {formatBDT(rangeTotal)}
          </span>
          <span
            className="rounded border px-2 py-0.5 text-[11px] font-semibold"
            style={{
              borderColor: 'var(--pa-warning)',
              color: 'var(--pa-warning)',
            }}
            title="Daily history is not wired up yet — the curve is sample data scaled to real totals"
          >
            Sample — not real daily sales
          </span>
        </div>

        <div
          className="flex items-center gap-0.5 p-0.5"
          role="group"
          aria-label="Revenue range"
          style={{
            background: 'var(--pa-surface-2)',
            border: '1px solid var(--pa-border)',
            borderRadius: 'var(--pa-radius-control)',
          }}
        >
          {RANGE_KEYS.map((key) => {
            const active = key === range;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                aria-pressed={active}
                className="paces-focus px-2.5 py-1 text-xs font-semibold transition-colors"
                style={{
                  borderRadius: 'calc(var(--pa-radius-control) - 2px)',
                  background: active ? 'var(--pa-primary)' : 'transparent',
                  color: active ? 'var(--pa-on-primary)' : 'var(--pa-text-2)',
                }}
              >
                {key}
              </button>
            );
          })}
        </div>
      </div>

      <ApexChart
        ariaLabel="Revenue trend (sample data)"
        type="area"
        height={300}
        series={series}
        options={{
          chart: {
            toolbar: { show: false },
            zoom: { enabled: false },
            stacked: series.length > 1,
          },
          colors: [...CHART_COLORS],
          dataLabels: { enabled: false },
          stroke: { curve: 'smooth', width: 2 },
          fill: { type: 'solid', opacity: 0.12 },
          legend: {
            show: series.length > 1,
            position: 'top',
            horizontalAlign: 'right',
            fontSize: '12px',
          },
          xaxis: {
            categories,
            tickAmount: range === '30D' ? 9 : undefined,
            axisBorder: { show: false },
            axisTicks: { show: false },
            labels: { style: { fontSize: '11px' } },
          },
          yaxis: {
            labels: {
              style: { fontSize: '11px' },
              formatter: (val: number) => formatBDTCompact(val),
            },
          },
          grid: { strokeDashArray: 4 },
          tooltip: {
            shared: true,
            y: { formatter: (val: number) => formatBDT(val) },
          },
        }}
      />

      <div
        className="mt-1 flex flex-wrap gap-x-6 gap-y-1 border-t pt-3 text-xs"
        style={{ borderColor: 'var(--pa-border)', color: 'var(--pa-text-muted)' }}
      >
        <span>
          Sample peak / {RANGES[range].unit}:{' '}
          <strong className="paces-tabular" style={{ color: 'var(--pa-text)' }}>
            {formatBDT(peak)}
          </strong>
        </span>
        <span>
          Sample average / {RANGES[range].unit}:{' '}
          <strong className="paces-tabular" style={{ color: 'var(--pa-text)' }}>
            {formatBDT(average)}
          </strong>
        </span>
        <span>
          All-time revenue:{' '}
          <strong className="paces-tabular" style={{ color: 'var(--pa-text)' }}>
            {formatBDT(totalRevenue)}
          </strong>
        </span>
      </div>
    </ChartCard>
  );
}
