'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronRight, ExternalLink, Search, Sparkles, X } from 'lucide-react';
import { useSiteName } from '@/components/SiteNameProvider';
import { useAdminTheme } from '@/lib/theme-store';
import {
  ADMIN_MENU,
  filterMenuByRole,
  roleFlagsFromUser,
  type AdminMenuItem,
} from './menu';

export interface SidebarUser {
  name?: string;
  role_name?: string;
  role_slug?: string;
  role_id?: number;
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
  const siteName = useSiteName();
  const pathname = usePathname() || '';
  const sidebarSize = useAdminTheme((s) => s.sidebarSize);
  const showSidebarUser = useAdminTheme((s) => s.showSidebarUser);
  const showPromoCard = useAdminTheme((s) => s.showPromoCard);
  const [menuSearch, setMenuSearch] = useState('');
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  const [hovered, setHovered] = useState(false);

  const groups = useMemo(() => {
    const filtered = filterMenuByRole(ADMIN_MENU, roleFlagsFromUser(user));
    const q = menuSearch.trim().toLowerCase();
    if (!q) return filtered;
    const match = (item: AdminMenuItem): AdminMenuItem | null => {
      const kids = (item.children || []).map(match).filter(Boolean) as AdminMenuItem[];
      if (item.label.toLowerCase().includes(q) || kids.length) {
        return { ...item, children: kids.length ? kids : item.children };
      }
      return null;
    };
    return filtered
      .map((g) => ({ ...g, items: g.items.map(match).filter(Boolean) as AdminMenuItem[] }))
      .filter((g) => g.items.length > 0);
  }, [user, menuSearch]);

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
          ? 'lg:w-[264px] lg:shadow-xl'
          : 'lg:w-[72px]'
        : 'lg:w-[264px]';

  const renderItem = (item: AdminMenuItem, depth: number, keyPrefix: string): React.ReactNode => {
    const key = `${keyPrefix}/${item.label}`;
    const hasChildren = Boolean(item.children?.length);
    const isOpen = Boolean(openKeys[key]) || Boolean(menuSearch);
    const isActive = item.href ? pathname === item.href : false;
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
          : 'font-medium hover:translate-x-0.5'
    }`;
    const rowStyle: React.CSSProperties = isActive
      ? { background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }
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
          <span className="paces-badge" style={{ background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }}>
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
            className={rowClass}
            style={rowStyle}
            aria-current={isActive ? 'page' : undefined}
            title={!showLabels ? item.label : undefined}
            onClick={onCloseMobile}
            onMouseEnter={(e) => {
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
          className="fixed inset-0 z-40 bg-slate-900/45 backdrop-blur-[2px] lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      {isOffcanvas && mobileOpen && (
        <div
          className="fixed inset-0 z-40 hidden bg-slate-900/45 backdrop-blur-[2px] lg:block"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        aria-label="Admin navigation"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={`
          fixed inset-y-0 start-0 z-50 flex h-full w-[264px] flex-col transition-all duration-300
          ${mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full rtl:translate-x-full'}
          ${isOffcanvas ? 'lg:fixed lg:z-50' : 'lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:rtl:translate-x-0'}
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
          <Link href="/admin" onClick={onCloseMobile} className="flex min-w-0 items-center gap-2 paces-focus rounded-lg">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-sm font-black text-white"
              style={{ background: 'linear-gradient(135deg, var(--pa-primary-500), var(--pa-primary-700))' }}
              aria-hidden="true"
            >
              {(siteName || 'B').charAt(0).toUpperCase()}
            </span>
            {showLabels && (
              <span className="min-w-0">
                <span className="block truncate text-[17px] font-bold leading-tight" style={{ color: 'var(--pa-text)' }}>
                  {siteName}
                </span>
                <span className="paces-label block" style={{ color: 'var(--pa-sidebar-muted)' }}>
                  Admin Hub
                </span>
              </span>
            )}
          </Link>
          <div className="flex shrink-0 items-center gap-1">
            {showLabels && (
              <Link
                href="/"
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
                  <p className="paces-label px-3 pb-2" style={{ color: 'var(--pa-sidebar-muted)' }}>
                    {group.label}
                  </p>
                )}
                <ul className="space-y-0.5">{group.items.map((item) => renderItem(item, 0, group.label))}</ul>
              </div>
            ))
          )}
        </nav>

        {/* Promo + user footer */}
        <div className="shrink-0 space-y-3 px-4 pb-4">
          {showPromoCard && expanded && (
            <div
              className="relative overflow-hidden p-4 text-white"
              style={{
                borderRadius: 'var(--pa-radius-card)',
                background: 'linear-gradient(135deg, var(--pa-primary-600), var(--pa-primary-800))',
              }}
            >
              <Sparkles className="absolute -end-2 -top-2 h-16 w-16 opacity-15" aria-hidden="true" />
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/80">Limited Offer</p>
              <p className="mt-1 text-sm font-bold leading-snug">Boost sales with offer campaigns</p>
              <p className="mt-1 text-xs text-white/80">
                <span className="line-through opacity-70">৳4,999</span>{' '}
                <span className="font-bold text-white">Free</span> for your store
              </p>
              <Link
                href="/admin/offers"
                onClick={onCloseMobile}
                className="paces-focus mt-3 inline-flex rounded-lg bg-white px-3 py-1.5 text-xs font-bold transition-transform hover:scale-[1.03]"
                style={{ color: 'var(--pa-primary-700)' }}
              >
                Create Campaign
              </Link>
            </div>
          )}
          {showSidebarUser && (
            <div
              className={`flex items-center gap-2.5 pt-3 ${sidebarSize === 'compact' && !expanded ? 'flex-col text-center' : ''}`}
              style={{ borderTop: 'var(--pa-border-width) solid var(--pa-border)' }}
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold"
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
                  <span className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--pa-success)' }}>
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: 'var(--pa-success)' }} />
                    {user?.role_name || 'Active Access'}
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
