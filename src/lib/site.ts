// Single source of truth for the public site URL and brand strings used by
// metadata, canonicals, sitemap, robots and JSON-LD. Set SITE_URL (and
// NEXT_PUBLIC_SITE_URL for client components) in the host environment when
// a custom domain is connected — every SEO URL follows automatically. No
// production domain is hard-coded here.
export const SITE_URL = (
  process.env.SITE_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  process.env.NEXT_PUBLIC_APP_URL ||
  'https://corenix-inventory-management.vercel.app'
).replace(/\/+$/, '');

export const SITE_NAME = 'CORENIX';
export const SITE_TAGLINE = 'Largest Computer, Laptop & Gadget Shop in Bangladesh';

export function absoluteUrl(path: string): string {
  if (!path) return SITE_URL;
  if (/^https?:\/\//i.test(path)) return path;
  return `${SITE_URL}${path.startsWith('/') ? '' : '/'}${path}`;
}

// Default social image: a real banner already shipped with the site.
export const DEFAULT_OG_IMAGE = absoluteUrl('/uploads/banners/banner_1790763674021_576.png');

// ---------------------------------------------------------------------------
// Public site settings (site_settings key/value table, served by
// /api/site-settings). Client components read phone/website/address/etc.
// from here instead of hard-coding shop details; anything Saiful has not
// set in Admin → Site Settings stays blank and callers hide it.
// ---------------------------------------------------------------------------
export type SiteSettingsMap = Record<string, string>;

/** Normalise the /api/site-settings payload (flat or nested) to a map. */
export function siteSettingsFromResponse(data: unknown): SiteSettingsMap {
  const out: SiteSettingsMap = {};
  if (!data || typeof data !== 'object') return out;
  const root = data as Record<string, unknown>;
  const nested =
    root.settings && typeof root.settings === 'object'
      ? (root.settings as Record<string, unknown>)
      : {};
  for (const source of [root, nested]) {
    for (const [key, value] of Object.entries(source)) {
      if (value === null || value === undefined || typeof value === 'object') continue;
      out[key] = String(value).trim();
    }
  }
  if (!out.site_name && out.name) out.site_name = out.name;
  // /api/site-settings also returns active branches; derive a display
  // address/phone from them when no explicit setting is filled in.
  const branches = Array.isArray(root.branches) ? root.branches : [];
  for (const b of branches) {
    if (b?.id) {
      if (b.name) out[`branch_${b.id}_name`] = String(b.name).trim();
      if (b.address) out[`branch_${b.id}_address`] = String(b.address).trim();
    }
  }
  if (!out.address && branches.length) {
    out.address = branches
      .map((b: any) => [b?.name, b?.address].filter(Boolean).join(': '))
      .filter(Boolean)
      .join(' · ');
  }
  if (!out.phone && branches.length) {
    const real = branches
      .map((b: any) => String(b?.phone || '').trim())
      .find((phone: string) => phone && !/0{5,}/.test(phone.replace(/\D/g, '')));
    if (real) out.phone = real;
  }
  return out;
}

/** First non-blank value among alias keys, else ''. */
export function settingValue(settings: SiteSettingsMap, ...keys: string[]): string {
  for (const key of keys) {
    const v = (settings[key] || '').trim();
    if (v) return v;
  }
  return '';
}

export async function fetchSiteSettings(): Promise<SiteSettingsMap> {
  try {
    const res = await fetch('/api/site-settings');
    if (!res.ok) return {};
    return siteSettingsFromResponse(await res.json());
  } catch {
    return {};
  }
}
