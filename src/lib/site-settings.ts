import { ensureSchema, query } from '@/lib/db';

// Central site settings (site_settings key/value table). The company name
// and the storefront contact/social/list copy live here exactly once —
// change them in Admin → Site Settings and the storefront (titles, SEO
// metadata, schema, navbar, footer, product WhatsApp button, POS
// receipts) follows. The defaults below are only the first-run seed and
// the fallback when the table is unreachable; once a row exists its
// stored value wins, even when it is deliberately blank (blank social /
// Play Store URLs hide those footer links, a blank WhatsApp number hides
// the product WhatsApp button). Contact details with no known real value
// (phone, email, website, socials, Play Store) seed blank — never invent
// them here; Saiful fills them in Admin → Site Settings.
export const DEFAULT_SITE_NAME = 'CORENIX';

export const SITE_SETTING_KEYS = [
  'site_name',
  'tagline',
  'phone',
  'whatsapp_number',
  'email',
  'website',
  'facebook_url',
  'instagram_url',
  'linkedin_url',
  'youtube_url',
  'play_store_url',
  'popular_searches',
  'payment_methods',
  'newsletter_heading',
  'newsletter_subtext',
  'shipping_inside_dhaka',
  'shipping_outside_dhaka',
  'bin_vat',
  'address',
  'quote_terms',
  'quote_validity_days',
  'currency_code','currency_symbol','currency_name','number_locale','date_locale','time_zone','language','country','tax_label','tax_rate_percent','shipping_local_label','shipping_remote_label','logo_url','logo_dark_url','favicon_url','og_image_url','brand_color','feature_toggles','product_ad_enabled','product_ad_image_url','product_ad_link_url','product_ad_alt','product_ads_json','product_ad_default_seeded',
] as const;

export type SiteSettingKey = (typeof SITE_SETTING_KEYS)[number];
export type SiteSettings = Record<SiteSettingKey, string>;

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  site_name: DEFAULT_SITE_NAME,
  // Previously hardcoded in lib/site.ts (SITE_TAGLINE).
  tagline: 'Largest Computer, Laptop & Gadget Shop in Bangladesh',
  phone: '',
  // The number the product-page WhatsApp button already linked to.
  whatsapp_number: '8809600267364',
  email: '',
  website: '',
  facebook_url: '',
  instagram_url: '',
  linkedin_url: '',
  youtube_url: '',
  play_store_url: '',
  // Previously hardcoded in Navbar (POPULAR_SEARCHES), comma-separated.
  popular_searches: 'RTX 5060, Gaming Laptop, DDR5 RAM, SSD, Monitor, Keyboard',
  // Previously hardcoded as footer badges, comma-separated.
  payment_methods: 'bKash, Nagad, Visa / Master, Cash on Delivery',
  newsletter_heading: 'Subscribe to our newsletter',
  newsletter_subtext: 'Get all the latest information on Events, Sales and Offers.',
  shipping_inside_dhaka: '70',
  shipping_outside_dhaka: '130',
  bin_vat: '',
  address: '',
  quote_terms: '',
  quote_validity_days: '3',
  currency_code:'BDT',currency_symbol:'\u09f3',currency_name:'Taka',number_locale:'en-IN',date_locale:'en-GB',time_zone:'Asia/Dhaka',language:'en',country:'Bangladesh',tax_label:'VAT',tax_rate_percent:'',shipping_local_label:'Inside Dhaka',shipping_remote_label:'Outside Dhaka',logo_url:'',logo_dark_url:'',favicon_url:'',og_image_url:'',brand_color:'#047857',feature_toggles:'{}',product_ad_enabled:'1',product_ad_image_url:'/images/product-ad-banner.png',product_ad_link_url:'/offer',product_ad_alt:'Lego special offers — explore current deals',product_ads_json:'[{"enabled":true,"imageUrl":"/images/product-ad-banner.png","linkUrl":"/offer","alt":"Lego special offers — explore current deals"}]',product_ad_default_seeded:'0',
};

