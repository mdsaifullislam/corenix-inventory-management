'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AdminShell from '@/components/layout/AdminShell';
import { ADMIN_THEME_SCRIPT } from '@/components/layout/theme-script';
import '@/styles/themes/tokens.css';
import '@/styles/themes/skins.css';
import { ShieldAlert, RefreshCw } from 'lucide-react';
import { fetchAuthSession } from '@/lib/auth-session-client';

export default function AdminLayoutClient({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  // If this browser session already verified staff access once, show the
  // dashboard immediately and re-verify in the background — the blocking
  // "Verifying Admin Access" spinner on every load made the whole admin
  // feel laggy. (Server-side middleware + the server layout menu gate guard
  // every admin route; this check is a UX gate only.)
  const [authChecking, setAuthChecking] = useState(true);
  const [isStaff, setIsStaff] = useState(false);

  useEffect(() => {
    let isMounted = true;
    // Fast path: this browser session verified staff access before —
    // show the dashboard right away; the fetch below still re-verifies
    // and redirects if the session has actually expired.
    try {
      if (sessionStorage.getItem('bytex_admin_ok') === '1') {
        setIsStaff(true);
        setAuthChecking(false);
      }
    } catch {}
    async function verifyAdminAccess() {
      try {
        const data = await fetchAuthSession();

        if (!isMounted) return;

        if (data.authenticated && data.userType === 'staff' && data.user) {
          try {
            sessionStorage.setItem('bytex_admin_ok', '1');
          } catch {}
          setIsStaff(true);
          setAuthChecking(false);
        } else {
          try {
            sessionStorage.removeItem('bytex_admin_ok');
          } catch {}
          setIsStaff(false);
          setAuthChecking(false);
          router.replace('/account?mode=login&error=admin_access_required');
        }
      } catch (err) {
        if (!isMounted) return;
        // A network hiccup during a background re-check must not kick a
        // session-verified staff member back to the spinner.
        let cachedOk = false;
        try {
          cachedOk = sessionStorage.getItem('bytex_admin_ok') === '1';
        } catch {}
        if (cachedOk) {
          setAuthChecking(false);
          return;
        }
        setIsStaff(false);
        setAuthChecking(false);
        router.replace('/account?mode=login&error=admin_access_required');
      }
    }

    verifyAdminAccess();
    return () => {
      isMounted = false;
    };
  }, [router]);

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#f5f6f8] dark:bg-navy-950 flex flex-col items-center justify-center p-4 text-slate-700 dark:text-white">
        <div className="flex flex-col items-center gap-3 p-6 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/70 dark:border-slate-800 shadow-[0_1px_2px_rgba(16,24,40,0.05)]">
          <RefreshCw className="w-6 h-6 text-brand-600 animate-spin" />
          <p className="text-[13px] font-medium text-slate-500 dark:text-slate-300">Checking admin access…</p>
        </div>
      </div>
    );
  }

  if (!isStaff) {
    return (
      <div className="min-h-screen bg-[#f5f6f8] dark:bg-navy-950 flex flex-col items-center justify-center p-4 text-slate-700 dark:text-white">
        <div className="flex flex-col items-center gap-3 p-6 rounded-xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 max-w-sm text-center">
          <ShieldAlert className="w-8 h-8 text-red-600 dark:text-red-400" aria-hidden="true" />
          <h2 className="text-sm font-bold text-slate-800 dark:text-white">Access restricted</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            This administration portal is strictly restricted to authorized CORENIX staff members. Redirecting to login...
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Pre-paint admin theme (skin/scheme/layout) — no flash. */}
      <script dangerouslySetInnerHTML={{ __html: ADMIN_THEME_SCRIPT }} suppressHydrationWarning />
      <AdminShell>{children}</AdminShell>
    </>
  );
}
