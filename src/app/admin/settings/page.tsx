'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Building2, Save } from 'lucide-react';
import { adminAlert } from '@/lib/admin-events';
import { MediaPicker } from '@/components/admin/lazy-admin';
import { parseProductAds, type ProductAd } from '@/lib/product-ads';

// Editable storefront settings (everything except the company name,
// which keeps its own rename flow above). Blank = hidden on the site:
// blank social / Play Store URLs remove those footer links, a blank
// WhatsApp number removes the product-page WhatsApp button.
const SETTING_FIELDS: Array<{
  key: string;
  label: string;
  placeholder: string;
  hint?: string;
  type?: string;
}> = [
  { key: 'tagline', label: 'Tagline', placeholder: 'Shown under the logo in the footer' },
  { key: 'phone', label: 'Phone', placeholder: 'Leave blank to hide', type: 'tel' },
  {
    key: 'whatsapp_number',
    label: 'WhatsApp Number',
    placeholder: 'e.g. 8801XXXXXXXXX — blank hides the WhatsApp button',
    hint: 'Digits with country code. Used by the product-page WhatsApp button.',
    type: 'tel',
  },
  { key: 'email', label: 'Email', placeholder: 'Leave blank to hide', type: 'email' },
  { key: 'website', label: 'Website', placeholder: 'https://… — leave blank to hide', type: 'url' },
  { key: 'facebook_url', label: 'Facebook URL', placeholder: 'https://facebook.com/… — blank hides the icon', type: 'url' },
  { key: 'instagram_url', label: 'Instagram URL', placeholder: 'https://instagram.com/… — blank hides the icon', type: 'url' },
  { key: 'linkedin_url', label: 'LinkedIn URL', placeholder: 'https://linkedin.com/… — blank hides the icon', type: 'url' },
  { key: 'youtube_url', label: 'YouTube URL', placeholder: 'https://youtube.com/… — blank hides the icon', type: 'url' },
  { key: 'play_store_url', label: 'Google Play URL', placeholder: 'https://play.google.com/… — blank hides “Download Our App”', type: 'url' },
  {
    key: 'popular_searches',
    label: 'Popular Searches',
    placeholder: 'RTX 5060, Gaming Laptop, SSD',
    hint: 'Comma-separated. Shown as chips when a navbar search finds nothing.',
  },
  {
    key: 'payment_methods',
    label: 'Payment Methods',
    placeholder: 'bKash, Nagad, Visa / Master, Cash on Delivery',
    hint: 'Comma-separated. Shown as badges at the bottom of the footer.',
  },
  { key: 'newsletter_heading', label: 'Newsletter Heading', placeholder: 'Blank hides the newsletter card' },
  { key: 'newsletter_subtext', label: 'Newsletter Subtext', placeholder: 'Shown under the newsletter heading' },
  { key: 'shipping_inside_dhaka', label: 'Shipping Fee — Inside Dhaka (৳)', placeholder: '70', type: 'number' },
  { key: 'shipping_outside_dhaka', label: 'Shipping Fee — Outside Dhaka (৳)', placeholder: '130', type: 'number' },
  { key: 'bin_vat', label: 'BIN / VAT Registration', placeholder: 'Leave blank to hide on invoices' },
  { key: 'address', label: 'Shop Address (invoices/quotes)', placeholder: 'Blank = branch addresses are used' },
  { key: 'quote_terms', label: 'Quote Terms', placeholder: 'One term per line — blank hides terms' },
  {key:'currency_code',label:'Currency Code',placeholder:'BDT / USD / EUR',hint:'Display only — stored amounts are not converted.'},
  {key:'currency_symbol',label:'Currency Symbol',placeholder:'\u09f3 / $ / \u20ac'},
  {key:'currency_name',label:'Currency Name',placeholder:'Taka / Dollar'},
  {key:'number_locale',label:'Number Locale',placeholder:'en-IN (lakh) / en-US'},
  {key:'date_locale',label:'Date Locale',placeholder:'en-GB'},
  {key:'time_zone',label:'Time Zone',placeholder:'Asia/Dhaka',hint:'Display timezone. Business-day boundaries need restart review.'},
  {key:'language',label:'Language Code',placeholder:'en'},
  {key:'country',label:'Country',placeholder:'Bangladesh'},
  {key:'tax_label',label:'Tax Label',placeholder:'VAT / GST / Tax'},
  {key:'tax_rate_percent',label:'Tax Rate % (blank = manual)',placeholder:'',type:'number'},
  {key:'shipping_local_label',label:'Local Shipping Label',placeholder:'Inside Dhaka'},
  {key:'shipping_remote_label',label:'Remote Shipping Label',placeholder:'Outside Dhaka'},
  {key:'logo_url',label:'Logo URL',placeholder:'https://\u2026 blank = text logo',type:'url'},
  {key:'logo_dark_url',label:'Dark Logo URL',placeholder:'https://\u2026',type:'url'},
  {key:'favicon_url',label:'Favicon URL',placeholder:'https://\u2026',type:'url'},
  {key:'og_image_url',label:'Social Share Image URL',placeholder:'https://\u2026',type:'url'},
  {key:'brand_color',label:'Brand Colour',placeholder:'#047857',type:'color'},
  {key:'feature_toggles',label:'Feature Toggles JSON',placeholder:'{"pc_builder":true,"compare":true}',hint:'Keys: pc_builder compare wishlist reviews rma complaint emi newsletter popup visitor_analytics partner_purchasing approvals offers pos. false hides module.'},
  { key: 'quote_validity_days', label: 'Quote Validity (days)', placeholder: '3', type: 'number' },
];

