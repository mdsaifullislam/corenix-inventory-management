'use client';

/**
 * KPI stat cards for the admin dashboard home.
 *
 * Values and sub-labels are REAL (passed from the server page). No
 * sparkline: no daily time-series is passed yet, and a sample curve under
 * a real total reads as a real trend. Add one only with real daily data.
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
  badgeColor: string;
  icon: LucideIcon;
  iconColor: string;
}

const COLOR = {
  primary: 'var(--pa-primary)',
  success: 'var(--pa-success)',
  warning: 'var(--pa-warning)',
  danger: 'var(--pa-danger)',
  muted: 'var(--pa-text-muted)',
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
      badgeColor: COLOR.success,
      icon: Banknote,
      iconColor: COLOR.success,
    },
    {
      key: 'profit',
      label: 'Gross Profit',
      value: formatBDT(stats.profit),
      subLabel: margin ? `${margin}% margin on sales` : 'No sales recorded yet',
      badge: `Today ${formatBDT(stats.todayProfit)}`,
      badgeColor: COLOR.muted,
      icon: TrendingUp,
      iconColor: COLOR.muted,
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
      badgeColor: stats.lowStock > 0 ? COLOR.warning : COLOR.muted,
      icon: Warehouse,
      iconColor: COLOR.muted,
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
      badgeColor: stats.lowStock > 0 ? COLOR.danger : COLOR.muted,
      icon: Wrench,
      iconColor: COLOR.muted,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
      {cards.map((card, i) => {
        const Icon = card.icon;
        return (
          <div
            key={card.key}
            className={`paces-card p-5 ${i === 0 ? 'sm:col-span-2' : ''}`}
          >
            <div className="flex items-start justify-between gap-3">
              <span className="flex items-center gap-2 text-[13px] font-medium" style={{ color: 'var(--pa-text-muted)' }}>
                <Icon className="h-4 w-4 shrink-0" style={{ color: card.iconColor }} aria-hidden="true" />
                {card.label}
              </span>
              <span className="paces-tabular text-right text-xs font-medium" style={{ color: card.badgeColor }}>
                {card.badge}
              </span>
            </div>
            <p
              className={`paces-tabular mt-3 truncate font-bold ${i === 0 ? 'text-[32px] leading-9' : 'text-[24px] leading-8'}`}
              style={{ color: 'var(--pa-text)' }}
              title={card.value}
            >
              {card.value}
            </p>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--pa-text-muted)' }}>
              {card.subLabel}
            </p>
          </div>
        );
      })}
    </div>
  );
}
