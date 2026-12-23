#!/usr/bin/env node
/**
 * Convert oversized PNG/JPG uploads to WebP, alongside the originals.
 *
 * SAFE BY DEFAULT:
 *   - Dry-run unless you pass --write. A dry run only encodes in memory and
 *     prints the report; it writes nothing.
 *   - Originals are never deleted, renamed or overwritten.
 *   - The database is never touched, so every stored media URL keeps working
 *     exactly as before. The new .webp files are NOT used by the site until
 *     a later, separate step points DB rows at them (after you have checked
 *     the output). Until then this only prepares smaller files on disk; the
 *     next/image optimizer already serves resized WebP to visitors, so the
 *     win from switching sources later is faster optimizer first-hits and
 *     less disk, not smaller visitor downloads.
 *   - Existing .webp siblings are skipped unless --force.
 *   - A conversion that is not smaller than its original is not written.
 *
 * Usage (from the repo root, any cwd works — paths resolve from this file):
 *   node scripts/convert-uploads-webp.mjs              # dry run, report only
 *   node scripts/convert-uploads-webp.mjs --write      # create the .webp files
 *   node scripts/convert-uploads-webp.mjs --write --min-kb 500 --quality 82
 *   node scripts/convert-uploads-webp.mjs --limit 3    # try the 3 biggest first
 *
 * Options:
 *   --write       actually write .webp files (default: dry run)
 *   --dry-run     explicit dry run (same as no flag)
 *   --min-kb N    only convert files larger than N kB (default 200)
 *   --quality N   WebP quality 1-100 (default 82)
 *   --limit N     only process the N largest candidates
 *   --force       reconvert even if the .webp sibling already exists
 *   --dir PATH    uploads directory (default: public/uploads)
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

if (has('--help') || has('-h')) {
  console.log('See the header comment in scripts/convert-uploads-webp.mjs');
  process.exit(0);
}

const write = has('--write') && !has('--dry-run');
const force = has('--force');
const minBytes = Number(valueOf('--min-kb', '200')) * 1000;
const quality = Number(valueOf('--quality', '82'));
const limit = Number(valueOf('--limit', '0')) || Infinity;
const uploadsDir = path.resolve(repoRoot, valueOf('--dir', path.join('public', 'uploads')));

if (!Number.isFinite(minBytes) || minBytes < 0 || !(quality >= 1 && quality <= 100)) {
  console.error('Invalid --min-kb or --quality value.');
  process.exit(1);
}
if (!existsSync(uploadsDir)) {
  console.error(`Uploads directory not found: ${uploadsDir}`);
  process.exit(1);
}

const CONVERTIBLE = new Set(['.png', '.jpg', '.jpeg']);
const fmt = (bytes) =>
  bytes >= 1e6 ? `${(bytes / 1e6).toFixed(2)} MB` : `${(bytes / 1e3).toFixed(0)} kB`;
const rel = (p) => path.relative(repoRoot, p).split(path.sep).join('/');

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function main() {
  const all = await walk(uploadsDir);
  const sized = await Promise.all(
    all.map(async (p) => ({ path: p, size: (await stat(p)).size })),
  );
  const totalBytes = sized.reduce((sum, f) => sum + f.size, 0);

  // Exact-duplicate report: identical bytes stored under several names.
  // Informational only — DB rows may reference any of the copies.
  const byHash = new Map();
  for (const f of sized) {
    const hash = createHash('md5').update(await readFile(f.path)).digest('hex');
    byHash.set(hash, [...(byHash.get(hash) ?? []), f]);
  }
  const dupGroups = [...byHash.values()].filter((g) => g.length > 1);
  const dupWasted = dupGroups.reduce(
    (sum, g) => sum + g.slice(1).reduce((s, f) => s + f.size, 0),
    0,
  );

  let candidates = sized
    .filter((f) => CONVERTIBLE.has(path.extname(f.path).toLowerCase()) && f.size > minBytes)
    .sort((a, b) => b.size - a.size);
  const candidateCount = candidates.length;
  candidates = candidates.slice(0, limit);

  console.log(
    `${write ? 'WRITE' : 'DRY RUN'} — ${rel(uploadsDir)}: ${all.length} files, ${fmt(totalBytes)} total.`,
  );
  console.log(
    `Candidates: ${candidateCount} PNG/JPG over ${fmt(minBytes)}` +
      (candidates.length < candidateCount ? ` (processing largest ${candidates.length})` : '') +
      `, WebP quality ${quality}. Originals and DB untouched.`,
  );
  if (dupGroups.length > 0) {
    console.log(
      `Note: ${dupGroups.length} exact-duplicate groups waste ${fmt(dupWasted)} ` +
        `(same bytes, several filenames — check DB references before removing any).`,
    );
  }
  console.log('');

  const claimedTargets = new Set();
  let converted = 0;
  let skipped = 0;
  let originalTotal = 0;
  let webpTotal = 0;

  for (const f of candidates) {
    // foo.png -> foo.webp; if foo.jpg also exists in this run, the second
    // one becomes foo.jpg.webp instead of clobbering the first.
    let target = f.path.replace(/\.(png|jpe?g)$/i, '.webp');
    if (claimedTargets.has(target)) target = `${f.path}.webp`;
    claimedTargets.add(target);

    if (existsSync(target) && !force) {
      console.log(`skip (exists)  ${rel(f.path)} -> ${rel(target)}`);
      skipped++;
      continue;
    }

    let webp;
    try {
      const image = sharp(f.path, { animated: false });
      const meta = await image.metadata();
      if ((meta.pages ?? 1) > 1) {
        console.log(`skip (animated) ${rel(f.path)}`);
        skipped++;
        continue;
      }
      // No resize: dimensions stay identical, next/image picks the width.
      webp = await image.webp({ quality, effort: 4 }).toBuffer();
    } catch (err) {
      console.log(`skip (unreadable: ${err.message}) ${rel(f.path)}`);
      skipped++;
      continue;
    }

    if (webp.length >= f.size) {
      console.log(
        `skip (not smaller) ${rel(f.path)} ${fmt(f.size)} -> ${fmt(webp.length)}`,
      );
      skipped++;
      continue;
    }

    converted++;
    originalTotal += f.size;
    webpTotal += webp.length;
    const pct = Math.round((1 - webp.length / f.size) * 100);
    console.log(
      `${write ? 'wrote' : 'would write'}  ${rel(f.path)} ${fmt(f.size)} -> ${rel(target)} ${fmt(webp.length)} (-${pct}%)`,
    );

    if (write) {
      await mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.tmp-${process.pid}`;
      try {
        await writeFile(tmp, webp);
        await rename(tmp, target);
      } catch (err) {
        await unlink(tmp).catch(() => {});
        throw err;
      }
    }
  }

  console.log('');
  console.log(
    `${write ? 'Converted' : 'Would convert'} ${converted} file(s), skipped ${skipped}: ` +
      `${fmt(originalTotal)} -> ${fmt(webpTotal)}` +
      (originalTotal > 0
        ? ` (saves ${fmt(originalTotal - webpTotal)}, -${Math.round((1 - webpTotal / originalTotal) * 100)}%)`
        : ''),
  );
  if (!write && converted > 0) {
    console.log('Dry run: nothing written. Re-run with --write to create the .webp files.');
  }
  if (write && converted > 0) {
    console.log(
      'Originals kept and DB URLs unchanged, so the site is unaffected. ' +
        'Spot-check a few .webp files, then ask Muse to point the DB rows at them.',
    );
  }
}

main().catch((err) => {
  console.error('Conversion failed:', err);
  process.exit(1);
});
