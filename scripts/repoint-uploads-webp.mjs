#!/usr/bin/env node
/**
 * Point DB image URLs at the .webp files created by
 * scripts/convert-uploads-webp.mjs. APPROVAL-GATED: do not run the write
 * mode without Saiful's explicit go-ahead for this step.
 *
 * Safety model:
 *   - Dry-run by default: verifies the manifest against the files on disk
 *     and prints exact per-column match counts. Writes nothing.
 *   - Write mode needs BOTH --write and --confirm-repoint, plus a manifest
 *     produced by convert-uploads-webp.mjs --write --manifest <path>.
 *   - Every manifest entry is re-verified before any DB work: the .webp
 *     must exist under public/, hash (sha256) to the manifest value,
 *     decode as WebP with the recorded dimensions, and be smaller than
 *     the original. Any failure aborts the whole run.
 *   - Only exact whole-value matches are repointed, in the two forms the
 *     DB is known to store: "/uploads/..." and "uploads/..." (the stored
 *     form is preserved). Absolute URLs, data: URIs and paths embedded in
 *     HTML content columns are never guessed at; dry-run reports how many
 *     values merely contain "uploads/" so that gap stays visible.
 *   - Only the hardcoded public storefront columns below are touched
 *     (identifiers never come from input). Deliberately excluded:
 *     og_image columns and favicon_url (social scrapers / browsers want
 *     PNG/JPG there), users.avatar and expenses.receipt_image (private,
 *     admin-only), media_files (base64 in DB, not an uploads path).
 *   - One transaction for everything. A JSON backup of every changed row
 *     (table, id/key, column, old, new) is written BEFORE commit; if the
 *     backup write fails, the transaction rolls back. Original image
 *     files are kept, so rollback is just restoring the old values:
 *       node scripts/repoint-uploads-webp.mjs --rollback <backup.json> --confirm-repoint
 *     Rollback only touches rows still pointing at the .webp value and
 *     aborts (rolling back) if any row has changed since.
 *   - Tables/columns missing from this DB are reported and skipped, never
 *     created or altered.
 *
 * Connection: DATABASE_URL from the environment, else .env.local / .env
 * in the repo root (same fallback as scripts/init-db.js). The connection
 * string is never printed.
 *
 * Usage:
 *   node scripts/repoint-uploads-webp.mjs --manifest scripts/webp-manifest.json
 *   node scripts/repoint-uploads-webp.mjs --manifest scripts/webp-manifest.json --write --confirm-repoint
 *   node scripts/repoint-uploads-webp.mjs --rollback scripts/backups/<file>.json --confirm-repoint
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import sharp from 'sharp';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

const BOOLEAN_FLAGS = new Set(['--write', '--dry-run', '--confirm-repoint', '--help', '-h']);
const VALUE_FLAGS = new Set(['--manifest', '--rollback', '--backup']);
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (BOOLEAN_FLAGS.has(arg)) continue;
  if (VALUE_FLAGS.has(arg)) {
    if (!args[i + 1] || args[i + 1].startsWith('--')) {
      console.error(`Flag ${arg} needs a value.`);
      process.exit(1);
    }
    i++;
    continue;
  }
  console.error(`Unknown argument: ${arg} (see header of scripts/repoint-uploads-webp.mjs)`);
  process.exit(1);
}
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};

if (has('--help') || has('-h')) {
  console.log('See the header comment in scripts/repoint-uploads-webp.mjs');
  process.exit(0);
}
if (has('--write') && has('--dry-run')) {
  console.error('--write and --dry-run conflict; pass only one.');
  process.exit(1);
}
const write = has('--write');
const rollbackPath = valueOf('--rollback');
const manifestPath = valueOf('--manifest');
if (Boolean(rollbackPath) === Boolean(manifestPath)) {
  console.error('Pass exactly one of --manifest <path> or --rollback <backup.json>.');
  process.exit(1);
}
if ((write || rollbackPath) && !has('--confirm-repoint')) {
  console.error(
    'Refusing: this changes database rows. Re-run with --confirm-repoint only ' +
      'after explicit approval for the DB repoint step. (Dry-run needs no flag.)',
  );
  process.exit(1);
}

/**
 * Public storefront columns that can hold an /uploads path.
 * `key` is the row identifier column used in the backup (site_settings
 * has no id). Exclusions are listed in the header — do not add og_image
 * or favicon columns here.
 */
