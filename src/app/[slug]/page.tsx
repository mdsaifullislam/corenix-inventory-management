import React, { cache } from 'react';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ProductCard from '@/components/products/ProductCard';
import { query, queryOne } from '@/lib/db';
import { SeoLandingPage, Product } from '@/lib/types';
import { HelpCircle, ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import { getSiteName } from '@/lib/site-settings';
import { absoluteUrl } from '@/lib/site';
import { permanentRedirect } from 'next/navigation';
import { getRedirectTarget } from '@/lib/redirects';
import ProductDetailPage, { productMetadata } from '@/components/products/ProductDetail';
import { stripProductCosts, CARD_COLUMNS } from '@/lib/public-product';
import { ensureOfferTables } from '@/lib/offer-sections';
import { ensureSpecialPriceTable, LIVE_SPECIAL_JOIN, LIVE_SPECIAL_COLUMNS } from '@/lib/special-prices';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import CategoryDetailPage, { categoryMetadata } from '@/components/categories/CategoryDetail';
import { brandCategoryRedirect, getCategoryBrandSeparation, withTrueCategory } from '@/lib/category-brand-separation';

// This route renders per-request by design: category pages read
// searchParams for their filters. The heavy database work underneath is
// cached for 120s in lib/storefront-data, so repeat visits stay fast.

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | undefined }>;
}

// generateMetadata and the page both ask "is this slug a product / a
// category?" — React cache() makes the second ask free within a request
// instead of repeating the same database queries on every click.
// One UNION query instead of product-then-category sequential probes
// (category clicks paid both round-trips). Product wins on slug clash,
// matching the previous check order.
const lookupSlugKind = cache(async (slug: string) =>
  queryOne<any>(
    `SELECT kind, id FROM (
       SELECT 'product' AS kind, id, 0 AS prio FROM products
        WHERE slug = ? AND status = 'published'
       UNION ALL
       SELECT 'category' AS kind, id, 1 AS prio FROM categories
        WHERE slug = ?
     ) hits ORDER BY prio ASC LIMIT 1`,
    [slug, slug]
  )
);
// SEO/CMS rows are asked for by both generateMetadata and the page;
// cache() shares one query (full row serves both field subsets).
const lookupSeoPage = cache(async (slug: string) =>
  queryOne<any>(`SELECT * FROM seo_landing_pages WHERE slug = ? AND is_published = 1`, [slug])
);
const lookupCmsPage = cache(async (slug: string) =>
  queryOne<any>(`SELECT * FROM cms_pages WHERE slug = ? AND is_published = 1`, [slug])
);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const siteName = await getSiteName();
  const { slug } = await params;

  // Products live at the root now (/<slug>) — their metadata wins first.
  const hit = await lookupSlugKind(slug);
  if (hit?.kind === 'product') return productMetadata({ params });
  if (hit?.kind === 'category') return categoryMetadata({ params });

  // Check SEO landing pages
  const seoPage = await lookupSeoPage(slug);

  if (seoPage) {
    return {
      title: seoPage.meta_title,
      description: seoPage.meta_desc,
      openGraph: {
        title: seoPage.og_title || seoPage.meta_title,
        description: seoPage.og_desc || seoPage.meta_desc,
        url: seoPage.canonical_url || absoluteUrl(`/${slug}`),
      },
    };
  }

  // Check CMS pages
  const cmsPage = await lookupCmsPage(slug);

  if (cmsPage) {
    return {
      title: cmsPage.meta_title || `${cmsPage.title} | ${siteName}`,
      description: cmsPage.meta_desc || `Information regarding ${cmsPage.title} at ${siteName} Bangladesh.`,
    };
  }

  return { title: `Page Not Found | ${siteName}` };
}

