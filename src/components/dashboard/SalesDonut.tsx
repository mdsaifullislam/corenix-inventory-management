'use client';

/**
 * Sales-by-location donut.
 *
 * Uses REAL branchBreakdown.total_sales. Only when every branch reports
 * zero sales does it fall back to a clearly badged SAMPLE split (using the
 * real branch names when available) so the card is not blank on a fresh
 * install.
 */

import React, { useMemo } from 'react';
import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import type { BranchBreakdownRow } from './types';
import { CHART_COLORS, formatBDT, formatBDTCompact, toNumber } from './format';

// SAMPLE shares, used only when all real branch sales are zero.
const SAMPLE_SHARES = [46, 32, 22];

export default function SalesDonut({
  branchBreakdown,
}: {
  branchBreakdown: BranchBreakdownRow[];
}) {
  const { rows, total, isSample } = useMemo(() => {
    const real = branchBreakdown
      .map((b) => ({
        name: b.name,
        code: b.code,
        type: b.type ?? null,
        sales: toNumber(b.total_sales),
      }))
      .filter((b) => b.sales > 0)
      .sort((a, b) => b.sales - a.sales);

    if (real.length > 0) {
      return { rows: real, total: real.reduce((s, r) => s + r.sales, 0), isSample: false };
    }

    const names =
      branchBreakdown.length > 0
        ? branchBreakdown.slice(0, SAMPLE_SHARES.length).map((b) => ({
            name: b.name,
            code: b.code,
            type: b.type ?? null,
          }))
        : [
            { name: 'Shop 1', code: 'S1', type: null },
            { name: 'Shop 2', code: 'S2', type: null },
            { name: 'Online', code: 'ON', type: null },
          ];
    const sampleRows = names.map((n, i) => ({
      ...n,
      sales: SAMPLE_SHARES[i] * 10_000,
    }));
    return {
      rows: sampleRows,
      total: sampleRows.reduce((s, r) => s + r.sales, 0),
      isSample: true,
    };
  }, [branchBreakdown]);

  return (
    <ChartCard
      title="Which location sells most?"
      subtitle={isSample ? 'No branch sales recorded yet — sample split below' : 'Share of total sales per branch'}
      className="h-full"
    >
      {isSample && (
        <span
          className="mb-1 inline-block rounded border px-2 py-0.5 text-[11px] font-semibold"
          style={{ borderColor: 'var(--pa-warning)', color: 'var(--pa-warning)' }}
          title="No branch sales recorded yet — showing a sample split"
        >
          Sample — not real sales
        </span>
      )}

      <ApexChart
        ariaLabel={isSample ? 'Sample sales share by location' : 'Sales share by location'}
        type="donut"
        height={252}
        series={rows.map((r) => r.sales)}
        options={{
          labels: rows.map((r) => r.name),
          colors: [...CHART_COLORS],
          dataLabels: { enabled: false },
          legend: { show: false },
          stroke: { width: 2 },
          plotOptions: {
            pie: {
              donut: {
                size: '68%',
                labels: {
                  show: true,
                  name: { fontSize: '12px' },
                  value: {
                    fontSize: '20px',
                    fontWeight: 700,
                    formatter: (val: string) => formatBDTCompact(Number(val)),
                  },
                  total: {
                    show: true,
                    label: 'Total Sales',
                    fontSize: '12px',
                    formatter: () => formatBDTCompact(total),
                  },
                },
              },
            },
          },
          tooltip: {
            y: { formatter: (val: number) => formatBDT(val) },
          },
        }}
      />

      <ul className="mt-1 space-y-2">
        {rows.map((row, i) => {
          const pct = total > 0 ? (row.sales / total) * 100 : 0;
          return (
            <li key={`${row.code}-${row.name}`} className="flex items-center gap-2.5 text-[13px]">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                style={{ background: CHART_COLORS[i % CHART_COLORS.length] }}
              />
              <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--pa-text-2)' }}>
                {row.name}
                {row.code ? (
                  <span className="ml-1.5 text-[11px]" style={{ color: 'var(--pa-text-muted)' }}>
                    {row.code}
                  </span>
                ) : null}
              </span>
              <span
                className="paces-tabular font-semibold"
                style={{ color: 'var(--pa-text)' }}
              >
                {formatBDT(row.sales)}
              </span>
              <span
                className="paces-tabular w-11 text-right text-xs"
                style={{ color: 'var(--pa-text-muted)' }}
              >
                {pct.toFixed(1)}%
              </span>
            </li>
          );
        })}
      </ul>
    </ChartCard>
  );
}
