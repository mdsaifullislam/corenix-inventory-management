'use client';

/**
 * KPI stat cards for the admin dashboard home.
 *
 * Values, badges and sub-labels are REAL (passed from the server page).
 * The sparkline shapes are SAMPLE data: no time-series is passed to this
 * widget yet, so each card renders a fixed deterministic shape scaled to
 * its value, purely to show the trend slot. Replace `sampleSparkline`
 * with real daily series when the server query provides them.
 */

import React from 'react';
import { Banknote, TrendingUp, Warehouse, Wrench, type LucideIcon } from 'lucide-react';
import ApexChart from '@/components/charts/ApexChart';
import type { DashboardStats } from './types';
import { formatBDT, formatBDTCompact, formatCount } from './format';

interface StatCardConfig {
  key: string;
  label: string;
  value: string;
  subLabel: string;
  badge: string;
  badgeTint: { bg: string; fg: string };
  icon: LucideIcon;
  iconTint: { bg: string; fg: string };
  sparkColor: string;
  /** SAMPLE sparkline shape (relative units), scaled to the card value. */
  sparkShape: number[];
  sparkScale: number;
  sparkIsMoney: boolean;
}

const TINT = {
  primary: { bg: 'var(--pa-primary-soft)', fg: 'var(--pa-primary)' },
  success: { bg: 'var(--pa-success-soft)', fg: 'var(--pa-success)' },
  warning: { bg: 'var(--pa-warning-soft)', fg: 'var(--pa-warning)' },
  danger: { bg: 'var(--pa-danger-soft)', fg: 'var(--pa-danger)' },
  info: { bg: 'var(--pa-info-soft)', fg: 'var(--pa-info)' },
} as const;

export default function StatCards({ stats }: { stats: DashboardStats }) {
  const margin =
    stats.revenue > 0 ? ((stats.profit / stats.revenue) * 100).toFixed(1) : null;

  const cards: StatCardConfig[] = [
    {
      key: 'sales',
      label: 'Total Sales',
      value: formatBDT(stats.revenue),
      subLabel: `${formatCount(stats.orders)} orders all time`,
      badge: `Today ${formatBDT(stats.todaySales)} · ${formatCount(stats.todayOrders)} orders`,
      badgeTint: TINT.success,
      icon: Banknote,
      iconTint: TINT.success,
      sparkColor: '#16a34a',
      sparkShape: [42, 48, 45, 56, 52, 63, 59, 71, 67, 78, 74, 86],
      sparkScale: stats.revenue,
      sparkIsMoney: true,
    },
    {
      key: 'profit',
      label: 'Gross Profit',
      value: formatBDT(stats.profit),
      subLabel: margin ? `${margin}% margin on sales` : 'No sales recorded yet',
      badge: `Today ${formatBDT(stats.todayProfit)}`,
      badgeTint: TINT.primary,
      icon: TrendingUp,
      iconTint: TINT.primary,
      sparkColor: '#4f46e5',
      sparkShape: [30, 36, 33, 41, 47, 44, 52, 49, 58, 55, 63, 69],
      sparkScale: stats.profit,
      sparkIsMoney: true,
    },
    {
      key: 'inventory',
      label: 'Inventory Value',
      value: formatBDT(stats.inventoryValue),
      subLabel: 'Stock at purchase cost, all locations',
      badge:
        stats.lowStock > 0
          ? `${formatCount(stats.lowStock)} low stock`
          : 'Stock levels healthy',
      badgeTint: stats.lowStock > 0 ? TINT.warning : TINT.success,
      icon: Warehouse,
      iconTint: TINT.info,
      sparkColor: '#0284c7',
      sparkShape: [58, 61, 57, 64, 62, 68, 65, 70, 67, 72, 70, 75],
      sparkScale: stats.inventoryValue,
      sparkIsMoney: true,
    },
    {
      key: 'alerts',
      label: 'Service & Alerts',
      value: `${formatCount(stats.pendingRma)} active RMA`,
      subLabel: `Total RMA cost ${formatBDT(stats.rmaCost)}`,
      badge:
        stats.lowStock > 0
          ? `${formatCount(stats.lowStock)} low stock items`
          : 'No stock alerts',
      badgeTint: stats.lowStock > 0 ? TINT.danger : TINT.success,
      icon: Wrench,
      iconTint: TINT.warning,
      sparkColor: '#d97706',
      sparkShape: [72, 68, 74, 63, 66, 58, 61, 54, 57, 50, 52, 47],
      sparkScale: Math.max(stats.pendingRma + stats.lowStock, 1),
      sparkIsMoney: false,
    },
  ];

  return (
    <div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          // SAMPLE sparkline: fixed shape scaled so its peak ≈ card value.
          const peak = Math.max(...card.sparkShape);
          const sparkData = card.sparkShape.map((v) =>
            Math.round((v / peak) * Math.max(card.sparkScale, 1))
          );

          return (
            <div key={card.key} className="paces-card p-5">
              <div className="flex items-start justify-between gap-3">
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center"
                  style={{
                    background: card.iconTint.bg,
                    color: card.iconTint.fg,
                    borderRadius: 'var(--pa-radius-control)',
                  }}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <span
                  className="paces-badge paces-tabular text-right"
                  style={{ background: card.badgeTint.bg, color: card.badgeTint.fg }}
                >
                  {card.badge}
                </span>
              </div>

              <p className="paces-label mt-4">{card.label}</p>
              <p
                className="paces-tabular mt-1 truncate text-[26px] font-bold leading-8"
                style={{ color: 'var(--pa-text)' }}
                title={card.value}
              >
                {card.value}
              </p>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--pa-text-muted)' }}>
                {card.subLabel}
              </p>

              <div className="-mb-1 mt-2" aria-hidden="true">
                <ApexChart
                  ariaLabel={`${card.label} sample trend`}
                  type="area"
                  height={44}
                  series={[{ name: card.label, data: sparkData }]}
                  options={{
                    chart: {
                      sparkline: { enabled: true },
                      animations: { enabled: false },
                    },
                    colors: [card.sparkColor],
                    stroke: { curve: 'smooth', width: 2 },
                    fill: {
                      type: 'gradient',
                      gradient: { opacityFrom: 0.32, opacityTo: 0.02, stops: [0, 100] },
                    },
                    markers: { size: 0 },
                    tooltip: {
                      enabled: true,
                      y: {
                        formatter: (val: number) =>
                          card.sparkIsMoney ? formatBDTCompact(val) : formatCount(val),
                      },
                    },
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
      {/* Honesty note: sparkline shapes are sample until daily series exist. */}
      <p
        className="mt-1.5 text-right text-[10px]"
        style={{ color: 'var(--pa-text-muted)' }}
      >
        Sparkline trends are sample data
      </p>
    </div>
  );
}
