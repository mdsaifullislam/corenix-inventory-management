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
 *     the separate, approval-gated scripts/repoint-uploads-webp.mjs points
 *     DB rows at them. Until then this only prepares smaller files on disk;
 *     the next/image optimizer already serves resized WebP to visitors, so
 *     the win from switching sources later is faster optimizer first-hits
 *     and less disk, not smaller visitor downloads.
 *   - Existing .webp siblings are skipped unless --force. Note /uploads is
 *     served with immutable 1-year caching, so --force rewriting a .webp
 *     that is already referenced will NOT reach visitors who cached it;
 *     prefer a new filename in that case.
 *   - A conversion that is not smaller than its original is not written.
 *   - Writes are atomic (temp file + rename in the same directory), so an
 *     interrupted run never leaves a half-written .webp behind.
 *   - Idempotent: re-running converts nothing new; with --manifest it
 *     re-emits the full mapping, including verified pre-existing siblings
 *     (dimensions must match the original, so a stray same-named .webp is
 *     reported and left out of the manifest instead of being trusted).
 *   - Same-stem collisions are deterministic: if both foo.png and foo.jpg
 *     exist they become foo.png.webp and foo.jpg.webp, never a shared
 *     foo.webp whose provenance depends on run order. Target claiming is
 *     case-insensitive because the shop laptop filesystem (NTFS) is.
 *   - EXIF orientation is baked in (.rotate()), so a phone JPG does not
 *     come out sideways once its metadata is stripped.
 *   - Unknown/misspelled flags are an error, never silently ignored
 *     (--writ must not look like a successful run, --dryrun must not write).
 *
 * Usage (from the repo root, any cwd works — paths resolve from this file):
 *   node scripts/convert-uploads-webp.mjs              # dry run, report only
 *   node scripts/convert-uploads-webp.mjs --write --manifest scripts/webp-manifest.json
 *   node scripts/convert-uploads-webp.mjs --write --min-kb 500 --quality 82
 *   node scripts/convert-uploads-webp.mjs --limit 3    # try the 3 biggest first
 *
 * Options:
 *   --write          actually write .webp files (default: dry run)
 *   --dry-run        explicit dry run (same as no flag; conflicts with --write)
 *   --min-kb N       only convert files larger than N kB (default 200)
 *   --quality N      WebP quality, integer 1-100 (default 82)
 *   --limit N        convert at most N files (skips do not consume the limit)
 *   --force          reconvert even if the .webp sibling already exists
 *   --dir PATH       uploads directory (default: public/uploads)
 *   --manifest PATH  with --write only: write the original->webp mapping
 *                    (URL paths, byte sizes, dimensions, sha256 of each
 *                    .webp) that repoint-uploads-webp.mjs verifies before
 *                    it is allowed to touch the DB. Paths are recorded as
 *                    /uploads/<relative>, i.e. --dir is assumed to mirror
 *                    public/uploads; the repoint script re-verifies every
 *                    file under public/ by hash, so a wrong --dir fails
 *                    safe there instead of repointing at missing files.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

const BOOLEAN_FLAGS = new Set(['--write', '--dry-run', '--force', '--help', '-h']);
const VALUE_FLAGS = new Set(['--min-kb', '--quality', '--limit', '--dir', '--manifest']);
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
  console.error(`Unknown argument: ${arg} (see header of scripts/convert-uploads-webp.mjs)`);
  process.exit(1);
}
const has = (flag) => args.includes(flag);
const valueOf = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : fallback;
};

if (has('--help') || has('-h')) {
  console.log('See the header comment in scripts/convert-uploads-webp.mjs');
  process.exit(0);
}
if (has('--write') && has('--dry-run')) {
  console.error('--write and --dry-run conflict; pass only one.');
  process.exit(1);
}

const write = has('--write');
const force = has('--force');
const minKb = Number(valueOf('--min-kb', '200'));
const quality = Number(valueOf('--quality', '82'));
const limitRaw = valueOf('--limit', null);
const limit = limitRaw === null ? Infinity : Number(limitRaw);
const uploadsDir = path.resolve(repoRoot, valueOf('--dir', path.join('public', 'uploads')));
const manifestPath = valueOf('--manifest', null)
  ? path.resolve(repoRoot, valueOf('--manifest', null))
  : null;

