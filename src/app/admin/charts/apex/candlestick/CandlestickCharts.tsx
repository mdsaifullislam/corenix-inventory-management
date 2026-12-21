'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import { useMemo } from 'react';
import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import { candlestickSeries } from '@/components/charts/sample-data';

export default function CandlestickCharts() {
  const candles = useMemo(() => candlestickSeries(89, 90, 12500), []);

  return (
    <div className="grid grid-cols-1 gap-5">
      <ChartCard title="Candlestick" subtitle="Daily OHLC, last 90 days">
        <ApexChart
          type="candlestick"
          ariaLabel="Candlestick chart of daily prices"
          height={420}
          series={[{ name: 'Price (৳)', data: candles }]}
          options={{
            xaxis: { type: 'datetime' },
            yaxis: {
              tooltip: { enabled: true },
              labels: { formatter: (v: number) => `৳${Math.round(v).toLocaleString('en-IN')}` },
            },
            tooltip: { x: { format: 'dd MMM yyyy' } },
            legend: { show: false },
          }}
        />
      </ChartCard>
    </div>
  );
}
