import { query, queryOne } from '@/lib/db';
import { ensureSettingsTable } from '@/lib/site-settings';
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
const TTL_MS = 30_000;

export function invalidateEmiConfigCache() {
  cache = null;
}

async function ensureEmiConfigRow(): Promise<void> {
  await ensureSettingsTable();
  await query(
    `INSERT INTO site_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING`,
    [SETTINGS_KEY, JSON.stringify(cloneDefaultEmiConfig())]
  );
}

/**
 * Full config (all banks, including disabled). Falls back to the seeded
 * defaults when the DB is unreachable or the stored JSON is invalid, so
 * the calculator never breaks because of a bad settings row.
 */
export async function getEmiConfig(): Promise<EmiConfig> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.config;
  try {
    await ensureEmiConfigRow();
    const row = await queryOne<{ value: string }>(
      `SELECT value FROM site_settings WHERE key = ?`,
      [SETTINGS_KEY]
    );
    const config = row?.value
      ? validateEmiConfig(JSON.parse(row.value))
      : cloneDefaultEmiConfig();
    cache = { config, at: Date.now() };
    return config;
  } catch (error) {
    console.error('EMI config load failed, using defaults:', (error as Error)?.message || error);
    return cache?.config || cloneDefaultEmiConfig();
  }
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
  cache = { config, at: Date.now() };
  return config;
}
