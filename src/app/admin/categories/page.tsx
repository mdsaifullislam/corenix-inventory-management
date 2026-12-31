import React from 'react';
import { menuAccessDenied } from '@/components/admin/MenuAccessGate';
import { query } from '@/lib/db';
import CategoriesManager from '@/components/admin/CategoriesManager';
import { filterTrueCategories, getCategoryBrandSeparation } from '@/lib/category-brand-separation';

export const dynamic = 'force-dynamic';

export default async function AdminCategoriesPage() {
  const menuDenied = await menuAccessDenied(['/admin/categories']);
  if (menuDenied) return menuDenied;
  const categories = await query<any[]>(
    `SELECT c.*, p.name as parent_name,
            (SELECT COUNT(*) FROM products WHERE category_id = c.id) as product_count
     FROM categories c
     LEFT JOIN categories p ON c.parent_id = p.id
     ORDER BY c.order_index ASC, c.name ASC`
  );

  const sep = await getCategoryBrandSeparation().catch(() => null);
  return <CategoriesManager initialCategories={sep ? filterTrueCategories(sep, categories || []) : categories} />;
}
