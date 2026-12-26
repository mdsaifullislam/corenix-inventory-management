import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import OptimizedImage from '@/components/OptimizedImage';
import { query } from '@/lib/db';
import { Brand } from '@/lib/types';
import { getSiteName } from '@/lib/site-settings';

export const revalidate = 3600;

export async function generateMetadata(): Promise<Metadata> {
  const siteName = await getSiteName();
  return {
    title: `All Brands | ${siteName}`,
    description: `Browse all official brands available at ${siteName}.`,
  };
}

export default async function BrandsPage() {
  const brands = await query<Brand[]>(
    `SELECT id, name, slug, logo
     FROM brands
     WHERE is_active = 1
     ORDER BY is_featured DESC, name ASC`
  );

  return (
    <>
      <Navbar />
      <main className="bg-slate-50 dark:bg-navy-900/30">
        <section className="max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-10">
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">All Brands</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-8">
            {brands.length} official brands with manufacturer warranties.
          </p>

          {brands.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">No brands available right now.</p>
          ) : (
            <div className="grid grid-cols-4 sm:grid-cols-5 lg:grid-cols-6 gap-2 sm:gap-3.5">
              {brands.map((b) => (
                <Link
                  key={b.id}
                  href={`/brand/${b.slug}`}
                  title={b.name}
                  className="h-16 p-2 sm:h-24 sm:p-4 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 hover:border-brand-400 dark:hover:border-brand-500/60 transition-colors text-center group flex items-center justify-center"
                >
                  {b.logo ? (
                    <OptimizedImage
                      src={b.logo}
                      alt={`${b.name} logo`}
                      width={140}
                      height={48}
                      sizes="(max-width: 640px) 80px, 140px"
                      className="max-h-7 sm:max-h-10 max-w-full sm:max-w-[130px] object-contain"
                    />
                  ) : (
                    <span className="text-xs sm:text-sm font-extrabold text-slate-800 dark:text-slate-200 group-hover:text-brand-700 dark:group-hover:text-brand-400 transition-colors">
                      {b.name}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>
      <Footer />
    </>
  );
}
