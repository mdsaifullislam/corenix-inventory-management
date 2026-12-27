import React, { cache } from 'react';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ProductCard from '@/components/products/ProductCard';
import SubcategoryPills from './SubcategoryPills';
import { query, queryOne } from '@/lib/db';
import { getCategoryFacets, getCategoryAvailability, getCategorySidebar } from '@/lib/storefront-data';
import { Category, Product, Brand } from '@/lib/types';
import { ChevronRight } from 'lucide-react';
import type { Metadata } from 'next';
import { SITE_URL, absoluteUrl, DEFAULT_OG_IMAGE } from '@/lib/site';
import { getSiteName } from '@/lib/site-settings';
import PriceFilterForm from '@/components/categories/PriceFilterForm';
import FilterDrawer from '@/components/categories/FilterDrawer';
import { FilterCard, FilterHeader, FilterGroup, FilterOption, FilterChips, FilterClearAllButton, SortBar, type FilterChip } from '@/components/categories/FilterUI';
import { stripProductCosts, CARD_COLUMNS } from '@/lib/public-product';
import { ensureOfferTables } from '@/lib/offer-sections';
import { ensureSpecialPriceTable, LIVE_SPECIAL_JOIN, LIVE_SPECIAL_PRICE_JOIN, LIVE_SPECIAL_COLUMNS, EFFECTIVE_PRICE_SQL } from '@/lib/special-prices';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { EFFECTIVE_STOCK_STATUS_SQL } from '@/lib/inventory-sync-shared';
import { sanitizeHtml } from '@/lib/sanitize-html';
import { buildCategoryFacets } from '@/lib/category-facets-shared';
import { safeJsonLdStringify } from '@/lib/json-ld';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | undefined }>;
}

// generateMetadata and the page both fetched the category row; cache()
// shares one query per request. No is_active filter here: metadata
// historically resolved inactive categories too, the page checks below.
const lookupCategory = cache(async (slug: string) =>
  queryOne<Category>(`SELECT * FROM categories WHERE slug = ?`, [slug])
);

