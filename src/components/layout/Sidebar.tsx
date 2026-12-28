'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronRight, ExternalLink, Search, X } from 'lucide-react';
import { useSiteName } from '@/components/SiteNameProvider';
import { useAdminTheme } from '@/lib/theme-store';
import {
  ADMIN_MENU,
  filterMenuByRole,
  roleFlagsFromUser,
  type AdminMenuItem,
} from './menu';
import { parseMenuAccess } from '@/lib/menu-access-shared';
import { useFeatures } from '@/components/FeatureProvider';

export interface SidebarUser {
  name?: string;
  role_name?: string;
  role_slug?: string;
  role_id?: number;
  menu_access?: string | null;
}

interface SidebarProps {
  user: SidebarUser | null;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function itemContainsPath(item: AdminMenuItem, pathname: string): boolean {
  if (item.href && pathname === item.href) return true;
  return (item.children || []).some((child) => itemContainsPath(child, pathname));
}

export default function Sidebar({ user, mobileOpen, onCloseMobile }: SidebarProps) {
  const router = useRouter();
  const siteName = useSiteName();
  const pathname = usePathname() || '';
  const sidebarSize = useAdminTheme((s) => s.sidebarSize);
  const showSidebarUser = useAdminTheme((s) => s.showSidebarUser);
  const [menuSearch, setMenuSearch] = useState('');
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  const [hovered, setHovered] = useState(false);
  const features = useFeatures();

  const groups = useMemo(() => {
    const filtered = filterMenuByRole(ADMIN_MENU, roleFlagsFromUser(user), parseMenuAccess(user?.menu_access), features);
    const q = menuSearch.trim().toLowerCase();
    if (!q) return filtered;
    const tokens = q.split(/\s+/).filter(Boolean);
    const match = (item: AdminMenuItem): AdminMenuItem | null => {
      const kids = (item.children || []).map(match).filter(Boolean) as AdminMenuItem[];
      const haystack = `${item.label} ${item.keywords || ''} ${item.href || ''}`.toLowerCase();
      if (tokens.every((t) => haystack.includes(t)) || kids.length) {
        return { ...item, children: kids.length ? kids : item.children };
      }
      return null;
    };
    return filtered
      .map((g) => ({ ...g, items: g.items.map(match).filter(Boolean) as AdminMenuItem[] }))
      .filter((g) => g.items.length > 0);
  }, [user, menuSearch, features]);

  // Auto-open the branch containing the active route.
  useEffect(() => {
    const next: Record<string, boolean> = {};
    const walk = (items: AdminMenuItem[], prefix: string) => {
      items.forEach((item) => {
        const key = `${prefix}/${item.label}`;
        if (item.children?.length && itemContainsPath(item, pathname)) next[key] = true;
        if (item.children) walk(item.children, key);
      });
    };
    groups.forEach((g) => walk(g.items, g.label));
    setOpenKeys((prev) => ({ ...next, ...prev }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const isOffcanvas = sidebarSize === 'offcanvas';
  const expanded =
    sidebarSize === 'default' || mobileOpen || (sidebarSize === 'on-hover' && hovered);
  const showLabels = expanded || sidebarSize === 'compact';
  const widthClass = isOffcanvas
    ? 'w-[264px]'
    : sidebarSize === 'compact'
      ? 'lg:w-24'
      : sidebarSize === 'condensed' || sidebarSize === 'on-hover'
        ? hovered && sidebarSize === 'on-hover'
          ? 'lg:w-[232px] xl:w-[248px] 2xl:w-[264px]'
          : 'lg:w-[72px]'
        : 'lg:w-[232px] xl:w-[248px] 2xl:w-[264px]';

  const renderItem = (item: AdminMenuItem, depth: number, keyPrefix: string): React.ReactNode => {
    const key = `${keyPrefix}/${item.label}`;
    const hasChildren = Boolean(item.children?.length);
    const isOpen = Boolean(openKeys[key]) || Boolean(menuSearch);
    // Parents with children never take the active pill - only the leaf page does.
    const isActive = !hasChildren && item.href ? pathname === item.href : false;
    const branchActive = hasChildren && itemContainsPath(item, pathname);
    const Icon = item.icon;

    const rowClass = `flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-all duration-200 paces-focus ${
      sidebarSize === 'compact' && !expanded
        ? 'flex-col gap-1 px-1 py-2.5 text-center text-[10px] leading-tight'
        : ''
    } ${
      isActive
        ? 'font-semibold'
        : branchActive
          ? 'font-semibold'
          : 'font-medium'
    }`;
    // Active = weight + soft fill + inset bar (shape, not colour alone);
    // the bar survives the icon-only collapsed rail.
    const rowStyle: React.CSSProperties = isActive
      ? {
          background: 'var(--pa-primary-soft)',
          color: 'var(--pa-primary)',
          boxShadow: 'inset 3px 0 0 var(--pa-primary)',
        }
      : { color: branchActive ? 'var(--pa-primary)' : 'var(--pa-sidebar-text)' };

    const inner = (
      <>
        {Icon && (
          <Icon
            className="h-[18px] w-[18px] shrink-0"
            style={{ color: isActive || branchActive ? 'var(--pa-primary)' : 'var(--pa-sidebar-muted)' }}
            aria-hidden="true"
          />
        )}
        {showLabels && <span className="min-w-0 flex-1 truncate text-start">{item.label}</span>}
        {showLabels && item.badge && (
          <span className="rounded px-1.5 py-0.5 text-[11px] font-semibold" style={{ background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }}>
            {item.badge}
          </span>
        )}
        {showLabels && hasChildren && (
          <ChevronRight
            className={`h-4 w-4 shrink-0 transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`}
            style={{ color: 'var(--pa-sidebar-muted)' }}
            aria-hidden="true"
          />
        )}
      </>
    );

    return (
      <li key={key}>
        {hasChildren ? (
          <button
            type="button"
            className={`${rowClass} w-full`}
            style={rowStyle}
            aria-expanded={isOpen}
            title={!showLabels ? item.label : undefined}
            onClick={() => setOpenKeys((prev) => ({ ...prev, [key]: !isOpen }))}
            onMouseEnter={(e) => {
              if (!isActive) e.currentTarget.style.background = 'var(--pa-sidebar-hover)';
            }}
            onMouseLeave={(e) => {
              if (!isActive) e.currentTarget.style.background = 'transparent';
            }}
          >
            {inner}
          </button>
        ) : (
          <Link
            href={item.href || '#'}
            prefetch={false}
            className={rowClass}
            style={rowStyle}
            aria-current={isActive ? 'page' : undefined}
            title={!showLabels ? item.label : undefined}
            onClick={onCloseMobile}
            onFocus={() => {
              if (item.href) router.prefetch(item.href);
            }}
            onMouseEnter={(e) => {
              if (item.href) router.prefetch(item.href);
              if (!isActive) e.currentTarget.style.background = 'var(--pa-sidebar-hover)';
            }}
            onMouseLeave={(e) => {
              if (!isActive) e.currentTarget.style.background = 'transparent';
            }}
          >
            {inner}
          </Link>
        )}
        {hasChildren && showLabels && (
          <div
            className="grid transition-[grid-template-rows] duration-200 ease-out"
            style={{ gridTemplateRows: isOpen ? '1fr' : '0fr' }}
          >
            <ul className="overflow-hidden ps-4" aria-label={`${item.label} submenu`}>
              {item.children!.map((child) => renderItem(child, depth + 1, key))}
            </ul>
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      {(mobileOpen || (isOffcanvas && mobileOpen)) && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/45 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      {isOffcanvas && mobileOpen && (
        <div
          className="fixed inset-0 z-40 hidden bg-slate-900/45 lg:block"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        aria-label="Admin navigation"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={`
          fixed inset-y-0 start-0 z-50 flex h-dvh max-h-dvh min-h-0 w-[264px] flex-col transition-all duration-300
          ${mobileOpen ? 'translate-x-0 shadow-lg' : '-translate-x-full rtl:translate-x-full'}
          ${isOffcanvas ? 'lg:fixed lg:z-50' : 'lg:sticky lg:top-0 lg:h-full lg:max-h-full lg:self-start lg:translate-x-0 lg:rtl:translate-x-0'}
          ${isOffcanvas && !mobileOpen ? 'lg:-translate-x-full lg:rtl:translate-x-full' : ''}
          ${widthClass}
        `}
        style={{
          background: 'var(--pa-sidebar-bg)',
          borderInlineEnd: 'var(--pa-border-width) solid var(--pa-border)',
          color: 'var(--pa-sidebar-text)',
        }}
      >
        {/* Brand */}
        <div
          className="flex h-16 shrink-0 items-center justify-between gap-2 px-5"
          style={{ borderBottom: 'var(--pa-border-width) solid var(--pa-border)' }}
        >
          <Link href="/admin" prefetch={false} onMouseEnter={() => router.prefetch('/admin')} onFocus={() => router.prefetch('/admin')} onClick={onCloseMobile} className="flex min-w-0 items-center gap-2 paces-focus rounded-lg">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold text-white"
              style={{ background: 'var(--pa-primary)' }}
              aria-hidden="true"
            >
              {(siteName || 'B').charAt(0).toUpperCase()}
            </span>
            {showLabels && (
              <span className="min-w-0">
                <span className="block truncate text-[17px] font-bold leading-tight" style={{ color: 'var(--pa-text)' }}>
                  {siteName}
                </span>
                <span className="block text-[11px]" style={{ color: 'var(--pa-sidebar-muted)' }}>
                  Admin
                </span>
              </span>
            )}
          </Link>
          <div className="flex shrink-0 items-center gap-1">
            {showLabels && (
              <Link
                href="/"
                prefetch={false}
                target="_blank"
                className="paces-focus rounded-lg p-1.5 transition-colors"
                style={{ color: 'var(--pa-sidebar-muted)' }}
                title="View Storefront"
                aria-label="View storefront"
              >
                <ExternalLink className="h-4 w-4" />
              </Link>
            )}
            <button
              type="button"
              onClick={onCloseMobile}
              className="paces-focus rounded-lg p-1.5 lg:hidden"
              style={{ color: 'var(--pa-sidebar-muted)' }}
              aria-label="Close menu"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Menu search */}
        {expanded && (
          <div className="px-4 pt-4">
            <label className="relative block">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: 'var(--pa-text-muted)' }}
                aria-hidden="true"
              />
              <input
                type="search"
                value={menuSearch}
                onChange={(e) => setMenuSearch(e.target.value)}
                placeholder="Search admin menu..."
                aria-label="Search admin menu"
                className="paces-input w-full py-2 pe-3 ps-9 text-[13px]"
              />
            </label>
          </div>
        )}

        {/* Nav */}
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-4" aria-label="Admin sections">
          {groups.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs" style={{ color: 'var(--pa-sidebar-muted)' }}>
              No admin sections found.
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.label} className="mb-5 last:mb-0">
                {showLabels && sidebarSize !== 'compact' && (
                  <p className="px-3 pb-2 text-[11px] font-semibold" style={{ color: 'var(--pa-sidebar-muted)' }}>
                    {group.label}
                  </p>
                )}
                <ul className="space-y-0.5">{group.items.map((item) => renderItem(item, 0, group.label))}</ul>
              </div>
            ))
          )}
        </nav>

        {/* User footer */}
        <div className="shrink-0 space-y-3 px-4 pb-4">
          {showSidebarUser && (
            <div
              className={`flex items-center gap-2.5 pt-3 ${sidebarSize === 'compact' && !expanded ? 'flex-col text-center' : ''}`}
              style={{ borderTop: 'var(--pa-border-width) solid var(--pa-border)' }}
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-xs font-bold"
                style={{ background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }}
                aria-hidden="true"
              >
                {(user?.name || user?.role_name || 'SA').slice(0, 2).toUpperCase()}
              </span>
              {showLabels && (
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-semibold" style={{ color: 'var(--pa-text)' }}>
                    {user?.name || user?.role_name || 'Super Administrator'}
                  </span>
                  <span className="block text-[11px]" style={{ color: 'var(--pa-sidebar-muted)' }}>
                    {user?.role_name || 'Staff'}
                  </span>
                </span>
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
