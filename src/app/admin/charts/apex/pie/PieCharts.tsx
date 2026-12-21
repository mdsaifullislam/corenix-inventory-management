'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';

const CATEGORIES = ['Laptops', 'Desktops', 'Components', 'Accessories', 'Monitors'];
const SHARES = [38, 24, 19, 11, 8];

export default function PieCharts() {
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <ChartCard title="Pie" subtitle="Sales share by category">
        <ApexChart
          type="pie"
          ariaLabel="Pie chart of sales share by category"
          height={340}
          series={SHARES}
          options={{
            labels: CATEGORIES,
            dataLabels: {
              enabled: true,
              formatter: (val: number) => `${val.toFixed(1)}%`,
            },
            legend: { position: 'bottom', horizontalAlign: 'center' },
            stroke: { width: 2 },
          }}
        />
      </ChartCard>

      <ChartCard title="Donut" subtitle="Sales share by category">
        <ApexChart
          type="donut"
          ariaLabel="Donut chart of sales share by category"
          height={340}
          series={SHARES}
          options={{
            labels: CATEGORIES,
            dataLabels: {
              enabled: true,
              formatter: (val: number) => `${val.toFixed(1)}%`,
            },
            legend: { position: 'bottom', horizontalAlign: 'center' },
            stroke: { width: 2 },
            plotOptions: {
              pie: {
                donut: {
                  size: '68%',
                  labels: {
                    show: true,
                    total: { show: true, label: 'Total' },
                  },
                },
              },
            },
          }}
        />
      </ChartCard>
    </div>
  );
}
