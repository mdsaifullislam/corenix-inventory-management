import React from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { getRedirectTarget } from '@/lib/redirects';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ProductCard from '@/components/products/ProductCard';
import OptimizedImage from '@/components/OptimizedImage';
import ProductDetailActions from '@/components/products/ProductDetailActions';
import ProductActionButtons from '@/components/products/ProductActionButtons';
import ProductTitleActions from '@/components/products/ProductTitleActions';
import { ProductVariantProvider } from '@/components/products/ProductVariantContext';
import ProductPriceWithOptions from '@/components/products/ProductPriceWithOptions';
import ProductReviews from '@/components/products/ProductReviews';
import ProductViewBeacon from '@/components/products/ProductViewBeacon';
import { SITE_URL, absoluteUrl } from '@/lib/site';
import { getSiteName, getSiteSettings } from '@/lib/site-settings';
import { formatConfigFromSettings, parseFeatureToggles } from '@/lib/format';
import { visibleProductAds } from '@/lib/product-ads';
import { getEmiConfig } from '@/lib/emi-config';
import { query, queryOne } from '@/lib/db';
import { getProductPageData, getProductMeta } from '@/lib/storefront-data';
import { isOfferUpcoming } from '@/lib/offer-sections';
import { effectivePrice, formatTaka } from '@/lib/pricing';
import { effectiveStockStatus, isInventorySynced, websiteStockQty } from '@/lib/inventory-sync-shared';
import { sanitizeHtml } from '@/lib/sanitize-html';
import { safeJsonLdStringify } from '@/lib/json-ld';
import OfferCountdown, { OfferRevealRefresh } from '@/components/offers/OfferCountdown';
import { Truck, ShieldCheck, CreditCard, Wrench } from 'lucide-react';
import { Product, ProductSpecification, ProductInventory } from '@/lib/types';
import type { Metadata } from 'next';

interface Props {
  params: Promise<{ slug: string }>;
}

export async function productMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const siteName = await getSiteName();
  const product = await getProductMeta(slug);

  if (!product) {
    return { title: `Product Not Found | ${siteName}` };
  }

  const title = product.meta_title || `${product.name} Price in Bangladesh | ${siteName}`;
  const description = product.meta_desc || `Buy ${product.name} from ${product.brand_name} at ${siteName}. Official warranty and multi-branch stock.`;

  const pageUrl = `${SITE_URL}/${product.slug}`;
  const ogImage = product.og_image || product.primary_image;

  return {
    title,
    description,
    alternates: { canonical: pageUrl },
    openGraph: {
      title: product.og_title || title,
      description: product.og_desc || description,
      url: pageUrl,
      siteName,
      type: 'website',
      ...(ogImage ? { images: [{ url: absoluteUrl(ogImage), alt: product.name }] } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title: product.og_title || title,
      description: product.og_desc || description,
      ...(ogImage ? { images: [absoluteUrl(ogImage)] } : {}),
    },
  };
}

