import pool, { query, queryOne } from '@/lib/db';
import { ensureSettingsTable } from '@/lib/site-settings';
import { isFeatureEnabled } from '@/lib/feature-guard';
import {
  cloneDefaultEmiConfig,
  publicEmiConfig,
  validateEmiConfig,
  type EmiConfig,
} from '@/lib/emi-config-shared';

/**
 * EMI calculator config storage: one JSON document in the existing
 * site_settings key/value table (same pattern as the site name), seeded
 * with the previously hardcoded banks on first use. Admin edits it at
 * Admin → EMI Calculator; the storefront reads it through here / the
 * public /api/emi-config route.
 */

const SETTINGS_KEY = 'emi_calculator_config';

// Small per-instance cache so product pages don't hit the DB for the
// EMI gate on every render; an admin save invalidates it immediately.
let cache: { config: EmiConfig; at: number } | null = null;
let inFlight: Promise<EmiConfig> | null = null;
// Bumped on invalidate/save (see site-settings): a pre-save refresh
// must not overwrite the just-saved config when it lands.
let generation = 0;
let seedPromise: Promise<void> | null = null;
const TTL_MS = 30_000;

export function invalidateEmiConfigCache() {
  cache = null;
  inFlight = null;
  generation++;
}

function ensureEmiConfigRow(): Promise<void> {
  // Seed once per process. This used to run an INSERT (write txn) on
  // every 30s cache refresh; a missing row already falls back to the
  // defaults in getEmiConfig, and saveEmiConfig upserts regardless.
  if (!seedPromise) {
    seedPromise = (async () => {
      await ensureSettingsTable();
      // Best-effort seed on the raw pool: if site_settings is missing
      // or grants refuse, warn once and keep the cached promise —
      // getEmiConfig falls back to defaults, saveEmiConfig upserts.
      await pool
        .query(
          `INSERT INTO site_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
          [SETTINGS_KEY, JSON.stringify(cloneDefaultEmiConfig())]
        )
        .catch((error: any) => {
          console.warn(
            '[emi-config] seed row skipped — using defaults until Admin saves EMI config:',
            error?.message || error
          );
        });
    })();
  }
  return seedPromise;
}

/**
 * Full config (all banks, including disabled). Falls back to the seeded
 * defaults when the DB is unreachable or the stored JSON is invalid, so
 * the calculator never breaks because of a bad settings row.
 */
export async function getEmiConfig(): Promise<EmiConfig> {
  // Feature toggle: EMI off in Site Settings overrides the stored
  // config everywhere it is read (storefront, product page, admin
  // editor API is separately 403-guarded). Stored config untouched,
  // so re-enabling restores banks/settings exactly.
  if (!(await isFeatureEnabled('emi'))) {
    const base = cache?.config || cloneDefaultEmiConfig();
    return { ...base, settings: { ...base.settings, enabled: false } };
  }
  if (cache && Date.now() - cache.at < TTL_MS) return cache.config;
  if (inFlight) return inFlight; // one refresh, not one per render
  const gen = generation;
  let promise!: Promise<any>;
  promise = (async () => {
  try {
    await ensureEmiConfigRow();
    const row = await queryOne<{ value: string }>(
      `SELECT value FROM site_settings WHERE key = ?`,
      [SETTINGS_KEY]
    );
    const config = row?.value
      ? validateEmiConfig(JSON.parse(row.value))
      : cloneDefaultEmiConfig();
    if (gen === generation) cache = { config, at: Date.now() };
    return config;
  } catch (error) {
    console.error('EMI config load failed, using defaults:', (error as Error)?.message || error);
    return cache?.config || cloneDefaultEmiConfig();
  } finally {
    if (inFlight === promise) inFlight = null;
  }
  })();
  inFlight = promise;
  return inFlight;
}

/** Storefront shape: enabled banks only. */
export async function getPublicEmiConfig(): Promise<EmiConfig> {
  return publicEmiConfig(await getEmiConfig());
}

/** Validate + persist. Throws (validation or DB) for the API to surface. */
export async function saveEmiConfig(input: unknown): Promise<EmiConfig> {
  const config = validateEmiConfig(input);
  await ensureSettingsTable();
  await query(
    `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [SETTINGS_KEY, JSON.stringify(config)]
  );
  generation++;
  inFlight = null;
  cache = { config, at: Date.now() };
  return config;
}
