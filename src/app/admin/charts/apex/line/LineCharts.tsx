'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import { MONTHS, seededSeries } from '@/components/charts/sample-data';

export default function LineCharts() {
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <ChartCard title="Basic Line" subtitle="Straight segments">
        <ApexChart
          type="line"
          ariaLabel="Basic line chart"
          series={[
            { name: 'Desktop', data: seededSeries(21, 12, 30, 110) },
            { name: 'Mobile', data: seededSeries(23, 12, 22, 95) },
          ]}
          options={{ stroke: { curve: 'straight' }, xaxis: { categories: MONTHS } }}
        />
      </ChartCard>

      <ChartCard title="Spline Line" subtitle="Smoothed curve with markers">
        <ApexChart
          type="line"
          ariaLabel="Spline line chart"
          series={[
            { name: 'Sessions', data: seededSeries(25, 12, 45, 150) },
            { name: 'Users', data: seededSeries(27, 12, 30, 120) },
          ]}
          options={{
            stroke: { curve: 'smooth' },
            markers: { size: 4, strokeWidth: 2 },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>

      <ChartCard title="Dashed Line" subtitle="Actual vs forecast">
        <ApexChart
          type="line"
          ariaLabel="Dashed line chart"
          series={[
            { name: 'Actual', data: seededSeries(29, 12, 50, 130) },
            { name: 'Forecast', data: seededSeries(31, 12, 55, 145) },
          ]}
          options={{
            stroke: { curve: 'smooth', dashArray: [0, 6] },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>

      <ChartCard title="Step Line" subtitle="Stepped price changes">
        <ApexChart
          type="line"
          ariaLabel="Step line chart"
          series={[
            { name: 'Price (৳k)', data: [48, 48, 52, 52, 52, 57, 57, 61, 61, 59, 64, 64] },
          ]}
          options={{
            stroke: { curve: 'stepline', width: 2 },
            markers: { size: 4, strokeWidth: 2 },
            xaxis: { categories: MONTHS },
            yaxis: { labels: { formatter: (v: number) => `৳${v}k` } },
          }}
        />
      </ChartCard>

      <ChartCard title="Gradient Line" subtitle="Gradient stroke, full width" className="xl:col-span-2">
        <ApexChart
          type="line"
          ariaLabel="Gradient line chart"
          height={300}
          series={[{ name: 'Engagement', data: seededSeries(33, 12, 20, 160) }]}
          options={{
            stroke: { curve: 'smooth', width: 4 },
            fill: {
              type: 'gradient',
              gradient: {
                shade: 'dark',
                type: 'horizontal',
                stops: [0, 100],
              },
            },
            markers: { size: 4, strokeWidth: 2 },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>
    </div>
  );
}
