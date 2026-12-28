'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Building2,
  Receipt,
  ShieldCheck,
  LogOut,
  ExternalLink,
  Menu,
  Search,
  LayoutGrid,
  Globe,
  Sun,
  Moon,
  Monitor,
  User,
  Settings,
  Lock,
  ChevronDown,
  Package,
  ShoppingCart,
  BarChart3,
  Warehouse,
  BadgePercent,
  Cpu,
  FileText,
  Users,
  Check,
} from 'lucide-react';
import NotificationDropdown from '@/components/admin/NotificationDropdown';
import { useFeatures } from '@/components/FeatureProvider';
import { featureForPath } from '@/lib/feature-routes';
import { useAdminTheme, type ColorScheme } from '@/lib/theme-store';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/radix';

export interface TopbarUser {
  name?: string;
  email?: string;
  role_name?: string;
}

interface TopbarProps {
  user: TopbarUser | null;
  onToggleSidebar: () => void;
  /** Whether the sidebar is currently expanded/open (for aria-expanded). */
  sidebarExpanded?: boolean;
}

interface BranchOption {
  /** 'all', or the branches.id as a string (the notifications API accepts
   *  a numeric branch id). */
  value: string;
  label: string;
}

const MEGA_MENU: Array<{ heading: string; links: Array<[string, string]> }> = [
  {
    heading: 'Catalogue',
    links: [
      ['Products', '/admin/products'],
      ['Categories', '/admin/categories'],
      ['Brands', '/admin/brands'],
      ['Image Manager', '/admin/media'],
    ],
  },
  {
    heading: 'Operations',
    links: [
      ['Orders', '/admin/orders'],
      ['Inventory', '/admin/inventory'],
      ['Purchases', '/admin/purchases'],
      ['RMA & Service', '/admin/rma'],
    ],
  },
  {
    heading: 'Growth',
    links: [
      ['Offer Sections', '/admin/offers'],
      ['Reports', '/admin/reports'],
      ['SEO', '/admin/seo'],
      ['Newsletter', '/admin/newsletter'],
    ],
  },
];

const APPS = [
  { name: 'Products', desc: 'Catalogue & pricing', href: '/admin/products', icon: Package },
  { name: 'Orders', desc: 'Customer orders', href: '/admin/orders', icon: ShoppingCart },
  { name: 'POS', desc: 'Point of sale', href: '/admin/pos', icon: Receipt },
  { name: 'Inventory', desc: 'Multi-branch stock', href: '/admin/inventory', icon: Warehouse },
  { name: 'Offers', desc: 'Campaigns & deals', href: '/admin/offers', icon: BadgePercent },
  { name: 'PC Builder', desc: 'Builder config', href: '/admin/pc-builder', icon: Cpu },
  { name: 'Reports', desc: 'Profit analysis', href: '/admin/reports', icon: BarChart3 },
  { name: 'Staff', desc: 'Users & RBAC', href: '/admin/users', icon: Users },
];

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'bn', label: 'বাংলা' },
];

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}

