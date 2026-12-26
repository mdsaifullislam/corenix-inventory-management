import React from 'react';
import Link from 'next/link';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import ProductCard from '@/components/products/ProductCard';
import { searchProducts } from '@/lib/search';
import FilterDrawer from '@/components/categories/FilterDrawer';
import { FilterCard, FilterHeader, FilterGroup, FilterOption, FilterChips, SortBar, type FilterChip } from '@/components/categories/FilterUI';
import type { Metadata } from 'next';

interface Props {
  searchParams: Promise<{ [key: string]: string | undefined }>;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const sParams = await searchParams;
  const q = sParams.q || '';
  return {
    title: q ? `Search results for "${q}" | CORENIX` : 'Search Products | CORENIX',
    description: `Search results for ${q} at CORENIX Bangladesh. Find graphics cards, processors, gaming laptops and components.`,
  };
}

export default async function SearchPage({ searchParams }: Props) {
  const sParams = await searchParams;
  const q = sParams.q || '';
  const category = sParams.category;
  const brand = sParams.brand;
  const sortBy = (sParams.sort as any) || 'relevance';
  const minPrice = sParams.min ? Number(sParams.min) : undefined;
  const maxPrice = sParams.max ? Number(sParams.max) : undefined;
  const inStock = sParams.stock === '1';
  const page = Math.max(1, parseInt(sParams.page || '1', 10) || 1);
  const PAGE_SIZE = 24;

  const debug = sParams.debug === '1';
  const { products, total, facets, didYouMean, correctedQuery, correction } = await searchProducts({
    q,
    category,
    brand,
    minPrice: minPrice && minPrice > 0 ? minPrice : undefined,
    maxPrice: maxPrice && maxPrice > 0 ? maxPrice : undefined,
    inStock,
    sortBy,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
    debug,
  });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const buildHref = (overrides: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const merged: Record<string, string | undefined> = {
      q: q || undefined,
      category,
      brand,
      sort: sortBy !== 'relevance' ? sortBy : undefined,
      min: sParams.min,
      max: sParams.max,
      stock: inStock ? '1' : undefined,
      page: page > 1 ? String(page) : undefined,
      ...overrides,
    };
    for (const [k, v] of Object.entries(merged)) if (v) params.set(k, v);
    const qs = params.toString();
    return qs ? `/search?${qs}` : '/search';
  };

  const clearHref = `/search?q=${encodeURIComponent(q)}`;
  const activeChips: FilterChip[] = [];
  if (category) {
    const c = facets.categories.find((x: any) => x.slug === category);
    activeChips.push({ label: c ? c.name : category, href: buildHref({ category: undefined, page: undefined }) });
  }
  if (brand) {
    const b = facets.brands.find((x: any) => x.slug === brand);
    activeChips.push({ label: b ? b.name : brand, href: buildHref({ brand: undefined, page: undefined }) });
  }
  if (minPrice || maxPrice) {
    const label = minPrice && maxPrice ? `৳${minPrice.toLocaleString()} – ৳${maxPrice.toLocaleString()}`
      : minPrice ? `From ৳${minPrice.toLocaleString()}` : `Up to ৳${(maxPrice as number).toLocaleString()}`;
    activeChips.push({ label, href: buildHref({ min: undefined, max: undefined, page: undefined }) });
  }
  if (inStock) activeChips.push({ label: 'In stock only', href: buildHref({ stock: undefined, page: undefined }) });

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      <Navbar />

      <main className="flex-1 max-w-7xl mx-auto px-4 lg:px-5 xl:px-6 py-8 lg:py-6 w-full">
        {/* Search Header Banner */}
        <div className="p-6 rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 mb-6 flex items-center justify-between flex-wrap gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              {q ? (
                <>Results for &ldquo;<span className="text-[#047857] dark:text-[#34D399]">{q}</span>&rdquo;</>
              ) : (
                'All Catalogue Products'
              )}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Found <strong className="text-slate-900 dark:text-white font-bold">{total}</strong> products matching your search criteria
            </p>
          </div>
        </div>

        {correctedQuery && q && correctedQuery !== q.toLowerCase().trim() && (
          <div className="mb-6 px-4 py-3 rounded-lg bg-[#EEF1FD] dark:bg-navy-900 border border-[#B9C6F6] dark:border-slate-700 text-sm text-slate-800 dark:text-slate-200">
            Showing results for{' '}
            <span className="font-bold">{correctedQuery}</span>
          </div>
        )}

        {debug && correction && (
          <pre className="mb-6 p-4 rounded-lg bg-slate-900 text-slate-100 text-[11px] overflow-x-auto">
            {JSON.stringify(correction, null, 2)}
          </pre>
        )}

        {didYouMean && (
          <div className="mb-6 px-4 py-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-sm text-amber-800 dark:text-amber-200">
            Did you mean{' '}
            <Link href={`/search?q=${encodeURIComponent(didYouMean)}`} className="font-bold underline hover:no-underline">
              {didYouMean}
            </Link>
            ?
          </div>
        )}

        {/* Layout: Facets + Results Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6">
          {/* Facets Sidebar — column on desktop, drawer on mobile */}
          <FilterDrawer activeCount={activeChips.length} clearHref={activeChips.length ? clearHref : null}>
            <FilterCard>
              <FilterHeader clearHref={activeChips.length ? clearHref : null} />

              {facets.categories.length > 0 && (
                <FilterGroup title="Categories" selectedCount={category ? 1 : 0} scroll={facets.categories.length > 8}>
                  {facets.categories.map((c) => (
                    <FilterOption
                      key={c.id}
                      href={buildHref({ category: category === c.slug ? undefined : c.slug, page: undefined })}
                      label={c.name}
                      count={c.count}
                      active={category === c.slug}
                    />
                  ))}
                </FilterGroup>
              )}

              {facets.brands.length > 0 && (
                <FilterGroup title="Brands" selectedCount={brand ? 1 : 0} scroll={facets.brands.length > 8}>
                  {facets.brands.map((b) => (
                    <FilterOption
                      key={b.id}
                      href={buildHref({ brand: brand === b.slug ? undefined : b.slug, page: undefined })}
                      label={b.name}
                      count={b.count}
                      active={brand === b.slug}
                    />
                  ))}
                </FilterGroup>
              )}

              <FilterGroup title="Price (৳)" selectedCount={minPrice || maxPrice || inStock ? 1 : 0}>
                <form method="get" action="/search" className="space-y-2.5">
                  <input type="hidden" name="q" value={q} />
                  {category && <input type="hidden" name="category" value={category} />}
                  {brand && <input type="hidden" name="brand" value={brand} />}
                  <div className="flex items-center gap-2">
                    <label className="flex-1 min-w-0">
                      <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Min (৳)</span>
                      <input name="min" type="number" min="0" placeholder="Min" defaultValue={sParams.min || ''}
                        className="w-full min-w-0 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-2 text-[13px] tabular-nums text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#047857] focus:ring-2 focus:ring-[#047857]/20" />
                    </label>
                    <span className="text-slate-400 text-xs mt-5">–</span>
                    <label className="flex-1 min-w-0">
                      <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Max (৳)</span>
                      <input name="max" type="number" min="0" placeholder="Max" defaultValue={sParams.max || ''}
                        className="w-full min-w-0 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md px-2.5 py-2 text-[13px] tabular-nums text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#047857] focus:ring-2 focus:ring-[#047857]/20" />
                    </label>
                  </div>
                  <label className="flex items-center gap-2.5 px-1.5 py-[7px] -mx-1.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer text-[13px] text-slate-600 dark:text-slate-300">
                    <input type="checkbox" name="stock" value="1" defaultChecked={inStock}
                      className="w-4 h-4 rounded-[4px] accent-[#047857]" />
                    In stock only
                  </label>
                  <button type="submit"
                    className="w-full py-2 rounded-md bg-[#047857] hover:bg-[#065F46] dark:bg-[#34D399] dark:hover:bg-[#6EE7B7] text-white dark:text-navy-950 text-[13px] font-bold transition-colors">
                    Apply
                  </button>
                </form>
              </FilterGroup>
            </FilterCard>
          </FilterDrawer>

          {/* Results Grid & Sorting */}
          <div className="lg:col-span-9 space-y-6">
            <div className="px-4 py-3 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-3 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Displaying <strong className="text-slate-900 dark:text-white font-bold">{products.length}</strong> items
              </span>

              <SortBar
                options={[
                  { label: 'Relevance', href: buildHref({ sort: undefined, page: undefined }), active: sortBy === 'relevance' },
                  { label: 'Price: Low to High', href: buildHref({ sort: 'price_asc', page: undefined }), active: sortBy === 'price_asc' },
                  { label: 'Price: High to Low', href: buildHref({ sort: 'price_desc', page: undefined }), active: sortBy === 'price_desc' },
                ]}
              />
            </div>

            <FilterChips chips={activeChips} clearHref={clearHref} />

            {products.length > 0 ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-5">
                  {products.map((p) => (
                    <ProductCard key={p.id} product={p} />
                  ))}
                </div>
                {totalPages > 1 && (
                  <div className="flex items-center justify-center gap-2 pt-2">
                    {page > 1 && (
                      <Link href={buildHref({ page: page - 1 > 1 ? String(page - 1) : undefined })}
                        className="px-3.5 py-2 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 hover:border-[#047857] transition-colors">
                        Previous
                      </Link>
                    )}
                    <span className="text-xs text-slate-500 dark:text-slate-400 px-2">
                      Page <strong className="text-slate-900 dark:text-white">{page}</strong> of {totalPages}
                    </span>
                    {page < totalPages && (
                      <Link href={buildHref({ page: String(page + 1) })}
                        className="px-3.5 py-2 rounded-lg bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 hover:border-[#047857] transition-colors">
                        Next
                      </Link>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="p-12 text-center rounded-xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-4">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">No products found for &ldquo;{q}&rdquo;</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Check the spelling, try fewer words, or try one of these searches.
                </p>
                <div className="flex flex-wrap justify-center gap-1.5">
                  {['RTX 5060', 'Gaming Laptop', 'DDR5 RAM', 'SSD', 'Monitor', 'Keyboard'].map((term) => (
                    <Link key={term} href={`/search?q=${encodeURIComponent(term)}`}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-300 transition-colors">
                      {term}
                    </Link>
                  ))}
                </div>
                <Link
                  href="/products"
                  className="inline-block px-5 py-2.5 rounded-lg bg-[#047857] hover:bg-[#1B32A8] dark:bg-[#34D399] dark:hover:bg-[#3D5BD6] text-white dark:text-white font-bold text-xs transition-colors"
                >
                  Browse Full Catalogue
                </Link>
              </div>
            )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
