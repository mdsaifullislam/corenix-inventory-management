import React from 'react';
import { assertFeaturePage } from '@/lib/feature-guard';

// Feature toggle: 404 when 'complaint' is disabled in Admin → Site Settings.
export default async function FeatureLayout({ children }: { children: React.ReactNode }) {
  await assertFeaturePage('complaint');
  return <>{children}</>;
}
