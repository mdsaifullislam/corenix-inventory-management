import React from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { MapPin, Phone, Mail } from 'lucide-react';
import type { Metadata } from 'next';
import { query } from '@/lib/db';
import { getFeatures } from '@/lib/feature-guard';

// DB-backed page: prerender + ISR so branch edits in Admin > Branches
// refresh within 5 minutes instead of staying at their build-time values.
export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Our Shops',
  description: 'Shop locations for pickup and warranty service.',
};

interface Branch {
  id: number;
  name: string;
  code?: string | null;
  type?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
}

function typeLabel(type?: string | null): string {
  if (type === 'warehouse') return 'Warehouse';
  if (type === 'rma_center') return 'Warranty / RMA Service';
  return 'Showroom';
}

export default async function StoresPage() {
  const features = await getFeatures();
  // Locations come from the branches table (Admin > Branches) — never
  // hard-coded names, addresses or phone numbers.
  let branches: Branch[] = [];
  try {
    branches =
      (await query<Branch[]>(
        `SELECT id, name, code, type, address, phone, email
         FROM branches
         WHERE COALESCE(is_active, 1) = 1
         ORDER BY CASE type WHEN 'shop' THEN 0 WHEN 'warehouse' THEN 1 WHEN 'rma_center' THEN 2 ELSE 3 END, id ASC`
      )) || [];
  } catch (error) {
    console.error('Fetch branches for stores page error:', error);
    branches = [];
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans">
      <Navbar />

      <main className="flex-1 max-w-5xl mx-auto px-4 py-10 w-full">
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Our Shops</h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
          Pick up an online order from one of our shops, or open a warranty
          claim online. For opening hours or anything else, please{' '}
          {features.complaint ? (
            <Link href="/complaint" className="font-semibold text-green-700 dark:text-green-400 hover:underline">contact us</Link>
          ) : 'contact us'}{' '}
          and we will confirm.
        </p>

        {branches.length > 0 ? (
          <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
            {branches.map((branch) => (
              <section
                key={branch.id}
                className="p-5 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800"
              >
                <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  {typeLabel(branch.type)}
                </p>
                <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">{branch.name}</h2>
                {branch.address && (
                  <p className="mt-2 flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <MapPin className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
                    <span>{branch.address}</span>
                  </p>
                )}
                {branch.phone && (
                  <p className="mt-2 flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <Phone className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
                    <a
                      href={`tel:${String(branch.phone).replace(/[^+0-9]/g, '')}`}
                      className="font-semibold text-green-700 dark:text-green-400 hover:underline"
                    >
                      {branch.phone}
                    </a>
                  </p>
                )}
                {branch.email && (
                  <p className="mt-2 flex items-start gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <Mail className="w-4 h-4 mt-0.5 shrink-0 text-slate-400" />
                    <a
                      href={`mailto:${branch.email}`}
                      className="font-semibold text-green-700 dark:text-green-400 hover:underline break-all"
                    >
                      {branch.email}
                    </a>
                  </p>
                )}
                {branch.type === 'rma_center' && (
                  <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                    Warranty claims are opened online first — please wait for
                    approval before dropping off a product.
                  </p>
                )}
              </section>
            ))}
          </div>
        ) : (
          <p className="mt-8 text-sm text-slate-600 dark:text-slate-300">
            No shop locations are listed yet. Please{' '}
            {features.complaint ? (
              <Link href="/complaint" className="font-semibold text-green-700 dark:text-green-400 hover:underline">contact us</Link>
            ) : 'contact us'}{' '}
            and we will help.
          </p>
        )}

        {features.rma && (
          <p className="mt-8 text-sm text-slate-600 dark:text-slate-300">
            Need warranty service?{' '}
            <Link href="/rma" className="font-semibold text-green-700 dark:text-green-400 hover:underline">
              Track or open an RMA claim
            </Link>
            .
          </p>
        )}
      </main>

      <Footer />
    </div>
  );
}
