import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgePercent, CalendarDays, Store } from 'lucide-react';
import { getOfferSections } from '@/lib/offer-sections';
import OfferCountdown from '@/components/offers/OfferCountdown';
import OptimizedImage from '@/components/OptimizedImage';

export const revalidate = 30;

export const metadata: Metadata = {
  title: 'Offers',
  description: 'Current offer campaigns and deals.',
};

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default async function OfferPage() {
  const now = Date.now();
  const sections = (await getOfferSections({ includeProducts: false })).filter(
    (section) =>
      (section.product_count || 0) > 0 ||
      (section.starts_at !== null && new Date(section.starts_at).getTime() > now)
  );

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-navy-950">
      <section className="border-b border-slate-200/80 bg-white dark:border-slate-800/80 dark:bg-navy-900">
        <div className="mx-auto max-w-7xl px-4 py-10">
          <nav className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Link href="/" className="hover:text-orange-600">Home</Link>
            <span>/</span>
            <span className="text-slate-800 dark:text-slate-200">Offer</span>
          </nav>
          <div className="mt-4 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-orange-600 dark:text-orange-400">
            <BadgePercent className="h-4 w-4" />
            Special deals
          </div>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-900 dark:text-white sm:text-4xl">
            Offers
          </h1>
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
            className="mt-6 inline-block rounded-full bg-orange-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-orange-500"
          >
            Browse all products
          </Link>
        </section>
      ) : (
        <section className="mx-auto max-w-7xl px-4 py-10">
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {sections.map((section) => {
              const startDate = formatDate(section.starts_at);
              const endDate = formatDate(section.ends_at);
              const dateRange = startDate && endDate
                ? `${startDate} - ${endDate}`
                : endDate
                  ? `Until ${endDate}`
                  : startDate
                    ? `From ${startDate}`
                    : null;
              return (
                <article
                  key={section.id}
                  className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-shadow hover:shadow-md dark:border-slate-800 dark:bg-navy-900"
                >
                  {section.image_url ? (
                    <Link href={`/offer/${section.slug || section.id}`} className="block">
                      <OptimizedImage
                        src={section.image_url}
                        alt={section.title}
                        width={800}
                        height={600}
                        sizes="(max-width: 768px) 100vw, 400px"
                        className="aspect-[4/3] w-full object-cover"
                      />
                    </Link>
                  ) : (
                    /* No image: keep the same empty space so the content
                       below sits in the same place as cards with a poster. */
                    <div className="aspect-[4/3] w-full" aria-hidden="true" />
                  )}
                  <div className="flex flex-1 flex-col px-5 py-4">
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <span className="flex items-center gap-1.5">
                        <CalendarDays className="h-4 w-4 text-slate-400" />
                        {dateRange || 'Ongoing'}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <Store className="h-4 w-4 text-slate-400" />
                        {section.outlet || 'All Outlet'}
                      </span>
                    </div>
                    <h2 className="mt-4 text-center text-xl font-extrabold text-slate-900 dark:text-white">
                      {section.title}
                    </h2>
                    {section.subtitle && (
                      <p className="mt-2 text-center text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                        {section.subtitle}
                      </p>
                    )}
                    {(section.starts_at || section.ends_at) && (
                      <div className="mt-3 flex justify-center">
                        <OfferCountdown
                          startsAt={section.starts_at}
                          endsAt={section.ends_at}
                          variant="compact"
                        />
                      </div>
                    )}
                    <div className="mt-auto pt-5 text-center">
                      <Link
                        href={`/offer/${section.slug || section.id}`}
                        className="inline-block rounded-md bg-blue-700 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-600"
                      >
                        View Details
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </main>
  );
}
