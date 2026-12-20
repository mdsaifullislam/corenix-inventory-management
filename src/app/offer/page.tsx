import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgePercent } from 'lucide-react';
import ProductCard from '@/components/products/ProductCard';
import { getOfferSections } from '@/lib/offer-sections';
import OfferCountdown from '@/components/offers/OfferCountdown';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Offers',
  description: 'Current offers and deals, hand-picked sections with special prices.',
};

export default async function OfferPage() {
  const now = Date.now();
  const sections = (await getOfferSections()).filter(
    (section) =>
      section.products.length > 0 ||
      (section.starts_at !== null && new Date(section.starts_at).getTime() > now)
  );

  return (
    <main className="min-h-screen bg-white dark:bg-navy-950">
      <section className="border-b border-slate-200/80 bg-gradient-to-b from-orange-50/90 via-white to-white dark:border-slate-800/80 dark:from-navy-900/60 dark:via-navy-900/40 dark:to-navy-900/40">
        <div className="mx-auto max-w-7xl px-4 py-12">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
            <BadgePercent className="h-4 w-4" />
            Special deals
          </div>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900 dark:text-white sm:text-4xl">
            Offers
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-500 dark:text-slate-400">
            Hand-picked offer sections. Prices shown are the current selling prices — grab them
            before stock runs out.
          </p>
        </div>
      </section>

      {sections.length === 0 ? (
        <section className="mx-auto max-w-7xl px-4 py-20 text-center">
          <p className="text-lg font-bold text-slate-900 dark:text-white">No offers running right now</p>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Check back soon, or browse the full catalogue meanwhile.
          </p>
          <Link
            href="/products"
            className="mt-6 inline-block rounded-full bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-orange-500 focus-visible:ring-2 focus-visible:ring-orange-400"
          >
            Browse all products
          </Link>
        </section>
      ) : (
        <section className="bg-slate-50 py-10 dark:bg-navy-950">
          <div className="mx-auto flex max-w-7xl flex-col gap-8 px-4">
            {sections.map((section) => {
              const upcoming =
                section.starts_at !== null && new Date(section.starts_at).getTime() > now;
              return (
                <article
                  key={section.id}
                  className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-navy-900"
                >
                  <header
                    className={`border-b px-5 py-5 sm:px-7 ${
                      upcoming
                        ? 'border-sky-100 bg-gradient-to-r from-sky-50 to-white dark:border-slate-800 dark:from-sky-950/40 dark:to-navy-900'
                        : 'border-orange-100 bg-gradient-to-r from-orange-50 to-white dark:border-slate-800 dark:from-orange-950/40 dark:to-navy-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl">
                          {section.title}
                        </h2>
                        {section.subtitle && (
                          <p
                            className={`mt-1 text-sm font-semibold ${
                              upcoming
                                ? 'text-sky-600 dark:text-sky-400'
                                : 'text-orange-600 dark:text-orange-400'
                            }`}
                          >
                            {section.subtitle}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-black uppercase tracking-wider ${
                            upcoming
                              ? 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                              : 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'
                          }`}
                        >
                          {upcoming ? 'Starts soon' : 'Live now'}
                        </span>
                        {section.products.length > 0 && (
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-black uppercase tracking-wider text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {section.products.length} {section.products.length === 1 ? 'product' : 'products'}
                          </span>
                        )}
                      </div>
                    </div>
                    <OfferCountdown startsAt={section.starts_at} endsAt={section.ends_at} />
                  </header>
                  {section.products.length > 0 && (
                    <div className="grid grid-cols-2 gap-4 p-5 sm:p-7 md:grid-cols-4 md:gap-6">
                      {section.products.map((prod, idx) => (
                        <ProductCard key={`offer-${section.id}-${prod.id}-${idx}`} product={prod} offerStartsAt={section.starts_at} offerEndsAt={section.ends_at} />
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}
    </main>
  );
}
