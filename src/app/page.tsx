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
import AnnouncementMarquee from '@/components/layout/AnnouncementMarquee';
import { query } from '@/lib/db';
import { Category, Brand } from '@/lib/types';
import { getLandingProductsForPositions } from '@/lib/landing-products';
import {
  ShieldCheck,
  Cpu,
  Monitor,
  Laptop,
  HardDrive,
  Zap,
  MapPin,
  CheckCircle,
  Wrench,
  MessageSquareWarning,
  CreditCard,
  Keyboard,
  Mouse,
} from 'lucide-react';

export const revalidate = 60;

export default async function HomePage() {
  const [
    allBanners,
    categories,
    landingSections,
    brands,
  ] = await Promise.all([
    query<any[]>(
      `SELECT id, title, subtitle, description, image_url, link_url,
              button_text, cta2_text, cta2_link, badge_text, text_color,
              position, order_index
       FROM banners WHERE is_active = 1 ORDER BY order_index ASC, id ASC`
    ),
    query<Category[]>(
      `SELECT id, name, slug, image, link_url, short_desc
       FROM categories
       WHERE is_active = 1 AND is_featured = 1
      ORDER BY order_index ASC, name ASC LIMIT 16`
    ),
    // All three landing sections in one query (was 3 identical shapes).
    getLandingProductsForPositions(['featured', 'gaming_laptops', 'accessories']),
    query<Brand[]>(
      `SELECT id, name, slug, logo, country, short_desc
       FROM brands
       WHERE is_active = 1
       ORDER BY is_featured DESC, name ASC LIMIT 13`
    ),
  ]);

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
      <PromotionPopup
        bannerId={promotionBanner?.id}
        imageUrl={promotionBanner?.image_url}
        href={promotionBanner?.link_url}
        alt={promotionBanner?.title || 'Special promotion'}
      />

      <main className="flex-1">
        {/* HERO SLIDER & 3-COLLAGE SECTION */}
        <section className="w-full border-b border-slate-200/80 dark:border-slate-800/80">
          <HeroSlider
            initialBanners={heroBanners ?? []}
            initialCollageBanners={collageBanners ?? []}
          />
        </section>

        <AnnouncementMarquee messages={marqueeMessages} />

        {/* SERVICE BUTTONS */}
        <div className="bg-white dark:bg-navy-900 border-b border-slate-200/80 dark:border-slate-800/80">
          <div className="max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-6 sm:py-8 grid grid-cols-3 gap-2 sm:gap-3">
            <Link
              href="/rma"
              className="flex items-center justify-center gap-1.5 sm:gap-2 rounded-md border border-brand-200 bg-brand-50 px-2 py-3.5 sm:py-4 text-xs sm:text-sm font-bold text-brand-700 transition-colors hover:bg-brand-600 hover:text-white dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-600 dark:hover:text-white"
            >
              <Wrench className="w-4 h-4 flex-shrink-0" />
              <span className="whitespace-nowrap">RMA Service</span>
            </Link>
            <Link
              href="/complaint"
              className="flex items-center justify-center gap-1.5 sm:gap-2 rounded-md border border-brand-200 bg-brand-50 px-2 py-3.5 sm:py-4 text-xs sm:text-sm font-bold text-brand-700 transition-colors hover:bg-brand-600 hover:text-white dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-600 dark:hover:text-white"
            >
              <MessageSquareWarning className="w-4 h-4 flex-shrink-0" />
              <span className="whitespace-nowrap">Complain</span>
            </Link>
            <Link
              href="/emi-calculator"
              className="flex items-center justify-center gap-1.5 sm:gap-2 rounded-md border border-brand-200 bg-brand-50 px-2 py-3.5 sm:py-4 text-xs sm:text-sm font-bold text-brand-700 transition-colors hover:bg-brand-600 hover:text-white dark:border-brand-500/30 dark:bg-brand-500/10 dark:text-brand-300 dark:hover:bg-brand-600 dark:hover:text-white"
            >
              <CreditCard className="w-4 h-4 flex-shrink-0" />
              <span className="whitespace-nowrap">EMI</span>
            </Link>
          </div>
        </div>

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
                      width={96}
                      height={96}
                      sizes="96px"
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

        {/* 2. TWO BANNERS SIDE BY SIDE (BEFORE GAMING LAPTOP) */}
        <section className="py-8 lg:py-6 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:gap-6">
            <Link
              href={beforeLaptopBanners[0]?.link_url || '/graphics-card'}
              className="block overflow-hidden rounded-lg transition-colors hover:border-brand-400 dark:hover:border-brand-500/60 border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
            >
              <OptimizedImage
                src={beforeLaptopBanners[0]?.image_url || '/uploads/banners/banner_1790852883193_714.png'}
                alt={beforeLaptopBanners[0]?.title || 'Hardware Banner'}
                width={1200}
                height={400}
                sizes="(max-width: 768px) 50vw, 640px"
                className="w-full h-full aspect-[4/3] md:aspect-auto md:max-h-[260px] object-cover"
              />
            </Link>

            <Link
              href={beforeLaptopBanners[1]?.link_url || '/processor'}
              className="block overflow-hidden rounded-lg transition-colors hover:border-brand-400 dark:hover:border-brand-500/60 border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
            >
              <OptimizedImage
                src={beforeLaptopBanners[1]?.image_url || '/uploads/banners/banner_1790852945607_5718.png'}
                alt={beforeLaptopBanners[1]?.title || 'Components Banner'}
                width={1200}
                height={400}
                sizes="(max-width: 768px) 50vw, 640px"
                className="w-full h-full aspect-[4/3] md:aspect-auto md:max-h-[260px] object-cover"
              />
            </Link>
          </div>
        </section>

        {/* 3. GAMING LAPTOPS SECTION */}
        <section className="py-16 lg:py-10 xl:py-12 bg-white/70 dark:bg-navy-900/40 border-y border-slate-200/80 dark:border-slate-800/80">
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

        {/* 4. TWO BANNERS SIDE BY SIDE (AFTER GAMING LAPTOP) */}
        <section className="py-8 lg:py-6 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:gap-6">
            <Link
              href={afterLaptopBanners[0]?.link_url || '/monitors'}
              className="block overflow-hidden rounded-lg transition-colors hover:border-brand-400 dark:hover:border-brand-500/60 border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
            >
              <OptimizedImage
                src={afterLaptopBanners[0]?.image_url || '/uploads/banners/banner_1790852302848_6718.png'}
                alt={afterLaptopBanners[0]?.title || 'Display Gear Banner'}
                width={1200}
                height={400}
                sizes="(max-width: 768px) 50vw, 640px"
                className="w-full h-full aspect-[4/3] md:aspect-auto md:max-h-[260px] object-cover"
              />
            </Link>

            <Link
              href={afterLaptopBanners[1]?.link_url || '/products'}
              className="block overflow-hidden rounded-lg transition-colors hover:border-brand-400 dark:hover:border-brand-500/60 border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
            >
              <OptimizedImage
                src={afterLaptopBanners[1]?.image_url || '/uploads/banners/banner_1790862505555_6522.png'}
                alt={afterLaptopBanners[1]?.title || 'Thermal Gear & Chassis Banner'}
                width={1200}
                height={400}
                sizes="(max-width: 768px) 50vw, 640px"
                className="w-full h-full aspect-[4/3] md:aspect-auto md:max-h-[260px] object-cover"
              />
            </Link>
          </div>
        </section>

        {/* 5. GAMING PERIPHERALS & ACCESSORIES SECTION */}
        <section className="py-16 lg:py-10 xl:py-12 bg-white/70 dark:bg-navy-900/40 border-y border-slate-200/80 dark:border-slate-800/80">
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

        {/* 6. ONE WIDE BANNER (AFTER ACCESSORIES) */}
        {afterAccessoriesBanners[0] && (
          <section className="py-8 lg:py-6 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
            <Link
              href={afterAccessoriesBanners[0].link_url || '/rma'}
              className="block overflow-hidden rounded-lg transition-colors hover:border-brand-400 dark:hover:border-brand-500/60 border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900"
            >
              <OptimizedImage
                src={afterAccessoriesBanners[0].image_url}
                alt={afterAccessoriesBanners[0].title || 'Promotional banner'}
                width={1600}
                height={500}
                sizes="(max-width: 1280px) 100vw, 1280px"
                className="w-full h-auto max-h-[300px] object-cover"
              />
            </Link>
          </section>
        )}

        {/* INTERACTIVE PC BUILDER CALLOUT BANNER */}
        <section className="py-16 lg:py-10 xl:py-12 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
          <div className="rounded-lg p-8 sm:p-12 bg-slate-900 border border-slate-800 text-white">

            <div className="max-w-2xl relative z-10 space-y-4">
              <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
                Design Your Dream Custom Rig with Zero Compatibility Errors
              </h2>
              <p className="text-slate-300 text-sm leading-relaxed">
                Our dynamic PC Builder instantly verifies motherboard socket types, DDR4 vs DDR5 RAM compatibility, estimated PSU power wattage, and GPU clearances before you purchase.
              </p>

              <div className="pt-4 flex flex-wrap items-center gap-4">
                <Link
                  href="/pc-builder"
                  className="px-6 py-3 rounded-md bg-brand-600 hover:bg-brand-500 text-white font-bold text-sm transition-colors"
                >
                  <span>Start Custom Build</span>
                </Link>

                <div className="flex items-center gap-4 text-xs text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <CheckCircle className="w-4 h-4 text-brand-300" />
                    Real-time Wattage Calc
                  </span>
                  <span className="flex items-center gap-1.5">
                    <CheckCircle className="w-4 h-4 text-brand-300" />
                    Socket Validation
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* OFFICIAL BRANDS DIRECTORY */}
        <section className="py-12 bg-slate-50 dark:bg-navy-900/30 border-t border-slate-200/80 dark:border-slate-800/80">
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

        {/* PHYSICAL BRANCHES LOCATOR HIGHLIGHTS */}
        <section className="py-16 lg:py-10 xl:py-12 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6">
          <div className="text-center max-w-xl mx-auto mb-10">
            <h2 className="text-2xl sm:text-3xl lg:text-[26px] xl:text-3xl font-extrabold text-slate-900 dark:text-white">Showrooms & Service Centers</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Pick up orders instantly, test components live, or drop off hardware for warranty diagnosis.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 flex flex-col">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 text-xs font-bold">
                    Shop 1 • Flagship Store
                  </span>
                  <MapPin className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Uttara Showroom</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
                  Sector 3, Uttara Model Town, Dhaka. Complete PC build testing counter, gaming peripherals exhibition, and instant cash/POS pickup.
                </p>
              </div>
            </div>

            <div className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 flex flex-col">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 text-xs font-bold">
                    Shop 2 • South Branch
                  </span>
                  <MapPin className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Dhanmondi Branch</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
                  Road 27, Dhanmondi, Dhaka. Dedicated high-end laptop lounge, monitor display wall, and enthusiast component stock.
                </p>
              </div>
            </div>

            <div className="p-6 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 flex flex-col">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 text-xs font-bold">
                    Central Service Hub
                  </span>
                  <ShieldCheck className="w-5 h-5 text-brand-600 dark:text-brand-400" />
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">Agargaon RMA Center</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
                  Level 4, IT Plaza, Agargaon, Dhaka. Certified SMD-level micro-soldering, RMA diagnostic testing, and direct vendor dispatch.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