export default async function ProductDetailPage({ params }: Props) {
  const { slug } = await params;
  // All product data comes from a 120-second server cache
  // (lib/storefront-data) — repeat visits skip the database entirely.
  const [siteName, data, emiConfig, siteSettings] = await Promise.all([getSiteName(), getProductPageData(slug), getEmiConfig(), getSiteSettings()]);

  if (!data) {
    // Deleted / archived products can leave a redirect behind so their old
    // URL sends visitors to a chosen page instead of a 404.
    const redirectTarget = await getRedirectTarget(slug);
    if (redirectTarget) {
      permanentRedirect(redirectTarget);
    }
    notFound();
  }

  const { product, allImages, specs, inventory, productOptions, reviewSummary, approvedReviews, rawRelated } = data;
  // Campaign + live special already come from the cached product row's
  // lateral joins (same filters/ordering) — no extra per-render queries.
  const offerCampaign = product.offer_title
    ? { title: product.offer_title, starts_at: product.offer_starts_at, ends_at: product.offer_ends_at }
    : null;
  const liveSpecial = product.special_price
    ? { special_price: product.special_price, special_ends_at: product.special_ends_at }
    : null;
  const liveSpecialPrice =
    liveSpecial && Number(liveSpecial.special_price) > 0 ? Number(liveSpecial.special_price) : null;
  // Upcoming campaign teaser: blur this product's price until launch.
  const priceBlurred = isOfferUpcoming(offerCampaign?.starts_at);
  // Timer state decides the right-column fit: no timer = content spreads
  // to the panel height with nothing empty at the bottom; a campaign timer
  // is a fixed 36px fit row inside the same container. The special-price
  // clock keeps its earlier big flip-clock banner style, compensated by
  // tighter gaps and one fewer key feature on desktop so the container
  // stays as close to its no-timer size as possible.
  const offersEnabled = parseFeatureToggles(siteSettings.feature_toggles).offers;
  const timerTarget = (value: string | null | undefined) => {
    if (!value) return null;
    const t = new Date(value).getTime();
    return Number.isNaN(t) ? null : t;
  };
  const campaignStart = timerTarget(offerCampaign?.starts_at);
  const campaignEnd = timerTarget(offerCampaign?.ends_at);
  const specialEnd = timerTarget(liveSpecial?.special_ends_at);
  const nowMs = Date.now();
  const hasCampaignTimer = offersEnabled && !!offerCampaign && ((campaignStart !== null && nowMs < campaignStart) || (campaignEnd !== null && nowMs < campaignEnd));
  const hasSpecialTimer = !hasCampaignTimer && specialEnd !== null && nowMs < specialEnd;
  const hasTimer = hasCampaignTimer || hasSpecialTimer;

  const relatedMap = new Map<number, Product>();
  rawRelated.forEach((item) => {
    if (item && item.id && !relatedMap.has(item.id)) {
      relatedMap.set(item.id, item);
    }
  });
  const related = Array.from(relatedMap.values());

  const regularPrice = Number(product.selling_price || 0);
  // One price rule (lib/pricing) — same figure the buy buttons charge.
  const currentPrice = effectivePrice(regularPrice, product.discount_price, liveSpecialPrice);
  const hasDiscount = currentPrice > 0 && currentPrice < regularPrice;
  const discountAmount = hasDiscount ? regularPrice - currentPrice : 0;
  const discountPercent = hasDiscount && regularPrice > 0
    ? Math.round((discountAmount / regularPrice) * 100)
    : 0;
  // EMI entry point follows Admin → EMI Calculator settings.
  const showEmiOptions =
    emiConfig.settings.enabled &&
    emiConfig.banks.some((b) => b.enabled) &&
    currentPrice > 0 &&
    currentPrice >= emiConfig.settings.minPrice;
  const keyFeatures: string[] = typeof (product as any).key_features_json === 'string'
    ? JSON.parse((product as any).key_features_json || '[]')
    : (product as any).key_features_json || [];

  // Sellable only: RMA hub (branch 4) units are not for sale.
  const totalAvailableStock = inventory.reduce((acc, curr) => acc + (Number(curr.branch_id) === 4 ? 0 : Math.max(0, curr.quantity - curr.reserved_qty)), 0);

  // Derived status for the price area / buy buttons: Out of Stock is
  // written big in place of the price, and the status row above hides
  // its Status segment then — one stock message, never repeated.
  // Otherwise no usable price is Call for Price.
  // Synced with website: real inventory decides In/Out and the
  // quantity shown. Not synced (default): website shows the manual
  // status + custom stock number when set, even though internal
  // inventory keeps changing. No price is always Call.
  const syncedWithWebsite = isInventorySynced(product.sync_with_inventory);
  const effectiveStatus = effectiveStockStatus({
    stock_status: product.stock_status,
    sync_with_inventory: product.sync_with_inventory,
    availableQty: totalAvailableStock,
  });
  // Quantity the website may show: real when synced, custom when not
  // synced and set, null = status text only (no fake number).
  const websiteQty = websiteStockQty({
    sync_with_inventory: product.sync_with_inventory,
    availableQty: totalAvailableStock,
    custom_stock_qty: product.custom_stock_qty,
  });
  const derivedStatus =
    effectiveStatus === 'Out Of Stock'
      ? 'Out of Stock'
      : currentPrice <= 0 || effectiveStatus === 'Call for Price'
        ? 'Call for Price'
        : effectiveStatus;
  // Status shown in the plain row (synced: In/Out from real inventory;
  // not synced: manual) — except Out of Stock, which is written big in
  // place of the price instead, so the row does not repeat it.
  const displayStatus = effectiveStatus === 'Out Of Stock' ? 'Out of Stock' : effectiveStatus;

  // FAQs stored for this product (used for both the visible FAQ section and
  // FAQPage schema, so the two always match).
  const productFaqs: Array<{ question: string; answer: string }> = (() => {
    try {
      const raw = (product as any).faq_json;
      const parsed = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw || [];
      return Array.isArray(parsed)
        ? parsed
            .map((f: any) => ({ question: String(f?.question || f?.q || ''), answer: String(f?.answer || f?.a || '') }))
            .filter((f: any) => f.question && f.answer)
        : [];
    } catch {
      return [];
    }
  })();

  // Structured Data (JSON-LD) — Product + BreadcrumbList (+ FAQPage and
  // AggregateRating only when the real data behind them exists).
  const productUrl = `${SITE_URL}/${product.slug}`;
  const jsonLd: any = {
    '@context': 'https://schema.org/',
    '@graph': [
      {
        '@type': 'Product',
        name: product.name,
        ...(product.primary_image ? { image: [absoluteUrl(product.primary_image)] } : {}),
        description: ((product as any).overview ? String((product as any).overview).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : '') || product.name,
        sku: product.sku,
        ...(product.model ? { mpn: product.model } : {}),
        brand: {
          '@type': 'Brand',
          name: product.brand_name,
        },
        offers: {
          '@type': 'Offer',
          url: productUrl,
          priceCurrency: formatConfigFromSettings(siteSettings).currencyCode,
          // Upcoming-campaign teaser: keep the price out of structured data too.
          ...(priceBlurred ? {} : { price: currentPrice }),
          availability: effectiveStatus === 'In Stock' ? 'https://schema.org/InStock' : effectiveStatus === 'Pre-Order' ? 'https://schema.org/PreOrder' : 'https://schema.org/OutOfStock',
          itemCondition: 'https://schema.org/NewCondition',
          seller: { '@type': 'Organization', name: siteName },
        },
        ...(reviewSummary.count > 0
          ? {
              aggregateRating: {
                '@type': 'AggregateRating',
                ratingValue: reviewSummary.average,
                reviewCount: reviewSummary.count,
              },
            }
          : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name: 'Products', item: `${SITE_URL}/products` },
          { '@type': 'ListItem', position: 3, name: product.category_name, item: `${SITE_URL}/${product.category_slug}` },
          { '@type': 'ListItem', position: 4, name: product.name, item: productUrl },
        ],
      },
      ...(productFaqs.length > 0
        ? [
            {
              '@type': 'FAQPage',
              mainEntity: productFaqs.map((f) => ({
                '@type': 'Question',
                name: f.question,
                acceptedAnswer: { '@type': 'Answer', text: f.answer },
              })),
            },
          ]
        : []),
    ],
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F3F5F8] dark:bg-navy-950 text-slate-900 dark:text-slate-100 font-sans transition-colors duration-200">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLdStringify(jsonLd) }}
      />
      <Navbar />
      <ProductViewBeacon
        productId={product.id}
        recent={{
          name: product.name,
          slug: product.slug,
          image: product.primary_image || null,
          price: currentPrice > 0 ? currentPrice : null,
          stockStatus: displayStatus,
        }}
      />

      <main className="flex-1 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-6 lg:py-3 [@media(min-width:1024px)_and_(max-height:920px)]:py-2 w-full">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-5 lg:mb-2.5 [@media(min-width:1024px)_and_(max-height:920px)]:mb-1.5 flex-wrap">
          <Link href="/" className="hover:text-[#047857] dark:hover:text-[#34D399] transition-colors">Home</Link>
          <span className="text-slate-300 dark:text-slate-700">/</span>
          <Link href="/products" className="hover:text-[#047857] dark:hover:text-[#34D399] transition-colors">Products</Link>
          <span className="text-slate-300 dark:text-slate-700">/</span>
          <Link href={`/${product.category_slug}`} className="hover:text-[#047857] dark:hover:text-[#34D399] transition-colors">
            {product.category_name}
          </Link>
          <span className="text-slate-300 dark:text-slate-700">/</span>
          <span className="text-slate-700 dark:text-slate-300 font-medium truncate max-w-xs">{product.name}</span>
        </nav>

        {/* ─── MAIN PRODUCT PANEL ─── */}
        <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden lg:overflow-clip mb-6 lg:mb-4">
          <ProductVariantProvider options={productOptions}>
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,46fr)_minmax(0,54fr)] gap-0">

            {/* Left — Interactive Gallery (client) */}
            <div className="border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 p-4 sm:p-5 lg:p-5 [@media(min-width:1024px)_and_(max-height:920px)]:p-4">
              {/* Sticky on laptop so the gallery stays in view while the
                  (taller) details column scrolls; panel uses overflow-clip
                  at lg, which unlike overflow-hidden allows sticky. */}
              <div className="lg:sticky lg:top-[118px]">
              <ProductDetailActions
                product={product}
                allImages={allImages}
                optionImages={Array.from(new Set(
                  productOptions.flatMap((g) => g.values.map((v) => v.image_url).filter((u): u is string => !!u))
                ))}
                ads={visibleProductAds(siteSettings.product_ads_json,{enabled:siteSettings.product_ad_enabled,imageUrl:siteSettings.product_ad_image_url,linkUrl:siteSettings.product_ad_link_url,alt:siteSettings.product_ad_alt})}
              />
              </div>
            </div>

            {/* Right — Product Info */}
            <div className={`p-5 sm:p-6 lg:p-5 [@media(min-width:1024px)_and_(max-height:920px)]:p-4 flex min-w-0 flex-col gap-4 ${hasSpecialTimer ? 'lg:gap-2 [@media(min-width:1024px)_and_(max-height:920px)]:gap-1.5' : hasTimer ? 'lg:gap-2.5' : 'lg:gap-3.5 [@media(min-width:1024px)_and_(max-height:920px)]:gap-3'}`}>

              {/* Title + wishlist/compare icons only */}
              <div className="flex items-start gap-3">
                <h1 className="min-w-0 flex-1 text-[26px] sm:text-[30px] lg:text-[26px] xl:text-[27px] [@media(min-width:1024px)_and_(max-height:920px)]:text-[24px] font-extrabold text-slate-900 dark:text-white leading-snug lg:leading-[1.2] [@media(min-width:1024px)_and_(max-height:920px)]:leading-[1.15] tracking-tight bg-transparent selection:bg-emerald-100 selection:text-slate-900 dark:selection:bg-emerald-900 dark:selection:text-white">
                  {product.name}
                </h1>
                <ProductTitleActions productId={product.id} />
              </div>

              {/* Plain-text row above price: Brand Store, Status, SKU, Model
                  (View EMI Options sits in the price row beside WhatsApp) */}
              <div className="flex items-center gap-x-4 gap-y-1 [@media(min-width:1024px)_and_(max-height:920px)]:gap-x-3 flex-wrap">
                <Link
                  href={`/brand/${product.brand_slug}`}
                  className="flex items-center gap-1 whitespace-nowrap shrink-0 text-slate-600 dark:text-slate-300 text-[13px] [@media(min-width:1024px)_and_(max-height:920px)]:text-xs font-semibold leading-5 hover:text-[#047857] dark:hover:text-[#34D399] hover:underline underline-offset-2 transition-colors"
                >
