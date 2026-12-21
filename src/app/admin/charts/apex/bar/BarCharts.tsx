'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import { MONTHS, seededSeries } from '@/components/charts/sample-data';

const BRANCHES = ['Dhaka', 'Chattogram', 'Khulna', 'Rajshahi', 'Sylhet', 'Barishal'];

export default function BarCharts() {
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <ChartCard title="Basic Bar" subtitle="Orders per month">
        <ApexChart
          type="bar"
          ariaLabel="Basic bar chart"
          series={[{ name: 'Orders', data: seededSeries(41, 12, 120, 480) }]}
          options={{ xaxis: { categories: MONTHS }, legend: { show: false } }}
        />
      </ChartCard>

      <ChartCard title="Horizontal Bar" subtitle="Sales by branch">
        <ApexChart
          type="bar"
          ariaLabel="Horizontal bar chart"
          series={[{ name: 'Sales (৳ lakh)', data: seededSeries(43, 6, 18, 96) }]}
          options={{
            plotOptions: { bar: { horizontal: true, borderRadius: 4 } },
            xaxis: { categories: BRANCHES },
            legend: { show: false },
          }}
        />
      </ChartCard>

      <ChartCard title="Stacked Bar" subtitle="Revenue split by channel">
        <ApexChart
          type="bar"
          ariaLabel="Stacked bar chart"
          series={[
            { name: 'In-store', data: seededSeries(45, 12, 60, 220) },
            { name: 'Online', data: seededSeries(47, 12, 30, 160) },
            { name: 'Wholesale', data: seededSeries(49, 12, 15, 90) },
          ]}
          options={{
            chart: { stacked: true },
            plotOptions: { bar: { borderRadius: 4, borderRadiusWhenStacked: 'last' } },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>

      <ChartCard title="Grouped Column" subtitle="This year vs last year">
        <ApexChart
          type="bar"
          ariaLabel="Grouped column chart"
          series={[
            { name: '2025', data: seededSeries(51, 12, 90, 320) },
            { name: '2024', data: seededSeries(53, 12, 70, 260) },
          ]}
          options={{
            plotOptions: { bar: { columnWidth: '65%', borderRadius: 3 } },
            xaxis: { categories: MONTHS },
          }}
        />
      </ChartCard>
    </div>
  );
}
