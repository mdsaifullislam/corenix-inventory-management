'use client';

import React, { useState } from 'react';
import { useSiteName } from '@/components/SiteNameProvider';
import Link from 'next/link';
import { Mail, Facebook, Instagram, Linkedin, Youtube, Play } from 'lucide-react';

const linkCls = 'text-slate-300 transition-colors hover:text-white';
const headCls = 'border-b border-white/10 pb-2 text-sm font-bold text-white sm:pb-3 sm:text-base';
const listCls = 'mt-3 space-y-2.5 text-[13px] sm:mt-5 sm:space-y-3.5 sm:text-sm';

export default function Footer() {
  const siteName = useSiteName();
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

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
    <footer className="mt-12 px-3 pb-3 sm:mt-24 sm:px-5 sm:pb-5">
      {/* Newsletter card overlapping the footer top */}
      <div className="relative z-10 mx-auto -mb-16 max-w-4xl rounded-lg border border-slate-200 bg-white px-4 py-5 text-center shadow-md dark:border-slate-700 dark:bg-slate-900 sm:-mb-24 sm:px-12 sm:py-10">
        <h3 className="text-lg font-black text-slate-900 dark:text-white sm:text-2xl">
          Subscribe to our newsletter
        </h3>
        <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400 sm:mt-2 sm:text-sm">
          Get all the latest information on Events, Sales and Offers.
        </p>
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

      {/* Dark footer body */}
      <div className="overflow-hidden rounded-lg bg-[#15181d] text-sm text-slate-300">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-x-5 gap-y-7 px-5 pb-8 pt-24 sm:gap-10 sm:px-10 sm:pb-14 sm:pt-36 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1.3fr]">
          {/* Brand */}
          <div className="col-span-2 min-w-0 md:col-span-1">
            <Link href="/" className="text-3xl font-black lowercase tracking-tight text-white sm:text-4xl">
              {siteName.toLowerCase()}
              <sup className="ml-0.5 text-sm font-bold">™</sup>
            </Link>
            <p className="mt-3 text-[13px] leading-relaxed text-slate-300 sm:mt-5 sm:max-w-xs sm:text-sm">
              Shop 1: Sector 3, Uttara Model Town, Dhaka-1230. Shop 2: Road 27, Dhanmondi, Dhaka-1209.
            </p>
            <div className="mt-4 flex gap-2 sm:mt-6 sm:gap-3">
              {[
                { icon: Facebook, label: 'Facebook' },
                { icon: Instagram, label: 'Instagram' },
                { icon: Linkedin, label: 'LinkedIn' },
                { icon: Youtube, label: 'YouTube' },
              ].map(({ icon: Icon, label }) => (
                <a
                  key={label}
                  href="#"
                  aria-label={label}
                  className="flex h-9 w-9 items-center justify-center rounded-md bg-white/5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white sm:h-11 sm:w-11"
                >
                  <Icon className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                </a>
              ))}
            </div>
            <div className="mt-4 flex items-center gap-3 sm:mt-7 sm:block">
              <p className="text-[13px] text-slate-300 sm:text-sm">Download Our App:</p>
              <a
                href="#"
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-black px-3 py-1.5 text-white transition-colors hover:bg-white/10 sm:mt-3 sm:gap-2.5 sm:px-3.5 sm:py-2"
              >
                <Play className="h-5 w-5 fill-current sm:h-6 sm:w-6" />
                <span className="leading-tight">
                  <span className="block text-[9px] uppercase tracking-wider text-slate-300">Get it on</span>
                  <span className="block text-sm font-bold sm:text-base">Google Play</span>
                </span>
              </a>
            </div>
          </div>

          {/* Company */}
          <div className="min-w-0">
            <h4 className={headCls}>Company</h4>
            <ul className={listCls}>
              <li><Link href="/about" className={linkCls}>About Us</Link></li>
              <li><Link href="/stores" className={linkCls}>Our Stores</Link></li>
              <li><Link href="/offer" className={linkCls}>Offers</Link></li>
              <li><Link href="/pc-builder" className={linkCls}>PC Builder</Link></li>
              <li><Link href="/products" className={linkCls}>All Products</Link></li>
              <li><Link href="/complaint" className={linkCls}>Submit a Complaint</Link></li>
              <li><Link href="/admin" prefetch={false} className={linkCls}>Admin &amp; Staff Portal</Link></li>
            </ul>
          </div>

          {/* Help Center */}
          <div className="min-w-0">
            <h4 className={headCls}>Help Center</h4>
            <ul className={listCls}>
              <li><Link href="/rma" className={linkCls}>RMA Case Tracking</Link></li>
              <li><Link href="/emi-calculator" className={linkCls}>EMI Calculator</Link></li>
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
              <li><Link href="/emi-calculator" className={linkCls}>EMI Policy</Link></li>
              <li><Link href="/about" className={linkCls}>About {siteName}</Link></li>
            </ul>
          </div>

          {/* Branch location */}
          <div className="min-w-0">
            <h4 className={headCls}>Branch location</h4>
            <div className="mt-3 space-y-2.5 text-[13px] leading-snug sm:mt-5 sm:space-y-4 sm:text-sm sm:leading-relaxed">
              <p>
                <strong className="text-white">Shop 1:</strong> Sector 3, Uttara Model Town, Dhaka-1230.
              </p>
              <p>
                <strong className="text-white">Shop 2:</strong> Road 27, Dhanmondi, Dhaka-1209.
              </p>
              <p>
                <strong className="text-white">RMA &amp; Service Hub:</strong> Level 4, IT Plaza, Agargaon, Dhaka.
              </p>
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
            <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-semibold sm:mt-3 sm:gap-2">
              <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-slate-200">bKash</span>
              <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-slate-200">Nagad</span>
              <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-slate-200">Visa / Master</span>
              <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-slate-200">Cash on Delivery</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
