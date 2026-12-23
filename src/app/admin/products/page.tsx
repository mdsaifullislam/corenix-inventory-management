import React from 'react';
import ProductsManager from '@/components/admin/ProductsManager';
import { fetchAdminProductList } from '@/lib/admin-products-list';

export const dynamic = 'force-dynamic';

// Perf round 3: server-side pagination. The server renders only the
// first page (48 rows, slim columns) plus catalogue counts and the
// category/brand facet lists; ProductsManager fetches further pages,
// searches and filters from /api/products?fields=list&page=… — the
// browser no longer background-downloads the whole ~1,415-row catalogue.
export default async function AdminProductsPage() {
  const result = await fetchAdminProductList({ page: 1, limit: 48 }, { withMeta: true });

  return (
    <ProductsManager
      initialProducts={result.products}
      initialTotal={result.total}
      initialCounts={result.counts}
      initialCategories={result.categories}
      initialBrands={result.brands}
    />
  );
}
