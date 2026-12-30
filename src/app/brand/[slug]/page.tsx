import React, { cache } from 'react';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ProductCard from '@/components/products/ProductCard';
import OptimizedImage from '@/components/OptimizedImage';
import { query, queryOne } from '@/lib/db';
import { Brand, Product, Category } from '@/lib/types';
import { Globe, ArrowUpDown } from 'lucide-react';
import type { Metadata } from 'next';
import { SITE_URL, absoluteUrl, DEFAULT_OG_IMAGE } from '@/lib/site';
import { getSiteName } from '@/lib/site-settings';
import { stripProductCosts, CARD_COLUMNS } from '@/lib/public-product';
import { ensureOfferTables } from '@/lib/offer-sections';
import { ensureSpecialPriceTable, LIVE_SPECIAL_JOIN, LIVE_SPECIAL_COLUMNS, EFFECTIVE_PRICE_SQL } from '@/lib/special-prices';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { safeJsonLdStringify } from '@/lib/json-ld';
import { getCategoryBrandSeparation, trueCategoryOf, withTrueCategory } from '@/lib/category-brand-separation';

// Brand pages render per-request (sort/pagination read searchParams).

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | undefined }>;
}

// generateMetadata and the page both fetched the brand row; cache()
// shares one query per request. No is_active filter here: metadata
// historically resolved inactive brands too, the page checks it below.
const lookupBrand = cache(async (slug: string) =>
  queryOne<Brand>(`SELECT * FROM brands WHERE slug = ?`, [slug])
);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const [siteName, brand] = await Promise.all([getSiteName(), lookupBrand(slug)]);

  if (!brand) {
    return { title: `Brand Not Found | ${siteName}` };
  }

  const title = brand.meta_title || `${brand.name} Price in Bangladesh | Official ${siteName}`;
  const description = brand.meta_desc || `Buy genuine ${brand.name} products in Bangladesh at ${siteName}. Official warranty and multi-branch availability.`;

  const pageUrl = `${SITE_URL}/brand/${brand.slug}`;
  const ogImage = (brand as any).og_image || (brand as any).banner || (brand as any).logo || DEFAULT_OG_IMAGE;
  return {
    title,
    description,
    alternates: { canonical: pageUrl },
    openGraph: {
      title: brand.og_title || title,
      description: brand.og_desc || description,
      url: pageUrl,
      siteName,
      type: 'website',
      images: [{ url: absoluteUrl(ogImage), alt: `${brand.name} Price in Bangladesh` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: brand.og_title || title,
      description: brand.og_desc || description,
      images: [absoluteUrl(ogImage)],
    },
  };
}

export default async function BrandPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const [siteName, sParams, brandRow] = await Promise.all([
    getSiteName(),
    searchParams,
    lookupBrand(slug),
  ]);

  // 1. Fetch Brand (shared with generateMetadata via cache())
  const brand = brandRow && Number((brandRow as any).is_active) === 1 ? brandRow : null;

  if (!brand) {
    notFound();
  }

  // 2. Sorting
  const sortBy = sParams.sort || 'featured';
  let orderBy = 'p.is_featured DESC, p.created_at DESC';
  if (sortBy === 'price_asc') orderBy = `${EFFECTIVE_PRICE_SQL} ASC`;
  if (sortBy === 'price_desc') orderBy = `${EFFECTIVE_PRICE_SQL} DESC`;
  if (sortBy === 'newest') orderBy = 'p.created_at DESC';

  await Promise.all([ensureOfferTables(), ensureSpecialPriceTable(), ensureInventorySyncColumn()]);

  // 3+4. Brand products and their categories in one parallel round.
  // Public ProductCards: card columns only, no cost fields.
  const [rawProducts, rawCategories, sep] = await Promise.all([
    query<Product[]>(
    `SELECT ${CARD_COLUMNS}, ${LIVE_SPECIAL_COLUMNS},
            b.name as brand_name, b.slug as brand_slug,
            c.name as category_name, c.slug as category_slug,
            (SELECT pi.image_url FROM product_images pi WHERE pi.product_id = p.id ORDER BY pi.is_primary DESC, pi.id ASC LIMIT 1) as primary_image,
            (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4) as total_stock
     FROM products p
     JOIN brands b ON p.brand_id = b.id
     JOIN categories c ON p.category_id = c.id
     ${LIVE_SPECIAL_JOIN}
     WHERE b.id = ? AND p.status = 'published'
     ORDER BY ${orderBy}`,
    [brand.id]
    ).then((rows) => stripProductCosts(rows)),
    query<any[]>(
    `SELECT DISTINCT c.id, c.name, c.slug
     FROM products p
     JOIN categories c ON p.category_id = c.id
     WHERE p.brand_id = ? AND p.status = 'published'`,
    [brand.id]
    ),
    getCategoryBrandSeparation().catch(() => null),
  ]);
  const products = withTrueCategory(sep, rawProducts || []);
  const categories = [...new Map((rawCategories || []).map((c: any) => {
    const parent = sep ? trueCategoryOf(sep, Number(c.id)) : null;
    const row = parent ? { id: parent.id, name: parent.name, slug: parent.slug } : c;
    return [row.id, row];
  })).values()];

  const brandJsonLd = {
    '@context': 'https://schema.org/',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
      { '@type': 'ListItem', position: 2, name: 'Products', item: `${SITE_URL}/products` },
      { '@type': 'ListItem', position: 3, name: brand.name, item: `${SITE_URL}/brand/${brand.slug}` },
    ],
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLdStringify(brandJsonLd) }} />
      <Navbar />

      <main className="flex-1 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-8 lg:py-6 w-full">
        {/* Brand Banner & Header */}
        <div className="p-6 sm:p-8 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 mb-10 relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="max-w-3xl space-y-4">
            {brand.country && (
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                Origin: {brand.country}
              </p>
            )}

            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              {brand.name} in Bangladesh
            </h1>

            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {brand.description || `Browse ${brand.name} products at ${siteName} — each product page shows its price, warranty and branch stock.`}
            </p>

            <div className="flex items-center gap-4 pt-2 text-xs flex-wrap">
              {brand.website && (
                <a
                  href={brand.website}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 text-[#047857] dark:text-[#34D399] hover:underline font-semibold"
                >
                  <Globe className="w-4 h-4" />
                  <span>Official Global Website</span>
                </a>
              )}
            </div>
          </div>

          {brand.logo && (
            <div className="flex items-center justify-center sm:self-center min-w-[150px] max-w-[200px] h-24 sm:h-28">
              <OptimizedImage
                src={brand.logo}
                alt={`${brand.name} logo`}
                width={160}
                height={80}
                sizes="140px"
                className="max-h-12 sm:max-h-16 max-w-[140px] object-contain"
              />
            </div>
          )}
        </div>

        {/* Categories Bar for this Brand */}
        {categories.length > 0 && (
          <div className="mb-6 flex items-center gap-2 overflow-x-auto pb-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400 font-semibold mr-2">Categories:</span>
            {categories.map((c) => (
              <Link
                key={c.id}
                href={`/${c.slug}?brand=${brand.slug}`}
                className="px-3.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 dark:bg-navy-900 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 whitespace-nowrap transition-colors font-medium"
              >
                {c.name}
              </Link>
            ))}
          </div>
        )}

        {/* Toolbar */}
        <div className="p-4 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between mb-8 text-xs flex-wrap gap-4">
          <span className="text-slate-500 dark:text-slate-400">
            Showing <strong className="text-slate-900 dark:text-white font-bold">{products.length}</strong> {brand.name} products
          </span>

          <div className="flex items-center gap-2">
            <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1 font-medium">
              <ArrowUpDown className="w-3.5 h-3.5" /> Sort:
            </span>
            <Link
              href={`/brand/${brand.slug}?sort=featured`}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                sortBy === 'featured'
                  ? 'bg-[#047857] text-white dark:bg-[#34D399] dark:text-white'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Featured
            </Link>
            <Link
              href={`/brand/${brand.slug}?sort=price_asc`}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                sortBy === 'price_asc'
                  ? 'bg-[#047857] text-white dark:bg-[#34D399] dark:text-white'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Price: Low to High
            </Link>
            <Link
              href={`/brand/${brand.slug}?sort=price_desc`}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                sortBy === 'price_desc'
                  ? 'bg-[#047857] text-white dark:bg-[#34D399] dark:text-white'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              Price: High to Low
            </Link>
          </div>
        </div>

        {/* Products Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-5">
          {products.map((p, idx) => (
            <ProductCard key={`brand-prod-${p.id}-${idx}`} product={p} />
          ))}
        </div>
      </main>

      <Footer />
    </div>
  );
}