if (!Number.isFinite(minKb) || minKb < 0) {
  console.error('Invalid --min-kb value (number >= 0).');
  process.exit(1);
}
if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
  console.error('Invalid --quality value (integer 1-100).');
  process.exit(1);
}
if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) {
  console.error('Invalid --limit value (positive integer).');
  process.exit(1);
}
if (manifestPath && !write) {
  console.error('--manifest requires --write: a dry run must not produce a mapping the DB repoint step could act on.');
  process.exit(1);
}
if (!existsSync(uploadsDir)) {
  console.error(`Uploads directory not found: ${uploadsDir}`);
  process.exit(1);
}
const minBytes = minKb * 1000;

const CONVERTIBLE = new Set(['.png', '.jpg', '.jpeg']);
const fmt = (bytes) =>
  bytes >= 1e6 ? `${(bytes / 1e6).toFixed(2)} MB` : `${(bytes / 1e3).toFixed(0)} kB`;
const rel = (p) => path.relative(repoRoot, p).split(path.sep).join('/');
const urlPath = (p) =>
  '/uploads/' + path.relative(uploadsDir, p).split(path.sep).join('/');
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    // Symlinks are neither isDirectory() nor isFile() here, so a linked
    // file/dir is never followed out of the uploads tree.
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function hashFile(p, algo = 'md5') {
  return new Promise((resolve, reject) => {
    const hash = createHash(algo);
    createReadStream(p)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/** Displayed dimensions: EXIF orientations 5-8 transpose width/height. */
function displayDims(meta) {
  const transposed = (meta.orientation ?? 1) >= 5;
  return transposed
    ? { width: meta.height, height: meta.width }
    : { width: meta.width, height: meta.height };
}

async function main() {
  const all = await walk(uploadsDir);
  const sized = await Promise.all(
    all.map(async (p) => ({ path: p, size: (await stat(p)).size })),
  );
  const totalBytes = sized.reduce((sum, f) => sum + f.size, 0);

  // Exact-duplicate report: identical bytes stored under several names.
  // Informational only — DB rows may reference any of the copies. Only
  // same-size files can be duplicates, so only those are hashed (streamed,
  // never whole-file into memory), not all ~78 MB on every run.
  const bySize = new Map();
  for (const f of sized) bySize.set(f.size, [...(bySize.get(f.size) ?? []), f]);
  const byHash = new Map();
  for (const group of bySize.values()) {
    if (group.length < 2) continue;
    for (const f of group) {
      const hash = await hashFile(f.path);
      byHash.set(hash, [...(byHash.get(hash) ?? []), f]);
    }
  }
  const dupGroups = [...byHash.values()].filter((g) => g.length > 1);
  const dupWasted = dupGroups.reduce(
    (sum, g) => sum + g.slice(1).reduce((s, f) => s + f.size, 0),
    0,
  );

  // Same-stem convertible siblings (foo.png + foo.jpg, any case): their
  // targets must keep the source extension or they would share foo.webp.
  const stemCount = new Map();
  for (const f of sized) {
    if (!CONVERTIBLE.has(path.extname(f.path).toLowerCase())) continue;
    const stem = f.path.replace(/\.(png|jpe?g)$/i, '').toLowerCase();
    stemCount.set(stem, (stemCount.get(stem) ?? 0) + 1);
  }
  const targetFor = (p) => {
    const stem = p.replace(/\.(png|jpe?g)$/i, '');
    return stemCount.get(stem.toLowerCase()) > 1 ? `${p}.webp` : `${stem}.webp`;
  };

  const candidates = sized
    .filter((f) => CONVERTIBLE.has(path.extname(f.path).toLowerCase()) && f.size > minBytes)
    .sort((a, b) => b.size - a.size);

  console.log(
    `${write ? 'WRITE' : 'DRY RUN'} — ${rel(uploadsDir)}: ${all.length} files, ${fmt(totalBytes)} total.`,
  );
  console.log(
    `Candidates: ${candidates.length} PNG/JPG over ${fmt(minBytes)}` +
      (limit !== Infinity ? ` (converting at most ${limit}; skips do not count)` : '') +
      `, WebP quality ${quality}. Originals and DB untouched.`,
  );
  if (dupGroups.length > 0) {
    console.log(
      `Note: ${dupGroups.length} exact-duplicate groups waste ${fmt(dupWasted)} ` +
        `(same bytes, several filenames — check DB references before removing any).`,
    );
  }
  if (force && write) {
    console.log(
      'Warning: --force rewrites existing .webp files; /uploads is cached immutable ' +
        'for a year, so already-referenced files will not refresh for visitors.',
    );
  }
  console.log('');

  const claimedTargets = new Set();
  const manifestEntries = [];
  let converted = 0;
  let skipped = 0;
  let originalTotal = 0;
  let webpTotal = 0;

  for (const f of candidates) {
    if (converted >= limit) break;
    const target = targetFor(f.path);
    const claimKey = target.toLowerCase();
    if (claimedTargets.has(claimKey)) {
      console.log(`skip (target collision) ${rel(f.path)} -> ${rel(target)}`);
      skipped++;
      continue;
    }
    claimedTargets.add(claimKey);

    if (existsSync(target) && !force) {
      // Verify before trusting it in the manifest: it must decode, be
      // smaller, and have the original's displayed dimensions. Anything
      // else is a stray file that happens to share the name.
      try {
        const [srcMeta, dstMeta, dstStat] = await Promise.all([
          sharp(f.path, { limitInputPixels: 120_000_000 }).metadata(),
          sharp(target, { limitInputPixels: 120_000_000 }).metadata(),
          stat(target),
        ]);
        const src = displayDims(srcMeta);
        const dst = displayDims(dstMeta);
        if (dstMeta.format === 'webp' && dst.width === src.width && dst.height === src.height && dstStat.size < f.size) {
          // Hash the file bytes as they are on disk (not a re-encode),
          // so the repoint step can prove the file has not changed.
          const fileHash = await hashFile(target, 'sha256');
          manifestEntries.push({
            original: urlPath(f.path),
            webp: urlPath(target),
            originalBytes: f.size,
            webpBytes: dstStat.size,
            width: dst.width,
            height: dst.height,
            sha256: fileHash,
            existing: true,
          });
          console.log(`skip (exists, verified)  ${rel(f.path)} -> ${rel(target)}`);
        } else {
          console.log(
            `skip (exists but NOT trusted: format/dimensions/size mismatch) ${rel(f.path)} -> ${rel(target)}`,
          );
        }
      } catch (err) {
        console.log(`skip (exists but unreadable: ${err.message}) ${rel(f.path)} -> ${rel(target)}`);
      }
      skipped++;
      continue;
    }

    let webp;
    let dims;
    try {
      const image = sharp(f.path, { animated: false, limitInputPixels: 120_000_000 });
      const meta = await image.metadata();
      if ((meta.pages ?? 1) > 1) {
        console.log(`skip (animated) ${rel(f.path)}`);
        skipped++;
        continue;
      }
      dims = displayDims(meta);
      // .rotate() bakes EXIF orientation in before metadata is stripped.
      // No resize: dimensions stay identical, next/image picks the width.
      webp = await image.rotate().webp({ quality, effort: 4 }).toBuffer();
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
    manifestEntries.push({
      original: urlPath(f.path),
      webp: urlPath(target),
      originalBytes: f.size,
      webpBytes: webp.length,
      width: dims.width,
      height: dims.height,
      sha256: sha256(webp),
      existing: false,
    });

    if (write) {
      await mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
      try {
        await writeFile(tmp, webp);
        await rename(tmp, target);
      } catch (err) {
        await unlink(tmp).catch(() => {});
        throw err;
      }
    }
  }

  if (manifestPath) {
    const manifest = {
      version: 1,
      generatedAt: new Date().toISOString(),
      quality,
      entries: manifestEntries.sort((a, b) => a.original.localeCompare(b.original)),
    };
    await mkdir(path.dirname(manifestPath), { recursive: true });
    const tmp = `${manifestPath}.tmp-${process.pid}-${Date.now()}`;
    try {
      await writeFile(tmp, JSON.stringify(manifest, null, 2) + '\n');
      await rename(tmp, manifestPath);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    console.log(`Manifest: ${rel(manifestPath)} (${manifestEntries.length} entries)`);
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
  if (write) {
    console.log(
      'Originals kept and DB URLs unchanged, so the site is unaffected. ' +
        'Spot-check a few .webp files, then (only with approval) run ' +
        'scripts/repoint-uploads-webp.mjs with the manifest to point DB rows at them.',
    );
  }
}

main().catch((err) => {
  console.error('Conversion failed:', err);
  process.exit(1);
});
