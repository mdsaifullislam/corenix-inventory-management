'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import {
  SESSION_ID_STORAGE_KEY,
  VISITOR_ID_STORAGE_KEY,
  isTrackablePath,
} from '@/lib/visitor-analytics-shared';
import { useFeatures } from '@/components/FeatureProvider';

function randomId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  }
}

function storedId(storage: Storage, key: string): string {
  let id = storage.getItem(key);
  if (!id) {
    id = randomId();
    storage.setItem(key, id);
  }
  return id;
}

/**
 * Counts one storefront page view per route change (Admin → Visitors).
 * Visitor id lives in localStorage (unique visitor), session id in
 * sessionStorage (one browsing session). Admin pages never fire;
 * staff/bot exclusion happens server-side. Fire-and-forget.
 */
export default function PageViewBeacon() {
  const pathname = usePathname();
  const features = useFeatures();
  const lastSentRef = useRef<{ path: string; at: number } | null>(null);

  useEffect(() => {
    if (!features.visitor_analytics || !pathname || !isTrackablePath(pathname)) return;
    // React strict-mode double effects / instant remounts would count
    // the same page twice; a real re-visit seconds later still counts.
    const now = Date.now();
    const last = lastSentRef.current;
    if (last && last.path === pathname && now - last.at < 2000) return;
    lastSentRef.current = { path: pathname, at: now };

    let visitorId: string;
    let sessionId: string;
    try {
      visitorId = storedId(window.localStorage, VISITOR_ID_STORAGE_KEY);
      sessionId = storedId(window.sessionStorage, SESSION_ID_STORAGE_KEY);
    } catch {
      // Storage blocked (private mode etc.) — count as a one-off visit.
      visitorId = randomId();
      sessionId = randomId();
    }

    fetch('/api/analytics/pageview', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: pathname, visitorId, sessionId }),
    }).catch(() => {});
  }, [pathname, features.visitor_analytics]);

  return null;
}
