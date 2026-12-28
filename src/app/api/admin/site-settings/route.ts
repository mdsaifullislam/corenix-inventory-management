import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { getCurrentUser, canChangeSiteSettings } from '@/lib/auth';
import {
  getSiteName,
  getSiteSettings,
  setSiteName,
  setSiteSettings,
  SITE_SETTING_KEYS,
  type SiteSettingKey,
} from '@/lib/site-settings';

export const dynamic = 'force-dynamic';

// Staff only (middleware protects /api/admin/*).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  const settings = await getSiteSettings();
  return NextResponse.json({ success: true, name: settings.site_name, settings });
}

// Settings editable through the generic save. site_name is excluded on
// purpose: renaming goes through the `name` field so stored SEO/content
// copy is rewritten too.
const URL_KEYS: SiteSettingKey[] = [
  'website',
  'facebook_url',
  'instagram_url',
  'linkedin_url',
  'youtube_url',
  'play_store_url','logo_url','logo_dark_url','favicon_url','og_image_url',
];
const LIST_KEYS: SiteSettingKey[] = ['popular_searches', 'payment_methods'];

/**
 * Validate + normalize a settings payload. Blank is always allowed
 * (blank = hidden on the storefront). Returns an error string, or the
 * cleaned partial to persist.
 */
function cleanSettings(
  input: unknown
): { error: string } | { values: Partial<Record<SiteSettingKey, string>> } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Settings must be an object of key/value pairs.' };
  }
  const values: Partial<Record<SiteSettingKey, string>> = {};
  for (const key of SITE_SETTING_KEYS) {
    if (key === 'site_name' || key === 'product_ad_default_seeded' || !(key in (input as Record<string, unknown>))) continue;
    let value = String((input as Record<string, unknown>)[key] ?? '').trim().slice(0, key==='product_ads_json'?20000:2000);

    if ((key === 'product_ad_image_url' || key === 'product_ad_link_url') && value) {
      // Ad slot accepts an uploaded media path (/api/media/…), an
      // internal page (/offer) or a full external URL.
      if (value.startsWith('/')) {
        if (value.startsWith('//')) return { error: 'Please enter a valid product ad URL (or leave it blank).' };
      } else {
        if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
        try {
          const url = new URL(value);
          if (!url.hostname.includes('.')) throw new Error('bad host');
          value = url.toString();
        } catch {
          return { error: 'Please enter a valid product ad URL (or leave it blank).' };
        }
      }
    }
    if (key === 'product_ads_json') {
      try {
        const parsed = JSON.parse(value || '[]');
        if (!Array.isArray(parsed) || parsed.length > 10) throw new Error('bad');
        const cleanUrl = (v: unknown) => {
          let u = String(v || '').trim().slice(0,2000);
          if (!u) return '';
          if (u.startsWith('/')) { if (u.startsWith('//')) throw new Error('bad'); return u; }
          if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
          const url = new URL(u); if (!url.hostname.includes('.')) throw new Error('bad'); return url.toString();
        };
        value = JSON.stringify(parsed.map((a:any)=>({enabled:a?.enabled!==false,imageUrl:cleanUrl(a?.imageUrl),linkUrl:cleanUrl(a?.linkUrl),alt:String(a?.alt||'').trim().slice(0,300)})).filter((a:any)=>a.imageUrl));
      } catch { return { error: 'Product page ads must be a valid list of up to 10 ads with valid image/link URLs.' }; }
    }
    if (key === 'product_ad_enabled') value = value === '0' || value.toLowerCase() === 'false' ? '0' : '1';
    if (URL_KEYS.includes(key) && value) {
      // Accept a bare domain and store a real link; anything that is not
      // an http(s) URL after that is rejected instead of saved broken.
      if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
      try {
        const url = new URL(value);
        if (!url.hostname.includes('.')) throw new Error('bad host');
        value = url.toString();
      } catch {
        return { error: `Please enter a valid URL for ${key.replace(/_/g, ' ')} (or leave it blank to hide it).` };
      }
    }
    if (key === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      return { error: 'Please enter a valid email address (or leave it blank to hide it).' };
    }
    if (key === 'whatsapp_number' && value) {
      // wa.me needs digits only (country code + number).
      value = value.replace(/\D/g, '');
      if (value.length < 7 || value.length > 15) {
        return { error: 'WhatsApp number must be 7–15 digits including country code (or blank to hide the button).' };
      }
    }
    if (LIST_KEYS.includes(key) && value) {
      // Normalize "a,, b ,a" → "a, b" (trimmed, empties dropped, deduped).
      const seen = new Set<string>();
      value = value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item && !seen.has(item.toLowerCase()) && seen.add(item.toLowerCase()))
        .join(', ');
    }
    if(key==='currency_code'&&value&&!/^[A-Za-z]{3}$/.test(value))return{error:'Currency code must be 3 letters, e.g. BDT.'};
    if(key==='currency_code')value=value.toUpperCase();
    if(key==='time_zone'&&value){try{new Intl.DateTimeFormat('en',{timeZone:value})}catch{return{error:'Invalid time zone, e.g. Asia/Dhaka.'}}}
    if((key==='number_locale'||key==='date_locale'||key==='language')&&value){try{new Intl.NumberFormat(value)}catch{return{error:'Invalid locale for '+key}}}
    if(key==='brand_color'&&value&&!/^#[0-9a-fA-F]{6}$/.test(value))return{error:'Brand colour must be #RRGGBB.'};
    if(['shipping_inside_dhaka','shipping_outside_dhaka','quote_validity_days','tax_rate_percent'].includes(key)&&value&&!(Number(value)>=0))return{error:key.replace(/_/g,' ')+' must be a number >= 0.'};
    if(key==='feature_toggles'&&value){try{const o=JSON.parse(value);if(!o||typeof o!=='object'||Array.isArray(o))throw 0;value=JSON.stringify(o)}catch{return{error:'Feature toggles must be JSON object.'}}}
    values[key] = value;
  }
  return { values };
}

