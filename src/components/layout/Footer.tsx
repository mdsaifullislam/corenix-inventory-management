'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useSiteName } from '@/components/SiteNameProvider';
import { useFeatures } from '@/components/FeatureProvider';
import Link from 'next/link';
import { Mail, Facebook, Instagram, Linkedin, Youtube, Play } from 'lucide-react';

const linkCls = 'text-slate-300 transition-colors hover:text-white';
const headCls = 'border-b border-white/10 pb-2 text-sm font-bold text-white sm:pb-3 sm:text-base';
const listCls = 'mt-3 space-y-2.5 text-[13px] sm:mt-5 sm:space-y-3.5 sm:text-sm';

interface FooterBranch {
  id: number;
  name: string;
  address: string;
  phone: string;
  email: string;
}

export default function Footer() {
  const siteName = useSiteName();
  const features = useFeatures();
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');
  // Admin → Site Settings values + live branches (null until loaded).
  // Blank values hide their footer element — no href="#" placeholders,
  // no invented addresses. Newsletter/payment fall back to the seeded
  // defaults only until the fetch lands, to avoid a layout flash.
  const [settings, setSettings] = useState<Record<string, string> | null>(null);
  const [branches, setBranches] = useState<FooterBranch[]>([]);

  const footerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    // Below-the-fold content: don't compete with the hero/LCP for a
    // settings+branches request on mount. Start loading when the
    // footer is within 1000px of the viewport — well before it is
    // visible on a scroll, and immediately on an anchor jump to it.
    // SSR/default copy is unchanged until the fetch lands, as before.
    let cancelled = false;
    let started = false;
    const load = () => {
      if (started) return;
      started = true;
      fetch('/api/site-settings')
        .then((r) => r.json())
        .then((d) => {
          if (cancelled || !d?.success) return;
          if (d.settings) setSettings(d.settings);
          if (Array.isArray(d.branches)) setBranches(d.branches);
        })
        .catch(() => undefined);
    };
    const el = footerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      load();
      return () => {
        cancelled = true;
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { rootMargin: '1000px 0px' }
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);

  const newsletterHeading = !features.newsletter ? '' : settings ? settings.newsletter_heading : 'Subscribe to our newsletter';
  const newsletterSubtext = settings
    ? settings.newsletter_subtext
    : 'Get all the latest information on Events, Sales and Offers.';
  const paymentMethods = (settings
    ? settings.payment_methods
    : 'bKash, Nagad, Visa / Master, Cash on Delivery'
  )
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const socials = [
    { icon: Facebook, label: 'Facebook', url: settings?.facebook_url },
    { icon: Instagram, label: 'Instagram', url: settings?.instagram_url },
    { icon: Linkedin, label: 'LinkedIn', url: settings?.linkedin_url },
    { icon: Youtube, label: 'YouTube', url: settings?.youtube_url },
  ].filter((s) => s.url);

  async function subscribe(e: React.FormEvent) {
    e.preventDefault();
    setState('saving');
    try {
      const res = await fetch('/api/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'Subscription failed.');
      setState('done');
      setMessage('Thanks for subscribing!');
      setEmail('');
    } catch (err: any) {
      setState('error');
      setMessage(err?.message || 'Subscription failed.');
    }
  }

  return (
    <footer ref={footerRef} className="mt-12 px-3 pb-3 sm:mt-24 sm:px-5 sm:pb-5">
      {/* Newsletter card overlapping the footer top (hidden when the
          admin clears the heading in Site Settings) */}
      {newsletterHeading && (
      <div className="relative z-10 mx-auto -mb-16 max-w-4xl rounded-lg border border-slate-200 bg-white px-4 py-5 text-center shadow-md dark:border-slate-700 dark:bg-slate-900 sm:-mb-24 sm:px-12 sm:py-10">
        <h3 className="text-lg font-black text-slate-900 dark:text-white sm:text-2xl">
          {newsletterHeading}
        </h3>
        {newsletterSubtext && (
          <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400 sm:mt-2 sm:text-sm">
            {newsletterSubtext}
          </p>
        )}
        <form
          onSubmit={subscribe}
          className="mx-auto mt-4 flex max-w-xl items-center gap-1.5 rounded-md border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-800 sm:mt-6 sm:gap-2 sm:p-1.5"
        >
          <Mail className="ml-2 h-4 w-4 shrink-0 text-slate-400 sm:ml-3 sm:h-5 sm:w-5" />
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Enter your email"
            className="w-full min-w-0 bg-transparent py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-white sm:py-2.5"
          />
          <button
            type="submit"
            disabled={state === 'saving'}
            className="shrink-0 rounded-md bg-brand-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-brand-500 disabled:opacity-50 sm:px-5 sm:py-2.5"
          >
            {state === 'saving' ? 'Subscribing…' : 'Subscribe'}
          </button>
        </form>
        {message && (
          <p className={`mt-2 text-[13px] font-semibold sm:mt-3 sm:text-sm ${state === 'done' ? 'text-emerald-600' : 'text-red-600'}`}>
            {message}
          </p>
        )}
      </div>
      )}

      {/* Dark footer body */}
      <div className="overflow-hidden rounded-lg bg-[#15181d] text-sm text-slate-300">
        <div className={`mx-auto grid max-w-7xl grid-cols-2 gap-x-5 gap-y-7 px-5 pb-8 sm:gap-10 sm:px-10 sm:pb-14 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1.3fr] ${newsletterHeading ? 'pt-24 sm:pt-36' : 'pt-8 sm:pt-14'}`}>
          {/* Brand */}
          <div className="col-span-2 min-w-0 md:col-span-1">
            <Link href="/" className="text-3xl font-black lowercase tracking-tight text-white sm:text-4xl">
              {siteName.toLowerCase()}
              <sup className="ml-0.5 text-sm font-bold">™</sup>
            </Link>
            {settings?.tagline && (
              <p className="mt-3 text-[13px] leading-relaxed text-slate-300 sm:mt-5 sm:max-w-xs sm:text-sm">
                {settings.tagline}
              </p>
            )}
            {(settings?.phone || settings?.email || settings?.website) && (
              <div className="mt-3 space-y-1 text-[13px] sm:mt-4 sm:text-sm">
                {settings.phone && (
                  <p>
                    <a href={`tel:${settings.phone.replace(/[^\d+]/g, '')}`} className={linkCls}>
                      {settings.phone}
                    </a>
                  </p>
                )}
                {settings.email && (
                  <p>
                    <a href={`mailto:${settings.email}`} className={linkCls}>
                      {settings.email}
                    </a>
                  </p>
                )}
                {settings.website && (
                  <p>
                    <a href={settings.website} target="_blank" rel="noopener noreferrer" className={linkCls}>
                      {settings.website.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
                    </a>
                  </p>
                )}
              </div>
            )}
            {socials.length > 0 && (
              <div className="mt-4 flex gap-2 sm:mt-6 sm:gap-3">
                {socials.map(({ icon: Icon, label, url }) => (
                  <a
                    key={label}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={label}
                    className="flex h-9 w-9 items-center justify-center rounded-md bg-white/5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white sm:h-11 sm:w-11"
                  >
                    <Icon className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                  </a>
                ))}
              </div>
            )}
            {settings?.play_store_url && (
              <div className="mt-4 flex items-center gap-3 sm:mt-7 sm:block">
                <p className="text-[13px] text-slate-300 sm:text-sm">Download Our App:</p>
                <a
                  href={settings.play_store_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-black px-3 py-1.5 text-white transition-colors hover:bg-white/10 sm:mt-3 sm:gap-2.5 sm:px-3.5 sm:py-2"
                >
                  <Play className="h-5 w-5 fill-current sm:h-6 sm:w-6" />
                  <span className="leading-tight">
                    <span className="block text-[9px] uppercase tracking-wider text-slate-300">Get it on</span>
                    <span className="block text-sm font-bold sm:text-base">Google Play</span>
                  </span>
                </a>
              </div>
            )}
          </div>

          {/* Company */}
          <div className="min-w-0">
            <h4 className={headCls}>Company</h4>
            <ul className={listCls}>
              <li><Link href="/about" className={linkCls}>About Us</Link></li>
              <li><Link href="/stores" className={linkCls}>Our Stores</Link></li>
              {features.offers && <li><Link href="/offer" className={linkCls}>Offers</Link></li>}
              {features.pc_builder && <li><Link href="/pc-builder" className={linkCls}>PC Builder</Link></li>}
              <li><Link href="/products" className={linkCls}>All Products</Link></li>
              {features.complaint && <li><Link href="/complaint" className={linkCls}>Submit a Complaint</Link></li>}
              <li><Link href="/admin" prefetch={false} className={linkCls}>Admin &amp; Staff Portal</Link></li>
            </ul>
          </div>

          {/* Help Center */}
          <div className="min-w-0">
            <h4 className={headCls}>Help Center</h4>
            <ul className={listCls}>
              {features.rma && <li><Link href="/rma" className={linkCls}>RMA Case Tracking</Link></li>}
              {features.emi && <li><Link href="/emi-calculator" className={linkCls}>EMI Calculator</Link></li>}
              <li><Link href="/ups-calculator" className={linkCls}>UPS Calculator</Link></li>
              <li><Link href="/account" className={linkCls}>My Account</Link></li>
              <li><Link href="/cart" className={linkCls}>My Cart</Link></li>
              <li><Link href="/checkout" className={linkCls}>Checkout</Link></li>
              <li><Link href="/search" className={linkCls}>Search Products</Link></li>
            </ul>
          </div>

          {/* Terms & Conditions */}
          <div className="min-w-0">
            <h4 className={headCls}>Terms &amp; Conditions</h4>
            <ul className={listCls}>
              <li><Link href="/terms-and-conditions" className={linkCls}>Terms &amp; Conditions</Link></li>
              <li><Link href="/refund-policy" className={linkCls}>Refund Policy</Link></li>
              <li><Link href="/privacy-policy" className={linkCls}>Privacy Policy</Link></li>
              <li><Link href="/warranty-policy" className={linkCls}>Warranty Policy</Link></li>
              {features.emi && <li><Link href="/emi-calculator" className={linkCls}>EMI Policy</Link></li>}
              <li><Link href="/about" className={linkCls}>About {siteName}</Link></li>
            </ul>
          </div>

          {/* Branch location — live branches table via /api/site-settings,
              edited in Admin → Branches. No branches = no invented
              addresses, just the stores link. */}
          <div className="min-w-0">
            <h4 className={headCls}>Branch location</h4>
            <div className="mt-3 space-y-2.5 text-[13px] leading-snug sm:mt-5 sm:space-y-4 sm:text-sm sm:leading-relaxed">
              {branches.map((branch) => (
                <div key={branch.id}>
                  <p>
                    <strong className="text-white">{branch.name}:</strong>
                    {branch.address ? ` ${branch.address}` : ''}
                  </p>
                  {branch.phone && (
                    <p>
                      <a href={`tel:${branch.phone.replace(/[^\d+]/g, '')}`} className={linkCls}>
                        {branch.phone}
                      </a>
                    </p>
                  )}
                  {branch.email && (
                    <p>
                      <a href={`mailto:${branch.email}`} className={linkCls}>
                        {branch.email}
                      </a>
                    </p>
                  )}
                </div>
              ))}
              <Link href="/stores" className="inline-block font-semibold text-white underline underline-offset-4 hover:text-brand-300">
                See more
              </Link>
            </div>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="px-5 pb-6 sm:px-10 sm:pb-8">
          <div className="mx-auto max-w-4xl border-t border-white/10 px-2 pb-1 pt-4 text-center sm:px-6 sm:pb-2 sm:pt-6">
            <p className="text-xs text-slate-300 sm:text-sm">
              © {new Date().getFullYear()} Thanks From {siteName} Ltd. | All rights reserved
            </p>
            {paymentMethods.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-semibold sm:mt-3 sm:gap-2">
                {paymentMethods.map((method) => (
                  <span key={method} className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-slate-200">
                    {method}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}
