'use client';

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Sidebar, { type SidebarUser } from './Sidebar';
import Topbar from './Topbar';
import AdminFooter from './AdminFooter';
import AdminEventAlerts from '@/components/admin/AdminEventAlerts';
import { applyThemeToDocument, useAdminTheme } from '@/lib/theme-store';

// Lazy-load the customizer so it never bloats the initial admin bundle.
const ThemeCustomizer = dynamic(() => import('./ThemeCustomizer'), { ssr: false });

export default function AdminShell({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SidebarUser & { email?: string } | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const sidebarSize = useAdminTheme((s) => s.sidebarSize);
  const layoutWidth = useAdminTheme((s) => s.layoutWidth);
  const layoutPosition = useAdminTheme((s) => s.layoutPosition);
  const scheme = useAdminTheme((s) => s.scheme);
  const setTheme = useAdminTheme((s) => s.set);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => res.json())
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
      className="paces-admin flex h-screen overflow-hidden text-sm"
      style={{ background: 'var(--pa-bg)', color: 'var(--pa-text)' }}
      suppressHydrationWarning
    >
      <div
        className={`mx-auto flex w-full ${boxed ? 'max-w-[1440px]' : ''} ${
          'h-full overflow-hidden'
        }`}
        style={boxed ? { background: 'var(--pa-bg)' } : undefined}
      >
        <Sidebar user={user} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar user={user} onToggleSidebar={toggleSidebar} sidebarExpanded={mobileOpen || sidebarSize === 'default'} />
          <AdminEventAlerts />
          <main
            className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-5 2xl:p-6"
            id="admin-main"
          >
            {children}
          </main>
          <AdminFooter />
        </div>
      </div>
      <ThemeCustomizer />
      <span className="sr-only" aria-live="polite">
        Colour scheme {scheme}
      </span>
    </div>
  );
}
