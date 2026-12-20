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

const CAMPAIGN_THEMES = [
  {
    header: 'border-orange-100 bg-gradient-to-r from-orange-50 to-white dark:border-slate-800 dark:from-orange-950/40 dark:to-navy-900',
    subtitle: 'text-orange-600 dark:text-orange-400',
    badge: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
    ring: 'hover:border-orange-300 dark:hover:border-orange-800',
  },
  {
    header: 'border-sky-100 bg-gradient-to-r from-sky-50 to-white dark:border-slate-800 dark:from-sky-950/40 dark:to-navy-900',
    subtitle: 'text-sky-600 dark:text-sky-400',
    badge: 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
    ring: 'hover:border-sky-300 dark:hover:border-sky-800',
  },
  {
    header: 'border-emerald-100 bg-gradient-to-r from-emerald-50 to-white dark:border-slate-800 dark:from-emerald-950/40 dark:to-navy-900',
    subtitle: 'text-emerald-600 dark:text-emerald-400',
    badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
    ring: 'hover:border-emerald-300 dark:hover:border-emerald-800',
  },
  {
    header: 'border-violet-100 bg-gradient-to-r from-violet-50 to-white dark:border-slate-800 dark:from-violet-950/40 dark:to-navy-900',
    subtitle: 'text-violet-600 dark:text-violet-400',
    badge: 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
    ring: 'hover:border-violet-300 dark:hover:border-violet-800',
  },
  {
    header: 'border-rose-100 bg-gradient-to-r from-rose-50 to-white dark:border-slate-800 dark:from-rose-950/40 dark:to-navy-900',
    subtitle: 'text-rose-600 dark:text-rose-400',
    badge: 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300',
    ring: 'hover:border-rose-300 dark:hover:border-rose-800',
  },
];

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
          <div className="mx-auto grid max-w-7xl items-start gap-6 px-4 xl:grid-cols-2">
            {sections.map((section, sectionIndex) => {
              const upcoming =
                section.starts_at !== null && new Date(section.starts_at).getTime() > now;
              const theme = CAMPAIGN_THEMES[sectionIndex % CAMPAIGN_THEMES.length];
              return (
                <article
                  key={section.id}
                  className={`overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm transition-colors dark:border-slate-800 dark:bg-navy-900 ${theme.ring}`}
                >
                  <header
                    className={`border-b px-5 py-5 sm:px-7 ${theme.header}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl">
                          {section.title}
                        </h2>
                        {section.subtitle && (
                          <p className={`mt-1 text-sm font-semibold ${theme.subtitle}`}>
                            {section.subtitle}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-1 text-[11px] font-black uppercase tracking-wider ${theme.badge}`}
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
                    <div className="grid grid-cols-2 gap-4 p-5 sm:p-6">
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
