'use client';

import React, { useState } from 'react';
import { useSiteName } from '@/components/SiteNameProvider';
import Link from 'next/link';
import { Mail, Facebook, Instagram, Linkedin, Youtube, Play } from 'lucide-react';

const linkCls = 'text-slate-300 transition-colors hover:text-white';
const headCls = 'border-b border-white/10 pb-3 text-base font-bold text-white';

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
    <footer className="mt-24 px-3 pb-3 sm:px-5 sm:pb-5">
      {/* Newsletter card overlapping the footer top */}
      <div className="relative z-10 mx-auto -mb-24 max-w-4xl rounded-3xl bg-white px-6 py-10 text-center shadow-[0_20px_60px_rgba(0,0,0,0.18)] dark:bg-slate-900 sm:px-12">
        <h3 className="text-xl font-black uppercase tracking-wide text-slate-900 dark:text-white sm:text-2xl">
          Subscribe to our newsletter
        </h3>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Get all the latest information on Events, Sales and Offers.
        </p>
        <form
          onSubmit={subscribe}
          className="mx-auto mt-6 flex max-w-xl items-center gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 dark:border-slate-700 dark:bg-slate-800"
        >
          <Mail className="ml-3 h-5 w-5 shrink-0 text-slate-400" />
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Enter your email"
            className="w-full bg-transparent py-2.5 text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
          />
          <button
            type="submit"
            disabled={state === 'saving'}
            className="shrink-0 rounded-xl px-5 py-2.5 text-sm font-bold text-slate-900 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:text-white dark:hover:bg-slate-700"
          >
            {state === 'saving' ? 'Subscribing…' : 'Subscribe'}
          </button>
        </form>
        {message && (
          <p className={`mt-3 text-sm font-semibold ${state === 'done' ? 'text-emerald-600' : 'text-red-600'}`}>
            {message}
          </p>
        )}
      </div>

      {/* Dark footer body */}
      <div className="overflow-hidden rounded-[2rem] bg-[#15181d] text-sm text-slate-300">
        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-6 pb-14 pt-36 sm:px-10 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1.3fr]">
          {/* Brand */}
          <div>
            <Link href="/" className="text-4xl font-black lowercase tracking-tight text-white">
              {siteName.toLowerCase()}
              <sup className="ml-0.5 text-sm font-bold">™</sup>
            </Link>
            <p className="mt-5 max-w-xs leading-relaxed text-slate-300">
              Shop 1: Sector 3, Uttara Model Town, Dhaka-1230. Shop 2: Road 27, Dhanmondi, Dhaka-1209.
            </p>
            <div className="mt-6 flex gap-3">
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
                  className="flex h-11 w-11 items-center justify-center rounded-full bg-white/5 text-amber-100/80 transition-colors hover:bg-white/10 hover:text-white"
                >
                  <Icon className="h-5 w-5" />
                </a>
              ))}
            </div>
            <p className="mt-7 text-slate-300">Download Our App:</p>
            <a
              href="#"
              className="mt-3 inline-flex items-center gap-2.5 rounded-lg border border-white/15 bg-black px-3.5 py-2 text-white transition-colors hover:bg-white/10"
            >
              <Play className="h-6 w-6 fill-current" />
              <span className="leading-tight">
                <span className="block text-[9px] uppercase tracking-wider text-slate-300">Get it on</span>
                <span className="block text-base font-bold">Google Play</span>
              </span>
            </a>
          </div>

          {/* Company */}
          <div>
            <h4 className={headCls}>Company</h4>
            <ul className="mt-5 space-y-3.5">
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
          <div>
            <h4 className={headCls}>Help Center</h4>
            <ul className="mt-5 space-y-3.5">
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
          <div>
            <h4 className={headCls}>Terms &amp; Conditions</h4>
            <ul className="mt-5 space-y-3.5">
              <li><Link href="/terms-and-conditions" className={linkCls}>Terms &amp; Conditions</Link></li>
              <li><Link href="/refund-policy" className={linkCls}>Refund Policy</Link></li>
              <li><Link href="/privacy-policy" className={linkCls}>Privacy Policy</Link></li>
              <li><Link href="/warranty-policy" className={linkCls}>Warranty Policy</Link></li>
              <li><Link href="/emi-calculator" className={linkCls}>EMI Policy</Link></li>
              <li><Link href="/about" className={linkCls}>About {siteName}</Link></li>
            </ul>
          </div>

          {/* Branch location */}
          <div>
            <h4 className={headCls}>Branch location</h4>
            <div className="mt-5 space-y-4 leading-relaxed">
              <p>
                <strong className="text-white">Shop 1:</strong> Sector 3, Uttara Model Town, Dhaka-1230.
              </p>
              <p>
                <strong className="text-white">Shop 2:</strong> Road 27, Dhanmondi, Dhaka-1209.
              </p>
              <p>
                <strong className="text-white">RMA &amp; Service Hub:</strong> Level 4, IT Plaza, Agargaon, Dhaka.
              </p>
              <Link href="/stores" className="inline-block font-semibold text-white underline underline-offset-4 hover:text-amber-100">
                See more
              </Link>
            </div>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="px-6 pb-8 sm:px-10">
          <div className="mx-auto max-w-4xl rounded-t-[2rem] border border-b-0 border-white/10 px-6 pb-2 pt-6 text-center">
            <p className="text-slate-300">
              © {new Date().getFullYear()} Thanks From {siteName} Ltd. | All rights reserved
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[11px] font-semibold">
              <span className="rounded-md border border-pink-400/30 bg-pink-400/10 px-2 py-0.5 text-pink-300">bKash</span>
              <span className="rounded-md border border-orange-400/30 bg-orange-400/10 px-2 py-0.5 text-orange-300">Nagad</span>
              <span className="rounded-md border border-blue-400/30 bg-blue-400/10 px-2 py-0.5 text-blue-300">Visa / Master</span>
              <span className="rounded-md border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-emerald-300">Cash on Delivery</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