const TARGETS = [
  { table: 'banners', column: 'image_url' },
  { table: 'categories', column: 'image' },
  { table: 'categories', column: 'banner' },
  { table: 'brands', column: 'logo' },
  { table: 'brands', column: 'banner' },
  { table: 'product_images', column: 'image_url' },
  { table: 'product_option_values', column: 'image_url' },
  { table: 'option_library_values', column: 'image_url' },
  { table: 'campaigns', column: 'banner' },
  { table: 'blog_posts', column: 'featured_image' },
  { table: 'offer_sections', column: 'image_url' },
  { table: 'offer_sections', column: 'cover_image_url' },
  { table: 'pc_builder_category_selections', column: 'image_url' },
  { table: 'quick_explore_cards', column: 'image_url' },
  // Key-value table: only the logo keys, never favicon_url/og_image_url.
  {
    table: 'site_settings',
    column: 'value',
    key: 'key',
    where: `key IN ('logo_url', 'logo_dark_url')`,
  },
];

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const name of ['.env.local', '.env']) {
    const file = path.join(repoRoot, name);
    if (!existsSync(file)) continue;
    const match = readFileSync(file, 'utf8').match(/^\s*DATABASE_URL\s*=\s*(.+?)\s*$/m);
    if (match) return match[1].replace(/^["']|["']$/g, '');
  }
  return null;
}

function hashFile(p) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(p)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** Stored forms of a manifest URL: with and without the leading slash. */
function storedForms(url) {
  return [url, url.replace(/^\//, '')];
}

async function loadAndVerifyManifest() {
  const raw = await readFile(path.resolve(repoRoot, manifestPath), 'utf8');
  const manifest = JSON.parse(raw);
  if (manifest.version !== 1 || !Array.isArray(manifest.entries) || manifest.entries.length === 0) {
    throw new Error('Manifest is empty or not version 1; regenerate it with convert-uploads-webp.mjs --write --manifest.');
  }
  const problems = [];
  for (const entry of manifest.entries) {
    const { original, webp, originalBytes, webpBytes, width, height, sha256 } = entry;
    if (
      typeof original !== 'string' || !original.startsWith('/uploads/') ||
      typeof webp !== 'string' || !webp.startsWith('/uploads/') || !webp.endsWith('.webp') ||
      !(webpBytes > 0) || !(webpBytes < originalBytes) ||
      !Number.isInteger(width) || !Number.isInteger(height) ||
      typeof sha256 !== 'string'
    ) {
      problems.push(`malformed entry: ${JSON.stringify(entry)}`);
      continue;
    }
    // Resolve inside public/ only — a manifest must never point the DB
    // (or this script's file reads) outside the uploads tree.
    const file = path.resolve(repoRoot, 'public', '.' + webp);
    if (!file.startsWith(path.join(repoRoot, 'public', 'uploads') + path.sep)) {
      problems.push(`${webp}: resolves outside public/uploads`);
      continue;
    }
    try {
      const [fileStat, fileHash, meta] = await Promise.all([
        stat(file),
        hashFile(file),
        sharp(file, { limitInputPixels: 120_000_000 }).metadata(),
      ]);
      if (fileStat.size !== webpBytes) problems.push(`${webp}: size ${fileStat.size} != manifest ${webpBytes}`);
      if (fileHash !== sha256) problems.push(`${webp}: sha256 mismatch (file changed since manifest)`);
      if (meta.format !== 'webp' || meta.width !== width || meta.height !== height) {
        problems.push(`${webp}: decodes as ${meta.format} ${meta.width}x${meta.height}, manifest says webp ${width}x${height}`);
      }
    } catch (err) {
      problems.push(`${webp}: ${err.message}`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `Manifest verification failed (${problems.length} problem(s)); nothing touched:\n  ` +
        problems.slice(0, 20).join('\n  '),
    );
  }
  return manifest.entries;
}

/** Which allowlisted columns actually exist in this DB. */
async function existingTargets(client) {
  const { rows } = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public'`,
  );
  const present = new Set(rows.map((r) => `${r.table_name}.${r.column_name}`));
  const ok = [];
  for (const target of TARGETS) {
    const keyColumn = target.key ?? 'id';
    if (present.has(`${target.table}.${target.column}`) && present.has(`${target.table}.${keyColumn}`)) {
      ok.push({ ...target, key: keyColumn });
    } else {
      console.log(`skip (not in this DB): ${target.table}.${target.column}`);
    }
  }
  return ok;
}

const q = (ident) => `"${ident}"`; // identifiers come only from TARGETS above

async function repoint(client, entries) {
  const targets = await existingTargets(client);
  // old stored value -> new stored value, per stored form.
  const mapping = new Map();
  for (const entry of entries) {
    const [oldSlash, oldBare] = storedForms(entry.original);
    const [newSlash, newBare] = storedForms(entry.webp);
    mapping.set(oldSlash, newSlash);
    mapping.set(oldBare, newBare);
  }
  const oldValues = [...mapping.keys()];

  let totalMatched = 0;
  for (const target of targets) {
    const extra = target.where ? ` AND ${target.where}` : '';
    const { rows } = await client.query(
      `SELECT ${q(target.column)} AS value, COUNT(*)::int AS n
         FROM ${q(target.table)}
        WHERE ${q(target.column)} = ANY($1)${extra}
        GROUP BY ${q(target.column)}`,
      [oldValues],
    );
    const matched = rows.reduce((sum, r) => sum + r.n, 0);
    totalMatched += matched;
    // Visibility for the known gap: values mentioning uploads/ that are
    // not exact manifest matches (absolute URLs, embedded HTML, files
    // below the converter's --min-kb, already-webp, ...). Count only.
    const { rows: loose } = await client.query(
      `SELECT COUNT(*)::int AS n FROM ${q(target.table)}
        WHERE position('uploads/' in ${q(target.column)}) > 0
          AND NOT (${q(target.column)} = ANY($1))${extra}`,
      [oldValues],
    );
    console.log(
      `${target.table}.${target.column}: ${matched} exact match(es)` +
        (loose[0].n > 0 ? `, ${loose[0].n} other uploads/ value(s) left alone` : ''),
    );
  }
  console.log(`Total rows to repoint: ${totalMatched}`);
  if (!write) {
    console.log('Dry run: nothing written. Write mode needs --write --confirm-repoint (approval-gated).');
    return;
  }
  if (totalMatched === 0) {
    console.log('Nothing to do.');
    return;
  }

  const backupPath = path.resolve(
    repoRoot,
    valueOf('--backup') ??
      path.join(
        'scripts',
        'backups',
        `repoint-uploads-webp-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
      ),
  );

  await client.query('BEGIN');
  try {
    const changed = [];
    for (const target of targets) {
      const extra = target.where ? ` AND ${target.where}` : '';
      for (const [oldValue, newValue] of mapping) {
        const { rows } = await client.query(
          `UPDATE ${q(target.table)} SET ${q(target.column)} = $1
            WHERE ${q(target.column)} = $2${extra}
            RETURNING ${q(target.key)} AS row_key`,
          [newValue, oldValue],
        );
        for (const row of rows) {
          changed.push({
            table: target.table,
            column: target.column,
            key: target.key,
            rowKey: row.row_key,
            oldValue,
            newValue,
          });
        }
      }
    }
    if (changed.length !== totalMatched) {
      throw new Error(
        `Row count changed under us (expected ${totalMatched}, updated ${changed.length}); rolling back.`,
      );
    }
    // Backup must be on disk before the change is committed.
    await mkdir(path.dirname(backupPath), { recursive: true });
    const tmp = `${backupPath}.tmp-${process.pid}-${Date.now()}`;
    try {
      await writeFile(
        tmp,
        JSON.stringify(
          { version: 1, createdAt: new Date().toISOString(), manifest: manifestPath, changed },
          null,
          2,
        ) + '\n',
      );
      await rename(tmp, backupPath);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    await client.query('COMMIT');
    console.log(`Repointed ${changed.length} row(s). Backup: ${path.relative(repoRoot, backupPath)}`);
    console.log('Original files kept; old URLs still work. Rollback: --rollback <backup> --confirm-repoint');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

async function rollback(client) {
  const backup = JSON.parse(await readFile(path.resolve(repoRoot, rollbackPath), 'utf8'));
  if (backup.version !== 1 || !Array.isArray(backup.changed) || backup.changed.length === 0) {
    throw new Error('Backup file is empty or not version 1.');
  }
  const allowed = new Set(TARGETS.map((t) => `${t.table}.${t.column}`));
  for (const row of backup.changed) {
    if (!allowed.has(`${row.table}.${row.column}`)) {
      throw new Error(`Backup names a non-allowlisted column ${row.table}.${row.column}; refusing.`);
    }
  }
  await client.query('BEGIN');
  try {
    let restored = 0;
    for (const row of backup.changed) {
      const keyColumn = row.key ?? 'id';
      const { rowCount } = await client.query(
        `UPDATE ${q(row.table)} SET ${q(row.column)} = $1
          WHERE ${q(keyColumn)} = $2 AND ${q(row.column)} = $3`,
        [row.oldValue, row.rowKey, row.newValue],
      );
      restored += rowCount;
    }
    if (restored !== backup.changed.length) {
      throw new Error(
        `Only ${restored}/${backup.changed.length} rows still point at the .webp value; ` +
          'something changed since the repoint. Rolling back the rollback.',
      );
    }
    await client.query('COMMIT');
    console.log(`Restored ${restored} row(s) to their original image URLs.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  }
}

async function main() {
  const url = databaseUrl();
  if (!url) {
    console.error('DATABASE_URL is not set (and not found in .env.local/.env).');
    process.exit(1);
  }
  // Verify files before even connecting, so a bad manifest fails fast.
  const entries = manifestPath ? await loadAndVerifyManifest() : null;
  if (entries) console.log(`Manifest verified: ${entries.length} .webp file(s) present, hashed, decodable.`);

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    if (rollbackPath) await rollback(client);
    else await repoint(client, entries);
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error('Repoint failed:', err.message);
  process.exit(1);
});
