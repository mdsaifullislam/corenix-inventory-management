'use client';

import React, { useState, useEffect } from 'react';
import { useFeatures } from '@/components/FeatureProvider';
import Link from 'next/link';
import { useSiteName } from '@/components/SiteNameProvider';
import { useRouter } from 'next/navigation';
import { Building2, Bell, Receipt, User, ShieldCheck, LogOut, ExternalLink, Menu } from 'lucide-react';
import NotificationDropdown from './NotificationDropdown';
import { useAdminSidebar } from './AdminSidebarContext';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/radix';

export default function AdminHeader() {
  const features = useFeatures();
  const siteName = useSiteName();
  const router = useRouter();
  const { toggleSidebar, isCollapsed } = useAdminSidebar();
  const [activeBranch, setActiveBranch] = useState('all');
  const [staffUser, setStaffUser] = useState<{
    name?: string;
    email?: string;
    role_name?: string;
    role_slug?: string;
    avatar?: string;
  } | null>(null);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => res.json())
      .then((data) => {
        if (data.authenticated && data.userType === 'staff') {
          setStaffUser(data.user);
        }
      })
      .catch(() => {});
  }, []);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/account';
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  return (
    <header className="h-16 bg-white dark:bg-navy-900 border-b border-slate-200/80 dark:border-slate-800 px-3 sm:px-6 flex items-center justify-between sticky top-0 z-30 transition-colors print:hidden">
      {/* Left: 3-Bar Hamburger Menu Toggle & Branch Context */}
      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
        {/* 3-Bar Menu Toggle: Always visible on mobile; on desktop, hidden when sidebar is open, visible when sidebar is collapsed */}
        <button
          onClick={toggleSidebar}
          className={`p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 dark:text-slate-200 transition-colors items-center justify-center shrink-0 ${
            isCollapsed ? 'flex' : 'flex lg:hidden'
          }`}
          title={isCollapsed ? 'Open sidebar' : 'Toggle navigation menu'}
          aria-label="Toggle navigation menu"
          aria-expanded={!isCollapsed}
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Mobile Header Brand Display (when sidebar is closed) */}
        <div className="flex lg:hidden items-center min-w-0">
          <span className="text-lg font-bold tracking-tight text-slate-800 dark:text-white">
            {siteName}
          </span>
        </div>

        {/* Branch Context Selector (Desktop & Tablet) */}
        <div className="hidden md:flex items-center gap-2 bg-[#f5f6f8] dark:bg-slate-800/80 px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700/80 text-[13px]">
          <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
          <span className="text-slate-400 font-medium hidden lg:inline">Active Location:</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="flex items-center gap-2 text-slate-700 dark:text-white font-semibold outline-none focus-visible:ring-2 focus-visible:ring-brand-300 rounded"
                aria-label="Select active location"
              >
                {[
                  ['all', 'All Locations (Head Office)'],
                  ['shop1', 'Shop 1 (Uttara)'],
                  ['shop2', 'Shop 2 (Dhanmondi)'],
                  ['wh', 'Main Warehouse'],
                  ['rma', 'RMA Service Hub'],
                ].find(([value]) => value === activeBranch)?.[1]}
                <span aria-hidden="true">⌄</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {[
                ['all', 'All Locations (Head Office)'],
                ['shop1', 'Shop 1 (Uttara)'],
                ['shop2', 'Shop 2 (Dhanmondi)'],
                ['wh', 'Main Warehouse'],
                ['rma', 'RMA Service Hub'],
              ].map(([value, label]) => (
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

      {/* Right controls */}
      <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
        {/* View Storefront Link */}
        <Link
          href="/"
          className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 dark:text-slate-200 text-[13px] font-medium transition-colors"
          title="Open Public Storefront"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span className="hidden md:inline">View Store</span>
        </Link>

        {/* Quick POS Button */}
        {features.pos && (
          <Link
            href="/admin/pos"
            className="px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-[13px] flex items-center gap-1.5 transition-colors"
            title="Point of Sale (POS)"
          >
            <Receipt className="w-4 h-4" />
            <span className="hidden sm:inline">Launch POS</span>
            <span className="sm:hidden text-[11px]">POS</span>
          </Link>
        )}

        {/* Notifications Dropdown (New Orders & Safe Stock 10 Alerts) */}
        <NotificationDropdown activeBranch={activeBranch} />

        {/* User status & Logout */}
        <div className="flex items-center gap-2 pl-2 sm:pl-3 border-l border-slate-100 dark:border-slate-800 text-[13px]">
          <div className="w-9 h-9 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-bold text-slate-600 dark:text-slate-300 shrink-0">
            {staffUser?.name?.charAt(0) || 'A'}
          </div>
          <div className="hidden xl:block text-left">
            <span className="text-slate-700 dark:text-white font-semibold block leading-tight truncate max-w-[120px]">
              {staffUser?.name || 'Admin User'}
            </span>
            <span className="text-[11px] text-slate-400 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 text-slate-400" />
              {staffUser?.role_name || 'Admin'}
            </span>
          </div>

          <button
            onClick={handleLogout}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-red-600 transition-colors"
            title="Log Out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
