'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import type { TopCategory } from '@/lib/categories-data';

// Menu tree seeded by the server layout from the database categories and
// refreshed from /api/menu on mount, so category changes made in
// Admin → Categories appear in the storefront menu without a redeploy.
const MenuContext = createContext<TopCategory[]>([]);

export function useMenu(): TopCategory[] {
  return useContext(MenuContext);
}

export default function MenuProvider({
  initialTree,
  children,
}: {
  initialTree: TopCategory[];
  children: React.ReactNode;
}) {
  const [tree, setTree] = useState<TopCategory[]>(initialTree || []);

  useEffect(() => {
    // Server layout already seeded the tree; refetching on every full load
    // shipped the whole menu twice (RSC + JSON) and re-rendered the nav.
    // Only fetch when the seed is empty (DB was down during SSR).
    if (initialTree && initialTree.length > 0) return;
    let cancelled = false;
    fetch('/api/menu?v=2')
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && Array.isArray(d?.tree)) setTree(d.tree);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [initialTree]);

  return <MenuContext.Provider value={tree}>{children}</MenuContext.Provider>;
}
