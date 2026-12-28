'use client';

/**
 * Shared client-side /api/auth/me fetch for the admin shell.
 *
 * The admin layout, shell and several admin pages each asked for the
 * session on mount, so one admin page load fired 2-3 identical
 * requests (each a staff DB lookup server-side; staff sessions are
 * deliberately never cached there so RBAC edits apply immediately).
 * Concurrent callers now share one in-flight request, and the result
 * is memoised for 2s so the layout -> shell -> page mount sequence
 * reuses it too. That is strictly fresher than the endpoint's own
 * `private, max-age=5` HTTP cache, and any later mount re-verifies
 * against the server exactly as before.
 */

export interface AuthSession {
  authenticated: boolean;
  userType: 'staff' | 'customer' | null;
  user: any | null;
}

const MEMO_MS = 2000;

let inFlight: Promise<AuthSession> | null = null;
let memo: { at: number; session: AuthSession } | null = null;

export function fetchAuthSession(): Promise<AuthSession> {
  if (memo && Date.now() - memo.at < MEMO_MS) {
    return Promise.resolve(memo.session);
  }
  if (inFlight) return inFlight;
  inFlight = fetch('/api/auth/me')
    .then((res) => res.json() as Promise<AuthSession>)
    .then((session) => {
      // Only memoise a verified staff session: an unauthenticated
      // result must never be replayed after a fast login redirect.
      // (Logout does a full page load, clearing this module state.)
      if (session.authenticated && session.userType === 'staff') {
        memo = { at: Date.now(), session };
      }
      return session;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
