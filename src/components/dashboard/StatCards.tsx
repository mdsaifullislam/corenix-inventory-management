'use client';

/**
 * KPI stat cards for the admin dashboard home.
 *
 * Values, badges and sub-labels are REAL (passed from the server page).
 * The sparkline shapes are SAMPLE data: no time-series is passed to this
 * widget yet, so each card renders a fixed deterministic shape, purely to
 * show the trend slot. Rendered as inline SVG (not ApexCharts) so the KPI
 * row never triggers the ~1 MB chart chunk; replace the shape with a real
 * daily series when the server query provides one.
 */

import React from 'react';
import { Banknote, TrendingUp, Warehouse, Wrench, type LucideIcon } from 'lucide-react';
import type { DashboardStats } from './types';
import { formatBDT, formatCount } from './format';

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
}

const TINT = {
  primary: { bg: 'var(--pa-primary-soft)', fg: 'var(--pa-primary)' },
  success: { bg: 'var(--pa-success-soft)', fg: 'var(--pa-success)' },
  warning: { bg: 'var(--pa-warning-soft)', fg: 'var(--pa-warning)' },
  danger: { bg: 'var(--pa-danger-soft)', fg: 'var(--pa-danger)' },
  info: { bg: 'var(--pa-info-soft)', fg: 'var(--pa-info)' },
} as const;

/** Tiny inline-SVG area sparkline — no chart library needed at 44px. */
function Sparkline({ shape, color }: { shape: number[]; color: string }) {
  const w = 100;
  const h = 44;
  const max = Math.max(...shape);
  const min = Math.min(...shape);
  const span = max - min || 1;
  const points = shape.map((v, i) => [
    (i / (shape.length - 1)) * w,
    3 + (1 - (v - min) / span) * (h - 6),
  ]);
  const line = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const id = `spark-${color.replace('#', '')}`;
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="h-11 w-full"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${line} ${w},${h}`} fill={`url(#${id})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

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
    },
  ];

  return (
    <div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;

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
                <Sparkline shape={card.sparkShape} color={card.sparkColor} />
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
