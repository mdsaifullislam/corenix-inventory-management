import React from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import HeroSlider from '@/components/layout/HeroSlider';
import OptimizedImage from '@/components/OptimizedImage';
import dynamic from 'next/dynamic';

// Interaction-only popup: keep it out of the home page's first-load JS.
const PromotionPopup = dynamic(() => import('@/components/layout/PromotionPopup'));
// Below-the-fold client JS (first product grid sits under hero + categories):
// split out of first-load, but SSR stays on so product/footer HTML and SEO
// content are unchanged. Skeleton matches the card footprint for client-side
// navigations where the chunk is not loaded yet.
const ProductCard = dynamic(() => import('@/components/products/ProductCard'), {
  loading: () => (
    <div
      aria-hidden="true"
      className="h-[380px] animate-pulse rounded-lg border border-slate-200/90 bg-white dark:border-slate-800 dark:bg-slate-900"
    />
  ),
});
const Footer = dynamic(() => import('@/components/layout/Footer'));
// Text strip whose only JS is hover pause: split out of first-load,
// SSR stays on so the marquee HTML is unchanged.
const AnnouncementMarquee = dynamic(
  () => import('@/components/layout/AnnouncementMarquee')
);
import QuickExplore from '@/components/home/QuickExplore';
import { getQuickExplore } from '@/lib/quick-explore';
import { query } from '@/lib/db';
import { getFeatures } from '@/lib/feature-guard';
import { Category, Brand } from '@/lib/types';
import { getLandingProductsForPositions } from '@/lib/landing-products';
import { filterTrueCategories, getCategoryBrandSeparation } from '@/lib/category-brand-separation';
import {
  ShieldCheck,
  Cpu,
  Monitor,
  Laptop,
  HardDrive,
  Zap,
  MapPin,
  Wrench,
  MessageSquareWarning,
  CreditCard,
  Keyboard,
  Mouse,
} from 'lucide-react';

export const revalidate = 60;


type HomeBanner = {
  id?: number;
  title?: string;
  image_url?: string;
  link_url?: string;
};

/**
 * Below-the-fold sections: content-visibility defers their layout/paint
 * until they near the viewport, while SSR HTML, SEO content and hydration
 * stay exactly as before (unlike lazy-mounting, which would drop product
 * names/prices from the initial HTML for a JS chunk the first grid already
 * loads). `auto` in contain-intrinsic-size makes the browser remember each
 * section's real height after first render; the estimate only sizes the
 * scrollbar before that.
 */
const belowFold = (estimatePx: number): React.CSSProperties => ({
  contentVisibility: 'auto',
  containIntrinsicSize: `auto ${estimatePx}px`,
});

/**
 * One DB banner card. Rendered only for banners that exist in the DB with
 * an image; a banner without a link is a plain image (no invented
 * destination or fallback image path).
 */
function BannerCard({
  banner,
  wide = false,
  fullWidth = false,
}: {
  banner: HomeBanner;
  wide?: boolean;
  /** Single banner in a pair row spans the whole container, not half. */
  fullWidth?: boolean;
}) {
  const className =
    'block overflow-hidden rounded-lg transition-colors hover:border-brand-400 dark:hover:border-brand-500/60 border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900';
  const image = (
    <OptimizedImage
      src={banner.image_url as string}
      alt={banner.title || 'Promotional banner'}
      width={wide ? 1600 : 1200}
      height={wide ? 500 : 400}
      sizes={
        wide || fullWidth
          ? '(max-width: 1280px) calc(100vw - 2rem), 1232px'
          : '(max-width: 768px) calc(50vw - 1.5rem), 600px'
      }
      className={
        wide
          ? 'w-full h-auto max-h-[300px] object-cover'
          : 'w-full h-full aspect-[4/3] md:aspect-auto md:max-h-[260px] object-cover'
      }
    />
  );
  return banner.link_url ? (
    <Link href={banner.link_url} className={className}>
      {image}
    </Link>
  ) : (
    <div className={className}>{image}</div>
  );
}