export async function categoryMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const [siteName, category] = await Promise.all([getSiteName(), lookupCategory(slug)]);

  if (!category) {
    return { title: `Category Not Found | ${siteName}` };
  }

  const title = category.meta_title || `${category.name} Price in Bangladesh 2026 | ${siteName}`;
  const description = category.meta_desc || `Buy ${category.name} in Bangladesh with official manufacturer warranty at ${siteName}. Check price, specs & availability.`;
  const pageUrl = `${SITE_URL}/${category.slug}`;
  const ogImage = (category as any).og_image || (category as any).banner || (category as any).image || DEFAULT_OG_IMAGE;

  return {
    title,
    description,
    alternates: { canonical: pageUrl },
    openGraph: {
      title: category.og_title || title,
      description: category.og_desc || description,
      url: pageUrl,
      siteName,
      type: 'website',
      images: [{ url: absoluteUrl(ogImage), alt: `${category.name} Price in Bangladesh` }],
    },
    twitter: {
      card: 'summary_large_image',
      title: category.og_title || title,
      description: category.og_desc || description,
      images: [absoluteUrl(ogImage)],
    },
  };
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const [siteName, sParams, categoryRow] = await Promise.all([
    getSiteName(),
    searchParams,
    lookupCategory(slug),
  ]);

  // 1. Fetch Category (shared with generateMetadata via cache())
  const category =
    categoryRow && Number((categoryRow as any).is_active) === 1 ? categoryRow : null;

  if (!category) {
    notFound();
  }

  // Brand pages: a level-3 category named after a brand (e.g. "ASUS" under
  // Workstation Motherboard -> /asus-workstation-motherboard) is that brand's
  // clean page inside the parent category. Products come from the parent's
  // tree, forced to the brand — no ?brand= in the address. Platform-split
  // names ("MSI (Intel)" / "MSI (AMD)" under Motherboard) match on the brand
  // part only; the leaf categories hold no products directly, so without
  // this they showed "Showing 0-0".
  let treeRootId = category.id;
  let forcedBrandSlug: string | null = null;
  let parentCategory: Category | null = null;
  if (category.parent_id) {
    const brandName = category.name.replace(/\s*\([^)]*\)\s*$/, '').trim();
    // Parent + possible brand match in one query (was two sequential).
    const parent = await queryOne<any>(
      `SELECT p.*, b.slug AS matched_brand_slug, b.name AS matched_brand_name
       FROM categories p
       LEFT JOIN brands b ON LOWER(b.name) = LOWER(?)
       WHERE p.id = ?`,
      [brandName, category.parent_id]
    );
    if (parent && parent.parent_id && parent.matched_brand_slug) {
      parentCategory = parent;
      treeRootId = parent.id;
      forcedBrandSlug = parent.matched_brand_slug;
      // Just the brand + parent ("MSI Motherboard"), never "MSI (Intel)".
      category.name = `${parent.matched_brand_name} ${parent.name}`;
    }
  }


  // ---- Specification facets + availability + sidebar (real data, this
  // tree; all data-cached 120s). Sidebar used to wait for the count
  // round below even though it only needs treeRootId/category.id. ----
  const [facetRows, availabilityRows, sidebar] = await Promise.all([
    getCategoryFacets(treeRootId),
    getCategoryAvailability(treeRootId),
    getCategorySidebar(treeRootId, category.id),
  ]);
  const availabilityCounts = { inStock: 0, outOfStock: 0, preOrder: 0, upcoming: 0 };
  availabilityRows.forEach((r) => {
    const st = String(r.stock_status || '').toLowerCase();
    if (st === 'in stock') availabilityCounts.inStock += Number(r.n);
    if (st.includes('out')) availabilityCounts.outOfStock += Number(r.n);
    if (st.includes('pre') || st.includes('book')) availabilityCounts.preOrder += Number(r.n);
    if (st.includes('upcoming') || st.includes('coming')) availabilityCounts.upcoming += Number(r.n);
  });

  // Specification facets are derived entirely from the DB: attribute
  // label/visibility/order from `attributes`, options + counts from the
  // real spec values in this category tree. No hardcoded facet lists —
  // reorganize the data (scripts/reorganize-category-specs-filters.sql)
  // or toggle Admin → Attributes and the filters follow.
  const facetGroups = buildCategoryFacets(
    facetRows.map((r: any) => ({
      code: String(r.code),
      name: String(r.name),
      value: String(r.value),
      n: Number(r.n),
      isFilterable: r.isFilterable,
      orderIndex: r.orderIndex,
      catVisible: r.catVisible,
      catOrder: r.catOrder,
    })),
    Number((facetRows[0] as any)?.total) || 0
  );

  // 2. Build Filters
  const brandFilter = forcedBrandSlug ?? (sParams.brand || '');
  const selectedBrands = [...new Set(brandFilter.split(',').map((x: string) => x.trim()).filter(Boolean))];
  const sortBy = sParams.sort || 'featured';
  const minParam = Number(sParams.min) > 0 ? Number(sParams.min) : null;
  const maxParam = Number(sParams.max) > 0 ? Number(sParams.max) : null;
  const stockOnly = sParams.stock === '1';
  const availabilitySel = [...new Set((sParams.availability || (stockOnly ? 'in-stock' : ''))
    .split(',').map((x: string) => x.trim())
    .filter((x: string) => ['in-stock', 'out-of-stock', 'pre-order', 'upcoming'].includes(x)))];
  const facetSelections = new Map<string, string[]>();
  facetGroups.forEach((g) => {
    const raw = sParams[g.key];
    if (raw) {
      const valid = new Set(g.options.map((o) => o.key));
      const sel = [...new Set(raw.split(',').map((x: string) => x.trim()).filter((x: string) => valid.has(x)))];
      if (sel.length) facetSelections.set(g.key, sel);
    }
  });
  const PAGE_SIZE = 18;
  const pageParam = Math.max(1, Number(sParams.page) || 1);
  const hasActiveFilters = (!forcedBrandSlug && selectedBrands.length > 0) || minParam !== null || maxParam !== null || stockOnly || availabilitySel.length > 0 || facetSelections.size > 0;

  const buildHref = (overrides: Record<string, string | null>) => {
    const params = new URLSearchParams();
    const merged: Record<string, string | undefined> = {
      brand: forcedBrandSlug ? undefined : (brandFilter || undefined),
      sort: sortBy !== 'featured' ? sortBy : undefined,
      min: minParam !== null ? String(minParam) : undefined,
      max: maxParam !== null ? String(maxParam) : undefined,
      availability: availabilitySel.length ? availabilitySel.join(',') : undefined,
      ...Object.fromEntries(facetGroups.map((g) => [g.key, facetSelections.get(g.key)?.join(',')])),
      ...overrides,
    };
    Object.entries(merged).forEach(([k, v]) => { if (v) params.set(k, v); });
    const qs = params.toString();
    return `/${slug}${qs ? `?${qs}` : ''}`;
  };
  const toggleAvailabilityHref = (key: string) => {
    const next = availabilitySel.includes(key)
      ? availabilitySel.filter((x) => x !== key)
      : [...availabilitySel, key];
    return buildHref({ availability: next.length ? next.join(',') : null });
  };
  const toggleFacetHref = (groupKey: string, optionKey: string) => {
    const cur = facetSelections.get(groupKey) || [];
    const next = cur.includes(optionKey) ? cur.filter((x) => x !== optionKey) : [...cur, optionKey];
    return buildHref({ [groupKey]: next.length ? next.join(',') : null });
  };
  const toggleBrandHref = (bSlug: string) => {
    const next = selectedBrands.includes(bSlug)
      ? selectedBrands.filter((x) => x !== bSlug)
      : [...selectedBrands, bSlug];
    return buildHref({ brand: next.length ? next.join(',') : null });
  };

  const conditions: string[] = [
    'p.status = \'published\'',
    `p.category_id IN (
      WITH RECURSIVE cat_tree AS (
        SELECT id FROM categories WHERE id = ?
        UNION ALL
        SELECT c.id FROM categories c JOIN cat_tree ct ON c.parent_id = ct.id
      )
      SELECT id FROM cat_tree
    )`
  ];
  const queryParams: any[] = [treeRootId];

  if (selectedBrands.length > 0) {
    conditions.push(`b.slug IN (${selectedBrands.map(() => '?').join(',')})`);
    queryParams.push(...selectedBrands);
  }
  // Price filter/sort use the real charged price, incl. live special.
  const effectivePriceSql = EFFECTIVE_PRICE_SQL;
  if (minParam !== null) {
    conditions.push(`${effectivePriceSql} >= ?`);
    queryParams.push(minParam);
  }
  if (maxParam !== null) {
    conditions.push(`${effectivePriceSql} <= ?`);
    queryParams.push(maxParam);
  }
  if (availabilitySel.length > 0) {
    const parts: string[] = [];
    if (availabilitySel.includes('in-stock')) parts.push(`(${EFFECTIVE_STOCK_STATUS_SQL} = 'In Stock')`);
    if (availabilitySel.includes('out-of-stock')) parts.push(`(${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%out%')`);
    if (availabilitySel.includes('pre-order')) parts.push(`(${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%pre%' OR ${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%book%')`);
    if (availabilitySel.includes('upcoming')) parts.push(`(${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%upcoming%' OR ${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%coming%')`);
    if (parts.length) conditions.push(`(${parts.join(' OR ')})`);
  }
  facetSelections.forEach((selected, key) => {
    const g = facetGroups.find((x) => x.key === key);
    if (!g) return;
    // Match exactly the raw DB values that were counted for the selected
    // options (case/spacing/unit variants included).
    const rawValues = g.options
      .filter((o) => selected.includes(o.key))
      .flatMap((o) => o.rawValues);
    if (!rawValues.length) return;
    conditions.push(
      `EXISTS (SELECT 1 FROM product_specifications ps JOIN attributes a ON a.id = ps.attribute_id WHERE ps.product_id = p.id AND a.code = ? AND ps.attribute_value IN (${rawValues.map(() => '?').join(',')}))`
    );
    queryParams.push(g.key, ...rawValues);
  });

  let orderBy = 'p.is_featured DESC, p.created_at DESC';
  if (sortBy === 'price_asc') orderBy = `${EFFECTIVE_PRICE_SQL} ASC`;
  if (sortBy === 'price_desc') orderBy = `${EFFECTIVE_PRICE_SQL} DESC`;
  if (sortBy === 'newest') orderBy = 'p.created_at DESC';

  // Special/campaign joins below need their tables to exist.
  await Promise.all([ensureOfferTables(), ensureSpecialPriceTable(), ensureInventorySyncColumn()]);

  const { availableBrands, priceBounds, subcategories } = sidebar;

  // Subcategory pills follow the menu rule: platform-split brand children
  // ("MSI (Intel)" / "MSI (AMD)") collapse to just the brand, once, linking
  // to this category filtered by that brand — and only when the brand has
  // products here. Empty non-brand children are dropped, no dead pills.
  const pillItems = (() => {
    const brandByName = new Map(availableBrands.map((b: any) => [String(b.name).toLowerCase(), b]));
    const seenBrands = new Set<string>();
    const items: Array<{ id: number | string; name: string; slug: string; href?: string }> = [];
    for (const sub of subcategories) {
      const base = String(sub.name).replace(/\s*\([^)]*\)\s*$/, '').trim();
      const brand = brandByName.get(base.toLowerCase());
      if (brand) {
        if (seenBrands.has(brand.slug)) continue;
        seenBrands.add(brand.slug);
        items.push({ id: `brand-${brand.slug}`, name: brand.name, slug: sub.slug, href: `/${slug}?brand=${brand.slug}` });
      } else if (Number(sub.product_count) > 0) {
        items.push({ id: sub.id, name: sub.name, slug: sub.slug });
      }
    }
    return items;
  })();

  // Active filter chips (removable) — built from the same toggle hrefs.
  const activeChips: FilterChip[] = [];
  if (!forcedBrandSlug) {
    selectedBrands.forEach((bSlug) => {
      const b = availableBrands.find((x) => x.slug === bSlug);
      activeChips.push({ label: b ? b.name : bSlug, href: toggleBrandHref(bSlug) });
    });
  }
  if (minParam !== null || maxParam !== null) {
    const label = minParam !== null && maxParam !== null
      ? `৳${minParam.toLocaleString()} – ৳${maxParam.toLocaleString()}`
      : minParam !== null ? `From ৳${minParam.toLocaleString()}` : `Up to ৳${(maxParam as number).toLocaleString()}`;
    activeChips.push({ label, href: buildHref({ min: null, max: null }) });
  }
  availabilitySel.forEach((key) => {
    const label = key === 'in-stock' ? 'In Stock' : key === 'out-of-stock' ? 'Out of Stock' : key === 'pre-order' ? 'Pre-Order' : 'Up Coming';
    activeChips.push({ label, href: toggleAvailabilityHref(key) });
  });
  facetSelections.forEach((selected, key) => {
    const g = facetGroups.find((x) => x.key === key);
    if (!g) return;
    selected.forEach((optKey) => {
      const o = g.options.find((x) => x.key === optKey);
      activeChips.push({ label: `${g.label}: ${o ? o.label : optKey}`, href: toggleFacetHref(key, optKey) });
    });
  });


  const fetchProducts = (page: number) =>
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
       WHERE ${conditions.join(' AND ')}
         ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`,
      [...queryParams, PAGE_SIZE, (page - 1) * PAGE_SIZE]
    );
  // 3. Count + requested product page in one parallel round (same
  // speculative fetch as /products; only an out-of-range page refetches
  // clamped). Count joins brands only when the brand filter references
  // it — FKs guarantee the join never drops rows otherwise, and the
  // categories join was never referenced by any condition.
  const [countRows, requestedProducts] = await Promise.all([
    query<any[]>(
      `SELECT COUNT(*) as total
       FROM products p
       ${selectedBrands.length > 0 ? 'JOIN brands b ON p.brand_id = b.id' : ''}
       ${LIVE_SPECIAL_PRICE_JOIN}
       WHERE ${conditions.join(' AND ')}`,
      queryParams
    ),
    fetchProducts(pageParam),
  ]);
  const totalProducts = Number(countRows[0]?.total || 0);
  const totalPages = Math.max(1, Math.ceil(totalProducts / PAGE_SIZE));
  const currentPage = Math.min(pageParam, totalPages);
  // Public ProductCards: card columns only.
  const products = stripProductCosts(
    currentPage === pageParam ? requestedProducts : await fetchProducts(currentPage)
  );

  // SEO content data — everything below is computed from this category's
  // real products and stored copy; nothing is invented.
  const pricedProducts = products.filter((p) => Number(p.selling_price) > 0);
  const priceMin = priceBounds?.lo ? Number(priceBounds.lo) : 0;
  const priceMax = priceBounds?.hi ? Number(priceBounds.hi) : 0;
  const categoryFaqs: Array<{ question: string; answer: string }> = (() => {
    try {
      const raw = (category as any).faq_json;
      const parsed = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw || [];
      return Array.isArray(parsed) ? parsed.map((f: any) => ({ question: String(f?.question || f?.q || ''), answer: String(f?.answer || f?.a || '') })).filter((f: any) => f.question && f.answer) : [];
    } catch { return []; }
  })();
  const categoryJsonLd: any = {
    '@context': 'https://schema.org/',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name: 'Products', item: `${SITE_URL}/products` },
          { '@type': 'ListItem', position: 3, name: category.name, item: `${SITE_URL}/${category.slug}` },
        ],
      },
      ...(categoryFaqs.length > 0 ? [{
        '@type': 'FAQPage',
        mainEntity: categoryFaqs.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })),
      }] : []),
    ],
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLdStringify(categoryJsonLd) }} />
      <Navbar />

      <main className="flex-1 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-8 lg:py-6 w-full">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-4 flex-wrap">
          <Link href="/" className="hover:text-[#047857] dark:hover:text-[#34D399] transition-colors">Home</Link>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-600" />
          <Link href="/products" className="hover:text-[#047857] dark:hover:text-[#34D399] transition-colors">Catalogue</Link>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-600" />
          <span className="text-slate-900 dark:text-slate-200 font-semibold">{category.name}</span>
        </nav>

        {/* Category Header with SEO H1, Intro and Subcategory Quick Pills */}
        <div className="mb-6 p-6 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              {category.h1 || `${category.name} Price in Bangladesh`}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-2 max-w-3xl leading-relaxed">
              {category.short_desc || `Browse ${category.name} products — check each product page for price, warranty and branch stock.`}
            </p>
          </div>

          {/* Subcategories Quick Pills */}
          {pillItems.length > 0 && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
              <span className="text-[13px] font-bold text-slate-900 dark:text-white mb-2 block">
                Explore {category.name} Categories:
              </span>
              <SubcategoryPills items={pillItems} />
            </div>
          )}
        </div>

        {/* Main Content Layout: Filters Sidebar + Products Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6">
          {/* Filters Sidebar — column on desktop, drawer on mobile */}
          <FilterDrawer activeCount={activeChips.length} clearHref={hasActiveFilters ? `/${category.slug}` : null}>
            <FilterCard>
              <FilterHeader clearHref={`/${category.slug}`} />

              {/* Brand page notice — this page IS one brand inside the parent category */}
              {forcedBrandSlug && parentCategory && (
                <div className="px-4 py-3 space-y-2">
                  <h4 className="text-[13px] font-bold text-slate-900 dark:text-white">Brand</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Showing <strong className="text-slate-700 dark:text-slate-200">{category.name}</strong> only.
                  </p>
                  <Link
                    href={`/${parentCategory.slug}`}
                    className="inline-flex px-3 py-2 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    View all brands in {parentCategory.name}
                  </Link>
                </div>
              )}

              {/* Availability Filter */}
              <FilterGroup title="Availability" selectedCount={availabilitySel.length} alwaysOpen>
                {[
                  { key: 'in-stock', label: 'In Stock', count: availabilityCounts.inStock },
                  { key: 'out-of-stock', label: 'Out of Stock', count: availabilityCounts.outOfStock },
                  { key: 'pre-order', label: 'Pre-Order', count: availabilityCounts.preOrder },
                  { key: 'upcoming', label: 'Up Coming', count: availabilityCounts.upcoming },
                ].filter((o) => o.count > 0 || availabilitySel.includes(o.key)).map((o) => (
                  <FilterOption
                    key={o.key}
                    href={toggleAvailabilityHref(o.key)}
                    label={o.label}
                    count={o.count}
                    active={availabilitySel.includes(o.key)}
                  />
                ))}
              </FilterGroup>

              {/* Price Range Filter */}
              {priceMax > 0 && (
                <FilterGroup title="Price Range" selectedCount={minParam !== null || maxParam !== null ? 1 : 0} alwaysOpen>
                  <PriceFilterForm
                    slug={category.slug}
                    hiddenFields={[
                      ...(brandFilter && !forcedBrandSlug ? [{ name: 'brand', value: brandFilter }] : []),
                      ...(sortBy !== 'featured' ? [{ name: 'sort', value: sortBy }] : []),
                      ...(availabilitySel.length ? [{ name: 'availability', value: availabilitySel.join(',') }] : []),
                      ...facetGroups.flatMap((g) => {
                        const sel = facetSelections.get(g.key);
                        return sel ? [{ name: g.key, value: sel.join(',') }] : [];
                      }),
                    ]}
                    boundsMin={priceMin}
                    boundsMax={priceMax}
                    minValue={minParam !== null ? String(minParam) : ''}
                    maxValue={maxParam !== null ? String(maxParam) : ''}
                  />
                </FilterGroup>
              )}

              {/* Brands Filter — multi-select */}
              {availableBrands.length > 0 && !forcedBrandSlug && (
                <FilterGroup title="Brands" selectedCount={selectedBrands.length} scroll>
                  {availableBrands.map((b) => (
                    <FilterOption
                      key={b.id}
                      href={toggleBrandHref(b.slug)}
                      label={b.name}
                      count={b.product_count}
                      active={selectedBrands.includes(b.slug)}
                    />
                  ))}
                </FilterGroup>
              )}

              {/* Specification Filters — built from this category's real product specs */}
              {facetGroups.map((g) => (
                <FilterGroup
                  key={g.key}
                  title={g.label}
                  selectedCount={(facetSelections.get(g.key) || []).length}
                  scroll={g.options.length > 8}
                >
                  {g.options.map((o) => (
                    <FilterOption
                      key={o.key}
                      href={toggleFacetHref(g.key, o.key)}
                      label={o.label}
                      count={o.count}
                      active={(facetSelections.get(g.key) || []).includes(o.key)}
                    />
                  ))}
                </FilterGroup>
              ))}
              <FilterClearAllButton href={`/${category.slug}`} />
            </FilterCard>
          </FilterDrawer>

          {/* Products Grid & Sorting */}
          <div className="lg:col-span-9 space-y-6">
            {/* Top Toolbar: Result Count & Sort Options */}
            <div className="px-4 py-3 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-3 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Showing <strong className="text-slate-900 dark:text-white font-bold">{totalProducts === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–{(currentPage - 1) * PAGE_SIZE + products.length}</strong> of <strong className="text-slate-900 dark:text-white font-bold">{totalProducts}</strong> items in <span className="text-[#047857] dark:text-[#34D399] font-semibold">{category.name}</span>
              </span>

              <SortBar
                options={[
                  { label: 'Featured', href: buildHref({ sort: null }), active: sortBy === 'featured' },
                  { label: 'Price: Low to High', href: buildHref({ sort: 'price_asc' }), active: sortBy === 'price_asc' },
                  { label: 'Price: High to Low', href: buildHref({ sort: 'price_desc' }), active: sortBy === 'price_desc' },
                ]}
              />
            </div>

            <FilterChips chips={activeChips} clearHref={`/${category.slug}`} />

            {/* Products Grid */}
            {products.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-5">
                {products.map((p, idx) => (
                  <ProductCard key={`cat-prod-${p.id}-${idx}`} product={p} />
                ))}
              </div>
            ) : (
              <div className="p-12 text-center rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-3">
                <p className="text-slate-500 dark:text-slate-400 text-sm">No products found matching your current filter criteria.</p>
                <Link
                  href={`/${category.slug}`}
                  className="inline-block px-4 py-2 bg-[#047857] hover:bg-[#1B32A8] dark:bg-[#34D399] dark:hover:bg-[#3D5BD6] text-white dark:text-white font-bold text-xs rounded-lg transition-colors"
                >
                  Reset Filters
                </Link>
              </div>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-1.5 flex-wrap pt-2">
                {currentPage > 1 && (
                  <Link href={buildHref({ page: currentPage - 1 === 1 ? null : String(currentPage - 1) })} className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">Prev</Link>
                )}
                {Array.from({ length: totalPages }, (_, i) => i + 1).filter((n) => n === 1 || n === totalPages || Math.abs(n - currentPage) <= 2).reduce<Array<number | '…'>>((acc, n, i, arr) => { if (i > 0 && n - (arr[i - 1] as number) > 1) acc.push('…'); acc.push(n); return acc; }, []).map((n, i) => n === '…' ? (
                  <span key={`gap-${i}`} className="px-2 text-slate-400 text-xs">…</span>
                ) : (
                  <Link key={n} href={buildHref({ page: n === 1 ? null : String(n) })} className={`px-3.5 py-2 rounded-lg text-xs font-semibold ${n === currentPage ? 'bg-[#047857] text-white dark:bg-[#34D399] dark:text-white' : 'bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>{n}</Link>
                ))}
                {currentPage < totalPages && (
                  <Link href={buildHref({ page: String(currentPage + 1) })} className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">Next</Link>
                )}
              </div>
            )}

          </div>
        </div>
        {/* ─── Category SEO content: real price range, stored guide copy, FAQs ─── */}
        {(pricedProducts.length > 0 || (category as any).long_desc || categoryFaqs.length > 0) && (
          <section className="mt-10 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">{category.name} Price in Bangladesh</h2>
            {pricedProducts.length > 0 && (
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {siteName} currently lists {Number((priceBounds as any)?.n || totalProducts)} {category.name} product{Number((priceBounds as any)?.n || totalProducts) === 1 ? '' : 's'}
                {availableBrands.length > 0 && <> from {availableBrands.map((b) => b.name).join(', ')}</>},
                with prices from ৳{priceMin.toLocaleString()} to ৳{priceMax.toLocaleString()}. Every product carries its
                official warranty as listed on the product page, and live stock is shown per branch before you order.
              </p>
            )}
            {(category as any).long_desc && (
              <div
                className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed [&_p]:mb-3 [&_p:last-child]:mb-0 [&_strong]:font-bold [&_strong]:text-slate-800 dark:[&_strong]:text-slate-100"
                dangerouslySetInnerHTML={{ __html: sanitizeHtml((category as any).long_desc) }}
              />
            )}
            {categoryFaqs.length > 0 && (
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-3">{category.name} — Frequently Asked Questions</h2>
                <div className="space-y-4">
                  {categoryFaqs.map((f, i) => (
                    <div key={i}>
                      <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{f.question}</h3>
                      <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed whitespace-pre-line">{f.answer}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      <Footer />
    </div>
  );
}
