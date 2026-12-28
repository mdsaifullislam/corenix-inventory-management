/**
 * Unit tests for the media core: src/lib/media-seo.ts (pure) and the pure
 * parts of src/lib/media-optimize.ts (magic bytes, variant sizing,
 * validation, real variant generation via sharp). No database needed —
 * processMediaFile imports ./db dynamically and is not exercised here.
 * Run: node src/lib/__tests__/run-media-tests.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const libDir = join(here, '..');
const repoRoot = join(libDir, '..', '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-media-tests-'));
// Compiled output lives in /tmp; link node_modules so require('sharp')
// resolves to the repo's install.
symlinkSync(join(repoRoot, 'node_modules'), join(outDir, 'node_modules'), 'junction');
execSync(
  `npx tsc ${join(libDir, 'media-seo.ts')} ${join(libDir, 'media-optimize.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck --strict`,
  { stdio: 'inherit', cwd: repoRoot }
);
const require = createRequire(import.meta.url);
const seo = require(join(outDir, 'media-seo.js'));
const opt = require(join(outDir, 'media-optimize.js'));
const sharp = require(join(repoRoot, 'node_modules', 'sharp'));

let passed = 0;
async function check(name, fn) {
  await fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

// --- SEO filename -----------------------------------------------------------
await check('seoFilename slugifies product name, keeps model numbers', () => {
  assert.equal(
    seo.seoFilename('ASUS ROG Astral RTX 5090 OC 32GB', 'webp'),
    'asus-rog-astral-rtx-5090-oc-32gb.webp'
  );
  assert.equal(seo.seoFilename('MSI B760M Mortar WiFi DDR5'), 'msi-b760m-mortar-wifi-ddr5.webp');
});

await check('seoFilename replaces an existing image extension, normalizes jpeg', () => {
  assert.equal(seo.seoFilename('IMG_2041.PNG', 'webp'), 'img-2041.webp');
  assert.equal(seo.seoFilename('photo', 'jpeg'), 'photo.jpg');
  assert.equal(seo.seoFilename('photo', ''), 'photo');
  assert.equal(seo.seoFilename('!!!', 'webp'), 'image.webp');
  assert.equal(seo.seoFilename('', 'avif'), 'image.avif');
});

await check('seoFilename caps length on a word boundary', () => {
  const name = seo.seoFilename('word '.repeat(60).trim(), 'webp');
  assert.ok(name.length <= 105, name);
  assert.ok(!name.includes('--'));
});

await check('uniqueSeoFilename suffixes -2, -3 case-insensitively', () => {
  assert.equal(seo.uniqueSeoFilename('a.webp', []), 'a.webp');
  assert.equal(seo.uniqueSeoFilename('a.webp', ['A.WEBP']), 'a-2.webp');
  assert.equal(seo.uniqueSeoFilename('a.webp', ['a.webp', 'a-2.webp']), 'a-3.webp');
  assert.equal(seo.uniqueSeoFilename('noext', ['noext']), 'noext-2');
});

// --- Alt text ---------------------------------------------------------------
await check('generateAltText composes brand + product + category + variant', () => {
  assert.equal(
    seo.generateAltText({
      brand: 'ASUS',
      productName: 'ROG Astral RTX 5090',
      category: 'Graphics Card',
      variantLabel: 'Front View',
    }),
    'ASUS ROG Astral RTX 5090 Graphics Card - Front View'
  );
});

await check('generateAltText does not duplicate brand or category', () => {
  assert.equal(
    seo.generateAltText({ brand: 'ASUS', productName: 'ASUS ROG Astral RTX 5090 Graphics Card', category: 'Graphics Card' }),
    'ASUS ROG Astral RTX 5090 Graphics Card'
  );
  assert.equal(seo.generateAltText({ section: 'Homepage Banner' }), 'Homepage Banner');
  assert.equal(seo.generateAltText({}), 'Product Image');
  assert.ok(seo.generateAltText({ productName: 'x '.repeat(100) }).length <= 125);
});

await check('generateMissingAltText prefers linked product + brand/category', () => {
  assert.equal(
    seo.generateMissingAltText({
      productName: 'ROG Astral RTX 5090', brandName: 'ASUS',
      categoryName: 'Graphics Card', filename: 'IMG_2041.jpg',
    }),
    'ASUS ROG Astral RTX 5090 Graphics Card'
  );
  assert.equal(
    seo.generateMissingAltText({
      productName: 'ASUS ROG Astral RTX 5090 Graphics Card', brandName: 'ASUS',
      categoryName: 'Graphics Card',
    }),
    'ASUS ROG Astral RTX 5090 Graphics Card'
  );
});

await check('generateMissingAltText cleans filename, keeps model tokens', () => {
  assert.equal(
    seo.generateMissingAltText({ filename: 'msi-rtx-5060-ventus-2x-front_view.webp' }),
    'MSI RTX 5060 Ventus 2x Front View'
  );
  assert.equal(
    seo.generateMissingAltText({ originalFilename: 'Kingston Fury Beast DDR5 RAM.png', filename: 'x.webp' }),
    'Kingston Fury Beast DDR5 RAM'
  );
});

await check('generateMissingAltText generic filename falls back to folder', () => {
  assert.equal(
    seo.generateMissingAltText({
      filename: 'IMG_2041.jpg', folderPath: '/products/graphics-cards/asus/1234',
    }),
    'Graphics Cards ASUS'
  );
  assert.equal(
    seo.generateMissingAltText({
      filename: 'WhatsApp Image 2026-12-24 at 10.30.00.jpeg', folderName: 'Eid Sale Banner',
    }),
    'Eid Sale Banner'
  );
  assert.equal(seo.generateMissingAltText({ filename: '123456.png' }), 'Image');
  assert.ok(seo.generateMissingAltText({ filename: `${'word-'.repeat(60)}x.png` }).length <= 125);
});

// --- Folder paths -----------------------------------------------------------
await check('buildFolderPath product/category/brand/section shapes', () => {
  assert.equal(
    seo.buildFolderPath({ categoryPath: ['Components', 'Graphics Cards'], brand: 'ASUS', productId: 1234 }),
    '/products/components/graphics-cards/asus/1234'
  );
  assert.equal(seo.buildFolderPath({ categoryPath: 'RAM/Desktop RAM', brand: 'Kingston Fury' }), '/products/ram/desktop-ram/kingston-fury');
  assert.equal(seo.buildFolderPath({ section: 'banners' }), '/banners');
  assert.equal(seo.buildFolderPath({ section: 'brands', brand: 'MSI' }), '/brands/msi');
  assert.equal(seo.buildFolderPath({}), '/uncategorized');
});

await check('folder segments are traversal-proof', () => {
  assert.equal(seo.sanitizeFolderSegment('..'), '');
  assert.equal(seo.sanitizeFolderSegment('.'), '');
  assert.equal(seo.sanitizeFolderSegment('../etc/passwd'), 'etc-passwd');
  assert.equal(seo.sanitizeFolderSegment('Graphics Cards & GPUs'), 'graphics-cards-and-gpus');
  assert.deepEqual(seo.parseFolderPath('/products/../brands//'), ['products', 'brands']);
  assert.deepEqual(seo.parseFolderPath('../../etc'), ['etc']);
  const p = seo.buildFolderPath({ categoryPath: ['../../etc', 'Graphics Cards'], brand: '../ASUS', productId: 7 });
  assert.equal(p, '/products/etc/graphics-cards/asus/7');
  assert.ok(!p.split('/').includes('..'));
});

// --- Variant sizing (pure) --------------------------------------------------
await check('planVariants fit-inside, aspect preserved', () => {
  assert.deepEqual(
    opt.planVariants(2000, 1000).map((v) => [v.variant, v.width, v.height]),
    [['thumb', 300, 150], ['listing', 600, 300], ['detail', 1000, 500], ['full', 1920, 960]]
  );
  assert.deepEqual(
    opt.planVariants(800, 1600).map((v) => [v.width, v.height]),
    [[150, 300], [300, 600], [500, 1000], [800, 1600]]
  );
});

await check('planVariants never upscales small originals', () => {
  assert.deepEqual(
    opt.planVariants(200, 100).map((v) => [v.width, v.height]),
    [[200, 100], [200, 100], [200, 100], [200, 100]]
  );
  assert.deepEqual(opt.planVariantSize(301, 300, 300), { width: 300, height: 299 });
  assert.deepEqual(opt.planVariantSize(1, 1, 300), { width: 1, height: 1 });
});

// --- Magic bytes ------------------------------------------------------------
await check('detectImageFormat sniffs magic bytes, rejects others', () => {
  assert.equal(opt.detectImageFormat(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])).format, 'jpeg');
  assert.equal(
    opt.detectImageFormat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).format,
    'png'
  );
  assert.equal(opt.detectImageFormat(Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ')).format, 'webp');
  assert.equal(opt.detectImageFormat(Buffer.from('GIF89a....')).format, 'gif');
  const avif = Buffer.alloc(16);
  avif.write('ftyp', 4, 'ascii');
  avif.write('avif', 8, 'ascii');
  assert.equal(opt.detectImageFormat(avif).format, 'avif');
  const heic = Buffer.alloc(16);
  heic.write('ftyp', 4, 'ascii');
  heic.write('heic', 8, 'ascii');
  assert.equal(opt.detectImageFormat(heic), null);
  assert.equal(opt.detectImageFormat(Buffer.from('<?xml version="1.0"?><svg xmlns="x"></svg>')).format, 'svg');
  assert.equal(opt.detectImageFormat(Buffer.from('<html><script>alert(1)</script>')), null);
  assert.equal(opt.detectImageFormat(Buffer.from('MZ\x90\x00 executable')), null);
  assert.equal(opt.detectImageFormat(Buffer.alloc(0)), null);
});

// --- Validation + real optimization via sharp -------------------------------
async function rawImage(width, height, format, channels = 4) {
  const raw = Buffer.alloc(width * height * channels);
  for (let i = 0; i < width * height; i++) {
    raw[i * channels] = i % 251;
    raw[i * channels + 1] = (i * 7) % 241;
    raw[i * channels + 2] = (i * 13) % 239;
    if (channels === 4) raw[i * channels + 3] = i % 3 === 0 ? 0 : 255; // some transparent px
  }
  const pipeline = sharp(raw, { raw: { width, height, channels } });
  return pipeline[format]().toBuffer();
}

await check('validateImage accepts real images, reports dims/alpha', async () => {
  const png = await rawImage(120, 80, 'png');
  const ok = await opt.validateImage(png, 'photo.png', 'image/png');
  assert.equal(ok.ok, true);
  assert.equal(ok.format, 'png');
  assert.equal(ok.width, 120);
  assert.equal(ok.height, 80);
  assert.equal(ok.hasAlpha, true);
  const jpg = await rawImage(64, 64, 'jpeg', 3);
  assert.equal((await opt.validateImage(jpg, 'x.jpg', 'image/jpeg')).ok, true);
});

await check('validateImage rejects corrupt, mismatched, oversize, unsafe', async () => {
  const corruptPng = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('not really a png at all, just garbage bytes'),
  ]);
  const corrupt = await opt.validateImage(corruptPng, 'x.png', 'image/png');
  assert.equal(corrupt.ok, false);
  assert.equal(corrupt.code, 'corrupted');

  const png = await rawImage(32, 32, 'png');
  const mismatch = await opt.validateImage(png, 'x.jpg', 'image/jpeg');
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.code, 'mime_mismatch');

  const oversize = Buffer.alloc(opt.MAX_IMAGE_BYTES + 1);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(oversize);
  assert.equal((await opt.validateImage(oversize)).code, 'too_large');
  assert.equal((await opt.validateImage(Buffer.alloc(0))).code, 'empty');
  assert.equal((await opt.validateImage(Buffer.from('plain text file'))).code, 'unsupported_type');

  const evilSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal((await opt.validateImage(evilSvg, 'x.svg', 'image/svg+xml')).code, 'unsafe_svg');
  const goodSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="red"/></svg>');
  const svgOk = await opt.validateImage(goodSvg, 'logo.svg', 'image/svg+xml');
  assert.equal(svgOk.ok, true);
  assert.equal(svgOk.width, 100);
});

await check('optimizeImage generates 4 sizes x webp/avif, alpha preserved', async () => {
  const png = await rawImage(1200, 800, 'png');
  const result = await opt.optimizeImage(png);
  assert.equal(result.width, 1200);
  assert.equal(result.height, 800);
  assert.equal(result.variants.length, 8);
  const byKey = Object.fromEntries(result.variants.map((v) => [`${v.variant}.${v.format}`, v]));
  assert.deepEqual([byKey['thumb.webp'].width, byKey['thumb.webp'].height], [300, 200]);
  assert.deepEqual([byKey['listing.avif'].width, byKey['listing.avif'].height], [600, 400]);
  assert.deepEqual([byKey['detail.webp'].width, byKey['detail.webp'].height], [1000, 667]);
  assert.deepEqual([byKey['full.webp'].width, byKey['full.webp'].height], [1200, 800]);
  assert.equal(result.optimizedSize, byKey['full.webp'].size);
  for (const v of result.variants) {
    assert.equal(v.size, v.buffer.length);
    assert.ok(v.size > 0);
    const meta = await sharp(v.buffer).metadata();
    assert.equal(meta.hasAlpha, true, `${v.variant}.${v.format} lost alpha`);
  }
});

await check('optimizeImage does not upscale a small original', async () => {
  const png = await rawImage(200, 100, 'png');
  const result = await opt.optimizeImage(png, { formats: ['webp'] });
  assert.equal(result.variants.length, 4);
  for (const v of result.variants) {
    assert.deepEqual([v.width, v.height], [200, 100]);
  }
});

await check('contentHash is stable sha256 hex', () => {
  const h = opt.contentHash(Buffer.from('bytex'));
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, opt.contentHash(Buffer.from('bytex')));
  assert.notEqual(h, opt.contentHash(Buffer.from('bytex2')));
});

await check('context-object adapters (API layer call shapes)', async () => {
  assert.equal(
    seo.seoFilename({ product: { name: 'ROG Astral RTX 5090', sku: '90YV0L' }, ext: 'webp' }),
    'rog-astral-rtx-5090-90yv0l.webp'
  );
  assert.equal(
    seo.generateAltText({ product: { name: 'ROG Astral RTX 5090' }, brand: { name: 'ASUS' }, category: { name: 'Graphics Card' } }),
    'ASUS ROG Astral RTX 5090 Graphics Card'
  );
  assert.equal(
    seo.buildFolderPath({ section: 'products', category: { slug: 'graphics-cards' }, brand: { slug: 'asus' }, productId: 9 }),
    '/products/graphics-cards/asus/9'
  );
  const png = await rawImage(16, 16, 'png');
  // (buffer, mime, filename) order must not false-positive a mismatch.
  assert.equal((await opt.validateImage(png, 'image/png', 'photo.png')).ok, true);
});

rmSync(outDir, { recursive: true, force: true });
console.log(`\nAll ${passed} media tests passed.`);
