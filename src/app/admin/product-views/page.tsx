import React from 'react';
import { menuAccessDenied } from '@/components/admin/MenuAccessGate';
import Link from 'next/link';
import PageHeader from '@/components/layout/PageHeader';
import { getProductViewsSummary, listProductViews } from '@/lib/product-views';
import {
  PRODUCT_VIEW_PERIODS,
  parseProductViewPeriod,
  type ProductViewPeriod,
} from '@/lib/product-views-shared';

export const dynamic = 'force-dynamic';

function pageHref(period: ProductViewPeriod, q: string, page: number): string {
  const sp = new URLSearchParams();
  if (period !== '7d') sp.set('period', period);
  if (q) sp.set('q', q);
  if (page > 1) sp.set('page', String(page));
  const qs = sp.toString();
  return qs ? `/admin/product-views?${qs}` : '/admin/product-views';
}

export default async function ProductViewsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; q?: string; page?: string }>;
}) {
  const menuDenied = await menuAccessDenied(['/admin/product-views']);
  if (menuDenied) return menuDenied;
  const params = await searchParams;
  const period = parseProductViewPeriod(params.period);
  const q = (params.q || '').trim();

  let summary = null as Awaited<ReturnType<typeof getProductViewsSummary>> | null;
  let list = null as Awaited<ReturnType<typeof listProductViews>> | null;
  let loadError: string | null = null;
  try {
    [summary, list] = await Promise.all([
      getProductViewsSummary(),
      listProductViews({ period, q, page: params.page, limit: 25 }),
    ]);
  } catch {
    loadError =
      'Could not load product views. Run scripts/add-product-views.sql on the database, then restart the server.';
  }

  const rows = list?.rows ?? [];
  const rankStart = list ? (list.page - 1) * list.limit : 0;
  const periodLabel =
    PRODUCT_VIEW_PERIODS.find((p) => p.key === period)?.label.toLowerCase() ?? '';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Product Views"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Product Views' },
        ]}
      />
      <p className="text-[13px] text-slate-500 dark:text-slate-400 -mt-3">
        How many times each product page was viewed by customers. Staff views are not
        counted, and one visitor counts once per product every 30 minutes, so refreshes
        do not inflate the numbers.
      </p>

      {loadError ? (
        <div className="p-5 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg text-sm text-amber-800 dark:text-amber-200">
          {loadError}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              { label: 'Views today', value: summary?.today ?? 0 },
              { label: 'Views last 7 days', value: summary?.last7d ?? 0 },
              { label: 'Views last 30 days', value: summary?.last30d ?? 0 },
              { label: 'Views all time', value: summary?.allTime ?? 0 },
              { label: 'Products viewed', value: summary?.productsViewed ?? 0 },
            ].map((card) => (
              <div
                key={card.label}
                className="p-4 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <div className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                  {card.value.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {card.label}
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[13px] text-slate-500 dark:text-slate-400 mr-1">
              Rank by
            </span>
            {PRODUCT_VIEW_PERIODS.map((p) => (
              <Link
                key={p.key}
                href={pageHref(p.key, q, 1)}
                className={
                  period === p.key
                    ? 'px-3 py-1.5 rounded-lg bg-brand-600 text-white text-[13px] font-semibold'
                    : 'px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 text-[13px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800'
                }
              >
                {p.label}
              </Link>
            ))}
            <form method="get" action="/admin/product-views" className="flex items-center gap-2 ml-auto">
              {period !== '7d' && <input type="hidden" name="period" value={period} />}
              <input
                type="search"
                name="q"
                defaultValue={q}
                placeholder="Search product, SKU, brand…"
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-navy-900 text-[13px] text-slate-800 dark:text-slate-100 w-56"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 text-[13px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Search
              </button>
              {q && (
                <Link
                  href={pageHref(period, '', 1)}
                  className="text-[13px] text-slate-500 dark:text-slate-400 hover:underline"
                >
                  Clear
                </Link>
              )}
            </form>
          </div>

          <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3 font-semibold w-14">Rank</th>
                  <th className="px-4 py-3 font-semibold">Product</th>
                  <th className="px-4 py-3 font-semibold">Category / Brand</th>
                  <th className="px-4 py-3 font-semibold text-right">Today</th>
                  <th className="px-4 py-3 font-semibold text-right">7 days</th>
                  <th className="px-4 py-3 font-semibold text-right">30 days</th>
                  <th className="px-4 py-3 font-semibold text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                    >
                      {q
                        ? `No product matches “${q}”.`
                        : 'No products yet. When a customer opens a product page, its views appear here.'}
                    </td>
                  </tr>
                ) : (
                  rows.map((row, i) => (
                    <tr
                      key={row.id}
                      className="border-b border-slate-100 dark:border-slate-800/60 align-middle"
                    >
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400 tabular-nums">
                        {rankStart + i + 1}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {row.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={row.image}
                              alt=""
                              loading="lazy"
                              className="h-10 w-10 shrink-0 object-contain rounded border border-slate-100 dark:border-slate-800 bg-white"
                            />
                          ) : (
                            <div className="h-10 w-10 shrink-0 rounded border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800" />
                          )}
                          <div className="min-w-0">
                            <Link
                              href={`/admin/products/${row.id}/edit`}
                              className="font-semibold text-slate-900 dark:text-white hover:underline"
                            >
                              {row.name}
                            </Link>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {row.sku ? `SKU: ${row.sku}` : 'No SKU'}
                              {row.status !== 'published' && (
                                <span className="ml-2 capitalize">({row.status})</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                        <div>{row.categoryName || '—'}</div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {row.brandName || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-slate-200">
                        {row.viewsToday.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-slate-200">
                        {row.views7d.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-slate-200">
                        {row.views30d.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900 dark:text-white">
                        {row.viewsTotal.toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {list && list.total > 0 && (
            <div className="flex items-center justify-between gap-3 flex-wrap text-[13px] text-slate-500 dark:text-slate-400">
              <span>
                Showing {rankStart + 1}–{rankStart + rows.length} of{' '}
                {list.total.toLocaleString()} products, ranked by {periodLabel}
              </span>
              {list.totalPages > 1 && (
                <span className="flex items-center gap-2">
                  {list.page > 1 && (
                    <Link
                      href={pageHref(period, q, list.page - 1)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Previous
                    </Link>
                  )}
                  <span className="tabular-nums">
                    Page {list.page} of {list.totalPages}
                  </span>
                  {list.page < list.totalPages && (
                    <Link
                      href={pageHref(period, q, list.page + 1)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Next
                    </Link>
                  )}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
