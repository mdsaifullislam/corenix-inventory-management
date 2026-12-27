'use client';

import React, { createContext, useContext } from 'react';
import { parseFeatureToggles, type FeatureKey } from '@/lib/format';

export type FeatureToggles = Record<FeatureKey, boolean>;

/**
 * Client view of the feature toggles, seeded server-side in the root
 * layout from Site Settings so nav/buttons/trays hide without a
 * flash or an extra fetch. Defaults (no provider / all-on JSON) =
 * current behaviour. This only hides UI; pages and APIs are blocked
 * server-side by feature-guard.ts regardless of what a client shows.
 */
const FeatureContext = createContext<FeatureToggles>(parseFeatureToggles('{}'));

export function useFeatures(): FeatureToggles {
  return useContext(FeatureContext);
}

export default function FeatureProvider({
  initialFeatures,
  children,
}: {
  initialFeatures: FeatureToggles;
  children: React.ReactNode;
}) {
  return (
    <FeatureContext.Provider value={initialFeatures}>
      {children}
    </FeatureContext.Provider>
  );
}
