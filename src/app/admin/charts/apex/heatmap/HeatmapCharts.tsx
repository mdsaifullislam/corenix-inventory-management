'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import { heatmapSeries } from '@/components/charts/sample-data';

export default function HeatmapCharts() {
  return (
    <div className="grid grid-cols-1 gap-5">
      <ChartCard title="Heatmap" subtitle="Orders by weekday and hour">
        <ApexChart
          type="heatmap"
          ariaLabel="Heatmap of orders by weekday and hour"
          height={380}
          series={heatmapSeries(83)}
          options={{
            dataLabels: { enabled: false },
            plotOptions: {
              heatmap: { radius: 4, enableShades: true, shadeIntensity: 0.55 },
            },
            legend: { show: false },
          }}
        />
      </ChartCard>
    </div>
  );
}