// Columns whose stored copy carries the company name (SEO titles, meta
// descriptions, category/brand copy, product overviews). On a rename these
// are rewritten from the old name to the new one so stored SEO follows the
// central setting instead of keeping the old brand forever.
const RENAME_TARGETS: Array<{ table: string; columns: string[] }> = [
  { table: 'product_seo', columns: ['meta_title', 'meta_desc', 'og_title', 'og_desc', 'twitter_title', 'twitter_desc', 'seo_description'] },
  { table: 'categories', columns: ['meta_title', 'meta_desc', 'og_title', 'og_desc', 'long_desc', 'short_desc'] },
  { table: 'brands', columns: ['meta_title', 'meta_desc', 'og_title', 'og_desc', 'description', 'short_desc'] },
  { table: 'product_descriptions', columns: ['overview', 'warranty_info', 'rich_content'] },
  { table: 'seo_landing_pages', columns: ['meta_title', 'meta_desc'] },
];

function caseForms(name: string): string[] {
  const forms = new Set<string>();
  forms.add(name);
  forms.add(name.toUpperCase());
  forms.add(name.charAt(0).toUpperCase() + name.slice(1).toLowerCase());
  return [...forms].filter(Boolean);
}

export async function PUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!canChangeSiteSettings(user)) {
    return NextResponse.json(
      { success: false, error: 'Only Super Admin / Admin, or a role given Site Settings menu access, can change site settings.' },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);
  const hasName = body != null && 'name' in body;
  const hasSettings = body != null && 'settings' in body;
  if (!hasName && !hasSettings) {
    return NextResponse.json({ success: false, error: 'Nothing to save: send a company name and/or settings.' }, { status: 400 });
  }

  // Validate settings before touching anything, so a bad URL/email can
  // never half-apply alongside a rename.
  let settingsValues: Partial<Record<SiteSettingKey, string>> | null = null;
  if (hasSettings) {
    const cleaned = cleanSettings(body.settings);
    if ('error' in cleaned) {
      return NextResponse.json({ success: false, error: cleaned.error }, { status: 400 });
    }
    settingsValues = cleaned.values;
  }

  const oldName = await getSiteName();
  let newName = oldName;
  let renamed = false;
  if (hasName) {
    newName = String(body?.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (newName.length < 2) {
      return NextResponse.json({ success: false, error: 'Please enter a company name (at least 2 characters).' }, { status: 400 });
    }
    renamed = newName !== oldName;
  }

  if (!renamed && !settingsValues) {
    return NextResponse.json({
      success: true,
      name: newName,
      renamed: false,
      settings: await getSiteSettings(),
      message: 'That is already the current name.',
    });
  }

  if (renamed) await setSiteName(newName);

  // Rewrite stored copy from the old name to the new one (rename only —
  // a settings-only save must never rewrite stored copy).
  let rowsTouched = 0;
  const oldForms = renamed ? caseForms(oldName).filter((f) => f !== newName) : [];
  for (const target of renamed ? RENAME_TARGETS : []) {
    try {
      const exists = await queryOne<any>(
        `SELECT 1 AS ok FROM information_schema.tables WHERE table_name = ?`,
        [target.table]
      );
      if (!exists) continue;
      const cols = await query<any[]>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = ?`,
        [target.table]
      );
      const present = target.columns.filter((c) => (cols || []).some((r: any) => r.column_name === c));
      if (!present.length) continue;
      for (const form of oldForms) {
        const like = `%${form}%`;
        const where = present.map((c) => `"${c}" LIKE ?`).join(' OR ');
        const countRow = await queryOne<{ c: string }>(
          `SELECT COUNT(*) AS c FROM "${target.table}" WHERE ${where}`,
          present.map(() => like)
        );
        rowsTouched += Number(countRow?.c || 0);
        for (const c of present) {
          await query(
            `UPDATE "${target.table}" SET "${c}" = REPLACE("${c}", ?, ?) WHERE "${c}" LIKE ?`,
            [form, newName, like]
          );
        }
      }
    } catch {
      // A missing/odd table must never block the rename itself.
    }
  }

  const settings = settingsValues
    ? await setSiteSettings(settingsValues)
    : await getSiteSettings();

  return NextResponse.json({
    success: true,
    name: newName,
    renamed,
    rowsTouched,
    settings,
    message: renamed
      ? `Company name changed from ${oldName} to ${newName}. ${rowsTouched} stored SEO/content rows were updated to match.`
      : 'Site settings saved.',
  });
}
