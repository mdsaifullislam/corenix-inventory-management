import React from 'react';
import { menuAccessDenied } from '@/components/admin/MenuAccessGate';
import Link from 'next/link';
import PageHeader from '@/components/layout/PageHeader';
import { getAbandonedCartSummary, listCartSessions } from '@/lib/cart-tracking';
import {
  ABANDONED_AFTER_MINUTES,
  cartStatusLabel,
  type CartSessionStatus,
} from '@/lib/cart-tracking-shared';
import { formatTaka } from '@/lib/pricing';

export const dynamic = 'force-dynamic';

const FILTERS: Array<{ key: CartSessionStatus | 'all'; label: string }> = [
  { key: 'all', label: 'All carts' },
  { key: 'abandoned', label: 'Abandoned' },
  { key: 'active', label: 'Active' },
  { key: 'converted', label: 'Converted' },
];

function statusBadge(status: CartSessionStatus): string {
  switch (status) {
    case 'abandoned':
      return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30';
    case 'active':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30';
    case 'converted':
      return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
    default:
      return 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
  }
}

function timeAgo(value: string): string {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '—';
  const mins = Math.max(0, Math.round((Date.now() - then) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default async function AbandonedCartsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const menuDenied = await menuAccessDenied(['/admin/abandoned-carts']);
  if (menuDenied) return menuDenied;
  const params = await searchParams;
  const status = (FILTERS.some((f) => f.key === params.status)
    ? params.status
    : 'all') as CartSessionStatus | 'all';

  let summary = null as Awaited<ReturnType<typeof getAbandonedCartSummary>> | null;
  let carts: Awaited<ReturnType<typeof listCartSessions>> = [];
  let loadError: string | null = null;
  try {
    [summary, carts] = await Promise.all([
      getAbandonedCartSummary(),
      listCartSessions({ status, limit: 100 }),
    ]);
  } catch (e: any) {
    loadError =
      'Could not load cart sessions. Run scripts/add-cart-tracking.sql on the database, then restart the server.';
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Abandoned Carts"
        breadcrumb={[
          { label: 'Admin', href: '/admin' },
          { label: 'Abandoned Carts' },
        ]}
      />
      <p className="text-[13px] text-slate-500 dark:text-slate-400 -mt-3">
        Customers who added products to the cart. A cart counts as abandoned when it still
        holds items, no order was placed, and the last cart activity was over{' '}
        {ABANDONED_AFTER_MINUTES} minutes ago. Guest carts show as “Guest” — contact details
        appear when the customer was logged in.
      </p>

      {loadError ? (
        <div className="p-5 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg text-sm text-amber-800 dark:text-amber-200">
          {loadError}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Abandoned carts', value: String(summary?.abandonedCount ?? 0) },
              { label: 'Abandoned value', value: formatTaka(summary?.abandonedValue ?? 0) },
              { label: 'Active carts (recent)', value: String(summary?.activeCount ?? 0) },
              { label: 'Converted carts', value: String(summary?.convertedCount ?? 0) },
            ].map((card) => (
              <div
                key={card.label}
                className="p-4 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <div className="text-lg font-bold text-slate-900 dark:text-white">{card.value}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{card.label}</div>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {FILTERS.map((f) => (
              <Link
                key={f.key}
                href={f.key === 'all' ? '/admin/abandoned-carts' : `/admin/abandoned-carts?status=${f.key}`}
                className={
                  status === f.key
                    ? 'px-3 py-1.5 rounded-lg bg-brand-600 text-white text-[13px] font-semibold'
                    : 'px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 text-[13px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800'
                }
              >
                {f.label}
              </Link>
            ))}
          </div>

          <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3 font-semibold">Customer</th>
                  <th className="px-4 py-3 font-semibold">Items in cart</th>
                  <th className="px-4 py-3 font-semibold text-right">Value</th>
                  <th className="px-4 py-3 font-semibold">Last activity</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {carts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                      No carts here yet. When a visitor adds a product to the cart, it will
                      appear on this page.
                    </td>
                  </tr>
                ) : (
                  carts.map((cart) => (
                    <tr key={cart.id} className="border-b border-slate-100 dark:border-slate-800/60 align-top">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {cart.customerName || 'Guest'}
                        </div>
                        {cart.customerPhone && (
                          <div className="text-xs text-slate-500 dark:text-slate-400">{cart.customerPhone}</div>
                        )}
                        {cart.customerEmail && (
                          <div className="text-xs text-slate-500 dark:text-slate-400">{cart.customerEmail}</div>
                        )}
                        {cart.identityType === 'staff' && (
                          <div className="text-[11px] text-slate-400">Staff account</div>
                        )}
                        {!cart.customerName && (
                          <div className="text-[11px] text-slate-400">Not logged in</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <ul className="space-y-1">
                          {cart.items.map((item, i) => (
                            <li key={i} className="text-slate-700 dark:text-slate-200">
                              {item.slug ? (
                                <Link href={`/${item.slug}`} className="hover:underline">
                                  {item.name}
                                </Link>
                              ) : (
                                item.name
                              )}{' '}
                              <span className="text-slate-400">× {item.quantity}</span>{' '}
                              <span className="text-slate-500 dark:text-slate-400">
                                ({formatTaka(item.unitPrice)})
                              </span>
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {formatTaka(cart.totalValue)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-slate-700 dark:text-slate-200">{timeAgo(cart.lastActivityAt)}</div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(cart.lastActivityAt).toLocaleString('en-GB', {
                            timeZone: 'Asia/Dhaka',
                            day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
                          })}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          title={cartStatusLabel(cart.status)}
                          className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold capitalize ${statusBadge(cart.status)}`}
                        >
                          {cart.status}
                        </span>
                        {cart.convertedOrderId && (
                          <div className="text-[11px] text-slate-400 mt-1">
                            Order #{cart.convertedOrderId}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
