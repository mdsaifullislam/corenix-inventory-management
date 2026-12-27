import React from 'react';
import Link from 'next/link';
import type { FeatureKey } from '@/lib/format';
import { isFeatureEnabled } from '@/lib/feature-guard';
import { FEATURE_LABELS } from '@/lib/feature-routes';

/**
 * Admin page gate for server layouts: renders children when the
 * feature is on; when off, a plain message pointing at Site
 * Settings (never gated itself) so an admin can re-enable it.
 * Storefront segments use assertFeaturePage (404) instead.
 */
export default async function FeatureGate({
  feature,
  children,
}: {
  feature: FeatureKey;
  children: React.ReactNode;
}) {
  if (await isFeatureEnabled(feature)) return <>{children}</>;
  return (
    <div className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-navy-900">
      <h2 className="text-base font-bold text-slate-900 dark:text-white">
        {FEATURE_LABELS[feature]} is disabled
      </h2>
      <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        This module is turned off in the feature toggles. Its data is
        untouched — re-enable it to use it again.
      </p>
      <Link
        href="/admin/settings"
        className="mt-4 inline-block rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
      >
        Open Site Settings
      </Link>
    </div>
  );
}
