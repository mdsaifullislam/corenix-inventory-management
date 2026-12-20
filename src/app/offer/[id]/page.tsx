import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CalendarDays, Store } from 'lucide-react';
import ProductCard from '@/components/products/ProductCard';
import { getOfferSectionById } from '@/lib/offer-sections';
import OfferCountdown from '@/components/offers/OfferCountdown';

export const dynamic = 'force-dynamic';

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const section = await getOfferSectionById(Number(id)).catch(() => null);
  return {
    title: section ? `${section.title} | Offers` : 'Offer',
    description: section?.subtitle || 'Offer campaign products.',
  };
}

export default async function OfferCampaignPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const section = await getOfferSectionById(Number(id));
  if (!section) notFound();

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
    <main className="min-h-screen bg-white dark:bg-navy-950">
      <section className="border-b border-slate-200/80 bg-gradient-to-b from-orange-50/90 via-white to-white dark:border-slate-800/80 dark:from-navy-900/60 dark:via-navy-900/40 dark:to-navy-900/40">
        <div className="mx-auto max-w-7xl px-4 py-10">
          <nav className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
            <Link href="/" className="hover:text-orange-600">Home</Link>
            <span>/</span>
            <Link href="/offer" className="hover:text-orange-600">Offer</Link>
            <span>/</span>
            <span className="text-slate-800 dark:text-slate-200">{section.title}</span>
          </nav>
          <div className="mt-5 grid items-center gap-8 lg:grid-cols-2">
            <div>
              <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-white sm:text-4xl">
                {section.title}
              </h1>
              {section.subtitle && (
                <p className="mt-2 max-w-2xl text-sm font-semibold text-orange-600 dark:text-orange-400">
                  {section.subtitle}
                </p>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-600 dark:text-slate-300">
                {dateRange && (
                  <span className="flex items-center gap-1.5">
                    <CalendarDays className="h-4 w-4 text-slate-400" />
                    {dateRange}
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <Store className="h-4 w-4 text-slate-400" />
                  {section.outlet || 'All Outlet'}
                </span>
                <span>
                  {section.products.length} {section.products.length === 1 ? 'product' : 'products'}
                </span>
              </div>
              <OfferCountdown startsAt={section.starts_at} endsAt={section.ends_at} />
            </div>
            {section.image_url && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={section.image_url}
                alt={section.title}
                className="max-h-80 w-full rounded-2xl border border-slate-200 object-cover shadow-sm dark:border-slate-800"
              />
            )}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-10">
        {section.products.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-lg font-bold text-slate-900 dark:text-white">
              Products for this campaign are coming soon
            </p>
            <Link
              href="/offer"
              className="mt-6 inline-block rounded-md bg-blue-700 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-600"
            >
              Back to all offers
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4 md:gap-6">
            {section.products.map((prod, idx) => (
              <ProductCard
                key={`offer-${section.id}-${prod.id}-${idx}`}
                product={prod}
                offerStartsAt={section.starts_at}
                offerEndsAt={section.ends_at}
              />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
