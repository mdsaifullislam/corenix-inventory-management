/**
 * Unit tests for src/lib/image-hosts.ts.
 * Run: node src/lib/__tests__/run-image-hosts-tests.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const libDir = join(here, '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-image-hosts-tests-'));
execSync(
  `npx tsc ${join(libDir, 'image-hosts.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { parseImageHosts, serializeImageHosts, canOptimizeImageSrc } = require(
  join(outDir, 'image-hosts.js')
);

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

const WIKIMEDIA_LOGO =
  'https://thumb.wikimedia.org/wikipedia/commons/thumb/4/4e/Lian_Li_logo.svg/1280px-Lian_Li_logo.svg.png?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=thumbnail';

check('screenshot wikimedia logo is optimizer-allowed by default', () => {
  assert.equal(canOptimizeImageSrc(WIKIMEDIA_LOGO, undefined), true);
});

check('unknown external host falls back (no crash)', () => {
  assert.equal(canOptimizeImageSrc('https://cdn.some-brand.example/logo.png', undefined), false);
  assert.equal(canOptimizeImageSrc('//cdn.some-brand.example/logo.png', undefined), false);
});

check('default catalogue hosts allowed, http variant not', () => {
  assert.equal(canOptimizeImageSrc('https://www.startech.com.bd/image/x.jpg', undefined), true);
  assert.equal(canOptimizeImageSrc('http://www.startech.com.bd/image/x.jpg', undefined), false);
});

check('local paths allowed, local svg not', () => {
  assert.equal(canOptimizeImageSrc('/uploads/a.jpg', undefined), true);
  assert.equal(canOptimizeImageSrc('/api/media/123?variant=thumb', ''), true);
  assert.equal(canOptimizeImageSrc('/images/logo.svg', undefined), false);
});

check('data/blob/malformed/empty never reach the optimizer', () => {
  assert.equal(canOptimizeImageSrc('data:image/png;base64,AAAA', undefined), false);
  assert.equal(canOptimizeImageSrc('blob:https://example.com/1', undefined), false);
  assert.equal(canOptimizeImageSrc('not a url', undefined), false);
  assert.equal(canOptimizeImageSrc('uploads/a.jpg', undefined), false);
  assert.equal(canOptimizeImageSrc('', undefined), false);
  assert.equal(canOptimizeImageSrc(null, undefined), false);
});

check('remote svg falls back even on an allowed host', () => {
  assert.equal(canOptimizeImageSrc('https://upload.wikimedia.org/logo.svg', undefined), false);
});

check('custom IMAGE_HOSTS replaces defaults', () => {
  const raw = 'cdn.example.com,*.assets.example.com,http://legacy.example.com';
  assert.equal(canOptimizeImageSrc('https://cdn.example.com/a.png', raw), true);
  assert.equal(canOptimizeImageSrc('https://img.assets.example.com/a.png', raw), true);
  assert.equal(canOptimizeImageSrc('https://assets.example.com/a.png', raw), false);
  assert.equal(canOptimizeImageSrc('http://legacy.example.com/a.png', raw), true);
  assert.equal(canOptimizeImageSrc('https://legacy.example.com/a.png', raw), false);
  assert.equal(canOptimizeImageSrc(WIKIMEDIA_LOGO, raw), false);
});

check('empty IMAGE_HOSTS = local only, ** = allow all', () => {
  assert.equal(canOptimizeImageSrc(WIKIMEDIA_LOGO, ''), false);
  assert.equal(canOptimizeImageSrc('https://anything.example/a.png', '**,http://**'), true);
  assert.equal(canOptimizeImageSrc('http://anything.example/a.png', '**,http://**'), true);
});

check('parse/serialize round-trips for NEXT_PUBLIC_IMAGE_HOSTS', () => {
  const raw = 'cdn.example.com,http://legacy.example.com,*.assets.example.com';
  assert.equal(serializeImageHosts(parseImageHosts(raw)), raw);
  assert.equal(serializeImageHosts(parseImageHosts('')), '');
  assert.ok(serializeImageHosts(parseImageHosts(undefined)).includes('thumb.wikimedia.org'));
  // Serialized defaults re-parse to the same decision.
  const serialized = serializeImageHosts(parseImageHosts(undefined));
  assert.equal(canOptimizeImageSrc(WIKIMEDIA_LOGO, serialized), true);
});

console.log(`\n${passed} image-hosts tests passed`);
