import { NextResponse } from 'next/server';
import { notFound } from 'next/navigation';
import { parseFeatureToggles, type FeatureKey } from './format';
import { getSiteSettings } from './site-settings';
import { FEATURE_LABELS } from './feature-routes';

/**
 * Server-side feature-toggle enforcement (Admin → Site Settings →
 * feature_toggles JSON). Server-only: imports the DB-backed settings
 * reader, so client components must use FeatureProvider/useFeatures
 * and middleware must use the pure feature-routes map instead.
 *
 * Defaults: all features ON. Only an explicit `false` in the JSON
 * disables a module; a missing/unparseable value or an unreachable
 * settings table leaves everything on (getSiteSettings falls back to
 * defaults), i.e. exactly the pre-toggle behaviour. Settings are
 * cached ~30s by getSiteSettings, so a toggle propagates within
 * ~30s without a restart.
 */

export type FeatureToggles = Record<FeatureKey, boolean>;

export async function getFeatures(): Promise<FeatureToggles> {
  const settings = await getSiteSettings();
  return parseFeatureToggles(settings.feature_toggles);
}

export async function isFeatureEnabled(feature: FeatureKey): Promise<boolean> {
  return (await getFeatures())[feature];
}

/**
 * API guard: returns a 403 response when the feature is disabled,
 * null when the handler may proceed.
 *
 *   const blocked = await guardFeatureApi('pos');
 *   if (blocked) return blocked;
 */
export async function guardFeatureApi(
  feature: FeatureKey
): Promise<NextResponse | null> {
  if (await isFeatureEnabled(feature)) return null;
  return NextResponse.json(
    {
      success: false,
      error: `${FEATURE_LABELS[feature]} is disabled. An admin can re-enable it in Admin → Site Settings.`,
      feature,
    },
    { status: 403 }
  );
}

/**
 * Storefront page guard for server layouts/pages: 404 when disabled
 * (a disabled module should not be indexable or linked).
 */
export async function assertFeaturePage(feature: FeatureKey): Promise<void> {
  if (!(await isFeatureEnabled(feature))) notFound();
}
