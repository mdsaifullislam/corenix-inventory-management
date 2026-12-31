import React from 'react';
import { menuAccessDenied } from '@/components/admin/MenuAccessGate';
import Link from 'next/link';
import PageHeader from '@/components/layout/PageHeader';
import {
  getTopPages,
  getVisitorDailySeries,
  getVisitorSummary,
} from '@/lib/visitor-analytics';
import {
  VISITOR_PERIODS,
  pagePathLabel,
  parseVisitorPeriod,
  type VisitorPeriod,
} from '@/lib/visitor-analytics-shared';

export const dynamic = 'force-dynamic';

function periodHref(period: VisitorPeriod): string {
  return period === '30d' ? '/admin/visitors' : `/admin/visitors?period=${period}`;
}

function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export default async function VisitorsPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const menuDenied = await menuAccessDenied(['/admin/visitors']);
  if (menuDenied) return menuDenied;
  const params = await searchParams;
  const period = parseVisitorPeriod(params.period);

  let summary = null as Awaited<ReturnType<typeof getVisitorSummary>> | null;
  let series = null as Awaited<ReturnType<typeof getVisitorDailySeries>> | null;
  let topPages = null as Awaited<ReturnType<typeof getTopPages>> | null;
  let loadError: string | null = null;
  try {
    [summary, series, topPages] = await Promise.all([
      getVisitorSummary(),
      getVisitorDailySeries(30),
      getTopPages(period, 15),
    ]);
  } catch {
    loadError =
      'Could not load visitor analytics. Run scripts/add-visitor-analytics.sql on the database, then restart the server.';
  }

  const days = series ?? [];
  const maxPageviews = Math.max(1, ...days.map((d) => d.pageviews));
  const maxVisitors = Math.max(1, ...days.map((d) => d.visitors));
  const pages = topPages ?? [];
  const maxPageViews = Math.max(1, ...pages.map((p) => p.views));
  const hasTraffic = (summary?.pageviews30d ?? 0) > 0;

  const cards = [
    { label: 'Visitors today', value: summary?.visitorsToday ?? 0, strong: true },
    { label: 'Visitors last 7 days', value: summary?.visitors7d ?? 0, strong: true },
    { label: 'Visitors last 30 days', value: summary?.visitors30d ?? 0, strong: true },
    { label: 'Page views today', value: summary?.pageviewsToday ?? 0 },
    { label: 'Page views last 7 days', value: summary?.pageviews7d ?? 0 },
    { label: 'Page views last 30 days', value: summary?.pageviews30d ?? 0 },
    { label: 'Sessions today', value: summary?.sessionsToday ?? 0 },
    { label: 'Sessions last 7 days', value: summary?.sessions7d ?? 0 },
    { label: 'Sessions last 30 days', value: summary?.sessions30d ?? 0 },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Visitors"
        breadcrumb={[{ label: 'Admin', href: '/admin' }, { label: 'Visitors' }]}
      />
      <p className="text-[13px] text-slate-500 dark:text-slate-400 -mt-3">
        How many people visited the storefront. One visitor is one browser;
        the same person coming back counts once in the 7/30-day visitor
        numbers. Staff views and bots are not counted. Counting starts from
        when this was installed — earlier visits were not recorded.
      </p>

      {loadError ? (
        <div className="p-5 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg text-sm text-amber-800 dark:text-amber-200">
          {loadError}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-4">
            {cards.map((card) => (
              <div
                key={card.label}
                className="p-4 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <div
                  className={`font-bold tabular-nums text-slate-900 dark:text-white ${
                    card.strong ? 'text-2xl' : 'text-lg'
                  }`}
                >
                  {card.value.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {card.label}
                </div>
              </div>
            ))}
          </div>

          <div className="p-5 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
              <h2 className="text-[15px] font-semibold text-slate-800 dark:text-white">
                Last 30 days
              </h2>
              <div className="flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-sm bg-brand-600" />
                  Visitors
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-sm bg-brand-200 dark:bg-brand-600/40" />
                  Page views
                </span>
              </div>
            </div>
            {hasTraffic ? (
              <>
                <div className="flex items-end gap-[3px] h-40">
                  {days.map((d) => (
                    <div
                      key={d.date}
                      className="flex-1 flex items-end gap-[2px] h-full min-w-0"
                      title={`${dayLabel(d.date)} — ${d.visitors.toLocaleString()} visitors, ${d.sessions.toLocaleString()} sessions, ${d.pageviews.toLocaleString()} page views`}
                    >
                      <div
                        className="flex-1 bg-brand-600 rounded-t-sm min-h-[2px]"
                        style={{ height: `${Math.max(1.5, (d.visitors / maxVisitors) * 100)}%` }}
                      />
                      <div
                        className="flex-1 bg-brand-200 dark:bg-brand-600/40 rounded-t-sm min-h-[2px]"
                        style={{ height: `${Math.max(1.5, (d.pageviews / maxPageviews) * 100)}%` }}
                      />
                    </div>
                  ))}
                </div>
                <div className="flex justify-between text-[11px] text-slate-400 dark:text-slate-500 mt-2 tabular-nums">
                  <span>{days.length ? dayLabel(days[0].date) : ''}</span>
                  <span>{days.length ? dayLabel(days[Math.floor(days.length / 2)].date) : ''}</span>
                  <span>{days.length ? `${dayLabel(days[days.length - 1].date)} (today)` : ''}</span>
                </div>
              </>
            ) : (
              <p className="text-[13px] text-slate-500 dark:text-slate-400 py-8 text-center">
                No visits counted yet. When a customer opens the storefront,
                visitors appear here.
              </p>
            )}
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[15px] font-semibold text-slate-800 dark:text-white mr-2">
                Top pages
              </h2>
              {VISITOR_PERIODS.map((p) => (
                <Link
                  key={p.key}
                  href={periodHref(p.key)}
                  className={
                    period === p.key
                      ? 'px-3 py-1.5 rounded-lg bg-brand-600 text-white text-[13px] font-semibold'
                      : 'px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-200 text-[13px] font-semibold hover:bg-slate-50 dark:hover:bg-slate-800'
                  }
                >
                  {p.label}
                </Link>
              ))}
            </div>
            <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-3 font-semibold w-14">Rank</th>
                    <th className="px-4 py-3 font-semibold">Page</th>
                    <th className="px-4 py-3 font-semibold text-right w-32">Page views</th>
                  </tr>
                </thead>
                <tbody>
                  {pages.length === 0 ? (
                    <tr>
                      <td
                        colSpan={3}
                        className="px-4 py-10 text-center text-slate-500 dark:text-slate-400"
                      >
                        No page views in this period yet.
                      </td>
                    </tr>
                  ) : (
                    pages.map((page, i) => (
                      <tr
                        key={page.path}
                        className="border-b border-slate-100 dark:border-slate-800/60"
                      >
                        <td className="px-4 py-3 text-slate-500 dark:text-slate-400 tabular-nums">
                          {i + 1}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900 dark:text-white break-all">
                            {pagePathLabel(page.path)}
                          </div>
                          <div className="mt-1.5 h-1.5 rounded bg-slate-100 dark:bg-slate-800 max-w-md">
                            <div
                              className="h-1.5 rounded bg-brand-600"
                              style={{ width: `${Math.max(2, (page.views / maxPageViews) * 100)}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900 dark:text-white">
                          {page.views.toLocaleString()}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
