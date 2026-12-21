'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';

export default function RadialBarCharts() {
  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <ChartCard title="Radial Bar" subtitle="Goal completion by team">
        <ApexChart
          type="radialBar"
          ariaLabel="Radial bar chart of goal completion"
          height={340}
          series={[76, 64, 52]}
          options={{
            labels: ['Sales', 'Support', 'Marketing'],
            legend: { show: true, position: 'bottom', horizontalAlign: 'center' },
            plotOptions: {
              radialBar: {
                hollow: { size: '42%' },
                track: { margin: 8 },
                dataLabels: {
                  name: { fontSize: '14px' },
                  value: {
                    fontSize: '16px',
                    formatter: (val: number) => `${val}%`,
                  },
                  total: {
                    show: true,
                    label: 'Average',
                    formatter: () => '64%',
                  },
                },
              },
            },
          }}
        />
      </ChartCard>

      <ChartCard title="Gauge" subtitle="Monthly target reached">
        <ApexChart
          type="radialBar"
          ariaLabel="Gauge chart of monthly target"
          height={340}
          series={[72]}
          options={{
            labels: ['Target'],
            plotOptions: {
              radialBar: {
                startAngle: -120,
                endAngle: 120,
                hollow: { size: '62%' },
                track: { margin: 0 },
                dataLabels: {
                  name: { offsetY: 28, fontSize: '14px' },
                  value: {
                    offsetY: -12,
                    fontSize: '30px',
                    formatter: (val: number) => `${val}%`,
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
