/**
 * Shared prop types for the admin dashboard widgets.
 *
 * The server page (src/app/admin/page.tsx) passes real query results in.
 * Postgres numeric/count columns may arrive as strings, so numeric fields
 * accept `number | string` and widgets coerce with `toNumber` (format.ts).
 */

export interface DashboardStats {
  revenue: number;
  profit: number;
  orders: number;
  todaySales: number;
  todayOrders: number;
  todayProfit: number;
  inventoryValue: number;
  lowStock: number;
  pendingRma: number;
  rmaCost: number;
  trendingCount: number;
  hotDealsCount: number;
}

export interface BranchBreakdownRow {
  name: string;
  code: string;
  type?: string | null;
  stock_units: number | string;
  total_sales: number | string;
}

export interface RecentOrder {
  id: number | string;
  order_number: string;
  total_amount: number | string;
  order_status: string;
  payment_status?: string | null;
  payment_method?: string | null;
  created_at: string | Date;
  branch_name?: string | null;
  customer_name?: string | null;
}

export interface AuditLogEntry {
  id: number | string;
  user_name?: string | null;
  role_name?: string | null;
  module?: string | null;
  action?: string | null;
  record_id?: number | string | null;
  created_at: string | Date;
}
