import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { CalendarDays, Lock, Store } from 'lucide-react';
import ProductCard from '@/components/products/ProductCard';
import { getOfferSectionBySlug, isOfferUpcoming } from '@/lib/offer-sections';
import { parseOfferTime } from '@/lib/offer-time';
import OfferCountdown, { OfferRevealRefresh } from '@/components/offers/OfferCountdown';
import OptimizedImage from '@/components/OptimizedImage';

// Always fresh: whether prices blur depends on the campaign start
// time and the current clock, and an admin edit to starts_at must
// show on the next refresh — a cached page kept showing unblurred
// prices after the start was moved into the future.
export const dynamic = 'force-dynamic';

function formatDate(value: string | null): string | null {
  if (!value) return null;
  const time = parseOfferTime(value);
  if (time === null) return null;
  return new Date(time).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' });
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const section = await getOfferSectionBySlug(slug).catch(() => null);
  return {
    title: section ? `${section.title} | Offers` : 'Offer',
    description: section?.subtitle || 'Offer campaign products.',
  };
}

export default async function OfferCampaignPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const section = await getOfferSectionBySlug(slug);
  if (!section) notFound();
  // Old URL after a slug rename: permanently redirect to the current one.
  if (section.redirectTo) permanentRedirect(`/offer/${section.redirectTo}`);

  const upcoming = isOfferUpcoming(section.starts_at);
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
      <section className="mx-auto max-w-7xl px-4 pt-6">
        <nav className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
          <Link href="/" className="hover:text-green-700">Home</Link>
          <span>/</span>
          <Link href="/offer" className="hover:text-green-700">Offer</Link>
          <span>/</span>
          <span className="text-slate-800 dark:text-slate-200">{section.title}</span>
        </nav>

        {/* Campaign cover image on top */}
        {section.cover_image_url && (
          <OptimizedImage
            src={section.cover_image_url}
            alt={section.title}
            width={1680}
            height={720}
            sizes="(max-width: 1280px) 100vw, 1280px"
            priority
            className="mt-4 aspect-[21/9] w-full rounded-lg border border-slate-200 object-cover shadow-sm dark:border-slate-800"
          />
        )}

        {/* Title, dates and countdown below the cover */}
        <div className="py-8 text-center">
          <h1 className="text-3xl font-black tracking-tight text-slate-900 dark:text-white sm:text-4xl">
            {section.title}
          </h1>
          {section.subtitle && (
            <p className="mx-auto mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-300">
              {section.subtitle}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-xs font-semibold text-slate-600 dark:text-slate-300">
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
          <div className="flex justify-center">
            <OfferCountdown startsAt={section.starts_at} endsAt={section.ends_at} />
          </div>
          {upcoming && (
            <p className="mt-3 flex items-center justify-center gap-1.5 text-xs font-bold text-green-700 dark:text-green-300">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              Prices are hidden until the offer starts — they reveal automatically at launch.
            </p>
          )}
          <OfferRevealRefresh startsAt={section.starts_at} />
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
              className="mt-6 inline-block rounded-md bg-green-700 px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-green-800"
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
                blurPrice={upcoming}
                inOfferSection
              />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
