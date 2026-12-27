'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { PASSWORD_MIN_LENGTH, validateNewPassword } from '@/lib/password';

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const policyError = validateNewPassword(password);
    if (policyError) {
      setError(policyError);
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match. Please re-enter.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password, confirmPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(data.error || 'Failed to reset password. Please try again later.');
        return;
      }
      setDone(true);
    } catch {
      setError('Failed to reset password. Please try again later.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-white dark:bg-navy-900 rounded-lg border border-slate-200 dark:border-slate-800 p-6">
      <h1 className="text-xl font-bold text-slate-900 dark:text-white mb-2">
        Set a new password
      </h1>

      {done ? (
        <>
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/40 px-4 py-3 text-sm text-green-800 dark:text-green-300 mb-6"
          >
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            <span>Your password has been reset. Sign in with your new password.</span>
          </div>
          <Link
            href="/account"
            className="block w-full text-center py-3 rounded-md bg-green-700 hover:bg-green-800 text-white font-bold text-sm shadow-sm transition-all"
          >
            Sign in
          </Link>
        </>
      ) : !token ? (
        <>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
            This page needs the reset link from your email. The link expires in
            1 hour and can be used once — request a new one if yours has expired.
          </p>
          <Link
            href="/forgot-password"
            className="block w-full text-center py-3 rounded-md bg-green-700 hover:bg-green-800 text-white font-bold text-sm shadow-sm transition-all"
          >
            Request a reset link
          </Link>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
            Choose a new password of at least {PASSWORD_MIN_LENGTH} characters.
          </p>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <div>
              <label
                htmlFor="reset-password"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                New password (min {PASSWORD_MIN_LENGTH} characters) *
              </label>
              <div className="relative">
                <input
                  id="reset-password"
                  type="password"
                  required
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••"
                  className="w-full bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 rounded-md px-4 py-2.5 pl-10 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-green-500 focus:ring-2 focus:ring-green-500/20"
                />
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
              </div>
            </div>
            <div>
              <label
                htmlFor="reset-confirm-password"
                className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Confirm new password *
              </label>
              <div className="relative">
                <input
                  id="reset-confirm-password"
                  type="password"
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••••"
                  className="w-full bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-slate-800 rounded-md px-4 py-2.5 pl-10 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-green-500 focus:ring-2 focus:ring-green-500/20"
                />
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3 pointer-events-none" />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="w-full py-3 rounded-md bg-green-700 hover:bg-green-800 text-white font-bold text-sm shadow-sm transition-all disabled:opacity-50"
            >
              {loading ? 'Resetting…' : 'Reset password'}
            </button>
          </form>
          <p className="mt-6 text-sm text-slate-500 dark:text-slate-400">
            Link expired?{' '}
            <Link href="/forgot-password" className="font-semibold text-green-700 dark:text-green-400 hover:underline">
              Request a new one
            </Link>
          </p>
        </>
      )}
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-navy-950 text-slate-800 dark:text-slate-100 transition-colors">
      <Navbar />
      <main className="flex-1 w-full max-w-md mx-auto px-4 py-10">
        <Suspense fallback={null}>
          <ResetPasswordForm />
        </Suspense>
      </main>
      <Footer />
    </div>
  );
}
