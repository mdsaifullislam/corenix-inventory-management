import { NextRequest, NextResponse } from 'next/server';
import { getAutocompleteSuggestions } from '@/lib/search';

export const dynamic = 'force-dynamic';

// Simple in-memory rate limit: 60 requests/minute per IP. Good enough for a
// single-instance store; swap for a shared store if this ever scales out.
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > RATE_LIMIT;
}

export async function GET(req: NextRequest) {
  try {
    const ip =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'local';
    if (rateLimited(ip)) {
      return NextResponse.json(
        { suggestions: [], didYouMean: null, error: 'Too many requests' },
        { status: 429, headers: { 'Retry-After': '60' } }
      );
    }

    // Sanitize + length-limit the query.
    const raw = new URL(req.url).searchParams.get('q') || '';
    const q = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100);
    if (q.length < 2) {
      return NextResponse.json({ suggestions: [], didYouMean: null });
    }

    const debug = new URL(req.url).searchParams.get('debug') === '1';
    const { suggestions, didYouMean, correctedQuery, correction } =
      await getAutocompleteSuggestions(q, { debug });
    return NextResponse.json(
      {
        suggestions,
        didYouMean,
        correctedQuery,
        ...(debug ? { debug: correction } : {}),
      },
      {
        headers: {
          // Short shared cache: suggestions are near-static per query,
          // but they carry prices, so no stale-while-revalidate tail —
          // 30s is the hard staleness bound.
          'Cache-Control': 'public, max-age=30, s-maxage=30',
        },
      }
    );
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Error' }, { status: 500 });
  }
}
