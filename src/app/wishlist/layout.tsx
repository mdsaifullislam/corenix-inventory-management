import React from 'react';
import { assertFeaturePage } from '@/lib/feature-guard';

// Feature toggle: 404 when 'wishlist' is disabled in Admin → Site Settings.
export default async function FeatureLayout({ children }: { children: React.ReactNode }) {
  await assertFeaturePage('wishlist');
  return <>{children}</>;
}
