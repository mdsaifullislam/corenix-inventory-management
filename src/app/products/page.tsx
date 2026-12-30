import React from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ProductCard from '@/components/products/ProductCard';
import { query } from '@/lib/db';
import { Product, Category, Brand } from '@/lib/types';
import type { Metadata } from 'next';
import { SITE_URL, DEFAULT_OG_IMAGE } from '@/lib/site';
import { getSiteName } from '@/lib/site-settings';
import { stripProductCosts, CARD_COLUMNS } from '@/lib/public-product';
import { ensureOfferTables } from '@/lib/offer-sections';
import { ensureSpecialPriceTable, LIVE_SPECIAL_JOIN, LIVE_SPECIAL_COLUMNS, EFFECTIVE_PRICE_SQL } from '@/lib/special-prices';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { getCatalogueSidebar } from '@/lib/storefront-data';
import FilterDrawer from '@/components/categories/FilterDrawer';
import { FilterCard, FilterHeader, FilterGroup, FilterOption, FilterChips, FilterClearAllButton, SortBar, type FilterChip } from '@/components/categories/FilterUI';
import PriceFilterForm from '@/components/categories/PriceFilterForm';
import { EFFECTIVE_STOCK_STATUS_SQL } from '@/lib/inventory-sync-shared';
import { getCategoryBrandSeparation, trueCategoryOf, withTrueCategory } from '@/lib/category-brand-separation';

export async function generateMetadata(): Promise<Metadata> {
  const siteName = await getSiteName();
  const title = `All Products Price in Bangladesh | ${siteName}`;
  const description = `Explore the full ${siteName} catalogue: processors, graphics cards, laptops, motherboards, RAM and SSDs at the best price in Bangladesh with official warranty.`;
  return {
    title,
    description,
    alternates: { canonical: `${SITE_URL}/products` },
    openGraph: {
      title,
      description: `Full ${siteName} catalogue with live price in Bangladesh, official warranty and multi-branch stock.`,
      url: `${SITE_URL}/products`,
      siteName,
      type: 'website',
      images: [{ url: DEFAULT_OG_IMAGE, alt: `${siteName} Products Price in Bangladesh` }],
    },
    twitter: { card: 'summary_large_image', title, images: [DEFAULT_OG_IMAGE] },
  };
}

interface Props {
  searchParams: Promise<{ [key: string]: string | undefined }>;
}

