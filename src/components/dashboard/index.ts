/**
 * Barrel exports for the admin dashboard widgets.
 *
 * Usage from the server page:
 *   import { StatCards, RevenueChart, SalesDonut, RecentOrdersTable,
 *            TopProducts, ActivityTimeline } from '@/components/dashboard';
 */

export { default as StatCards } from './StatCards';
export { default as RevenueChart } from './RevenueChart';
export { default as SalesDonut } from './SalesDonut';
export { default as RecentOrdersTable } from './RecentOrdersTable';
export { default as TopProducts } from './TopProducts';
export { default as ActivityTimeline } from './ActivityTimeline';

export type {
  DashboardStats,
  BranchBreakdownRow,
  RecentOrder,
  AuditLogEntry,
} from './types';
