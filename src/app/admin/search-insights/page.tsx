import React from 'react';
import { menuAccessDenied } from '@/components/admin/MenuAccessGate';
import Link from 'next/link';
import { query } from '@/lib/db';
import { ensureSearchIndexes } from '@/lib/search';
import { Search, AlertCircle, SpellCheck, ExternalLink } from 'lucide-react';
import SearchDebugForm from '@/components/admin/SearchDebugForm';

export const dynamic = 'force-dynamic';

/**
 * Search Insights: top failed (zero-result) and auto-corrected queries
 * from the last 7 days, so aliases/synonyms can be added where shoppers
 * actually stumble. Data comes from search_analytics, written by the
 * search engine on every /search request.
 */
export default async function AdminSearchInsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const menuDenied = await menuAccessDenied(['/admin/search-insights']);
  if (menuDenied) return menuDenied;
  const debugQuery = (await searchParams).q || '';
  await ensureSearchIndexes().catch(() => false);

  let failed: any[] = [];
  let corrected: any[] = [];
  try {
    failed = await query<any[]>(
      `SELECT query, COUNT(*) AS searches, MAX(last_searched_at) AS last_at
       FROM search_analytics
       WHERE zero_results = 1
         AND last_searched_at >= CURRENT_TIMESTAMP - INTERVAL '7 days'
       GROUP BY query
       ORDER BY last_at DESC, searches DESC
       LIMIT 50`
    );
  } catch {
    failed = [];
  }
  try {
    corrected = await query<any[]>(
      `SELECT query, corrected_query, COUNT(*) AS searches, MAX(last_searched_at) AS last_at
       FROM search_analytics
       WHERE was_corrected = 1 AND corrected_query IS NOT NULL
         AND last_searched_at >= CURRENT_TIMESTAMP - INTERVAL '7 days'
       GROUP BY query, corrected_query
       ORDER BY last_at DESC, searches DESC
       LIMIT 50`
    );
  } catch {
    corrected = [];
  }

  return (
    <div className="space-y-6">
      <div>
        <span className="text-xs font-bold uppercase tracking-wide text-brand-400">
          Search Quality
        </span>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Search Insights
        </h1>
        <p className="text-xs text-slate-400 mt-1">
          Top failed and auto-corrected searches from the last 7 days. Add
          recurring terms to{' '}
          <code className="font-mono">src/lib/search/aliases.json</code> so
          they resolve instantly next time.
        </p>
      </div>

      <SearchDebugForm initialQuery={debugQuery} />

      <div className="p-6 rounded-xl bg-navy-900 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400" />
            <span>Zero-Result Queries</span>
          </h2>
          <span className="text-xs text-slate-400">{failed.length} queries</span>
        </div>
        {failed.length === 0 ? (
          <p className="text-xs text-slate-400">
            No zero-result searches in the last 7 days.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400 font-bold uppercase tracking-wide">
                  <th className="py-3 px-4">Query</th>
                  <th className="py-3 px-4 text-center">Searches</th>
                  <th className="py-3 px-4">Last Searched</th>
                  <th className="py-3 px-4 text-center">Try</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {failed.map((row: any, i: number) => (
                  <tr key={i} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                      {row.query}
                    </td>
                    <td className="py-3 px-4 text-center">{Number(row.searches)}</td>
                    <td className="py-3 px-4 text-slate-400">
                      {row.last_at ? new Date(row.last_at).toLocaleString() : '-'}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <Link
                        href={`/admin/search-insights?q=${encodeURIComponent(row.query)}`}
                        className="inline-flex items-center gap-1 text-brand-400 hover:underline font-semibold"
                      >
                        <Search className="w-3.5 h-3.5" /> Debug
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="p-6 rounded-xl bg-navy-900 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <SpellCheck className="w-4 h-4 text-emerald-400" />
            <span>Auto-Corrected Queries</span>
          </h2>
          <span className="text-xs text-slate-400">{corrected.length} queries</span>
        </div>
        {corrected.length === 0 ? (
          <p className="text-xs text-slate-400">
            No corrected searches in the last 7 days.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400 font-bold uppercase tracking-wide">
                  <th className="py-3 px-4">Typed</th>
                  <th className="py-3 px-4">Corrected To</th>
                  <th className="py-3 px-4 text-center">Searches</th>
                  <th className="py-3 px-4">Last Searched</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {corrected.map((row: any, i: number) => (
                  <tr key={i} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-3 px-4 text-slate-400 line-through">{row.query}</td>
                    <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                      {row.corrected_query}
                    </td>
                    <td className="py-3 px-4 text-center">{Number(row.searches)}</td>
                    <td className="py-3 px-4 text-slate-400">
                      {row.last_at ? new Date(row.last_at).toLocaleString() : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
