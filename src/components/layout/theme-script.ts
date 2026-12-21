/**
 * Pre-paint theme script: reads persisted admin theme settings and applies
 * data attributes to <html> before first paint (no flash, no hydration
 * mismatch). Keep the storage key/shape in sync with src/lib/theme-store.ts
 * (zustand persist wraps state as { state: {...}, version: 0 }).
 */
export const ADMIN_THEME_SCRIPT = `
try {
  var raw = localStorage.getItem('bytex_admin_theme');
  var s = raw ? (JSON.parse(raw).state || {}) : {};
  var scheme = s.scheme || 'light';
  var resolved = scheme === 'system'
    ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : scheme;
  var root = document.documentElement;
  root.dataset.adminSkin = s.skin || 'default';
  root.dataset.adminScheme = resolved;
  root.dataset.adminTopbar = s.topbarColor || 'light';
  root.dataset.adminSidenav = s.sidenavColor || 'light';
  root.dataset.adminSidebarSize = s.sidebarSize || 'default';
  root.dataset.adminLayoutWidth = s.layoutWidth || 'fluid';
  root.dataset.adminLayoutPosition = s.layoutPosition || 'fixed';
  root.dir = s.direction || 'ltr';
  root.classList.toggle('dark', resolved === 'dark');
  root.classList.toggle('light', resolved !== 'dark');
  root.setAttribute('data-theme', resolved);
} catch (e) {}
`;
