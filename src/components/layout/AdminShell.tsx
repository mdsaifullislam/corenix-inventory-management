'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Sidebar, { type SidebarUser } from './Sidebar';
import Topbar from './Topbar';
import AdminFooter from './AdminFooter';
import AdminEventAlerts from '@/components/admin/AdminEventAlerts';
import { applyThemeToDocument, useAdminTheme } from '@/lib/theme-store';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { ALL_MENU_HREFS, roleFlagsFromUser } from './menu';
import { firstAllowedHref, isAdminPathAllowed } from '@/lib/menu-access-shared';
import { useFeatures } from '@/components/FeatureProvider';
import { featureForPath, FEATURE_LABELS } from '@/lib/feature-routes';
import { fetchAuthSession } from '@/lib/auth-session-client';
import { Settings2 } from 'lucide-react';

// Lazy-load the customizer panel so it never bloats the initial admin
// bundle. It is only mounted once first opened (gear button below), so
// its chunk is not even fetched on a normal admin page load.
const ThemeCustomizer = dynamic(() => import('./ThemeCustomizer'), { ssr: false });
const preloadThemeCustomizer = () => {
  void import('./ThemeCustomizer');
};

export default function AdminShell({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SidebarUser & { email?: string } | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const sidebarSize = useAdminTheme((s) => s.sidebarSize);
  const layoutWidth = useAdminTheme((s) => s.layoutWidth);
  const layoutPosition = useAdminTheme((s) => s.layoutPosition);
  const scheme = useAdminTheme((s) => s.scheme);
  const setTheme = useAdminTheme((s) => s.set);
  const pathname = usePathname() || '/admin';
  const customizerOpen = useAdminTheme((s) => s.customizerOpen);
  const setCustomizerOpen = useAdminTheme((s) => s.setCustomizerOpen);
  const [customizerMounted, setCustomizerMounted] = useState(false);
  useEffect(() => {
    if (customizerOpen) setCustomizerMounted(true);
  }, [customizerOpen]);
  const features = useFeatures();
  const pathFeature = featureForPath(pathname);
  const featureDisabled = pathFeature && !features[pathFeature] ? pathFeature : null;

  useEffect(() => {
    fetchAuthSession()
      .then((data) => {
        if (data.authenticated && data.userType === 'staff' && data.user) setUser(data.user);
      })
      .catch(() => {});
  }, []);

  // Apply persisted theme on mount; follow OS changes in `system` scheme;
  // restore storefront light defaults when leaving the admin.
  useEffect(() => {
    applyThemeToDocument(useAdminTheme.getState());
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (useAdminTheme.getState().scheme === 'system') {
        applyThemeToDocument(useAdminTheme.getState());
        useAdminTheme.setState({
          resolvedScheme: mq.matches ? 'dark' : 'light',
        });
      }
    };
    mq.addEventListener?.('change', onChange);
    return () => {
      mq.removeEventListener?.('change', onChange);
      const root = document.documentElement;
      root.classList.remove('dark');
      root.classList.add('light');
      root.setAttribute('data-theme', 'light');
      root.dir = 'ltr';
    };
  }, []);

  const toggleSidebar = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setMobileOpen((v) => !v);
      return;
    }
    if (sidebarSize === 'offcanvas') {
      setMobileOpen((v) => !v);
    } else if (sidebarSize === 'condensed' || sidebarSize === 'compact' || sidebarSize === 'on-hover') {
      setTheme({ sidebarSize: 'default' });
    } else {
      setTheme({ sidebarSize: 'condensed' });
    }
  };

  const boxed = layoutWidth === 'boxed';
  const fixed = layoutPosition === 'fixed';

  return (
    <div
      className="paces-admin fixed inset-0 flex h-dvh max-h-dvh overflow-hidden text-sm"
      style={{ background: 'var(--pa-bg)', color: 'var(--pa-text)' }}
      suppressHydrationWarning
    >
      <div
        className={`mx-auto flex w-full ${boxed ? 'max-w-[1440px]' : ''} ${
          'h-full min-h-0 overflow-hidden'
        }`}
        style={boxed ? { background: 'var(--pa-bg)' } : undefined}
      >
        <Sidebar user={user} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Topbar user={user} onToggleSidebar={toggleSidebar} sidebarExpanded={mobileOpen || sidebarSize === 'default'} />
          <AdminEventAlerts />
          <main
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6 lg:p-5 2xl:p-6"
            id="admin-main"
          >
            {featureDisabled ? (
              <div className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-navy-900">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">{FEATURE_LABELS[featureDisabled]} is disabled</h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  This module is turned off in the feature toggles. Its data is untouched — re-enable it in Site Settings to use it again.
                </p>
                <Link href="/admin/settings" className="mt-4 inline-block rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500">
                  Open Site Settings
                </Link>
              </div>
            ) : user &&
            ((pathname.startsWith('/admin/edit') && !roleFlagsFromUser(user).isAdmin) ||
              !isAdminPathAllowed(
              user.menu_access,
              pathname,
              ALL_MENU_HREFS,
              roleFlagsFromUser(user).isSuperAdmin ||
                (roleFlagsFromUser(user).isAdmin &&
                  (pathname.startsWith('/admin/approvals') || pathname.startsWith('/admin/edit')))
              )) ? (
              <div className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-navy-900">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">No access to this section</h2>
                <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Your role ({user.role_name || 'Staff'}) does not include this menu. Ask the Super
                  Admin to tick it in Users &amp; Staff RBAC → Role → Menu Access.
                </p>
                {firstAllowedHref(user.menu_access, ALL_MENU_HREFS) && (
                  <Link
                    href={firstAllowedHref(user.menu_access, ALL_MENU_HREFS)!}
                    className="mt-4 inline-block rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    Go to my first allowed page
                  </Link>
                )}
              </div>
            ) : (
              children
            )}
          </main>
          <AdminFooter />
        </div>
      </div>
      <button
        type="button"
        onClick={() => setCustomizerOpen(true)}
        onMouseEnter={preloadThemeCustomizer}
        onFocus={preloadThemeCustomizer}
        aria-label="Open theme customizer"
        title="Theme customizer"
        className="paces-focus fixed end-5 top-1/2 z-40 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-white shadow-sm print:hidden"
        style={{ background: 'var(--pa-primary)' }}
      >
        <Settings2 className="h-5 w-5" aria-hidden="true" />
      </button>
      {customizerMounted && <ThemeCustomizer />}
      <span className="sr-only" aria-live="polite">
        Colour scheme {scheme}
      </span>
    </div>
  );
}
