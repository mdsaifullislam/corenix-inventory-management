'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import { MONTHS, seededSeries } from '@/components/charts/sample-data';

export default function ColumnCharts() {
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <ChartCard title="Basic Column" subtitle="Units sold per month">
        <ApexChart
          type="bar"
          ariaLabel="Basic column chart"
          series={[{ name: 'Units', data: seededSeries(61, 12, 80, 420) }]}
          options={{ xaxis: { categories: MONTHS }, legend: { show: false } }}
        />
      </ChartCard>

      <ChartCard title="Column with Data Labels" subtitle="Values on top of each column">
        <ApexChart
          type="bar"
          ariaLabel="Column chart with data labels"
          series={[{ name: 'Units', data: seededSeries(63, 8, 60, 380) }]}
          options={{
            dataLabels: { enabled: true, offsetY: -18, style: { fontSize: '12px' } },
            plotOptions: { bar: { columnWidth: '50%', dataLabels: { position: 'top' } } },
            xaxis: { categories: MONTHS.slice(0, 8) },
            legend: { show: false },
          }}
        />
      </ChartCard>

      <ChartCard title="Distributed Column" subtitle="Each column its own colour" className="xl:col-span-2">
        <ApexChart
          type="bar"
          ariaLabel="Distributed column chart"
          height={320}
          series={[{ name: 'Revenue (৳ lakh)', data: seededSeries(65, 12, 24, 120) }]}
          options={{
            plotOptions: { bar: { distributed: true, columnWidth: '55%' } },
            xaxis: { categories: MONTHS },
            legend: { show: false },
          }}
        />
      </ChartCard>
    </div>
  );
}