export default async function ProductsCataloguePage({ searchParams }: Props) {
  const sParams = await searchParams;
  let categoryFilter = sParams.category;
  let brandFilter = sParams.brand;
  const sep = await getCategoryBrandSeparation().catch(() => null);
  if (sep && categoryFilter) {
    const row = sep.categories.find((c: any) => c.slug === categoryFilter);
    if (row && sep.brandCategoryIds.has(row.id)) {
      const parent = trueCategoryOf(sep, row.id);
      const leafBrand = sep.brandByCategoryId.get(row.id);
      if (parent) categoryFilter = parent.slug;
      if (!brandFilter && leafBrand) brandFilter = leafBrand.slug;
    }
  }
  const sortBy = sParams.sort || 'featured';
  const searchQuery = (sParams.q || '').trim();
  const minParam = Number(sParams.min) > 0 ? Number(sParams.min) : null;
  const maxParam = Number(sParams.max) > 0 ? Number(sParams.max) : null;
  const availabilitySel = [...new Set((sParams.availability || '').split(',').map((x) => x.trim())
    .filter((x) => ['in-stock', 'out-of-stock', 'pre-order', 'upcoming'].includes(x)))];
  const PAGE_SIZE = 18;
  const pageParam = Math.max(1, Number(sParams.page) || 1);

  const conditions: string[] = ['p.status = \'published\''];
  const params: any[] = [];

  if (searchQuery) {
    const pat = `%${searchQuery}%`;
    // lower() LIKE so pg_trgm expression indexes can serve the probe.
    conditions.push("(lower(p.name) LIKE lower(?) OR lower(p.sku) LIKE lower(?) OR lower(coalesce(p.model, '')) LIKE lower(?) OR lower(b.name) LIKE lower(?) OR lower(c.name) LIKE lower(?))");
    params.push(pat, pat, pat, pat, pat);
  }

  if (categoryFilter) {
    conditions.push(`p.category_id IN (
      WITH RECURSIVE cat_tree AS (
        SELECT id FROM categories WHERE slug = ?
        UNION ALL
        SELECT c.id FROM categories c JOIN cat_tree ct ON c.parent_id = ct.id
      )
      SELECT id FROM cat_tree
    )`);
    params.push(categoryFilter);
  }

  if (brandFilter) {
    conditions.push('b.slug = ?');
    params.push(brandFilter);
  }

  if (minParam !== null) { conditions.push(`${EFFECTIVE_PRICE_SQL} >= ?`); params.push(minParam); }
  if (maxParam !== null) { conditions.push(`${EFFECTIVE_PRICE_SQL} <= ?`); params.push(maxParam); }
  if (availabilitySel.length > 0) {
    const parts: string[] = [];
    if (availabilitySel.includes('in-stock')) parts.push(`(${EFFECTIVE_STOCK_STATUS_SQL} = 'In Stock')`);
    if (availabilitySel.includes('out-of-stock')) parts.push(`(${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%out%')`);
    if (availabilitySel.includes('pre-order')) parts.push(`(${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%pre%' OR ${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%book%')`);
    if (availabilitySel.includes('upcoming')) parts.push(`(${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%upcoming%' OR ${EFFECTIVE_STOCK_STATUS_SQL} ILIKE '%coming%')`);
    if (parts.length) conditions.push(`(${parts.join(' OR ')})`);
  }

  let orderBy = 'p.is_featured DESC, p.created_at DESC';
  if (sortBy === 'price_asc') orderBy = `${EFFECTIVE_PRICE_SQL} ASC`;
  if (sortBy === 'price_desc') orderBy = `${EFFECTIVE_PRICE_SQL} DESC`;
  if (sortBy === 'newest') orderBy = 'p.created_at DESC';

  const whereClause = conditions.join(' AND ');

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
       WHERE ${whereClause}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`,
      [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE]
    );

  await Promise.all([ensureOfferTables(), ensureSpecialPriceTable(), ensureInventorySyncColumn()]);

  // Count only joins brands/categories when a filter references them
  // (FKs guarantee the joins never drop product rows otherwise).
  const countJoins = [
    'JOIN brands b ON p.brand_id = b.id',
    searchQuery ? 'JOIN categories c ON p.category_id = c.id' : '',
    LIVE_SPECIAL_JOIN,
  ].filter(Boolean).join('\n       ');
  // One parallel round: count + requested product page + sidebar
  // (sidebar is data-cached 120s in storefront-data, not 2 fresh
  // queries per click).
  const [countRows, sidebar, requestedProducts, boundsRows] = await Promise.all([
    query<any[]>(
      `SELECT COUNT(*) as total
       FROM products p
       ${countJoins}
       WHERE ${whereClause}`,
      params
    ),
    getCatalogueSidebar(),
    fetchProducts(pageParam),
    query<any[]>(
      `SELECT MIN(${EFFECTIVE_PRICE_SQL}) as lo, MAX(${EFFECTIVE_PRICE_SQL}) as hi
       FROM products p JOIN brands b ON p.brand_id = b.id
       ${LIVE_SPECIAL_JOIN}
       WHERE p.status = 'published' AND ${EFFECTIVE_PRICE_SQL} > 0`
    ),
  ]);
  const priceMin = boundsRows[0]?.lo ? Number(boundsRows[0].lo) : 0;
  const priceMax = boundsRows[0]?.hi ? Number(boundsRows[0].hi) : 0;
  const categories = sidebar.categories as Category[];
  const brands = sidebar.brands as Brand[];
  const totalProducts = Number(countRows[0]?.total || 0);
  const totalPages = Math.max(1, Math.ceil(totalProducts / PAGE_SIZE));
  const currentPage = Math.min(pageParam, totalPages);
  // Only an out-of-range page number needs a second (clamped) fetch.
  const products = stripProductCosts(withTrueCategory(sep, currentPage === pageParam ? requestedProducts : await fetchProducts(currentPage)));

  const buildHref = (overrides: Record<string, string | null>) => {
    const merged: Record<string, string | undefined> = {
      category: categoryFilter || undefined,
      brand: brandFilter || undefined,
      sort: sortBy !== 'featured' ? sortBy : undefined,
      q: searchQuery || undefined,
      min: minParam !== null ? String(minParam) : undefined,
      max: maxParam !== null ? String(maxParam) : undefined,
      availability: availabilitySel.length ? availabilitySel.join(',') : undefined,
      ...overrides,
    };
    const qs = new URLSearchParams();
    Object.entries(merged).forEach(([k, v]) => { if (v) qs.set(k, v); });
    const str = qs.toString();
    return `/products${str ? `?${str}` : ''}`;
  };

  const activeChips: FilterChip[] = [];
  if (categoryFilter) {
    const c = categories.find((x) => x.slug === categoryFilter);
    activeChips.push({ label: c ? c.name : categoryFilter, href: buildHref({ category: null, page: null }) });
  }
  if (brandFilter) {
    const b = brands.find((x) => x.slug === brandFilter);
    activeChips.push({ label: b ? b.name : brandFilter, href: buildHref({ brand: null, page: null }) });
  }
  if (searchQuery) activeChips.push({ label: `"${searchQuery}"`, href: buildHref({ q: null, page: null }) });
  if (minParam !== null || maxParam !== null) {
    const label = minParam !== null && maxParam !== null ? `৳${minParam.toLocaleString()} – ৳${maxParam.toLocaleString()}`
      : minParam !== null ? `From ৳${minParam.toLocaleString()}` : `Up to ৳${(maxParam as number).toLocaleString()}`;
    activeChips.push({ label, href: buildHref({ min: null, max: null, page: null }) });
  }
  availabilitySel.forEach((key) => {
    const label = key === 'in-stock' ? 'In Stock' : key === 'out-of-stock' ? 'Out of Stock' : key === 'pre-order' ? 'Pre-Order' : 'Up Coming';
    const next = availabilitySel.filter((x) => x !== key);
    activeChips.push({ label, href: buildHref({ availability: next.length ? next.join(',') : null, page: null }) });
  });

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      <Navbar />

      <main className="flex-1 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-8 lg:py-6 w-full">
        {/* Banner */}
        <div className="p-6 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 mb-6 flex items-center justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 dark:text-white">
              Hardware Components & Systems
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-2 max-w-2xl leading-relaxed">
              Browse the full catalogue — each product page shows its price, warranty and branch stock.
            </p>
          </div>
        </div>

        {/* Layout: Sidebar Filter + Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6">
          <FilterDrawer activeCount={activeChips.length} clearHref={activeChips.length ? '/products' : null}>
            <FilterCard>
              <FilterHeader clearHref="/products" />
              <FilterGroup title="Availability" selectedCount={availabilitySel.length} alwaysOpen>
                {[
                  { key: 'in-stock', label: 'In Stock' },
                  { key: 'out-of-stock', label: 'Out of Stock' },
                  { key: 'pre-order', label: 'Pre-Order' },
                  { key: 'upcoming', label: 'Up Coming' },
                ].map((o) => {
                  const next = availabilitySel.includes(o.key)
                    ? availabilitySel.filter((x) => x !== o.key)
                    : [...availabilitySel, o.key];
                  return (
                    <FilterOption
                      key={o.key}
                      href={buildHref({ availability: next.length ? next.join(',') : null, page: null })}
                      label={o.label}
                      active={availabilitySel.includes(o.key)}
                    />
                  );
                })}
              </FilterGroup>
              {priceMax > 0 && (
                <FilterGroup title="Price Range" selectedCount={minParam !== null || maxParam !== null ? 1 : 0} alwaysOpen>
                  <PriceFilterForm
                    actionPath="/products"
                    hiddenFields={[
                      ...(categoryFilter ? [{ name: 'category', value: categoryFilter }] : []),
                      ...(brandFilter ? [{ name: 'brand', value: brandFilter }] : []),
                      ...(sortBy !== 'featured' ? [{ name: 'sort', value: sortBy }] : []),
                      ...(searchQuery ? [{ name: 'q', value: searchQuery }] : []),
                      ...(availabilitySel.length ? [{ name: 'availability', value: availabilitySel.join(',') }] : []),
                    ]}
                    boundsMin={priceMin}
                    boundsMax={priceMax}
                    minValue={minParam !== null ? String(minParam) : ''}
                    maxValue={maxParam !== null ? String(maxParam) : ''}
                  />
                </FilterGroup>
              )}
              <FilterGroup title="Categories" selectedCount={categoryFilter ? 1 : 0} scroll>
                {categories.map((c) => (
                  <FilterOption
                    key={c.id}
                    href={buildHref({ category: categoryFilter === c.slug ? null : c.slug, page: null })}
                    label={c.name}
                    active={categoryFilter === c.slug}
                  />
                ))}
              </FilterGroup>
              <FilterGroup title="Brands" selectedCount={brandFilter ? 1 : 0} scroll>
                {brands.map((b) => (
                  <FilterOption
                    key={b.id}
                    href={buildHref({ brand: brandFilter === b.slug ? null : b.slug, page: null })}
                    label={b.name}
                    active={brandFilter === b.slug}
                  />
                ))}
              </FilterGroup>
              <FilterClearAllButton href="/products" />
            </FilterCard>
          </FilterDrawer>

          {/* Grid */}
          <div className="lg:col-span-9 space-y-6">
            <div className="px-4 py-3 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-3 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Showing <strong className="text-slate-900 dark:text-white font-bold">{totalProducts === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–{(currentPage - 1) * PAGE_SIZE + products.length}</strong> of <strong className="text-slate-900 dark:text-white font-bold">{totalProducts}</strong> products
                {searchQuery && <> for &ldquo;<span className="text-[#047857] dark:text-[#34D399] font-semibold">{searchQuery}</span>&rdquo;</>}
              </span>

              <form method="get" action="/products" className="flex items-center gap-2 flex-1 sm:flex-none">
                {categoryFilter && <input type="hidden" name="category" value={categoryFilter} />}
                {brandFilter && <input type="hidden" name="brand" value={brandFilter} />}
                {sortBy !== 'featured' && <input type="hidden" name="sort" value={sortBy} />}
                {minParam !== null && <input type="hidden" name="min" value={minParam} />}
                {maxParam !== null && <input type="hidden" name="max" value={maxParam} />}
                {availabilitySel.length > 0 && <input type="hidden" name="availability" value={availabilitySel.join(',')} />}
                <input
                  type="text"
                  name="q"
                  defaultValue={searchQuery}
                  placeholder="Search products, brands, SKUs…"
                  className="w-full sm:w-64 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#047857]"
                />
                <button type="submit" className="px-4 py-2 rounded-lg bg-[#047857] hover:bg-[#1B32A8] dark:bg-[#34D399] dark:hover:bg-[#3D5BD6] text-white dark:text-white text-xs font-bold transition-colors">
                  Search
                </button>
              </form>

              <SortBar
                options={[
                  { label: 'Featured', href: buildHref({ sort: null, page: null }), active: sortBy === 'featured' },
                  { label: 'Price: Low to High', href: buildHref({ sort: 'price_asc', page: null }), active: sortBy === 'price_asc' },
                  { label: 'Price: High to Low', href: buildHref({ sort: 'price_desc', page: null }), active: sortBy === 'price_desc' },
                ]}
              />
            </div>

            <FilterChips chips={activeChips} clearHref="/products" />

            {products.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-5">
                {products.map((p, idx) => (
                  <ProductCard key={`all-prod-${p.id}-${idx}`} product={p} />
                ))}
              </div>
            ) : (
              <div className="p-12 text-center rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-3">
                <p className="text-slate-500 dark:text-slate-400 text-sm">No products found{searchQuery ? <> for &ldquo;{searchQuery}&rdquo;</> : ''}. Try a different spelling or clear the filters.</p>
                <Link href="/products" className="inline-block px-4 py-2 bg-[#047857] hover:bg-[#1B32A8] dark:bg-[#34D399] dark:hover:bg-[#3D5BD6] text-white dark:text-white font-bold text-xs rounded-lg transition-colors">
                  Show All Products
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
      </main>

      <Footer />
    </div>
  );
}