export default function Topbar({ user, onToggleSidebar, sidebarExpanded }: TopbarProps) {
  const features = useFeatures();
  const linkVisible = (href: string) => { const f = featureForPath(href); return !f || features[f]; };
  const router = useRouter();
  const scheme = useAdminTheme((s) => s.scheme);
  const setTheme = useAdminTheme((s) => s.set);
  const [activeBranch, setActiveBranch] = useState('all');
  // Branch options come from the branches table via the staff API —
  // never a hard-coded list. Until it loads (or if it fails) only the
  // generic "All Locations" entry is shown.
  const [branchOptions, setBranchOptions] = useState<BranchOption[]>([
    { value: 'all', label: 'All Locations' },
  ]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/admin/branches?slim=1')
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d?.success || !Array.isArray(d.branches)) return;
        const active = d.branches.filter(
          (b: any) => b?.id != null && b?.name && Number(b.is_active ?? 1) !== 0
        );
        setBranchOptions([
          { value: 'all', label: 'All Locations' },
          ...active.map((b: any) => ({ value: String(b.id), label: String(b.name) })),
        ]);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('en');
  const [openPanel, setOpenPanel] = useState<'mega' | 'apps' | 'lang' | 'user' | null>(null);
  const panelRef = useDismiss(Boolean(openPanel), () => setOpenPanel(null));

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/account';
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = search.trim();
    if (q) router.push(`/admin/products?search=${encodeURIComponent(q)}`);
  };

  const cycleScheme = () => {
    const order: ColorScheme[] = ['light', 'dark', 'system'];
    setTheme({ scheme: order[(order.indexOf(scheme) + 1) % order.length] });
  };
  const SchemeIcon = scheme === 'dark' ? Moon : scheme === 'system' ? Monitor : Sun;

  const iconBtn =
    'paces-focus flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-black/5 dark:hover:bg-white/10';

  return (
    <header
      className="sticky top-0 z-30 flex h-16 shrink-0 min-w-0 items-center justify-between gap-2 px-3 transition-colors duration-200 print:hidden sm:px-5 lg:gap-2 lg:px-4 2xl:gap-3 2xl:px-5"
      style={{
        background: 'var(--pa-topbar-bg)',
        color: 'var(--pa-topbar-text)',
        borderBottom: 'var(--pa-border-width) solid var(--pa-border)',
      }}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 lg:gap-2 2xl:gap-3">
        <button
          type="button"
          onClick={onToggleSidebar}
          className={iconBtn}
          title="Toggle sidebar"
          aria-label="Toggle sidebar"
          aria-expanded={sidebarExpanded}
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* Search */}
        <form onSubmit={submitSearch} role="search" className="relative hidden min-w-0 shrink md:block">
          <Search
            className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: 'var(--pa-text-muted)' }}
            aria-hidden="true"
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products..."
            aria-label="Search products"
            className="paces-input w-40 max-w-full min-w-0 py-2 pe-3 ps-9 text-[13px] transition-all focus:w-52 lg:w-36 lg:focus:w-44 xl:w-40 xl:focus:w-48 2xl:w-56 2xl:focus:w-72"
          />
        </form>

        {/* Mega menu */}
        <div className="relative hidden shrink-0 lg:block" ref={openPanel === 'mega' ? panelRef : undefined}>
          <button
            type="button"
            className="paces-focus flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-2 text-[13px] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/10 2xl:px-2.5"
            aria-haspopup="menu"
            aria-expanded={openPanel === 'mega'}
            onClick={() => setOpenPanel(openPanel === 'mega' ? null : 'mega')}
          >
            Mega Menu <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          {openPanel === 'mega' && (
            <div
              role="menu"
              aria-label="Mega menu"
              className="paces-card absolute start-0 top-full z-50 mt-2 grid w-[520px] grid-cols-3 gap-6 p-5"
              style={{ boxShadow: 'var(--pa-shadow-pop)' }}
            >
              {MEGA_MENU.map((col) => ({ ...col, links: col.links.filter(([, href]) => linkVisible(href)) })).filter((col) => col.links.length > 0).map((col) => (
                <div key={col.heading}>
                  <p className="pb-2 text-[11px] font-semibold" style={{ color: 'var(--pa-text-muted)' }}>{col.heading}</p>
                  <ul className="space-y-1">
                    {col.links.map(([label, href]) => (
                      <li key={href}>
                        <Link
                          href={href}
                          role="menuitem"
                          onClick={() => setOpenPanel(null)}
                          className="paces-focus block rounded-md px-2 py-1.5 text-[13px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                          style={{ color: 'var(--pa-text-2)' }}
                        >
                          {label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Branch selector (existing functionality) */}
        <div
          className="hidden min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] xl:flex 2xl:px-3"
          style={{ background: 'var(--pa-input-bg)', border: 'var(--pa-border-width) solid var(--pa-border)' }}
        >
          <Building2 className="h-4 w-4 shrink-0" style={{ color: 'var(--pa-text-muted)' }} aria-hidden="true" />
          <span className="hidden font-medium 2xl:inline" style={{ color: 'var(--pa-text-muted)' }}>
            Active Location:
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="paces-focus flex min-w-0 items-center gap-1.5 whitespace-nowrap rounded font-semibold outline-none"
                style={{ color: 'var(--pa-text)' }}
                aria-label="Select active location"
              >
                <span className="max-w-[104px] truncate 2xl:hidden">
                  {branchOptions.find((b) => b.value === activeBranch)?.label ?? 'All Locations'}
                </span>
                <span className="hidden whitespace-nowrap 2xl:inline">
                  {branchOptions.find((b) => b.value === activeBranch)?.label ?? 'All Locations'}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {branchOptions.map(({ value, label }) => (
                <DropdownMenuItem
                  key={value}
                  onSelect={() => setActiveBranch(value)}
                  className={activeBranch === value ? 'bg-slate-100 font-bold dark:bg-slate-800' : ''}
                >
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2 lg:gap-1 2xl:gap-2">
        <Link
          href="/"
          className="paces-focus hidden shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-[13px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10 md:flex 2xl:px-2.5"
          title="Open public storefront"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden 2xl:inline">View Store</span>
        </Link>

        <Link
          href="/admin/pos"
          className="paces-focus flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-2 text-[13px] font-semibold text-white transition-colors 2xl:px-3"
          style={{ background: 'var(--pa-primary)', borderRadius: 'var(--pa-radius-control)' }}
          title="Point of Sale (POS)"
        >
          <Receipt className="h-4 w-4" aria-hidden="true" />
          <span className="hidden sm:inline">Launch POS</span>
          <span className="text-[11px] sm:hidden">POS</span>
        </Link>

        {/* Apps grid */}
        <div className="relative" ref={openPanel === 'apps' ? panelRef : undefined}>
          <button
            type="button"
            className={iconBtn}
            aria-haspopup="menu"
            aria-expanded={openPanel === 'apps'}
            aria-label="Apps"
            title="Apps"
            onClick={() => setOpenPanel(openPanel === 'apps' ? null : 'apps')}
          >
            <LayoutGrid className="h-5 w-5" />
          </button>
          {openPanel === 'apps' && (
            <div
              role="menu"
              aria-label="Apps"
              className="paces-card absolute end-0 top-full z-50 mt-2 grid w-[340px] grid-cols-2 gap-1 p-3"
              style={{ boxShadow: 'var(--pa-shadow-pop)' }}
            >
              {APPS.filter((app) => linkVisible(app.href)).map((app) => (
                <Link
                  key={app.href}
                  href={app.href}
                  role="menuitem"
                  onClick={() => setOpenPanel(null)}
                  className="paces-focus flex items-start gap-2.5 rounded-xl p-2.5 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <app.icon className="mt-0.5 h-[18px] w-[18px] shrink-0" style={{ color: 'var(--pa-text-muted)' }} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold" style={{ color: 'var(--pa-text)' }}>
                      {app.name}
                    </span>
                    <span className="block truncate text-[11px]" style={{ color: 'var(--pa-text-muted)' }}>
                      {app.desc}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Language */}
        <div className="relative hidden sm:block" ref={openPanel === 'lang' ? panelRef : undefined}>
          <button
            type="button"
            className={iconBtn}
            aria-haspopup="menu"
            aria-expanded={openPanel === 'lang'}
            aria-label="Language"
            title="Language"
            onClick={() => setOpenPanel(openPanel === 'lang' ? null : 'lang')}
          >
            <Globe className="h-5 w-5" />
          </button>
          {openPanel === 'lang' && (
            <div
              role="menu"
              aria-label="Language"
              className="paces-card absolute end-0 top-full z-50 mt-2 w-44 p-1.5"
              style={{ boxShadow: 'var(--pa-shadow-pop)' }}
            >
              {LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  role="menuitemradio"
                  aria-checked={language === lang.code}
                  onClick={() => {
                    setLanguage(lang.code);
                    setOpenPanel(null);
                  }}
                  className="paces-focus flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-[13px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                  style={{ color: 'var(--pa-text)' }}
                >
                  {lang.label}
                  {language === lang.code && (
                    <Check className="ms-auto h-4 w-4" style={{ color: 'var(--pa-primary)' }} aria-hidden="true" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Theme toggle */}
        <button
          type="button"
          className={iconBtn}
          onClick={cycleScheme}
          aria-label={`Colour scheme: ${scheme}. Activate to change.`}
          title={`Theme: ${scheme}`}
        >
          <SchemeIcon className="h-5 w-5" />
        </button>

        {/* Notifications (existing, real data) */}
        <NotificationDropdown activeBranch={activeBranch} />

        {/* User dropdown */}
        <div className="relative" ref={openPanel === 'user' ? panelRef : undefined}>
          <button
            type="button"
            className="paces-focus ms-1 flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg py-1 pe-1 ps-2 transition-colors hover:bg-black/5 dark:hover:bg-white/10"
            aria-haspopup="menu"
            aria-expanded={openPanel === 'user'}
            onClick={() => setOpenPanel(openPanel === 'user' ? null : 'user')}
          >
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold"
              style={{ background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }}
              aria-hidden="true"
            >
              {user?.name?.charAt(0) || 'A'}
            </span>
            <span className="hidden min-w-0 text-start xl:block">
              <span className="block max-w-[76px] truncate text-[13px] font-semibold leading-tight 2xl:max-w-[120px]">
                {user?.name || 'Admin User'}
              </span>
              <span className="hidden items-center gap-1 whitespace-nowrap text-[11px] 2xl:flex" style={{ color: 'var(--pa-text-muted)' }}>
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                {user?.role_name || 'Admin'}
              </span>
            </span>
            <ChevronDown className="hidden h-3.5 w-3.5 sm:block" aria-hidden="true" />
          </button>
          {openPanel === 'user' && (
            <div
              role="menu"
              aria-label="User menu"
              className="paces-card absolute end-0 top-full z-50 mt-2 w-60 overflow-hidden"
              style={{ boxShadow: 'var(--pa-shadow-pop)' }}
            >
              <div className="px-4 py-3" style={{ borderBottom: 'var(--pa-border-width) solid var(--pa-border)' }}>
                <p className="text-[11px]" style={{ color: 'var(--pa-text-muted)' }}>Signed in as</p>
                <p className="truncate text-sm font-bold" style={{ color: 'var(--pa-text)' }}>
                  {user?.name || 'Admin User'}
                </p>
                {user?.email && (
                  <p className="truncate text-xs" style={{ color: 'var(--pa-text-muted)' }}>
                    {user.email}
                  </p>
                )}
              </div>
              <div className="p-1.5">
                {[
                  { label: 'Profile', href: '/admin/users', icon: User },
                  { label: 'Account Settings', href: '/admin/settings', icon: Settings },
                  { label: 'Lock Screen', href: '/account?mode=login', icon: Lock },
                ].map((item) => (
                  <Link
                    key={item.label}
                    href={item.href}
                    role="menuitem"
                    onClick={() => setOpenPanel(null)}
                    className="paces-focus flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    style={{ color: 'var(--pa-text-2)' }}
                  >
                    <item.icon className="h-4 w-4" aria-hidden="true" /> {item.label}
                  </Link>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleLogout}
                  className="paces-focus flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-[13px] font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                  style={{ color: 'var(--pa-danger)' }}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" /> Log Out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
