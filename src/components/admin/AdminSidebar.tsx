'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useSiteName } from '@/components/SiteNameProvider';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Package,
  Layers,
  Tag,
  Sliders,
  SlidersHorizontal,
  Warehouse,
  ArrowRightLeft,
  Building2,
  ShoppingCart,
  ShoppingBasket,
  Receipt,
  Truck,
  Store,
  Wrench,
  DollarSign,
  BarChart3,
  Search, Mail,
  Users,
  CheckSquare,
  RefreshCw,
  FileText,
  ExternalLink,
  LayoutTemplate,
  Cpu,
  X,
  PanelLeftClose,
  MessageSquareWarning, Star, Settings, Images, Bell,
  BadgePercent,
  Pencil,
  Eye,
  ClipboardList,
  History,
} from 'lucide-react';
import { useAdminSidebar } from './AdminSidebarContext';
import { useFeatures } from '@/components/FeatureProvider';
import { featureForPath } from '@/lib/feature-routes';

interface MenuItemDef {
  label: string;
  href: string;
  icon: any;
  indent?: boolean;
  superAdminOnly?: boolean;
  purchaseAccess?: boolean; // Accounts Manager, Admin, HR, Store/Shop Manager
  purchaseManageOnly?: boolean; // Accounts Manager, Admin, HR, Super Admin, Purchase Manager
  financeAccess?: boolean; // Accounts Manager, Admin, HR, Super Admin
  hrOrAdminOnly?: boolean; // Super Admin, Admin, HR Manager
  adminOnly?: boolean; // Admin / Super Admin only (Edit section)
}

const rawMenuItems: MenuItemDef[] = [
  { label: 'Executive Dashboard', href: '/admin', icon: LayoutDashboard },
  { label: 'Products Catalogue', href: '/admin/products', icon: Package },
  { label: 'Add New Product', href: '/admin/products/create', icon: Package, indent: true },
  { label: 'Categories', href: '/admin/categories', icon: Layers },
  { label: 'Image Manager', href: '/admin/media', icon: Images },
  { label: 'Brands', href: '/admin/brands', icon: Tag },
  { label: 'Product Options', href: '/admin/options', icon: SlidersHorizontal },
  { label: 'Product Reviews', href: '/admin/reviews', icon: Star },
  { label: 'Stock Notifications', href: '/admin/stock-notifications', icon: Bell },
  { label: 'Site Settings', href: '/admin/settings', icon: Settings },
  { label: 'Dynamic Attributes', href: '/admin/attributes', icon: Sliders },
  { label: 'Multi-Branch Inventory', href: '/admin/inventory', icon: Warehouse },
  { label: 'Stock Transfer', href: '/admin/inventory/transfer', icon: ArrowRightLeft, indent: true },
  { label: 'Branches & Locations', href: '/admin/branches', icon: Building2 },
  { label: 'Customer Orders', href: '/admin/orders', icon: ShoppingCart },
  { label: 'Customer Complaints', href: '/admin/complaints', icon: MessageSquareWarning },
  { label: 'Point of Sale (POS)', href: '/admin/pos', icon: Receipt },
  { label: 'Purchases & Procurement', href: '/admin/purchases', icon: Truck, purchaseAccess: true },
  { label: 'Other House & Lend', href: '/admin/purchases/other-house', icon: Store, indent: true, purchaseAccess: true },
  { label: 'Suppliers Management', href: '/admin/suppliers', icon: Building2, purchaseManageOnly: true },
  { label: 'RMA & Service Center', href: '/admin/rma', icon: Wrench },
  { label: 'Expenses & Finance', href: '/admin/expenses', icon: DollarSign, financeAccess: true },
  { label: 'Reports', href: '/admin/reports', icon: BarChart3, financeAccess: true },
  { label: 'Sales & Profit Report', href: '/admin/reports', icon: BarChart3, indent: true, financeAccess: true },
  { label: 'Staff Sales Report', href: '/admin/reports/staff', icon: Users, indent: true, financeAccess: true },
  { label: 'Branch Performance Report', href: '/admin/reports/branch', icon: Building2, indent: true, financeAccess: true },
  { label: 'Product Profit Report', href: '/admin/reports/product', icon: Package, indent: true, financeAccess: true },
  { label: 'Other House Sales Report', href: '/admin/reports/other-house', icon: Store, indent: true, financeAccess: true },
  { label: 'Stock Report', href: '/admin/stock-report', icon: ClipboardList, indent: true },
  { label: 'Party Ledger Report', href: '/admin/reports/party-ledger', icon: Receipt, indent: true, purchaseAccess: true },
  { label: 'Product History Report', href: '/admin/product-history', icon: History, indent: true },
  { label: 'Visitors Report', href: '/admin/visitors', icon: Users, indent: true },
  { label: 'Product Views Report', href: '/admin/product-views', icon: Eye, indent: true },
  { label: 'Abandoned Carts Report', href: '/admin/abandoned-carts', icon: ShoppingBasket, indent: true },
  { label: 'SEO & Landing Pages', href: '/admin/seo', icon: Search },
  { label: 'Search Insights', href: '/admin/search-insights', icon: Search, indent: true },
  { label: 'Newsletter', href: '/admin/newsletter', icon: Mail, indent: true },
  { label: 'Site Pages', href: '/admin/site-pages', icon: FileText, indent: true },
  { label: 'Banners & Slider', href: '/admin/banners', icon: LayoutTemplate },
  { label: 'Landing Page Products', href: '/admin/landing-products', icon: LayoutTemplate },
  { label: 'Quick Explore', href: '/admin/quick-explore', icon: LayoutTemplate },
  { label: 'Offer Sections', href: '/admin/offers', icon: BadgePercent },
  { label: 'PC Builder', href: '/admin/pc-builder', icon: Cpu },
  { label: 'Users & Staff RBAC', href: '/admin/users', icon: Users, hrOrAdminOnly: true },
  { label: 'Edit', href: '/admin/edit/purchases', icon: Pencil, adminOnly: true },
  { label: 'Edit Purchases', href: '/admin/edit/purchases', icon: Truck, indent: true, adminOnly: true },
  { label: 'Edit Sales', href: '/admin/edit/sales', icon: ShoppingCart, indent: true, adminOnly: true },
  { label: 'Edit Transfers', href: '/admin/edit/transfers', icon: ArrowRightLeft, indent: true, adminOnly: true },
  { label: 'Edit Users', href: '/admin/edit/users', icon: Users, indent: true, adminOnly: true },
  { label: 'Edit Products', href: '/admin/edit/products', icon: Package, indent: true, adminOnly: true },
  { label: 'Approvals', href: '/admin/approvals', icon: CheckSquare },
  { label: 'Purchase Approvals', href: '/admin/approvals/purchase', icon: CheckSquare, indent: true },
  { label: 'Transfer Approvals', href: '/admin/approvals/transfer', icon: ArrowRightLeft, indent: true },
  { label: 'Sales Approvals', href: '/admin/approvals/sales', icon: CheckSquare, indent: true },
  { label: 'Users Approvals', href: '/admin/approvals/users', icon: Users, indent: true },
  { label: 'ERP Integration Sync', href: '/admin/erp', icon: RefreshCw },
  { label: 'Enterprise Audit Trail', href: '/admin/activity-log', icon: FileText, superAdminOnly: true },
];