const inputCls =
  'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2.5 text-sm';

export default function AdminSettingsPage() {
  const [current, setCurrent] = useState('');
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [error, setError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [adPickerOpen, setAdPickerOpen] = useState(false);
  const [ads,setAds]=useState<ProductAd[]>([]); const [adPickerIndex,setAdPickerIndex]=useState(0);

  useEffect(() => {
    fetch('/api/admin/site-settings')
      .then(async (r) => { const d = await r.json().catch(() => null); if (!r.ok || !d?.success || !d.settings || typeof d.settings !== 'object') throw new Error('load'); return d; })
      .then((d) => {
        setLoaded(true);
        if (d.success) {
          setCurrent(d.name);
          setName(d.name);
          if (d.settings) { setSettings(d.settings); setAds(parseProductAds(d.settings.product_ads_json,{enabled:d.settings.product_ad_enabled||'1',imageUrl:d.settings.product_ad_image_url||'',linkUrl:d.settings.product_ad_link_url||'',alt:d.settings.product_ad_alt||''})); }
        }
      })
      .catch(() => setSettingsError('Settings could not be loaded — reload before saving. Nothing was changed.'))
      .finally(() => setLoading(false));
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loaded) { setError('Settings did not load — reload before saving.'); return; }
    setError('');
    setSaving(true);
    try {
      const res = await fetch('/api/admin/site-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not save the name.');
      setCurrent(data.name);
      setName(data.name);
      if (data.settings) setSettings(data.settings);
      adminAlert({
        type: 'success',
        title: 'Company name updated',
        message: data.renamed
          ? `The whole site now uses “${data.name}”. ${data.rowsTouched} stored SEO/content rows were updated too.`
          : 'That is already the current name.',
        duration: 6000,
      });
    } catch (err: any) {
      setError(err.message || 'Could not save the name.');
    } finally {
      setSaving(false);
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loaded) { setSettingsError('Settings did not load — reload before saving. Nothing was changed.'); return; }
    setSettingsError('');
    setSavingSettings(true);
    try {
      const payload: Record<string, string> = {};
      for (const field of SETTING_FIELDS) payload[field.key] = settings[field.key] ?? '';
      const cleanAds=ads.filter(a=>a.imageUrl.trim());
      payload.product_ads_json=JSON.stringify(cleanAds);
      const first=cleanAds.find(a=>a.enabled);
      payload.product_ad_enabled=first?'1':'0'; payload.product_ad_image_url=first?.imageUrl||''; payload.product_ad_link_url=first?.linkUrl||''; payload.product_ad_alt=first?.alt||'';
      const res = await fetch('/api/admin/site-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: payload }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not save settings.');
      if (data.settings) setSettings(data.settings);
      adminAlert({
        type: 'success',
        title: 'Site settings saved',
        message: 'Footer, navbar popular searches and the WhatsApp button now use these values (caches refresh within ~30 seconds).',
        duration: 6000,
      });
    } catch (err: any) {
      setSettingsError(err.message || 'Could not save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
        <Building2 className="w-6 h-6" /> Site Settings
      </h1>
      <p className="text-sm text-slate-500 mt-1 mb-6">
        The company name is stored in one central place. Change it here and it updates across the whole
        website — logo, footer, page titles, SEO meta titles and descriptions, Google schema, POS receipts
        and the admin panel. Stored product/brand SEO text that mentions the old name is rewritten
        to the new name automatically.
      </p>

      <form onSubmit={save} className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div>
          <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1">Company / Website Name</label>
          {loading ? (
            <p className="text-sm text-slate-400">Loading current name…</p>
          ) : (
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. GenTech"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-2.5 text-base font-semibold"
            />
          )}
          {current && (
            <p className="text-xs text-slate-400 mt-2">
              Current name: <strong className="text-slate-600 dark:text-slate-200">{current}</strong>
              {name.trim() && name.trim() !== current && (
                <> → will become <strong className="text-emerald-600">{name.trim()}</strong> everywhere, e.g. page titles will read “… | {name.trim()}”.</>
              )}
            </p>
          )}
        </div>
        {error && <p className="text-sm text-rose-600">{error}</p>}
        <button
          type="submit"
          disabled={saving || loading || !name.trim() || name.trim() === current}
          className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#047857] text-white text-sm font-semibold disabled:opacity-50"
        >
          <Save className="w-4 h-4" /> {saving ? 'Saving…' : 'Save Company Name'}
        </button>
        <p className="text-xs text-slate-400">
          Only Super Admin and Admin accounts can change the name. Pages may take up to ~30 seconds to show
          the new name everywhere while caches refresh.
        </p>
      </form>

      <form onSubmit={saveSettings} className="mt-6 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Contact, Social &amp; Storefront Copy</h2>
          <p className="text-xs text-slate-400 mt-1">
            These values drive the footer, navbar popular searches and the product WhatsApp button.
            Leave a field blank to hide it on the site — blank social/Play Store links are not shown at all.
            Footer branch locations come from{' '}
            <Link href="/admin/branches" className="font-semibold text-emerald-600 hover:underline">
              Admin → Branches
            </Link>
            , not from here.
          </p>
        </div>
        {loading ? (
          <p className="text-sm text-slate-400">Loading settings…</p>
        ) : (
          SETTING_FIELDS.map((field) => (
            <div key={field.key}>
              <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1">
                {field.label}
              </label>
              {field.type === 'select' ? (
                <select
                  value={settings[field.key] === '0' ? '0' : '1'}
                  onChange={(e) => setSettings((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  className={inputCls}
                >
                  <option value="1">Show ad</option>
                  <option value="0">Hide ad</option>
                </select>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      type={field.type === 'ad-image' ? 'text' : field.type || 'text'}
                      value={settings[field.key] ?? ''}
                      onChange={(e) => setSettings((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      placeholder={field.placeholder}
                      className={inputCls}
                    />
                    {field.type === 'ad-image' && (
                      <button
                        type="button"
                        onClick={() => setAdPickerOpen(true)}
                        className="shrink-0 rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-semibold dark:border-slate-700"
                      >
                        Choose image
                      </button>
                    )}
                  </div>
                  {field.type === 'ad-image' && settings[field.key] && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={settings[field.key]}
                      alt="Product page ad preview"
                      className="mt-2 aspect-[6/1] w-full rounded-lg border border-slate-200 object-cover dark:border-slate-700"
                    />
                  )}
                </>
              )}
              {field.hint && <p className="text-xs text-slate-400 mt-1">{field.hint}</p>}
            </div>
          ))
        )}

        <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-bold">Product Page Ads</h3><p className="text-xs text-slate-400">Wide banner under product photo (about 6:1, e.g. 1200×200). Multiple ads rotate automatically. No enabled ad = nothing shown.</p></div>
          <button type="button" disabled={ads.length>=10} onClick={()=>setAds(a=>[...a,{enabled:true,imageUrl:'',linkUrl:'',alt:''}])} className="shrink-0 rounded-lg bg-[#047857] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Add ad</button></div>
          <div className="mt-3 space-y-3">{ads.map((ad,i)=>(
            <div key={i} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
              <div className="mb-2 flex items-center justify-between"><label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={ad.enabled} onChange={e=>setAds(a=>a.map((x,j)=>j===i?{...x,enabled:e.target.checked}:x))}/> Ad {i+1} show</label>
              <div className="flex gap-1">{['↑','↓','Delete'].map((label,k)=><button key={label} type="button" disabled={(k===0&&i===0)||(k===1&&i===ads.length-1)} onClick={()=>{if(k===2)setAds(a=>a.filter((_,j)=>j!==i));else setAds(a=>{const n=[...a];const t=n[i];n[i]=n[i+(k===0?-1:1)];n[i+(k===0?-1:1)]=t;return n;});}} className="rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-40 dark:border-slate-700">{label}</button>)}</div></div>
              {ad.imageUrl && <img src={ad.imageUrl} alt="Ad preview" className="mb-2 aspect-[6/1] w-full rounded border object-cover"/>}
              <div className="flex gap-2"><input value={ad.imageUrl} onChange={e=>setAds(a=>a.map((x,j)=>j===i?{...x,imageUrl:e.target.value}:x))} placeholder="Image URL" className={inputCls}/><button type="button" onClick={()=>{setAdPickerIndex(i);setAdPickerOpen(true);}} className="shrink-0 rounded-lg border border-slate-300 px-3 text-sm font-semibold dark:border-slate-700">Choose image</button></div>
              <input value={ad.linkUrl} onChange={e=>setAds(a=>a.map((x,j)=>j===i?{...x,linkUrl:e.target.value}:x))} placeholder="/offer or https://… (blank = not clickable)" className={`${inputCls} mt-2`}/>
              <input value={ad.alt} onChange={e=>setAds(a=>a.map((x,j)=>j===i?{...x,alt:e.target.value}:x))} placeholder="Alt text" className={`${inputCls} mt-2`}/>
            </div>))}</div>
        </div>
        {settingsError && <p className="text-sm text-rose-600">{settingsError}</p>}
        <button
          type="submit"
          disabled={savingSettings || loading}
          className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#047857] text-white text-sm font-semibold disabled:opacity-50"
        >
          <Save className="w-4 h-4" /> {savingSettings ? 'Saving…' : 'Save Settings'}
        </button>
      </form>
      <MediaPicker
        open={adPickerOpen}
        onClose={() => setAdPickerOpen(false)}
        section="banners"
        title="Choose product page ad image"
        onSelect={(url, item) => {
          setAds(a=>a.map((x,j)=>j===adPickerIndex?{...x,imageUrl:url,alt:x.alt||item.alt_text||''}:x));
          setAdPickerOpen(false);
        }}
      />
    </div>
  );
}
