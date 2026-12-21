'use client';

/**
 * "Top locations by sales" list with progress bars.
 *
 * No per-product sales data is passed to the dashboard yet, so — rather
 * than inventing sample products — this ranks the REAL branchBreakdown
 * rows by total_sales (with real stock units alongside) and labels itself
 * honestly. Trending / hot-deal counts are real promo stats; the footer
 * links to the catalogue where those highlights are controlled.
 */

import React, { useMemo } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Building2, Flame, Star } from 'lucide-react';
import ChartCard from '@/components/charts/ChartCard';
import type { BranchBreakdownRow } from './types';
import { CHART_COLORS, formatBDT, formatCount, toNumber } from './format';

export default function TopProducts({
  trendingCount,
  hotDealsCount,
  branchBreakdown,
}: {
  trendingCount: number;
  hotDealsCount: number;
  branchBreakdown: BranchBreakdownRow[];
}) {
  const rows = useMemo(
    () =>
      [...branchBreakdown]
        .map((b) => ({
          name: b.name,
          code: b.code,
          type: b.type ?? null,
          sales: toNumber(b.total_sales),
          stock: toNumber(b.stock_units),
        }))
        .sort((a, b) => b.sales - a.sales || b.stock - a.stock),
    [branchBreakdown]
  );

  const totalSales = rows.reduce((s, r) => s + r.sales, 0);
  const maxSales = Math.max(...rows.map((r) => r.sales), 0);

  return (
    <ChartCard
      title="Top Locations by Sales"
      subtitle="Real branch sales volume and stock holding"
      className="h-full"
    >
      {rows.length === 0 ? (
        <div className="py-8 text-center">
          <Building2
            className="mx-auto h-8 w-8"
            style={{ color: 'var(--pa-text-muted)' }}
          />
          <p className="mt-2 text-sm font-medium" style={{ color: 'var(--pa-text)' }}>
            No locations yet
          </p>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--pa-text-muted)' }}>
            Branch performance will appear here once locations exist.
          </p>
        </div>
      ) : (
        <ul className="space-y-4">
          {rows.map((row, i) => {
            const barPct = maxSales > 0 ? (row.sales / maxSales) * 100 : 0;
            const sharePct = totalSales > 0 ? (row.sales / totalSales) * 100 : 0;
            const color = CHART_COLORS[i % CHART_COLORS.length];
            return (
              <li key={`${row.code}-${row.name}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    <span
                      className="block truncate text-[13px] font-semibold"
                      style={{ color: 'var(--pa-text)' }}
                      title={row.name}
                    >
                      {row.name}
                    </span>
                    <span
                      className="block text-[11px]"
                      style={{ color: 'var(--pa-text-muted)' }}
                    >
                      {row.code}
                      {row.type ? ` · ${row.type}` : ''} ·{' '}
                      <span className="paces-tabular">{formatCount(row.stock)}</span>{' '}
                      units in stock
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span
                      className="paces-tabular block text-[13px] font-bold"
                      style={{ color: 'var(--pa-text)' }}
                    >
                      {formatBDT(row.sales)}
                    </span>
                    <span
                      className="paces-tabular block text-[11px]"
                      style={{ color: 'var(--pa-text-muted)' }}
                    >
                      {sharePct.toFixed(1)}% of sales
                    </span>
                  </span>
                </div>
                <div
                  className="mt-1.5 h-1.5 overflow-hidden rounded-full"
                  style={{ background: 'var(--pa-surface-2)' }}
                  role="progressbar"
                  aria-valuenow={Math.round(barPct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${row.name} sales relative to top location`}
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-500"
                    style={{ width: `${barPct}%`, background: color }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div
        className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4"
        style={{ borderColor: 'var(--pa-border)' }}
      >
        <span
          className="paces-badge paces-tabular"
          style={{ background: 'var(--pa-warning-soft)', color: 'var(--pa-warning)' }}
        >
          <Star className="h-3 w-3" />
          {formatCount(trendingCount)} trending
        </span>
        <span
          className="paces-badge paces-tabular"
          style={{ background: 'var(--pa-danger-soft)', color: 'var(--pa-danger)' }}
        >
          <Flame className="h-3 w-3" />
          {formatCount(hotDealsCount)} hot deals
        </span>
        <Link
          href="/admin/products"
          className="paces-focus ml-auto inline-flex items-center gap-1 text-[13px] font-semibold hover:underline"
          style={{ color: 'var(--pa-primary)' }}
        >
          Control highlights
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </ChartCard>
  );
}
