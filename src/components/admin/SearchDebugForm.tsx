'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Search, Loader2, ArrowRight, CheckCircle2, AlertCircle } from 'lucide-react';

interface TokenCorrection {
  original: string;
  corrected: string;
  confidence: number;
  method: string;
  alternatives: Array<{ word: string; score: number }>;
}

interface DebugResult {
  suggestions: Array<any>;
  didYouMean: string | null;
  correctedQuery: string;
  debug?: {
    original: string;
    correctedQuery: string;
    tokens: string[];
    corrections: TokenCorrection[];
    wasCorrected: boolean;
    suggestions: string[];
    maxPrice?: number;
    minPrice?: number;
    sortHint?: string;
  };
}

export default function SearchDebugForm({ initialQuery = '' }: { initialQuery?: string }) {
  const [q, setQ] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<DebugResult | null>(null);

  const run = useCallback(async (query: string) => {
    const text = query.trim();
    if (text.length < 2) {
      setError('Type at least 2 characters.');
      setResult(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/search/suggestions?q=${encodeURIComponent(text)}&debug=1`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Debug request failed');
      setResult(data);
    } catch (e: any) {
      setError(e.message || 'Debug request failed');
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialQuery) setQ(initialQuery);
    if (initialQuery.trim().length >= 2) run(initialQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  const d = result?.debug;

  return (
    <div className="paces-card p-5 sm:p-6">
      <h2 className="text-base font-bold flex items-center gap-2">
        <Search className="w-5 h-5" /> Search Debug
      </h2>
      <p className="text-[13px] opacity-70 mt-1">
        Type any query to see exactly how it is corrected, token by token, with confidence scores.
      </p>

      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(q);
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. asas, corseir keybord, ল্যাপটপ, laptop under 80000"
          className="paces-input flex-1"
          aria-label="Query to debug"
        />
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold text-white disabled:opacity-60"
          style={{ background: 'var(--pa-primary)' }}
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
          Debug
        </button>
      </form>

      {error && (
        <p className="mt-3 text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--pa-danger)' }}>
          <AlertCircle className="w-4 h-4" /> {error}
        </p>
      )}

      {result && d && (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono px-2 py-1 rounded bg-slate-100 dark:bg-slate-800">{d.original}</span>
            <ArrowRight className="w-4 h-4 opacity-50" />
            <span className="font-mono font-bold px-2 py-1 rounded" style={{ background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }}>
              {d.correctedQuery}
            </span>
            {d.wasCorrected ? (
              <span className="paces-badge" style={{ background: 'var(--pa-warning-soft)', color: 'var(--pa-warning)' }}>Corrected</span>
            ) : (
              <span className="paces-badge" style={{ background: 'var(--pa-success-soft)', color: 'var(--pa-success)' }}>
                <CheckCircle2 className="w-3 h-3 inline" /> No correction needed
              </span>
            )}
            {d.maxPrice ? <span className="paces-badge">Max price ৳{d.maxPrice.toLocaleString()}</span> : null}
            {d.minPrice ? <span className="paces-badge">Min price ৳{d.minPrice.toLocaleString()}</span> : null}
            {d.sortHint ? <span className="paces-badge">Sort: price low → high</span> : null}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left border-b" style={{ borderColor: 'var(--pa-border)' }}>
                  <th className="py-2 pe-3 paces-label">Typed</th>
                  <th className="py-2 pe-3 paces-label">Corrected to</th>
                  <th className="py-2 pe-3 paces-label">Method</th>
                  <th className="py-2 pe-3 paces-label">Confidence</th>
                  <th className="py-2 paces-label">Alternatives</th>
                </tr>
              </thead>
              <tbody>
                {d.corrections.map((c, i) => (
                  <tr key={i} className="border-b last:border-0" style={{ borderColor: 'var(--pa-border)' }}>
                    <td className="py-2 pe-3 font-mono">{c.original}</td>
                    <td className="py-2 pe-3 font-bold">{c.corrected}</td>
                    <td className="py-2 pe-3"><span className="paces-badge">{c.method}</span></td>
                    <td className="py-2 pe-3">
                      <span className="inline-flex items-center gap-2">
                        <span className="inline-block h-1.5 w-16 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                          <span
                            className="block h-full rounded-full"
                            style={{
                              width: `${Math.round(c.confidence * 100)}%`,
                              background: c.confidence >= 0.6 ? 'var(--pa-success)' : 'var(--pa-warning)',
                            }}
                          />
                        </span>
                        {Math.round(c.confidence * 100)}%
                      </span>
                    </td>
                    <td className="py-2 text-[13px] opacity-70">
                      {c.alternatives.length
                        ? c.alternatives.map((a) => `${a.word} (${Math.round(a.score * 100)}%)`).join(', ')
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="text-sm space-y-1">
            <p>
              <span className="font-bold">Did you mean:</span>{' '}
              {result.didYouMean || d.suggestions.join(', ') || '—'}
            </p>
            <p>
              <span className="font-bold">Suggestions returned:</span> {result.suggestions.length}
              {result.suggestions.length > 0 && (
                <span className="opacity-70"> — {result.suggestions.map((s: any) => s.name || s.title || s.label).filter(Boolean).join(' · ')}</span>
              )}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
