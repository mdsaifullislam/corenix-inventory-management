import { ensureSchema, query, queryOne } from '@/lib/db';

// Central site settings (site_settings key/value table). The company name
// lives here exactly once — change it in Admin → Site Settings and the whole
// storefront (titles, SEO metadata, schema, navbar, footer, POS receipts)
// follows. Falls back to the built-in default when the table is unreachable.
export const DEFAULT_SITE_NAME = 'CORENIX';

let ensurePromise: Promise<void> | null = null;
export function ensureSettingsTable(): Promise<void> {
  // Promise-memoized; DDL itself is catalog-checked best-effort
  // (ensureSchema) so a postgres-owned site_settings never throws 42501.
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const ready = await ensureSchema('site-settings', [
        `CREATE TABLE IF NOT EXISTS site_settings (
           key VARCHAR(80) PRIMARY KEY,
           value TEXT,
           updated_at TIMESTAMP NOT NULL DEFAULT NOW()
         )`,
      ]);
      if (!ready) return;
      await query(
        `INSERT INTO site_settings (key, value) VALUES ('site_name', ?) ON CONFLICT (key) DO NOTHING`,
        [DEFAULT_SITE_NAME]
      ).catch(() => undefined);
    })();
  }
  return ensurePromise;
}

// Small per-instance cache so a rename propagates within ~30s everywhere
// without a database hit on every render.
let cache: { name: string; at: number } | null = null;
let inFlight: Promise<string> | null = null;
const TTL_MS = 30_000;

export async function getSiteName(): Promise<string> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.name;
  // TTL expiry must not stampede: concurrent renders share one refresh.
  if (inFlight) return inFlight;
  inFlight = (async () => {
  try {
    await ensureSettingsTable();
    const row = await queryOne<{ value: string }>(
      `SELECT value FROM site_settings WHERE key = 'site_name'`
    );
    const name = (row?.value || '').trim() || DEFAULT_SITE_NAME;
    cache = { name, at: Date.now() };
    return name;
  } catch {
    return cache?.name || DEFAULT_SITE_NAME;
  } finally {
    inFlight = null;
  }
  })();
  return inFlight;
}

export function invalidateSiteNameCache() {
  cache = null;
}

export async function setSiteName(name: string): Promise<void> {
  await ensureSettingsTable();
  await query(
    `INSERT INTO site_settings (key, value, updated_at) VALUES ('site_name', ?, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [name]
  );
  invalidateSiteNameCache();
}
