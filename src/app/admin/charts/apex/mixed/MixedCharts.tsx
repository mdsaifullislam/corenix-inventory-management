'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import { MONTHS, seededSeries } from '@/components/charts/sample-data';

export default function MixedCharts() {
  return (
    <div className="grid grid-cols-1 gap-5">
      <ChartCard title="Line + Column" subtitle="Orders (columns) vs revenue trend (line)">
        <ApexChart
          type="line"
          ariaLabel="Mixed line and column chart"
          height={360}
          series={[
            { name: 'Orders', type: 'column', data: seededSeries(71, 12, 120, 460) },
            { name: 'Revenue (৳k)', type: 'line', data: seededSeries(73, 12, 180, 620) },
          ]}
          options={{
            stroke: { width: [0, 3], curve: 'smooth' },
            markers: { size: 4, strokeWidth: 2 },
            xaxis: { categories: MONTHS },
            yaxis: [
              { title: { text: 'Orders' } },
              { opposite: true, title: { text: 'Revenue (৳k)' } },
            ],
          }}
        />
      </ChartCard>

      <ChartCard title="Line + Area + Column" subtitle="Three series types on one axis">
        <ApexChart
          type="line"
          ariaLabel="Mixed line area and column chart"
          height={360}
          series={[
            { name: 'Visitors', type: 'area', data: seededSeries(75, 12, 300, 900) },
            { name: 'Orders', type: 'column', data: seededSeries(77, 12, 90, 380) },
            { name: 'Conversion %', type: 'line', data: seededSeries(79, 12, 18, 64) },
          ]}
          options={{
            stroke: { width: [2, 0, 3], curve: 'smooth' },
            fill: {
              type: ['gradient', 'solid', 'solid'],
              gradient: { opacityFrom: 0.45, opacityTo: 0.05, stops: [0, 100] },
            },
            markers: { size: 4, strokeWidth: 2 },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>
    </div>
  );
}