export default function AdminSidebar() {
  const siteName = useSiteName();
  const pathname = usePathname();
  const features = useFeatures();
  const { isCollapsed, isMobileOpen, setIsMobileOpen, toggleSidebar } = useAdminSidebar();
  const [menuSearch, setMenuSearch] = useState('');
  const [currentUser, setCurrentUser] = useState<{
    name?: string;
    role_name?: string;
    role_slug?: string;
    role_id?: number;
  } | null>(null);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (data.authenticated && data.userType === 'staff' && data.user) {
          setCurrentUser(data.user);
        }
      })
      .catch(() => {});
  }, []);

  const roleSlug = (currentUser?.role_slug || '').toLowerCase().replace(/_/g, '-');
  const roleName = (currentUser?.role_name || '').toLowerCase();

  const isSuperAdmin = Boolean(
    currentUser &&
      (roleSlug === 'super-admin' ||
        roleSlug === 'superadmin' ||
        roleName.includes('super admin') ||
        currentUser.role_id === 1)
  );

  const canManagePurchasesRole = Boolean(
    isSuperAdmin ||
      roleSlug === 'admin' ||
      roleSlug === 'accounts-manager' ||
      roleSlug === 'account-manager' ||
      roleSlug === 'hr' ||
      roleSlug === 'hr-manager' ||
      roleSlug === 'purchase-manager' ||
      roleName.includes('account') ||
      roleName.includes('admin') ||
      roleName.includes('hr') ||
      roleName.includes('purchase manager')
  );

  const isStoreManager = Boolean(
    roleSlug === 'shop-manager' ||
      roleSlug === 'store-manager' ||
      roleName.includes('shop manager') ||
      roleName.includes('store manager')
  );

  const canAccessPurchases = Boolean(canManagePurchasesRole || isStoreManager);

  const isHrOrAdmin = Boolean(
    isSuperAdmin ||
      roleSlug === 'admin' ||
      roleSlug === 'hr' ||
      roleSlug === 'hr-manager' ||
      roleName.includes('admin') ||
      roleName.includes('hr')
  );

  const menuItems = rawMenuItems.filter((item) => {
    const itemFeature = featureForPath(item.href);
    if (itemFeature && !features[itemFeature]) return false;
    if (item.superAdminOnly && !isSuperAdmin) return false;
    if (item.adminOnly && !(isSuperAdmin || roleSlug === 'admin' || roleName.trim() === 'admin')) return false;
    if (item.purchaseManageOnly && !canManagePurchasesRole) return false;
    if (item.purchaseAccess && !canAccessPurchases) return false;
    if (item.financeAccess && !canManagePurchasesRole) return false;
    if (item.hrOrAdminOnly && !isHrOrAdmin) return false;
    return item.label.toLowerCase().includes(menuSearch.trim().toLowerCase());
  });

  const handleLinkClick = () => {
    setIsMobileOpen(false);
  };

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {isMobileOpen && (
        <div
          onClick={() => setIsMobileOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden transition-opacity"
          aria-hidden="true"
        />
      )}

      {/* Main Sidebar Container */}
      <aside
        className={`
          fixed lg:sticky top-0 z-50 lg:z-30 h-screen bg-white dark:bg-navy-900 border-r border-slate-200/80 dark:border-slate-800 shadow-[1px_0_2px_rgba(16,24,40,0.03)]
          flex flex-col justify-between overflow-y-auto transition-all duration-300 ease-in-out
          ${/* Mobile Drawer Styling */ ''}
          ${isMobileOpen ? 'translate-x-0 w-72 max-w-[85vw] shadow-lg' : '-translate-x-full lg:translate-x-0'}
          ${/* Desktop Collapsible Width */ ''}
          ${isCollapsed ? 'lg:w-0 lg:overflow-hidden lg:border-r-0 lg:opacity-0 lg:pointer-events-none' : 'lg:w-64 lg:opacity-100'}
        `}
      >
        <div>
          {/* Brand Header & Toggle Controls */}
          <div className="px-5 h-16 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <Link href="/admin" onClick={handleLinkClick} className="flex items-center gap-2 min-w-0 group">
              <span className="text-xl font-bold tracking-tight text-slate-800 dark:text-white">
                {siteName}
              </span>
              <span className="text-[11px] text-slate-400">Admin</span>
            </Link>

            <div className="flex items-center gap-1 shrink-0">
              <Link
                href="/"
                target="_blank"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
                title="View Storefront"
              >
                <ExternalLink className="w-4 h-4" />
              </Link>

              {/* Close / Collapse Button */}
              <button
                onClick={toggleSidebar}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white transition-colors"
                title="Hide / collapse menu"
                aria-label="Hide or collapse menu"
                aria-expanded={!isCollapsed}
              >
                <span className="hidden lg:inline" title="Collapse Sidebar"><PanelLeftClose className="w-4 h-4" /></span>
                <span className="lg:hidden" title="Close Menu"><X className="w-4 h-4" /></span>
              </button>
            </div>
          </div>

          <div className="px-4 pt-4">
            <label className="relative block">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={menuSearch}
                onChange={(event) => setMenuSearch(event.target.value)}
                placeholder="Search admin menu..."
                aria-label="Search admin menu"
                className="w-full rounded-lg border border-slate-200 bg-[#f5f6f8] py-2 pl-9 pr-3 text-[13px] text-slate-700 outline-none transition-colors placeholder:text-slate-400 focus:border-brand-300 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-white dark:focus:border-brand-400"
              />
            </label>
          </div>

          {/* Navigation Links */}
          <nav className="px-3 py-3 space-y-0.5 text-[13px] font-medium">
            {menuItems.length === 0 ? (
              <p className="px-3 py-4 text-center text-xs font-medium text-slate-400">
                No admin sections found.
              </p>
            ) : menuItems.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;
              return (
                <Link
                  key={`${item.label}-${item.href}`}
                  href={item.href}
                  onClick={handleLinkClick}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors ${
                    item.indent ? 'pl-9 text-xs' : ''
                  } ${
                    isActive
                      ? 'bg-brand-50 text-brand-700 font-semibold shadow-[inset_3px_0_0_currentColor] dark:bg-brand-500/15 dark:text-brand-300'
                      : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-white'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-brand-600 dark:text-brand-300' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Role Badge and System Status */}
        <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-bold text-slate-600 dark:text-slate-300 shrink-0">
              {(currentUser?.role_name || 'SA').slice(0, 2).toUpperCase()}
            </div>
            <div className="flex-1 min-w-0">
              <span className="text-slate-700 dark:text-white font-semibold block truncate">
                {currentUser?.role_name || 'Super Administrator'}
              </span>
              <span className="text-[11px] text-slate-400">Staff</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
