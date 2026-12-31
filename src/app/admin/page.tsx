import React from 'react';
import Link from 'next/link';
import { query } from '@/lib/db';
import PageHeader from '@/components/layout/PageHeader';
import {
  StatCards,
  RevenueChart,
  SalesDonut,
  RecentOrdersTable,
  TopProducts,
  ActivityTimeline,
} from '@/components/dashboard';
import { getCurrentUser, isSuperAdmin, canAccessMenuHrefs } from '@/lib/auth';
import { MenuAccessDenied } from '@/components/admin/MenuAccessGate';
import { getAbandonedCartSummary } from '@/lib/cart-tracking';
import { getTopViewedProducts } from '@/lib/product-views';
import { getVisitorSummary } from '@/lib/visitor-analytics';
import { ABANDONED_AFTER_MINUTES } from '@/lib/cart-tracking-shared';
import { formatTaka } from '@/lib/pricing';
import { getFeatures } from '@/lib/feature-guard';
import {
  realSaleSql,
  ITEM_REVENUE_SQL,
  ITEM_COGS_SQL,
  dhakaToday,
  shiftDate,
} from '@/lib/sales-definitions';
import {
  TrendingUp,
  Warehouse,
  Building2,
  ArrowUpRight,
  Package,
  Layers,
  Flame,
  Star,
  Shield,
  Activity,
  Clock,
  ArrowRight,
  Receipt,
  LayoutTemplate,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

export default async function AdminDashboardPage() {
  // Cart widget is user/feature independent — start it first, then
  // resolve feature toggles and the session in parallel (settings are
  // cached ~30s, but a cold cache used to serialise the whole page).
  const cartSummaryPromise = getAbandonedCartSummary().catch(() => null);
  const [features, currentUser] = await Promise.all([getFeatures(), getCurrentUser()]);
  // Dashboard carries revenue/profit/customer aggregates: an explicit
  // menu selection must tick Executive Dashboard ([] = none).
  if (!currentUser || !canAccessMenuHrefs(currentUser, ['/admin'])) {
    return <MenuAccessDenied user={currentUser} />;
  }
  // Visitor widgets only render under the visitor_analytics toggle —
  // when it is off, don't pay their two aggregate queries at all.
  const topViewedPromise = features.visitor_analytics
    ? getTopViewedProducts(7, 5).catch(() => [])
    : Promise.resolve([]);
  const visitorSummaryPromise = features.visitor_analytics
    ? getVisitorSummary().catch(() => null)
    : Promise.resolve(null);
  const isSuper = isSuperAdmin(currentUser);
  const managerBranchId = !isSuper && currentUser?.branch_id ? currentUser.branch_id : null;

  // All dashboard aggregates are independent — run them in parallel
  // instead of one after another (this was 9 sequential DB round trips).
  // Revenue/profit/order counts use the shared sales definition
  // (src/lib/sales-definitions.ts): only delivered + paid orders,
  // net merchandise revenue, profit from real purchase cost — exactly
  // as in Reports, so both screens agree.
  const branchClause = managerBranchId ? ' AND o.branch_id = ?' : '';
  const salesParams = managerBranchId ? [managerBranchId] : [];
  const salesSql = `SELECT
       COUNT(DISTINCT o.id) as total_orders,
       COALESCE(SUM(${ITEM_REVENUE_SQL}), 0) as total_revenue,
       COALESCE(SUM(${ITEM_REVENUE_SQL} - ${ITEM_COGS_SQL}), 0) as total_profit
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     LEFT JOIN products p ON p.id = oi.product_id
     WHERE ${realSaleSql('o')}${branchClause}`;

  // "Today" is the Asia/Dhaka calendar day, not the DB server's date.
  const dhakaDay = dhakaToday();
  const todaySalesSql = `SELECT
       COUNT(DISTINCT o.id) as today_orders,
       COALESCE(SUM(${ITEM_REVENUE_SQL}), 0) as today_revenue,
       COALESCE(SUM(${ITEM_REVENUE_SQL} - ${ITEM_COGS_SQL}), 0) as today_profit
     FROM orders o
     JOIN order_items oi ON oi.order_id = o.id
     LEFT JOIN products p ON p.id = oi.product_id
     WHERE ${realSaleSql('o')}
       AND o.created_at >= ?::date AND o.created_at < ?::date${branchClause}`;
  const todayParams = [dhakaDay, shiftDate(dhakaDay, 1), ...salesParams];

  const inventorySql = managerBranchId
    ? `SELECT
         COUNT(DISTINCT inv.product_id) as total_products,
         COALESCE(SUM(inv.quantity * p.purchase_cost), 0) as total_inventory_value
       FROM inventory inv
       JOIN products p ON inv.product_id = p.id
       WHERE inv.branch_id = ?`
    : `SELECT
         COUNT(DISTINCT product_id) as total_products,
         COALESCE(SUM(inv.quantity * p.purchase_cost), 0) as total_inventory_value
       FROM inventory inv
       JOIN products p ON inv.product_id = p.id`;

  // Low-stock count with the same rules as the notification center:
  // per product (not per inventory row), against the product's own
  // min_stock_level, counting only actionable items — running low, or at
  // zero with stock/sales history or an 'In Stock' flag. Never-stocked
  // catalogue items are not counted.
  const lowStockScope = managerBranchId
    ? `AND inv.branch_id = ${Number(managerBranchId)}`
    : `AND inv.branch_id IN (1, 2, 3)`;
  const lowStockSql = `
    SELECT COUNT(*) as low_stock_count FROM (
      SELECT p.id
      FROM inventory inv
      JOIN products p ON inv.product_id = p.id
      WHERE p.status = 'published' ${lowStockScope}
      GROUP BY p.id, p.stock_status
      HAVING (SUM(inv.quantity - COALESCE(inv.reserved_qty, 0)) > 0
              AND SUM(inv.quantity - COALESCE(inv.reserved_qty, 0)) <= MAX(COALESCE(inv.min_stock_level, 5)))
          OR (SUM(inv.quantity - COALESCE(inv.reserved_qty, 0)) <= 0
              AND (p.stock_status = 'In Stock'
                   OR EXISTS (SELECT 1 FROM order_items oi WHERE oi.product_id = p.id)
                   OR EXISTS (SELECT 1 FROM inventory_transactions it WHERE it.product_id = p.id)))
    ) t`;

  const recentOrdersSql = managerBranchId
    ? `SELECT o.id, o.order_number, o.total_amount, o.order_status, o.payment_status,
              o.payment_method, o.created_at, b.name as branch_name, c.name as customer_name
       FROM orders o
       JOIN branches b ON o.branch_id = b.id
       LEFT JOIN customers c ON o.customer_id = c.id
       WHERE o.branch_id = ?
       ORDER BY o.created_at DESC
       LIMIT 25`
    : `SELECT o.id, o.order_number, o.total_amount, o.order_status, o.payment_status,
              o.payment_method, o.created_at, b.name as branch_name, c.name as customer_name
       FROM orders o
       JOIN branches b ON o.branch_id = b.id
       LEFT JOIN customers c ON o.customer_id = c.id
       ORDER BY o.created_at DESC
       LIMIT 25`;

  const [salesStats, todayStats, inventoryStats, lowStockRows, rmaStats, branchBreakdown, recentOrders, promoStats, recentAuditLogs, cartSummary, topViewed, visitorSummary] =
    await Promise.all([
      query<any[]>(salesSql, salesParams),
      query<any[]>(todaySalesSql, todayParams),
      query<any[]>(inventorySql, salesParams),
      query<any[]>(lowStockSql),
      query<any[]>(
        `SELECT
           COUNT(*) as total_cases,
           COALESCE(SUM(CASE WHEN status NOT IN ('closed', 'delivered', 'rejected') THEN 1 ELSE 0 END), 0) as pending_rma,
           COALESCE(SUM(total_rma_cost), 0) as total_rma_cost
         FROM rma_cases`
      ),
      query<any[]>(
        `SELECT
           b.name, b.code, b.type,
           COALESCE(SUM(inv.quantity), 0) as stock_units,
           COALESCE((SELECT SUM(${ITEM_REVENUE_SQL}) FROM orders o
                     JOIN order_items oi ON oi.order_id = o.id
                     WHERE o.branch_id = b.id AND ${realSaleSql('o')}), 0) as total_sales
         FROM branches b
         LEFT JOIN inventory inv ON b.id = inv.branch_id
         GROUP BY b.id, b.name, b.code, b.type`
      ),
      query<any[]>(recentOrdersSql, salesParams),
      query<any[]>(
        `SELECT
           COALESCE(SUM(CASE WHEN is_featured = 1 THEN 1 ELSE 0 END), 0) as trending_count,
           COALESCE(SUM(CASE WHEN is_hot = 1 THEN 1 ELSE 0 END), 0) as hot_deals_count
         FROM products WHERE status = 'published'`
      ),
      isSuper
        ? query<any[]>(
            `SELECT id, user_id, user_name, role_name, module, action, record_id,
                    LEFT(new_data_json, 2000) AS new_data_json, created_at
             FROM audit_logs
             ORDER BY id DESC
             LIMIT 6`
          )
        : Promise.resolve([] as any[]),
      cartSummaryPromise,
      topViewedPromise,
      visitorSummaryPromise,
    ]);
  if (inventoryStats[0]) {
    inventoryStats[0].low_stock_count = lowStockRows[0]?.low_stock_count || 0;
  }


  const stats = {
    revenue: Number(salesStats[0]?.total_revenue || 0),
    profit: Number(salesStats[0]?.total_profit || 0),
    orders: Number(salesStats[0]?.total_orders || 0),
    todaySales: Number(todayStats[0]?.today_revenue || 0),
    todayOrders: Number(todayStats[0]?.today_orders || 0),
    todayProfit: Number(todayStats[0]?.today_profit || 0),
    inventoryValue: Number(inventoryStats[0]?.total_inventory_value || 0),
    lowStock: Number(inventoryStats[0]?.low_stock_count || 0),
    pendingRma: Number(rmaStats[0]?.pending_rma || 0),
    rmaCost: Number(rmaStats[0]?.total_rma_cost || 0),
    trendingCount: Number(promoStats[0]?.trending_count || 0),
    hotDealsCount: Number(promoStats[0]?.hot_deals_count || 0),
    branchName: managerBranchId === 2 ? 'Shop 1 (Uttara Flagship)' : managerBranchId === 3 ? 'Shop 2 (Dhanmondi Branch)' : 'All Enterprise Locations',
  };


  const getActionBadgeColor = (action: string) => {
    const a = (action || '').toLowerCase();
    if (a.includes('delete') || a.includes('archive') || a.includes('remove')) {
      return 'bg-rose-50 text-rose-600 border-rose-100 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/20';
    }
    if (a.includes('create') || a.includes('add') || a.includes('insert')) {
      return 'bg-emerald-50 text-emerald-600 border-emerald-100 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/20';
    }
    if (a.includes('toggle') || a.includes('status')) {
      return 'bg-amber-50 text-amber-700 border-amber-100 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/20';
    }
    return 'bg-brand-50 text-brand-700 border-brand-100 dark:bg-brand-500/10 dark:text-brand-300 dark:border-brand-500/20';
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: stats.branchName },
          { label: 'Dashboard' },
        ]}
      />
      {/* Quick actions */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <span className="text-[13px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <Building2 className="w-4 h-4" aria-hidden="true" />
          <span>{stats.branchName}</span>
        </span>

        <div className="flex items-center gap-3">
          <Link
            href="/admin/products/create"
            className="px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-[13px] flex items-center gap-1.5 transition-colors"
          >
            <Package className="w-4 h-4" />
            <span>Add Product</span>
          </Link>
          {features.pos && (
            <Link
              href="/admin/pos"
              className="px-3.5 py-2 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 font-semibold text-[13px] flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Receipt className="w-4 h-4" />
              <span>POS</span>
            </Link>
          )}
          <Link
            href="/admin/landing-products"
            className="px-3.5 py-2 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 font-semibold text-[13px] flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <LayoutTemplate className="w-4 h-4" />
            <span>Landing Products</span>
          </Link>
        </div>
      </div>

      {/* KPI stat cards (real numbers only) */}
      <StatCards stats={stats} />
      <p className="text-[11px] text-slate-400 dark:text-slate-500 -mt-3">
        Revenue &amp; profit count delivered + paid sales only (pending/cancelled/unpaid excluded),
        profit from real purchase cost, “today” in Asia/Dhaka time — same definition as Reports.
      </p>

      {/* Abandoned carts: added to cart, never ordered */}
      <div className="p-5 sm:p-6 bg-white dark:bg-navy-900 border border-slate-200/70 dark:border-slate-800 rounded-xl space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-800 dark:text-white">
              Abandoned carts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Added to cart but no order placed, idle over {ABANDONED_AFTER_MINUTES} minutes.
            </p>
          </div>
          <Link
            href="/admin/abandoned-carts"
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 font-semibold text-[13px] flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <span>View all carts</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
        <div className="flex items-center gap-6 flex-wrap">
          <div>
            <div className="text-lg font-bold text-slate-900 dark:text-white">
              {cartSummary?.abandonedCount ?? 0}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Abandoned carts</div>
          </div>
          <div>
            <div className="text-lg font-bold text-slate-900 dark:text-white">
              {formatTaka(cartSummary?.abandonedValue ?? 0)}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Potential value</div>
          </div>
          <div>
            <div className="text-lg font-bold text-slate-900 dark:text-white">
              {cartSummary?.activeCount ?? 0}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Active carts (recent)</div>
          </div>
        </div>
        {cartSummary && cartSummary.recent.length > 0 ? (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {cartSummary.recent.map((cart) => (
              <li key={cart.id} className="py-2.5 flex items-center justify-between gap-3 text-[13px]">
                <span className="min-w-0">
                  <span className="font-semibold text-slate-800 dark:text-slate-100">
                    {cart.customerName || 'Guest'}
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {' — '}
                    {cart.items.map((i) => `${i.name} × ${i.quantity}`).join(', ')}
                  </span>
                </span>
                <span className="flex items-center gap-3 flex-shrink-0">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {formatTaka(cart.totalValue)}
                  </span>
                  <span
                    className={
                      cart.status === 'abandoned'
                        ? 'px-2 py-0.5 rounded border text-[11px] font-bold bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30'
                        : 'px-2 py-0.5 rounded border text-[11px] font-bold bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30'
                    }
                  >
                    {cart.status === 'abandoned' ? 'Abandoned' : 'Active'}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-slate-500 dark:text-slate-400">
            No carts tracked yet. When a visitor adds a product to the cart, it appears here.
          </p>
        )}
      </div>

      {/* Visitors + top viewed (visitor_analytics toggle) */}
      {features.visitor_analytics && (
        <>
        {/* Visitors: storefront traffic, staff/bots excluded */}
        <div className="p-5 sm:p-6 bg-white dark:bg-navy-900 border border-slate-200/70 dark:border-slate-800 rounded-xl space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-slate-800 dark:text-white">
                Visitors
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                People who visited the storefront. Staff views and bots are not counted.
              </p>
            </div>
            {features.visitor_analytics && (
              <Link
                href="/admin/visitors"
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 font-semibold text-[13px] flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <span>View visitor analytics</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>
          <div className="flex items-center gap-6 flex-wrap">
            <div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                {(visitorSummary?.visitorsToday ?? 0).toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Visitors today</div>
            </div>
            <div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                {(visitorSummary?.visitors7d ?? 0).toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Visitors last 7 days</div>
            </div>
            <div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                {(visitorSummary?.pageviewsToday ?? 0).toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Page views today</div>
            </div>
            <div>
              <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                {(visitorSummary?.sessionsToday ?? 0).toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Sessions today</div>
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 bg-white dark:bg-navy-900 border border-slate-200/70 dark:border-slate-800 rounded-xl space-y-3">
          <div>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[15px] font-semibold text-slate-800 dark:text-white">
                Top viewed products
              </h2>
              <Link
                href="/admin/product-views"
                className="text-[13px] font-semibold text-brand-600 hover:underline shrink-0"
              >
                View all product views
              </Link>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Customer visits to the product page, last 7 days. Staff views are not counted.
            </p>
          </div>
          {topViewed.length > 0 ? (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {topViewed.map((p) => (
                <li key={p.id} className="py-2.5 flex items-center justify-between gap-3 text-[13px]">
                  <Link
                    href={`/admin/products/${p.id}/edit`}
                    className="font-semibold text-slate-800 dark:text-slate-100 hover:underline min-w-0 truncate"
                  >
                    {p.name}
                  </Link>
                  <span className="flex items-center gap-4 flex-shrink-0 tabular-nums">
                    <span><strong className="text-slate-900 dark:text-white">{p.views7d.toLocaleString()}</strong> <span className="text-slate-500 dark:text-slate-400">views (7d)</span></span>
                    <span className="text-slate-500 dark:text-slate-400">{p.viewsTotal.toLocaleString()} total</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-slate-500 dark:text-slate-400">
              No product views counted yet. When a customer opens a product page, it appears here.
            </p>
          )}
        </div>
        </>
      )}

      {/* Revenue + sales-by-location donut */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2">
          <RevenueChart branchBreakdown={branchBreakdown} totalRevenue={stats.revenue} />
        </div>
        <SalesDonut branchBreakdown={branchBreakdown} />
      </div>

      {/* Storefront Promotion Showcase Control Widget (Trending & Hot Deals) */}
      <div className="p-5 sm:p-6 bg-white dark:bg-navy-900 border border-slate-200/70 dark:border-slate-800 rounded-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
        <div className="space-y-1.5 max-w-xl">
          <h2 className="text-base font-semibold text-slate-800 dark:text-white">
            Homepage trending &amp; hot deals
          </h2>
          <p className="text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Choose which products are marked trending or hot deal in the catalogue; they feature on the storefront homepage.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 px-2">
              <Star className="w-4 h-4 text-slate-400" aria-hidden="true" />
              <div>
                <div className="text-sm font-bold text-slate-800 dark:text-white">{stats.trendingCount} Active</div>
                <div className="text-[11px] text-slate-400">Trending Items</div>
              </div>
            </div>

            <div className="h-8 w-px bg-slate-200 dark:bg-slate-700" />

            <div className="flex items-center gap-2 px-2">
              <Flame className="w-4 h-4 text-slate-400" aria-hidden="true" />
              <div>
                <div className="text-sm font-bold text-slate-800 dark:text-white">{stats.hotDealsCount} Active</div>
                <div className="text-[11px] text-slate-400">Hot Deals</div>
              </div>
            </div>
          </div>

          <Link
            href="/admin/products"
            className="px-3.5 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-[13px] flex items-center gap-1.5 transition-colors"
          >
            <span>Open catalogue</span>
            <ArrowUpRight className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {/* Super Admin Audit Trail & Staff Change Activity Stream (Strictly Super Admin Only) */}
      {isSuper && (
        <div className="p-5 sm:p-6 bg-white dark:bg-navy-900 border border-slate-200/70 dark:border-slate-800 rounded-xl space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-brand-600 dark:text-brand-400" />
                <h2 className="text-[15px] font-semibold text-slate-800 dark:text-white">
                  Staff activity
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Latest audit-log entries: who changed what, where, and when.
              </p>
            </div>

            <Link
              href="/admin/activity-log"
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 font-semibold text-[13px] flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <span>Full audit log</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {recentAuditLogs.length === 0 ? (
            <div className="text-center py-8 text-xs text-slate-500 dark:text-slate-400">
              No system activity logs recorded yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {recentAuditLogs.map((log) => {
                let parsedSummary = '';
                try {
                  const parsed = typeof log.new_data_json === 'string' ? JSON.parse(log.new_data_json) : log.new_data_json;
                  if (parsed && typeof parsed === 'object') {
                    const keys = Object.keys(parsed);
                    parsedSummary = keys.slice(0, 2).map((k) => `${k}: ${String(parsed[k])}`).join(', ');
                  } else if (log.new_data_json) {
                    parsedSummary = String(log.new_data_json);
                  }
                } catch {
                  parsedSummary = String(log.new_data_json || '');
                }

                return (
                  <div
                    key={log.id}
                    className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-[11px] flex items-center justify-center flex-shrink-0">
                          {(log.user_name || 'A').charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <span className="font-bold text-slate-900 dark:text-white text-xs truncate block">
                            {log.user_name || 'System Admin'}
                          </span>
                          <span className="text-[10px] text-slate-400 block">
                            {log.role_name || 'Super Admin'}
                          </span>
                        </div>
                      </div>

                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold border flex-shrink-0 ${getActionBadgeColor(log.action)}`}>
                        {log.action}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-200/60 dark:border-slate-800/60">
                      <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {log.module}
                        </span>
                        {log.record_id && (
                          <span className="font-mono text-[10px] text-slate-400">
                            #{log.record_id}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{new Date(log.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                    </div>

                    {parsedSummary && (
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {parsedSummary}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Two Column: Multi-Branch Comparison & Recent Orders */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Multi-Branch Performance (Requirements 26, 37) */}
        <div className="lg:col-span-6 p-5 sm:p-6 bg-white dark:bg-navy-900 border border-slate-200/70 dark:border-slate-800 rounded-xl space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-slate-800 dark:text-white flex items-center gap-2">
              <Building2 className="w-5 h-5 text-brand-600 dark:text-brand-400" />
              <span>Sales and stock by location</span>
            </h2>
            <Link href="/admin/branches" className="text-xs text-brand-600 dark:text-brand-400 hover:underline font-semibold">
              Manage Locations
            </Link>
          </div>

          <div className="space-y-3">
            {branchBreakdown.map((b) => (
              <div
                key={b.code}
                className="py-3 border-b border-slate-100 dark:border-slate-800 last:border-b-0 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{b.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-400 font-mono font-medium">
                      {b.code}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                    Stock Holding: <strong className="text-slate-800 dark:text-slate-200">{b.stock_units} Units</strong>
                  </span>
                </div>

                <div className="text-right">
                  <span className="text-xs font-bold text-slate-800 dark:text-white block">
                    ৳{Number(b.total_sales).toLocaleString()}
                  </span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500">Total sales</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Quick Operations Links */}
        <div className="lg:col-span-6 p-5 sm:p-6 bg-white dark:bg-navy-900 border border-slate-200/70 dark:border-slate-800 rounded-xl space-y-4">
          <h2 className="text-[15px] font-semibold text-slate-800 dark:text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-brand-600 dark:text-brand-400" />
            <span>Shortcuts</span>
          </h2>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <Link
              href="/admin/products/create"
              className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 block space-y-1 transition-colors group"
            >
              <span className="font-bold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 block transition-colors">
                Add a product
              </span>
              <p className="text-slate-500 dark:text-slate-400 text-[11px]">Specs, price and multi-branch stock.</p>
            </Link>

            <Link
              href="/admin/inventory"
              className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 block space-y-1 transition-colors group"
            >
              <span className="font-bold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 block transition-colors">
                Stock Transfers
              </span>
              <p className="text-slate-500 dark:text-slate-400 text-[11px]">Warehouse to Shop 1 or Shop 2 transfers.</p>
            </Link>

            <Link
              href="/admin/purchases"
              className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 block space-y-1 transition-colors group"
            >
              <span className="font-bold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 block transition-colors">
                Purchases
              </span>
              <p className="text-slate-500 dark:text-slate-400 text-[11px]">Purchase orders and supplier stock.</p>
            </Link>

            {isSuper ? (
              <Link
                href="/admin/activity-log"
                className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 block space-y-1 transition-colors group"
              >
                <span className="font-bold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 block transition-colors">
                  Audit log
                </span>
                <p className="text-slate-500 dark:text-slate-400 text-[11px]">Inspect all admin changes &amp; diffs.</p>
              </Link>
            ) : (
              <Link
                href="/admin/orders"
                className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 block space-y-1 transition-colors group"
              >
                <span className="font-bold text-slate-900 dark:text-white group-hover:text-brand-600 dark:group-hover:text-brand-400 block transition-colors">
                  Customer Orders
                </span>
                <p className="text-slate-500 dark:text-slate-400 text-[11px]">Track invoice statuses &amp; delivery.</p>
              </Link>
            )}
          </div>
        </div>
      </div>


      {/* Top locations + activity timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <TopProducts
          trendingCount={stats.trendingCount}
          hotDealsCount={stats.hotDealsCount}
          branchBreakdown={branchBreakdown}
        />
        <ActivityTimeline logs={recentAuditLogs} />
      </div>

      {/* Recent orders (search / sort / pagination) */}
      <RecentOrdersTable orders={recentOrders} />
    </div>
  );
}
