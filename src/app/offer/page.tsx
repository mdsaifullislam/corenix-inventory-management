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
        sections.map((section) => (
          <section
            key={section.id}
            className="border-b border-slate-200/80 py-12 dark:border-slate-800/80"
          >
            <div className="mx-auto max-w-7xl px-4">
              <div className="mb-8">
                <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl">
                  {section.title}
                </h2>
                {section.subtitle && (
                  <p className="mt-1 text-sm font-semibold text-orange-600 dark:text-orange-400">
                    {section.subtitle}
                  </p>
                )}
                <OfferCountdown startsAt={section.starts_at} endsAt={section.ends_at} />
              </div>
              <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
                {section.products.map((prod, idx) => (
                  <ProductCard key={`offer-${section.id}-${prod.id}-${idx}`} product={prod} offerStartsAt={section.starts_at} offerEndsAt={section.ends_at} />
                ))}
              </div>
            </div>
          </section>
        ))
      )}
    </main>
  );
}
