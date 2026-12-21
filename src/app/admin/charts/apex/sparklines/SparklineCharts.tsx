'use client';

/* SAMPLE DATA only — see src/components/charts/sample-data.ts */

import ApexChart from '@/components/charts/ApexChart';
import ChartCard from '@/components/charts/ChartCard';
import { MONTHS, seededSeries } from '@/components/charts/sample-data';
import type { ChartType } from '@/components/charts/chart-theme';

interface Stat {
  label: string;
  value: string;
  delta: string;
  up: boolean;
  type: ChartType;
  data: number[];
}

const STATS: Stat[] = [
  { label: 'Revenue', value: '৳4,82,300', delta: '+12.4%', up: true, type: 'area', data: seededSeries(97, 14, 40, 120) },
  { label: 'Orders', value: '1,284', delta: '+4.1%', up: true, type: 'line', data: seededSeries(101, 14, 30, 95) },
  { label: 'Visitors', value: '38,902', delta: '-2.3%', up: false, type: 'bar', data: seededSeries(103, 14, 50, 140) },
  { label: 'Conversion', value: '3.84%', delta: '+0.6%', up: true, type: 'area', data: seededSeries(107, 14, 20, 70) },
];

export default function SparklineCharts() {
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
        {STATS.map((stat) => (
          <section
            key={stat.label}
            className="paces-card"
            style={{ padding: 'var(--pa-card-padding)' }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="paces-label">{stat.label}</p>
                <p
                  className="paces-tabular mt-1 text-2xl font-semibold"
                  style={{ color: 'var(--pa-text)' }}
                >
                  {stat.value}
                </p>
              </div>
              <span
                className="paces-badge"
                style={{
                  background: stat.up ? 'var(--pa-success-soft)' : 'var(--pa-danger-soft)',
                  color: stat.up ? 'var(--pa-success)' : 'var(--pa-danger)',
                }}
              >
                {stat.delta}
              </span>
            </div>
            <div className="mt-3">
              <ApexChart
                type={stat.type}
                ariaLabel={`${stat.label} sparkline`}
                height={64}
                series={[{ name: stat.label, data: stat.data }]}
                options={{
                  chart: { sparkline: { enabled: true } },
                  stroke: { width: 2, curve: 'smooth' },
                  plotOptions: { bar: { columnWidth: '60%', borderRadius: 2 } },
                  tooltip: { fixed: { enabled: false } },
                }}
              />
            </div>
          </section>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <ChartCard title="Sparkline Area" subtitle="Compact trend, no axes">
          <ApexChart
            type="area"
            ariaLabel="Sparkline area chart"
            height={120}
            series={[{ name: 'Sessions', data: seededSeries(109, 24, 30, 130) }]}
            options={{ chart: { sparkline: { enabled: true } } }}
          />
        </ChartCard>

        <ChartCard title="Sparkline Bars" subtitle="Compact columns, no axes">
          <ApexChart
            type="bar"
            ariaLabel="Sparkline bar chart"
            height={120}
            series={[{ name: 'Orders', data: seededSeries(113, 24, 20, 110) }]}
            options={{
              chart: { sparkline: { enabled: true } },
              plotOptions: { bar: { columnWidth: '55%', borderRadius: 2 } },
              xaxis: { categories: MONTHS },
            }}
          />
        </ChartCard>
      </div>
    </div>
  );
}
