import React from 'react';
import { assertFeaturePage } from '@/lib/feature-guard';

// Feature toggle: 404 when 'pc_builder' is disabled in Admin → Site Settings.
export default async function FeatureLayout({ children }: { children: React.ReactNode }) {
  await assertFeaturePage('pc_builder');
  return <>{children}</>;
}
