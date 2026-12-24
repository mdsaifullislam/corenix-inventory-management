import React from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { MapPin } from 'lucide-react';
import type { Metadata } from 'next';

// Static content page: prerender + ISR so the layout-seeded menu/site name
// refresh within 5 minutes instead of staying at their build-time values.
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Our Shops',
  description: 'Shop locations for pickup and warranty service.',
};

// Only the branch names/areas the shop actually trades under (the same
// Shop 1 / Shop 2 used at checkout). Full street addresses, phone numbers
// and opening hours are not published here until the shop confirms them —
// do not invent them.
const locations = [
  {
    name: 'Shop 1 — Uttara',
    area: 'Sector 3, Uttara, Dhaka',
    note: 'Store pickup for online orders (choose Shop 1 at checkout).',
  },
  {
    name: 'Shop 2 — Dhanmondi',
    area: 'Road 27, Dhanmondi, Dhaka',
    note: 'Store pickup for online orders (choose Shop 2 at checkout).',
  },
  {
    name: 'Warranty / RMA Service',
    area: 'Agargaon, Dhaka',
    note: 'Warranty claims are opened online first — please wait for approval before dropping off a product.',
  },
];

export default function StoresPage() {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans">
      <Navbar />

      <main className="flex-1 max-w-5xl mx-auto px-4 py-10 w-full">
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Our Shops</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
          Pick up an online order from Shop 1 or Shop 2, or open a warranty
          claim online. For the exact address, opening hours, or anything
          else, please{' '}
          <Link href="/complaint" className="font-semibold text-green-700 dark:text-green-400 hover:underline">
            contact us
          </Link>{' '}
          and we will confirm.
        </p>

        <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
          {locations.map((loc) => (
            <section
              key={loc.name}
              className="p-5 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800"
            >
              <h2 className="text-base font-bold text-slate-900 dark:text-white">{loc.name}</h2>
              <p className="mt-2 flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300">
                <MapPin className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
                <span>{loc.area}</span>
              </p>
              <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">{loc.note}</p>
            </section>
          ))}
        </div>

        <p className="mt-8 text-sm text-slate-600 dark:text-slate-300">
          Need warranty service?{' '}
          <Link href="/rma" className="font-semibold text-green-700 dark:text-green-400 hover:underline">
            Track or open an RMA claim
          </Link>
          .
        </p>
      </main>

      <Footer />
    </div>
  );
}