export default async function DynamicSlugPage({ params, searchParams }: Props) {
  const siteName = await getSiteName();
  const { slug } = await params;

  const hit = await lookupSlugKind(slug);
  // 0. Product detail (products are served from the root: /<slug>)
  if (hit?.kind === 'product') {
    return <ProductDetailPage params={params} />;
  }

  // 0b. Category page (categories are served from the root: /<slug>)
  const category = hit?.kind === 'category' ? hit : null;
  if (category) {
    // Legacy brand-category URLs (Phone > Samsung) permanently move to
    // the true category filtered by brand: /phone?brand=samsung.
    // A ?brand= filter on a true category stays exactly as-is.
    const sep = await getCategoryBrandSeparation().catch(() => null);
    const row = sep?.categoryById.get(Number(category.id));
    const target = sep && row ? brandCategoryRedirect(sep, row) : null;
    if (target) {
      const sp = (await searchParams) || {};
      const url = new URL(target, 'http://local');
      for (const [k, v] of Object.entries(sp)) {
        if (v !== undefined && v !== '' && !url.searchParams.has(k)) url.searchParams.set(k, v);
      }
      permanentRedirect(`${url.pathname}${url.search}`);
    }
    if (row && Number(row.is_active ?? 1) !== 1) {
      // Inactive true category: fall through to SEO/CMS/404 handling.
    } else {
      return <CategoryDetailPage params={params} searchParams={searchParams} />;
    }
  }

  // 1. Try SEO Landing Page
  const seoPage = await lookupSeoPage(slug);

  if (seoPage) {
    // Fetch products matching the keyword or category
    const cleanWord = `%${seoPage.focus_keyword || slug}%`;
    await Promise.all([ensureOfferTables(), ensureSpecialPriceTable(), ensureInventorySyncColumn()]);
    // Public ProductCards: strip cost fields p.* carries.
    const sepSeo = await getCategoryBrandSeparation().catch(() => null);
    const products = withTrueCategory(sepSeo, stripProductCosts(await query<Product[]>(
      `SELECT ${CARD_COLUMNS}, ${LIVE_SPECIAL_COLUMNS},
              b.name as brand_name, b.slug as brand_slug,
              c.name as category_name, c.slug as category_slug,
              pi.image_url as primary_image,
              (SELECT COALESCE(SUM(quantity - COALESCE(reserved_qty, 0)), 0) FROM inventory WHERE product_id = p.id AND branch_id <> 4) as total_stock
       FROM products p
       JOIN brands b ON p.brand_id = b.id
       JOIN categories c ON p.category_id = c.id
       LEFT JOIN product_images pi ON p.id = pi.product_id AND pi.is_primary = 1
       ${LIVE_SPECIAL_JOIN}
       WHERE p.status = 'published' AND (p.name LIKE ? OR p.slug LIKE ? OR b.name LIKE ? OR c.name LIKE ?)
       ORDER BY p.is_featured DESC
       LIMIT 12`,
      [cleanWord, cleanWord, cleanWord, cleanWord]
    )));

    return (
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
        <Navbar />

        <main className="flex-1 max-w-7xl mx-auto px-4 py-8 w-full space-y-10">
          {/* SEO Landing Hero */}
          <div className="p-6 sm:p-8 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800">
            <div className="max-w-3xl space-y-4">
              <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 dark:text-white">
                {seoPage.h1}
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {seoPage.intro_text}
              </p>
            </div>
          </div>

          {/* Product Listing */}
          <div>
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                Matching Models
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Found {products.length} models
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {products.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          </div>

          {/* Long SEO Content */}
          <div className="p-6 sm:p-8 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-4 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Why Buy {seoPage.h1} from {siteName}?
            </h3>
            <p>
              Check each product page for its current price, warranty period and branch stock before ordering.
            </p>
          </div>
        </main>

        <Footer />
      </div>
    );
  }

  // 2. Try CMS Static Page (About, Contact, Complaint, Warranty Policy, etc.)
  const cmsPage = await lookupCmsPage(slug);

  if (cmsPage) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
        <Navbar />

        <main className="flex-1 max-w-4xl mx-auto px-4 py-12 w-full">
          <div className="p-6 sm:p-8 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-6">
            <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 dark:text-white">
              {cmsPage.title}
            </h1>
            <div className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed space-y-4 whitespace-pre-line border-t border-slate-100 dark:border-slate-800 pt-6">
              {cmsPage.content}
            </div>
          </div>
        </main>

        <Footer />
      </div>
    );
  }

  // Deleted/archived products may carry an admin-chosen redirect.
  const redirectTarget = await getRedirectTarget(slug);
  if (redirectTarget) {
    permanentRedirect(redirectTarget);
  }

  notFound();
}
