'use client';

/**
 * Admin theme / layout settings store (Paces-style shell).
 *
 * Single source of truth for skin, colour scheme, topbar/sidenav colours,
 * sidebar size, layout width/direction/position. Persisted to localStorage
 * under `bytex_admin_theme`. The matching pre-paint script lives in
 * `src/components/layout/theme-script.ts` and applies the same settings to
 * <html> before first paint so there is no flash / hydration mismatch.
 *
 * Settings are applied as data attributes + CSS variables on <html>:
 *   data-admin-skin, data-admin-scheme (resolved light|dark),
 *   data-admin-topbar, data-admin-sidenav, data-admin-sidebar-size,
 *   data-admin-layout-width, data-admin-layout-position, dir
 * Token values themselves live in src/styles/themes/*.css.
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const SKINS = [
  'default',
  'minimal',
  'modern',
  'material',
  'saas',
  'flat',
  'soft',
  'mono',
  'zen',
  'elegant',
] as const;
export type Skin = (typeof SKINS)[number];

export type ColorScheme = 'light' | 'dark' | 'system';
export type TopbarColor = 'light' | 'dark' | 'gray' | 'gradient';
export type SidenavColor = 'light' | 'dark' | 'gray' | 'gradient' | 'image';
export type SidebarSize = 'default' | 'compact' | 'condensed' | 'on-hover' | 'offcanvas';
export type LayoutWidth = 'fluid' | 'boxed';
export type LayoutDirection = 'ltr' | 'rtl';
export type LayoutPosition = 'fixed' | 'scrollable';

export interface AdminThemeSettings {
  skin: Skin;
  scheme: ColorScheme;
  topbarColor: TopbarColor;
  sidenavColor: SidenavColor;
  sidebarSize: SidebarSize;
  layoutWidth: LayoutWidth;
  direction: LayoutDirection;
  layoutPosition: LayoutPosition;
  showSidebarUser: boolean;
  showPromoCard: boolean;
}

export const DEFAULT_THEME_SETTINGS: AdminThemeSettings = {
  skin: 'default',
  scheme: 'light',
  topbarColor: 'light',
  sidenavColor: 'light',
  sidebarSize: 'default',
  layoutWidth: 'fluid',
  direction: 'ltr',
  layoutPosition: 'fixed',
  showSidebarUser: true,
  showPromoCard: true,
};

export const THEME_STORAGE_KEY = 'bytex_admin_theme';

interface AdminThemeStore extends AdminThemeSettings {
  /** Resolved light/dark after applying the `system` preference. */
  resolvedScheme: 'light' | 'dark';
  customizerOpen: boolean;
  set: (patch: Partial<AdminThemeSettings>) => void;
  setCustomizerOpen: (open: boolean) => void;
  reset: () => void;
}

export function resolveScheme(scheme: ColorScheme): 'light' | 'dark' {
  if (scheme !== 'system') return scheme;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

/** Push settings onto <html> so CSS variables + Tailwind dark: react. */
export function applyThemeToDocument(settings: AdminThemeSettings) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const resolved = resolveScheme(settings.scheme);
  root.dataset.adminSkin = settings.skin;
  root.dataset.adminScheme = resolved;
  root.dataset.adminTopbar = settings.topbarColor;
  root.dataset.adminSidenav = settings.sidenavColor;
  root.dataset.adminSidebarSize = settings.sidebarSize;
  root.dataset.adminLayoutWidth = settings.layoutWidth;
  root.dataset.adminLayoutPosition = settings.layoutPosition;
  root.dir = settings.direction;
  // Tailwind darkMode is ["class", '[data-theme="dark"]'] — drive both so
  // existing admin pages' dark: variants follow the admin scheme.
  root.classList.toggle('dark', resolved === 'dark');
  root.classList.toggle('light', resolved !== 'dark');
  root.setAttribute('data-theme', resolved);
  return resolved;
}

export const useAdminTheme = create<AdminThemeStore>()(
  persist(
    (set, get) => ({
      ...DEFAULT_THEME_SETTINGS,
      resolvedScheme: 'light',
      customizerOpen: false,
      set: (patch) => {
        const next = { ...get(), ...patch };
        const resolvedScheme = applyThemeToDocument(next) || resolveScheme(next.scheme);
        set({ ...patch, resolvedScheme });
      },
      setCustomizerOpen: (customizerOpen) => set({ customizerOpen }),
      reset: () => {
        const resolvedScheme =
          applyThemeToDocument(DEFAULT_THEME_SETTINGS) ||
          resolveScheme(DEFAULT_THEME_SETTINGS.scheme);
        set({ ...DEFAULT_THEME_SETTINGS, resolvedScheme });
      },
    }),
    {
      name: THEME_STORAGE_KEY,
      partialize: (state) => ({
        skin: state.skin,
        scheme: state.scheme,
        topbarColor: state.topbarColor,
        sidenavColor: state.sidenavColor,
        sidebarSize: state.sidebarSize,
        layoutWidth: state.layoutWidth,
        direction: state.direction,
        layoutPosition: state.layoutPosition,
        showSidebarUser: state.showSidebarUser,
        showPromoCard: state.showPromoCard,
      }),
      onRehydrateStorage: () => (state) => {
        if (state) {
          const resolvedScheme = applyThemeToDocument(state) || resolveScheme(state.scheme);
          useAdminTheme.setState({ resolvedScheme });
        }
      },
    }
  )
);
