'use client';

import React, { useEffect, useState } from 'react';
import { Lock, Loader2, LockOpen } from 'lucide-react';
import DbTablesViewer from './DbTablesViewer';

/**
 * Password gate in front of the Database Tables viewer. Checks unlock
 * status on mount (no data renders before that), shows a lock screen
 * until the password is accepted, then the viewer with a Lock button.
 */
export default function DbTablesGate() {
  const [state, setState] = useState<'checking' | 'locked' | 'unlocked'>('checking');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/admin/db-tables/unlock')
      .then((r) => r.json())
      .then((d) => setState(d.unlocked ? 'unlocked' : 'locked'))
      .catch(() => setState('locked'));
  }, []);

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/db-tables/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Wrong password.');
      setPassword('');
      setState('unlocked');
    } catch (err: any) {
      setError(err.message || 'Wrong password.');
    } finally {
      setBusy(false);
    }
  }

  async function lock() {
    await fetch('/api/admin/db-tables/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lock: true }),
    }).catch(() => {});
    setState('locked');
  }

  if (state === 'checking') {
    return (
      <div className="paces-card flex items-center justify-center gap-2 p-10 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> Checking…
      </div>
    );
  }

  if (state === 'locked') {
    return (
      <div className="flex justify-center py-10">
        <form onSubmit={unlock} className="paces-card w-full max-w-sm p-6 text-center">
          <span
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-full"
            style={{ background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }}
          >
            <Lock className="h-5 w-5" />
          </span>
          <h2 className="mt-3 text-base font-bold">Database Tables is locked</h2>
          <p className="mt-1 text-[13px] opacity-70">
            Enter the password to view database tables. Unlock lasts 2 hours.
          </p>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            autoFocus
            className="paces-input mt-4 w-full text-center"
            aria-label="Database Tables password"
          />
          {error && (
            <p className="mt-2 text-sm font-semibold" style={{ color: 'var(--pa-danger)' }}>
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || !password}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
            style={{ background: 'var(--pa-primary)' }}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LockOpen className="h-4 w-4" />}
            Unlock
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={lock}
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold"
          style={{ borderColor: 'var(--pa-border)' }}
        >
          <Lock className="h-3.5 w-3.5" /> Lock
        </button>
      </div>
      <DbTablesViewer />
    </div>
  );
}