let ensurePromise: Promise<void> | null = null;
export function ensureSettingsTable(): Promise<void> {
  // Promise-memoized; DDL itself is catalog-checked best-effort
  // (ensureSchema) so a postgres-owned site_settings never throws 42501.
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const ready = await ensureSchema('site-settings', [
        `CREATE TABLE IF NOT EXISTS site_settings (
           key VARCHAR(80) PRIMARY KEY,
           value TEXT,
           updated_at TIMESTAMP NOT NULL DEFAULT NOW()
         )`,
      ]);
      if (!ready) return;
      // Seed every known key once in ONE multi-row insert (was one
      // round-trip per key on the first render after startup);
      // existing rows (including deliberate blanks) are never
      // overwritten.
      const values = SITE_SETTING_KEYS.map(() => '(?, ?)').join(', ');
      await query(
        `INSERT INTO site_settings (key, value) VALUES ${values} ON CONFLICT (key) DO NOTHING`,
        SITE_SETTING_KEYS.flatMap((key) => [key, DEFAULT_SITE_SETTINGS[key]])
      ).catch(() => undefined);

      // One-time product-ad seed for databases created before the
      // bundled banner existed (their ad rows are already present but
      // blank). The marker is set whether we seed or find an existing
      // custom ad, so an admin who later changes/removes the ad in
      // Site Settings is never overridden on the next restart.
      try {
        const rows = await query<Array<{ key: string; value: string | null }>>(
          `SELECT key, value FROM site_settings
            WHERE key IN ('product_ad_default_seeded', 'product_ads_json', 'product_ad_image_url')`
        );
        const stored = new Map((rows || []).map((row) => [row.key, row.value ?? '']));
        if (stored.get('product_ad_default_seeded') !== '1') {
          const adsJson = (stored.get('product_ads_json') || '').trim();
          const hasCustomAd =
            Boolean((stored.get('product_ad_image_url') || '').trim()) ||
            (adsJson !== '' && adsJson !== '[]');
          const updates: Array<[SiteSettingKey, string]> = hasCustomAd
            ? [['product_ad_default_seeded', '1']]
            : [
                ['product_ad_enabled', DEFAULT_SITE_SETTINGS.product_ad_enabled],
                ['product_ad_image_url', DEFAULT_SITE_SETTINGS.product_ad_image_url],
                ['product_ad_link_url', DEFAULT_SITE_SETTINGS.product_ad_link_url],
                ['product_ad_alt', DEFAULT_SITE_SETTINGS.product_ad_alt],
                ['product_ads_json', DEFAULT_SITE_SETTINGS.product_ads_json],
                ['product_ad_default_seeded', '1'],
              ];
          const values = updates.map(() => '(?, ?, NOW())').join(', ');
          await query(
            `INSERT INTO site_settings (key, value, updated_at) VALUES ${values}
             ON CONFLICT (key) DO UPDATE
               SET value = EXCLUDED.value, updated_at = NOW()`,
            updates.flatMap(([key, value]) => [key, value])
          );
        }
      } catch {
        // Best-effort like the seed above: a read-only/foreign-owned
        // settings table must never break storefront rendering.
      }
    })();
  }
  return ensurePromise;
}

// Small per-instance cache so an admin edit propagates within ~30s
// everywhere without a database hit on every render.
let cache: { settings: SiteSettings; at: number } | null = null;
let inFlight: Promise<SiteSettings> | null = null;
// Bumped on invalidate: a refresh that started before an admin save
// must neither be handed to post-save callers nor repopulate the
// cache with pre-save values when it lands.
let generation = 0;
const TTL_MS = 30_000;

export async function getSiteSettings(): Promise<SiteSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.settings;
  // TTL expiry must not stampede: concurrent renders share one refresh.
  if (inFlight) return inFlight;
  const gen = generation;
  let promise!: Promise<any>;
  promise = (async () => {
    try {
      await ensureSettingsTable();
      const placeholders = SITE_SETTING_KEYS.map(() => '?').join(', ');
      const rows = await query<Array<{ key: string; value: string | null }>>(
        `SELECT key, value FROM site_settings WHERE key IN (${placeholders})`,
        [...SITE_SETTING_KEYS]
      );
      const settings: SiteSettings = { ...DEFAULT_SITE_SETTINGS };
      for (const row of rows || []) {
        if ((SITE_SETTING_KEYS as readonly string[]).includes(row.key)) {
          // A stored blank is a deliberate "hide this" — keep it blank
          // instead of falling back to the seed default.
          settings[row.key as SiteSettingKey] = row.value ?? '';
        }
      }
      if (!settings.site_name.trim()) settings.site_name = DEFAULT_SITE_NAME;
      if (gen === generation) cache = { settings, at: Date.now() };
      return settings;
    } catch {
      return cache?.settings || { ...DEFAULT_SITE_SETTINGS };
    } finally {
      if (inFlight === promise) inFlight = null;
    }
  })();
  inFlight = promise;
  return inFlight;
}

export async function getSiteName(): Promise<string> {
  const settings = await getSiteSettings();
  return settings.site_name.trim() || DEFAULT_SITE_NAME;
}

export function invalidateSiteSettingsCache() {
  cache = null;
  inFlight = null;
  generation++;
}

export function invalidateSiteNameCache() {
  invalidateSiteSettingsCache();
}

/**
 * Persist a partial settings update. Only known keys are written;
 * unknown keys are ignored so a stray field can never create junk rows.
 * Values are stored trimmed (blank stays blank = hidden on the site).
 */
export async function setSiteSettings(
  partial: Partial<Record<string, string>>
): Promise<SiteSettings> {
  await ensureSettingsTable();
  for (const key of SITE_SETTING_KEYS) {
    if (!(key in partial)) continue;
    const value = String(partial[key] ?? '').trim().slice(0, key === 'product_ads_json' ? 20000 : 2000);
    await query(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, value]
    );
  }
  invalidateSiteSettingsCache();
  return getSiteSettings();
}

export async function setSiteName(name: string): Promise<void> {
  await setSiteSettings({ site_name: name });
}