<span>{product.brand_name} Store</span>
                </Link>
                {/* Status segment: synced follows real inventory, not
                    synced shows the manual status. Hidden when Out of
                    Stock — that is written big in place of the price
                    below, so it is never repeated here. */}
                {displayStatus !== 'Out of Stock' && (
                <span
                  className={`flex items-center gap-1.5 whitespace-nowrap shrink-0 text-[13px] [@media(min-width:1024px)_and_(max-height:920px)]:text-xs font-bold leading-5 ${
                    displayStatus === 'In Stock'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : displayStatus === 'Call for Price'
                        ? 'text-slate-500 dark:text-slate-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${
                    displayStatus === 'In Stock' ? 'bg-emerald-500'
                    : displayStatus === 'Call for Price' ? 'bg-slate-400'
                    : 'bg-amber-500'
                  }`} />
                  Status: {displayStatus}
                </span>
                )}
                <span title={`SKU: ${product.sku}`} className="flex items-center gap-1 whitespace-nowrap min-w-0 max-w-full text-slate-600 dark:text-slate-300 text-[13px] [@media(min-width:1024px)_and_(max-height:920px)]:text-xs font-semibold leading-5">
                  <span className="shrink-0">SKU:</span> <span className="min-w-0 truncate font-bold text-slate-800 dark:text-slate-100">{product.sku}</span>
                </span>
                {product.model ? (
                  <span title={`Model: ${product.model}`} className="flex items-center gap-1 whitespace-nowrap min-w-0 max-w-full text-slate-600 dark:text-slate-300 text-[13px] [@media(min-width:1024px)_and_(max-height:920px)]:text-xs font-semibold leading-5">
                    <span className="shrink-0">Model:</span> <span className="min-w-0 truncate font-bold text-slate-800 dark:text-slate-100">{product.model}</span>
                  </span>
                ) : null}
              </div>

              {/* Price + Option selectors (client, option-aware) */}
              <ProductPriceWithOptions
                sellingPrice={regularPrice}
                discountPrice={hasDiscount ? currentPrice : null}
                stockStatus={derivedStatus}
                model={product.model}
                sku={product.sku}
                productName={product.name}
                blurPrice={priceBlurred}
                revealAt={offerCampaign?.starts_at ?? null}
                emiHref={!priceBlurred && showEmiOptions && displayStatus !== 'Out of Stock'
                  ? `/emi-calculator?amount=${Math.round(currentPrice)}&title=${encodeURIComponent(product.name)}`
                  : null}
              />
              <OfferRevealRefresh startsAt={offerCampaign?.starts_at ?? null} />

              {/* Campaign clock wins and stays a fixed 36px fit row inside
                  the right container. The special-price clock keeps its
                  earlier style: the big green flip-clock banner. */}
              {hasCampaignTimer ? (
                <OfferCountdown
                  startsAt={offerCampaign!.starts_at}
                  endsAt={offerCampaign!.ends_at}
                  campaignName={offerCampaign!.title}
                  variant="fit"
                />
              ) : hasSpecialTimer ? (
                <OfferCountdown
                  startsAt={null}
                  endsAt={liveSpecial!.special_ends_at}
                  campaignName="Special Price"
                  tone="special"
                  variant="banner"
                />
              ) : null}

              {/* Key Features List */}
              {keyFeatures.length > 0 && (
                <div className={`border-t border-slate-200 dark:border-slate-800 pt-4 ${hasSpecialTimer ? 'lg:pt-1.5 [@media(min-width:1024px)_and_(max-height:920px)]:pt-1' : hasTimer ? 'lg:pt-2 [@media(min-width:1024px)_and_(max-height:920px)]:pt-1.5' : 'lg:pt-3 [@media(min-width:1024px)_and_(max-height:920px)]:pt-2.5'}`}>
                  <h2 className="text-sm [@media(min-width:1024px)_and_(max-height:920px)]:text-[13px] font-bold text-slate-900 dark:text-white mb-2.5 lg:mb-2 [@media(min-width:1024px)_and_(max-height:920px)]:mb-1.5">Key Features</h2>
                  <ul className="space-y-1.5 lg:space-y-1 [@media(min-width:1024px)_and_(max-height:920px)]:space-y-0.5 text-sm lg:text-[13px] [@media(min-width:1024px)_and_(max-height:920px)]:text-[12.5px] font-semibold text-slate-800 dark:text-slate-200">
                    {keyFeatures.slice(0, hasTimer ? 4 : 5).map((kf, i) => (
                      <li key={i} className={`flex items-start gap-2 leading-snug ${hasSpecialTimer && i >= 3 ? 'lg:hidden' : ''} ${i >= 4 ? '[@media(min-width:1024px)_and_(max-height:920px)]:hidden' : ''}`}>
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500 mt-1.5 flex-shrink-0" />
                        <span>{kf}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* No countdown: info panel fills the empty space evenly.
                  With a countdown the clock above fills it instead. */}
              {!hasTimer && (
                <div className="flex-1 flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 px-4 py-3">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-3 w-full">
                    <div className="flex gap-2.5 min-w-0">
                      <Truck className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-slate-900 dark:text-white leading-tight">Delivery</p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug mt-0.5">{siteSettings.shipping_local_label || 'Inside Dhaka'} {formatTaka(Number(siteSettings.shipping_inside_dhaka || 0))} · {siteSettings.shipping_remote_label || 'Outside Dhaka'} {formatTaka(Number(siteSettings.shipping_outside_dhaka || 0))}</p>
                      </div>
                    </div>
                    <div className="flex gap-2.5 min-w-0">
                      <ShieldCheck className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-slate-900 dark:text-white leading-tight">Warranty</p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug mt-0.5">{product.warranty_period ? `${product.warranty_period} warranty` : 'See warranty policy for service details'}</p>
                      </div>
                    </div>
                    <div className="flex gap-2.5 min-w-0">
                      <CreditCard className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-slate-900 dark:text-white leading-tight">{showEmiOptions ? 'EMI Available' : 'Payment'}</p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug mt-0.5">{showEmiOptions ? 'Bank EMI options at checkout' : (siteSettings.payment_methods || 'Cash on Delivery')}</p>
                      </div>
                    </div>
                    <Link href="/rma" className="flex gap-2.5 min-w-0 group">
                      <Wrench className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-slate-900 dark:text-white leading-tight group-hover:underline underline-offset-2">RMA Service</p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug mt-0.5">Submit &amp; track warranty claims online</p>
                      </div>
                    </Link>
                  </div>
                </div>
              )}

              {/* Action buttons (Cart / Buy / contact) — under Key Features */}
              <ProductActionButtons
                product={{ ...product, total_stock: totalAvailableStock }}
                liveSpecialPrice={liveSpecialPrice}
                blurPrice={priceBlurred}
                revealAt={offerCampaign?.starts_at ?? null}
              />

            </div>{/* /right */}
          </div>
          </ProductVariantProvider>
        </div>

        {/* ─── LOWER SECTION: Tabs & Related ─── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-4 mb-16 lg:mb-10">
          {/* Left + Center rich content */}
          <div className="lg:col-span-2 space-y-6">

            {/* Overview / Description */}
            {(product as any).overview && (
              <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-4">
                  Product Description
                </h2>
                {/<[a-z][\s\S]*>/i.test((product as any).overview) ? (
                  <div
                    className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed [&_h1]:text-xl [&_h1]:font-bold [&_h1]:text-slate-900 [&_h1]:dark:text-white [&_h1]:mt-4 [&_h1]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-slate-900 [&_h2]:dark:text-white [&_h2]:mt-4 [&_h2]:mb-2 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-slate-900 [&_h3]:dark:text-white [&_h3]:mt-4 [&_h3]:mb-2 [&_h4]:font-semibold [&_h4]:text-slate-900 [&_h4]:dark:text-white [&_h4]:mt-3 [&_h4]:mb-1 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3 [&_li]:mb-1 [&_table]:w-full [&_td]:border [&_td]:border-slate-200 [&_td]:dark:border-slate-700 [&_td]:px-2 [&_td]:py-1.5 [&_a]:text-[#047857] [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-slate-300 [&_blockquote]:dark:border-slate-600 [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:my-3 [&_pre]:bg-slate-100 [&_pre]:dark:bg-slate-800 [&_pre]:rounded-lg [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs [&_pre]:my-3 [&_hr]:my-4 [&_hr]:border-slate-200 [&_hr]:dark:border-slate-700 [&_img]:max-w-full [&_img]:h-auto [&_img]:rounded-lg [&_iframe]:max-w-full [&_iframe]:w-full [&_iframe]:aspect-video [&_iframe]:rounded-lg"
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml((product as any).overview) }}
                  />
                ) : (
                  <div className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                    {(product as any).overview}
                  </div>
                )}
              </div>
            )}

            {/* Specifications Table */}
            {specs.length > 0 && (
              <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-4">
                  Technical Specifications
                </h2>
                <div className="overflow-x-auto -mx-6 px-6">
                  <table className="w-full text-left text-sm border-collapse">
                    <tbody>
                      {specs.map((s, idx) => (
                        <tr key={idx} className="border-b border-slate-100 dark:border-slate-800 last:border-0 hover:bg-[#F3F5F8] dark:hover:bg-slate-800/40 transition-colors">
                          <td className="py-3 px-4 font-semibold text-slate-500 dark:text-slate-400 w-2/5 bg-[#F3F5F8]/70 dark:bg-slate-900/40 text-[13px]">
                            {s.custom_label || s.attribute_name}
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-200 text-sm">
                            {s.attribute_value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Box Contents & Warranty */}
            <div className={`grid grid-cols-1 gap-4 ${(product as any).what_in_box ? 'sm:grid-cols-2' : ''}`}>
              {(product as any).what_in_box && (
              <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
                  What&apos;s in the Box
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {(product as any).what_in_box}
                </p>
              </div>
              )}
              <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
                  Warranty &amp; Service
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {product.warranty_period ? `${product.warranty_period} warranty. ` : ''}See the warranty policy for service details.
                </p>
              </div>
            </div>

            {/* Branch availability. Synced with website: real branch
                numbers. Not synced: only the manual status / custom
                number — real branch inventory stays internal. */}
            {(inventory.length > 0 || websiteQty !== null) && (
              <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <div className="flex items-center justify-between flex-wrap gap-2 mb-4">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {syncedWithWebsite ? 'Live Branch Availability' : 'Availability'}
                  </h3>
                  <span className={`text-xs font-bold px-2.5 py-1 rounded-md ${
                    effectiveStatus === 'In Stock'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                      : effectiveStatus === 'Out Of Stock'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300'
                        : 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                  }`}>
                    {websiteQty !== null
                      ? websiteQty > 0
                        ? `${websiteQty} units available`
                        : syncedWithWebsite
                          ? 'Out of Stock'
                          : `0 units available`
                      : derivedStatus}
                  </span>
                </div>
                {syncedWithWebsite && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {inventory.map((inv) => {
                    const avail = Math.max(0, inv.quantity - inv.reserved_qty);
                    return (
                      <div key={inv.branch_id} className="py-1">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block truncate">{inv.branch_name || inv.branch_code}</span>
                        <span className={`text-sm font-bold mt-0.5 block ${avail > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-600'}`}>
                          {avail > 0 ? `${avail} in Stock` : 'Out of Stock'}
                        </span>
                      </div>
                    );
                  })}
                </div>
                )}
              </div>
            )}
            {/* FAQs */}
            {productFaqs.length > 0 && (
              <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-white mb-4">
                  Frequently Asked Questions
                </h2>
                <div className="space-y-4">
                  {productFaqs.map((f, i) => (
                    <div key={i}>
                      <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{f.question}</h3>
                      <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed whitespace-pre-line">{f.answer}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Customer Reviews */}
            <ProductReviews productId={product.id} initialReviews={approvedReviews as any} summary={reviewSummary} />
          </div>

          {/* Right Sidebar */}
          <div className="space-y-4">
            <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Related Products</h3>
                <Link href={`/${product.category_slug}`} className="text-xs text-[#047857] dark:text-[#34D399] hover:underline font-semibold">View All</Link>
              </div>
              <div className="space-y-3">
                {related.map((rp, idx) => (
                  <div key={`${rp.id}-${idx}`} className="p-2.5 rounded-xl hover:bg-[#F3F5F8] dark:hover:bg-slate-800 transition-colors">
                  <Link
                    href={`/${rp.slug}`}
                    className="flex gap-3 group no-underline hover:no-underline"
                  >
                    <OptimizedImage
                      src={rp.primary_image || '/logo-icon.png'}
                      alt={rp.name}
                      width={56}
                      height={56}
                      sizes="56px"
                      className="w-14 h-14 object-contain bg-white dark:bg-slate-900 rounded-lg p-1 border border-slate-200 dark:border-slate-700 flex-shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 group-hover:text-[#047857] dark:group-hover:text-[#34D399] line-clamp-2 leading-snug">{rp.name}</h4>
                      <div className="flex items-center gap-1.5 mt-1">
                        <span className="text-sm font-bold text-slate-900 dark:text-white font-price tabular-nums">{effectivePrice(rp.selling_price, rp.discount_price, rp.special_price) > 0 ? formatTaka(effectivePrice(rp.selling_price, rp.discount_price, rp.special_price)) : 'Call for Price'}</span>
                        {effectivePrice(rp.selling_price, rp.discount_price, rp.special_price) > 0 && effectivePrice(rp.selling_price, rp.discount_price, rp.special_price) < Number(rp.selling_price) && (
                          <span className="text-[11px] text-slate-400 line-through font-price tabular-nums">{formatTaka(rp.selling_price)}</span>
                        )}
                      </div>
                    </div>
                  </Link>
                  </div>
                ))}
              </div>
            </div>

            {/* RMA Card */}
            <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Need RMA Service?</h4>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed mt-1">
                Submit an RMA request and track its status online.
              </p>
              <Link
                href="/rma"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-[#047857] dark:text-[#34D399] hover:underline mt-3"
              >
<span>Track or Claim RMA</span>
              </Link>
            </div>
          </div>
        </div>

        {/* Related Products Card Grid */}
        {related.length > 0 && (
          <section className="mb-16">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">More from {product.category_name}</h2>
              <Link href={`/${product.category_slug}`} className="text-xs text-[#047857] dark:text-[#34D399] hover:underline font-semibold flex items-center gap-1">
<span>View all</span>
              </Link>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 lg:gap-5">
              {related.map((rp, rpIdx) => (
                <ProductCard key={`${rp.id}-${rpIdx}`} product={rp} />
              ))}
            </div>
          </section>
        )}
      </main>

      <Footer />
    </div>
  );
}