/** Side-by-side DB banner row; renders nothing when no banners exist. */
function BannerPair({ banners }: { banners: HomeBanner[] }) {
  const shown = banners.filter((b) => b.image_url).slice(0, 2);
  if (shown.length === 0) return null;
  return (
    <section
      style={belowFold(300)}
      className="py-8 lg:py-6 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6"
    >
      <div className={`grid gap-2.5 sm:gap-4 md:gap-6 ${shown.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
        {shown.map((banner, idx) => (
          <BannerCard key={banner.id ?? idx} banner={banner} fullWidth={shown.length === 1} />
        ))}
      </div>
    </section>
  );
}

export default async function HomePage() {
  // Features join the same parallel round: awaiting them first serialised
  // a settings round-trip ahead of every home query on a cold cache.
  const [
    features,
    allBanners,
    rawCategories,
    landingSections,
    brands,
    branches,
    quickExplore,
  ] = await Promise.all([
    getFeatures(),
    // Only columns the home sections actually render (button_text /
    // text_color / order_index were fetched and, for hero banners,
    // serialised into the client payload unused).
    query<any[]>(
      `SELECT id, title, subtitle, description, image_url, link_url,
              cta2_text, cta2_link, badge_text, position
       FROM banners WHERE is_active = 1 ORDER BY order_index ASC, id ASC`
    ),
    query<Category[]>(
      `SELECT id, name, slug, image, link_url
       FROM categories
       WHERE is_active = 1 AND is_featured = 1
      ORDER BY order_index ASC, name ASC LIMIT 64`
    ),
    // All three landing sections in one query (was 3 identical shapes).
    getLandingProductsForPositions(['featured', 'gaming_laptops', 'accessories']),
    query<Brand[]>(
      `SELECT id, name, slug, logo
       FROM brands
       WHERE is_active = 1
       ORDER BY is_featured DESC, name ASC LIMIT 13`
    ),
    // Showroom cards come from the branches table (Admin > Branches),
    // never hard-coded names/addresses.
    query<any[]>(
      `SELECT id, name, type, address, phone
       FROM branches
       WHERE COALESCE(is_active, 1) = 1
       ORDER BY CASE type WHEN 'shop' THEN 0 WHEN 'warehouse' THEN 1 WHEN 'rma_center' THEN 2 ELSE 3 END, id ASC`
    ),
    // Admin > Quick Explore. Falls back to category defaults if its
    // tables cannot be created by the app DB user yet.
    getQuickExplore(),
  ]);

  const sep = await getCategoryBrandSeparation().catch(() => null);
  const categories = (sep ? filterTrueCategories(sep, rawCategories || []) : rawCategories || []).slice(0, 16);
  const heroBanners = allBanners?.filter(b => b.position === 'hero') || [];
  const collageBanners = allBanners?.filter(b => b.position === 'hero_collage') || [];
  const beforeLaptopBanners = allBanners?.filter(b => b.position === 'before_laptops') || [];
  const afterLaptopBanners = allBanners?.filter(b => b.position === 'after_laptops') || [];
  const afterAccessoriesBanners = allBanners?.filter(b => b.position === 'after_accessories') || [];
  const promotionBanners = allBanners?.filter(b => b.position === 'popup') || [];
  const promotionBanner = promotionBanners[0];
  const marqueeMessages = allBanners
    ?.filter(b => b.position === 'marquee' && b.title?.trim())
    .map(b => b.title.trim()) || [];

  // HeroSlider is a client component: every field passed here is
  // serialised into the HTML flight payload. Send only what it renders
  // (collage cards never show subtitle/description/CTA copy).
  const heroSlides = heroBanners.map((b) => ({
    id: b.id,
    title: b.title,
    subtitle: b.subtitle,
    description: b.description,
    image_url: b.image_url,
    cta2_text: b.cta2_text,
    cta2_link: b.cta2_link,
    badge_text: b.badge_text,
  }));
  const collageCards = collageBanners.map((b) => ({
    id: b.id,
    title: b.title,
    image_url: b.image_url,
    link_url: b.link_url,
  }));

  // Landing-page product sections are fully controlled by Admin > Landing page
  // merchandising. An empty saved placement intentionally renders no products.
  const landingFeaturedProducts = landingSections.featured || [];
  const landingGamingLaptops = landingSections.gaming_laptops || [];
  const landingAccessories = landingSections.accessories || [];

  // Category Icon helper
  const getCatIcon = (slug: string) => {
    switch (slug) {
      case 'processor': return <Cpu className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
      case 'graphics-card': return <Zap className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
      case 'motherboard': return <Cpu className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
      case 'storage': return <HardDrive className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
      case 'monitors': return <Monitor className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
      case 'gaming-laptop': return <Laptop className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
      case 'keyboard': return <Keyboard className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
      case 'mouse': return <Mouse className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
      default: return <Cpu className="w-6 h-6 text-brand-600 dark:text-brand-400" />;
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      <Navbar />
      {features.popup && <PromotionPopup
        bannerId={promotionBanner?.id}
        imageUrl={promotionBanner?.image_url}
        href={promotionBanner?.link_url}
        alt={promotionBanner?.title || 'Special promotion'}
      />}

      <main className="flex-1">
        {/* HERO SLIDER & 3-COLLAGE SECTION */}
        <section className="w-full border-b border-slate-200/80 dark:border-slate-800/80">
          <HeroSlider
            initialBanners={heroSlides}
            initialCollageBanners={collageCards}
          />
        </section>

        {marqueeMessages.length > 0 && (
          <AnnouncementMarquee messages={marqueeMessages} />
        )}

        {/* SERVICE BUTTONS */}
        {(features.rma || features.complaint || features.emi) && (
        <div className="bg-white dark:bg-navy-900 border-b border-slate-200/80 dark:border-slate-800/80">
          <div className="max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-6 sm:py-8 grid gap-2 sm:gap-3" style={{ gridTemplateColumns: `repeat(${[features.rma, features.complaint, features.emi].filter(Boolean).length}, minmax(0, 1fr))` }}>
            {features.rma && (
              <Link
                href="/rma"
                className="flex items-center justify-center gap-1.5 sm:gap-2 rounded-md border border-brand-200 bg-brand-50 px-2 py-3.5 sm:py-4 text-xs sm:text-sm font-bold text-brand-700 transition-colors hover:bg-brand-600 hover:text-white dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-600 dark:hover:text-white"
              >
                <Wrench className="w-4 h-4 flex-shrink-0" />
                <span className="whitespace-nowrap">RMA Service</span>
              </Link>
            )}
            {features.complaint && (
              <Link
                href="/complaint"
                className="flex items-center justify-center gap-1.5 sm:gap-2 rounded-md border border-brand-200 bg-brand-50 px-2 py-3.5 sm:py-4 text-xs sm:text-sm font-bold text-brand-700 transition-colors hover:bg-brand-600 hover:text-white dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-600 dark:hover:text-white"
              >
                <MessageSquareWarning className="w-4 h-4 flex-shrink-0" />
                <span className="whitespace-nowrap">Complain</span>
              </Link>
            )}
            {features.emi && (
              <Link
                href="/emi-calculator"
                className="flex items-center justify-center gap-1.5 sm:gap-2 rounded-md border border-brand-200 bg-brand-50 px-2 py-3.5 sm:py-4 text-xs sm:text-sm font-bold text-brand-700 transition-colors hover:bg-brand-600 hover:text-white dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-600 dark:hover:text-white"
              >
                <CreditCard className="w-4 h-4 flex-shrink-0" />
                <span className="whitespace-nowrap">EMI</span>
              </Link>
            )}
          </div>
        </div>
        )}

        {/* FEATURED CATEGORY SHOWCASE */}
        <section className="border-b border-slate-200/80 bg-white py-10 dark:border-slate-800/80 dark:bg-navy-900/40">
          <div className="mx-auto max-w-7xl px-4 lg:px-5 xl:px-6">
            <div className="mb-7 flex items-end justify-between">
            <div>
              <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white sm:text-3xl lg:text-[26px] xl:text-3xl">
                Featured Categories
              </h2>
            </div>
            <Link href="/products" className="text-xs font-bold text-slate-600 hover:text-white bg-white hover:bg-brand-600 border border-slate-200 hover:border-brand-600 rounded-md px-3.5 py-1.5 transition-colors dark:text-slate-300 dark:bg-navy-900 dark:border-slate-700 dark:hover:bg-brand-600 dark:hover:border-brand-600">
              <span>View All Categories</span>
            </Link>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-4 lg:grid-cols-8">
              {categories.map((cat) => (
              <Link
                key={cat.id}
                href={cat.link_url || `/${cat.slug}`}
                className="group flex min-w-0 flex-col items-center rounded-lg border border-slate-200 bg-white px-2 py-4 text-center transition-colors hover:border-brand-400 dark:border-slate-800 dark:bg-navy-900 dark:hover:border-brand-500/60"
              >
                <div className="mb-3 flex h-20 w-full items-center justify-center">
                  {cat.image ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <OptimizedImage
                      src={cat.image}
                      alt=""
                      width={160}
                      height={80}
                      sizes="160px"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-16 w-16 items-center justify-center rounded-lg bg-slate-100 text-slate-700 transition-colors group-hover:bg-brand-50 dark:bg-slate-800 dark:text-slate-300 dark:group-hover:bg-brand-500/10">
                      {getCatIcon(cat.slug)}
                    </div>
                  )}
                </div>
                <h3
                  title={cat.name}
                  className="w-full truncate whitespace-nowrap text-xs font-medium leading-tight text-slate-800 transition-colors group-hover:text-brand-700 dark:text-white dark:group-hover:text-brand-300 sm:text-sm"
                >
                  {cat.name}
                </h3>
              </Link>
              ))}
            </div>
          </div>
        </section>

        {/* 1. FEATURED PRODUCTS GRID: TRENDING PRODUCTS & HOT DEALS */}
        <section className="py-16 lg:py-10 xl:py-12 bg-white dark:bg-navy-900/40 border-y border-slate-200/80 dark:border-slate-800/80">
          <div className="max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
            <div className="flex items-end justify-between mb-8 lg:mb-6">
              <div>
                <h2 className="text-2xl sm:text-3xl lg:text-[26px] xl:text-3xl font-extrabold text-slate-900 dark:text-white">
                  Trending Products &amp; Hot Deals
                </h2>
              </div>
              <Link href="/products" className="text-xs font-bold text-slate-600 hover:text-white bg-white hover:bg-brand-600 border border-slate-200 hover:border-brand-600 rounded-md px-3.5 py-1.5 transition-colors dark:text-slate-300 dark:bg-navy-900 dark:border-slate-700 dark:hover:bg-brand-600 dark:hover:border-brand-600">
                <span>See All Hardware</span>
              </Link>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 lg:gap-5">
              {landingFeaturedProducts.map((prod, idx) => (
                <ProductCard key={`feat-prod-${prod.id}-${idx}`} product={prod} />
              ))}
            </div>
          </div>
        </section>

        {/* 2. TWO BANNERS SIDE BY SIDE (BEFORE GAMING LAPTOP) — DB only */}
        <BannerPair banners={beforeLaptopBanners} />

        {/* 3. GAMING LAPTOPS SECTION */}
        <section style={belowFold(1000)} className="py-16 lg:py-10 xl:py-12 bg-white/70 dark:bg-navy-900/40 border-y border-slate-200/80 dark:border-slate-800/80">
          <div className="max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
            <div className="flex items-end justify-between mb-8 lg:mb-6">
              <div>
                <h2 className="text-2xl sm:text-3xl lg:text-[26px] xl:text-3xl font-extrabold text-slate-900 dark:text-white">
                  Gaming &amp; High-Performance Laptops
                </h2>
              </div>
              <Link href="/gaming-laptop" className="text-xs font-bold text-slate-600 hover:text-white bg-white hover:bg-brand-600 border border-slate-200 hover:border-brand-600 rounded-md px-3.5 py-1.5 transition-colors dark:text-slate-300 dark:bg-navy-900 dark:border-slate-700 dark:hover:bg-brand-600 dark:hover:border-brand-600">
                <span>See All Laptops</span>
              </Link>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 lg:gap-5">
              {landingGamingLaptops.map((prod, idx) => (
                <ProductCard key={`laptop-prod-${prod.id}-${idx}`} product={prod} />
              ))}
            </div>
          </div>
        </section>

        {/* 4. TWO BANNERS SIDE BY SIDE (AFTER GAMING LAPTOP) — DB only */}
        <BannerPair banners={afterLaptopBanners} />

        {/* 5. GAMING PERIPHERALS & ACCESSORIES SECTION */}
        <section style={belowFold(1000)} className="py-16 lg:py-10 xl:py-12 bg-white/70 dark:bg-navy-900/40 border-y border-slate-200/80 dark:border-slate-800/80">
          <div className="max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
            <div className="flex items-end justify-between mb-8 lg:mb-6">
              <div>
                <h2 className="text-2xl sm:text-3xl lg:text-[26px] xl:text-3xl font-extrabold text-slate-900 dark:text-white">
                  Gaming Peripherals &amp; Accessories
                </h2>
              </div>
              <Link href="/products" className="text-xs font-bold text-slate-600 hover:text-white bg-white hover:bg-brand-600 border border-slate-200 hover:border-brand-600 rounded-md px-3.5 py-1.5 transition-colors dark:text-slate-300 dark:bg-navy-900 dark:border-slate-700 dark:hover:bg-brand-600 dark:hover:border-brand-600">
                <span>See All Accessories</span>
              </Link>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-6 lg:gap-5">
              {landingAccessories.map((prod, idx) => (
                <ProductCard key={`acc-prod-${prod.id}-${idx}`} product={prod} />
              ))}
            </div>
          </div>
        </section>

        {/* 6. ONE WIDE BANNER (AFTER ACCESSORIES) — DB only */}
        {afterAccessoriesBanners[0]?.image_url && (
          <section style={belowFold(360)} className="py-8 lg:py-6 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
            <BannerCard banner={afterAccessoriesBanners[0]} wide />
          </section>
        )}

        {/* QUICK EXPLORE — fully controlled from Admin > Quick Explore.
            Server component (no client JS to split); the wrapper only
            defers offscreen rendering. */}
        <div style={belowFold(700)}>
          <QuickExplore section={quickExplore.section} cards={quickExplore.cards} />
        </div>

        {/* OFFICIAL BRANDS DIRECTORY */}
        <section style={belowFold(360)} className="py-12 bg-slate-50 dark:bg-navy-900/30 border-t border-slate-200/80 dark:border-slate-800/80">
          <div className="max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
            <div className="text-center max-w-xl mx-auto mb-8">
              <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">Official Brand Ecosystem</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Direct procurement with verifiable serial numbers and manufacturer warranties.</p>
            </div>

            {/* Reference-style brand wall: one bordered grid, no gaps between
                cells. Mobile shows 7 brands + View All Brands (4 x 2);
                desktop shows 13 brands + View All Brands (7 x 2). */}
            <div className="grid grid-cols-4 lg:grid-cols-7 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 dark:border-slate-800 dark:bg-slate-800">
              {brands.map((b, i) => (
                <Link
                  key={b.id}
                  href={`/brand/${b.slug}`}
                  title={b.name}
                  className={`h-16 p-2 sm:h-20 sm:p-3 lg:h-[104px] lg:p-4 bg-white dark:bg-navy-900 transition-colors text-center group items-center justify-center hover:bg-slate-50 dark:hover:bg-navy-800 ${i >= 7 ? 'hidden lg:flex' : 'flex'}`}
                >
                  <div className="w-full h-full flex items-center justify-center">
                    {b.logo ? (
                      <OptimizedImage
                        src={b.logo}
                        alt={`${b.name} logo`}
                        width={140}
                        height={48}
                        sizes="(max-width: 640px) 80px, 140px"
                        className="max-h-7 sm:max-h-9 lg:max-h-10 max-w-full lg:max-w-[130px] object-contain"
                      />
                    ) : (
                      <span className="text-xs sm:text-sm font-extrabold text-slate-800 dark:text-slate-200 group-hover:text-brand-700 dark:group-hover:text-brand-400 transition-colors">
                        {b.name}
                      </span>
                    )}
                  </div>
                </Link>
              ))}
              <Link
                href="/brands"
                className="flex h-16 items-center justify-center bg-slate-900 p-2 text-center text-xs font-bold text-white transition-colors hover:bg-brand-700 sm:h-20 sm:p-3 sm:text-sm lg:h-[104px] lg:p-4 dark:bg-slate-950 dark:hover:bg-brand-700"
              >
                View All Brands
              </Link>
            </div>
          </div>
        </section>

        {/* PHYSICAL BRANCHES LOCATOR HIGHLIGHTS — from the branches table */}
        {(branches?.length ?? 0) > 0 && (
        <section style={belowFold(450)} className="py-16 lg:py-10 xl:py-12 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
          <div className="text-center max-w-xl mx-auto mb-10">
            <h2 className="text-2xl sm:text-3xl lg:text-[26px] xl:text-3xl font-extrabold text-slate-900 dark:text-white">Showrooms & Service Centers</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Pick up orders instantly, test components live, or drop off hardware for warranty diagnosis.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {branches.map((branch: any) => (
              <div key={branch.id} className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 flex flex-col">
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 text-xs font-bold">
                      {branch.type === 'warehouse'
                        ? 'Warehouse'
                        : branch.type === 'rma_center'
                          ? 'Service Center'
                          : 'Showroom'}
                    </span>
                    {branch.type === 'rma_center' ? (
                      <ShieldCheck className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                    ) : (
                      <MapPin className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                    )}
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">{branch.name}</h3>
                  {branch.address && (
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
                      {branch.address}
                    </p>
                  )}
                  {branch.phone && (
                    <p className="text-xs mt-2">
                      <a
                        href={`tel:${String(branch.phone).replace(/[^+0-9]/g, '')}`}
                        className="font-semibold text-brand-700 hover:underline dark:text-brand-300"
                      >
                        {branch.phone}
                      </a>
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
        )}
      </main>

      {/* Footer chunk is already dynamic(); this defers its offscreen
          rendering too. Its settings fetch is IntersectionObserver-gated
          inside Footer and still fires from the reserved box. */}
      <div style={belowFold(600)}>
        <Footer />
      </div>
    </div>
  );
}
