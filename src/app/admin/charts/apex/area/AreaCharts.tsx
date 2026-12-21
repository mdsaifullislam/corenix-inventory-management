'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import { useMemo, useState } from 'react';
import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import {
  MONTHS,
  dailySeries,
  irregularSeries,
  seededSeries,
} from '@/components/charts/sample-data';

const RANGES = ['1M', '6M', '1Y', 'YTD', 'ALL'] as const;
type Range = (typeof RANGES)[number];

function DatetimeArea() {
  const data = useMemo(() => dailySeries(11, 1096, 42000, 2600), []);
  const [range, setRange] = useState<Range>('1Y');

  const { min, max } = useMemo(() => {
    const end = data[data.length - 1].x;
    const start = data[0].x;
    const day = 24 * 60 * 60 * 1000;
    switch (range) {
      case '1M':
        return { min: end - 30 * day, max: end };
      case '6M':
        return { min: end - 182 * day, max: end };
      case '1Y':
        return { min: end - 365 * day, max: end };
      case 'YTD':
        return { min: Date.UTC(new Date(end).getUTCFullYear(), 0, 1), max: end };
      default:
        return { min: start, max: end };
    }
  }, [data, range]);

  return (
    <ChartCard
      title="Datetime X-axis"
      subtitle="Range buttons zoom the visible window"
      className="xl:col-span-2"
      action={
        <div className="flex gap-1" role="group" aria-label="Date range">
          {RANGES.map((r) => {
            const active = r === range;
            return (
              <button
                key={r}
                type="button"
                aria-pressed={active}
                onClick={() => setRange(r)}
                className="paces-focus px-2.5 py-1 text-xs font-semibold transition-colors"
                style={{
                  borderRadius: 'var(--pa-radius-control)',
                  background: active ? 'var(--pa-primary)' : 'var(--pa-surface-2)',
                  color: active ? 'var(--pa-on-primary)' : 'var(--pa-text-2)',
                  border: '1px solid var(--pa-border)',
                }}
              >
                {r}
              </button>
            );
          })}
        </div>
      }
    >
      <ApexChart
        type="area"
        ariaLabel="Datetime area chart"
        height={340}
        series={[{ name: 'Revenue (৳)', data }]}
        options={{
          chart: { zoom: { enabled: true, type: 'x', autoScaleYaxis: true } },
          xaxis: { type: 'datetime', min, max },
          yaxis: {
            labels: { formatter: (v: number) => `৳${Math.round(v / 1000)}k` },
          },
          tooltip: { x: { format: 'dd MMM yyyy' } },
        }}
      />
    </ChartCard>
  );
}

function SelectionArea() {
  const data = useMemo(() => dailySeries(23, 730, 18000, 1400), []);
  const selMin = data[Math.floor(data.length * 0.55)].x;
  const selMax = data[data.length - 1].x;
  const series = [{ name: 'Orders', data }];

  return (
    <ChartCard
      title="Selection"
      subtitle="Drag the brush below to zoom the main chart"
      className="xl:col-span-2"
    >
      <ApexChart
        type="area"
        ariaLabel="Area chart with brush selection"
        height={260}
        series={series}
        options={{
          chart: {
            id: 'area-selection-main',
            toolbar: { show: false },
            zoom: { enabled: true, type: 'x', autoScaleYaxis: true },
          },
          xaxis: { type: 'datetime' },
          tooltip: { x: { format: 'dd MMM yyyy' } },
        }}
      />
      <ApexChart
        type="area"
        ariaLabel="Brush selector for the area chart above"
        height={110}
        series={series}
        options={{
          chart: {
            id: 'area-selection-brush',
            toolbar: { show: false },
            brush: { enabled: true, target: 'area-selection-main' },
            selection: {
              enabled: true,
              xaxis: { min: selMin, max: selMax },
            },
          },
          xaxis: { type: 'datetime', tooltip: { enabled: false } },
          yaxis: { tickAmount: 2 },
          legend: { show: false },
        }}
      />
    </ChartCard>
  );
}

export default function AreaCharts() {
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <ChartCard title="Basic Area" subtitle="Monthly sales vs returns">
        <ApexChart
          type="area"
          ariaLabel="Basic area chart"
          series={[
            { name: 'Sales', data: seededSeries(3, 12, 28, 96) },
            { name: 'Returns', data: seededSeries(5, 12, 6, 34) },
          ]}
          options={{
            stroke: { curve: 'straight' },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>

      <ChartCard title="Spline Area" subtitle="Smoothed curve with markers">
        <ApexChart
          type="area"
          ariaLabel="Spline area chart"
          series={[
            { name: 'Visitors', data: seededSeries(7, 12, 40, 140) },
            { name: 'Sign-ups', data: seededSeries(9, 12, 18, 82) },
          ]}
          options={{
            stroke: { curve: 'smooth' },
            markers: { size: 4, strokeWidth: 2 },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>

      <DatetimeArea />

      <ChartCard title="Area with Negative Values" subtitle="Net profit / loss by month">
        <ApexChart
          type="area"
          ariaLabel="Area chart with negative values"
          series={[
            {
              name: 'Net (৳k)',
              data: [42, 28, -18, -34, 12, 46, 58, 31, -12, 24, 52, 67],
            },
          ]}
          options={{
            xaxis: { categories: MONTHS },
            yaxis: { labels: { formatter: (v: number) => `৳${v}k` } },
          }}
        />
      </ChartCard>

      <ChartCard title="Stacked Area" subtitle="Traffic sources stacked by month">
        <ApexChart
          type="area"
          ariaLabel="Stacked area chart"
          series={[
            { name: 'Organic', data: seededSeries(13, 12, 30, 80) },
            { name: 'Social', data: seededSeries(15, 12, 14, 52) },
            { name: 'Referral', data: seededSeries(17, 12, 8, 38) },
          ]}
          options={{
            chart: { stacked: true },
            fill: { type: 'solid', opacity: 0.75 },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>

      <SelectionArea />

      <ChartCard title="Irregular Timeseries" subtitle="Points at uneven intervals">
        <ApexChart
          type="area"
          ariaLabel="Irregular timeseries area chart"
          series={[{ name: 'Stock value', data: irregularSeries(19, 42, 9000, 900) }]}
          options={{
            markers: { size: 4, strokeWidth: 2 },
            xaxis: { type: 'datetime' },
            tooltip: { x: { format: 'dd MMM yyyy' } },
          }}
        />
      </ChartCard>

      <ChartCard title="Area with Null Values" subtitle="Gaps where data is missing">
        <ApexChart
          type="area"
          ariaLabel="Area chart with null values"
          series={[
            {
              name: 'Sensor reading',
              data: [34, 44, null, null, 52, 61, null, 48, 57, null, 66, 72],
            },
          ]}
          options={{
            stroke: { curve: 'straight' },
            markers: { size: 4, strokeWidth: 2 },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>
    </div>
  );
}
