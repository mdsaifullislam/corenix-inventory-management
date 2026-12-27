/**
 * Unit tests for src/lib/quick-explore-shared.ts.
 * Run: node src/lib/__tests__/run-quick-explore-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-quick-explore-tests-'));
execSync(
  `npx tsc ${join(libDir, 'quick-explore-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const {
  DEFAULT_QUICK_EXPLORE_SECTION,
  normalizeQuickExploreCard,
  normalizeQuickExploreSection,
  quickExploreMosaicSlot,
  validateQuickExplore,
} = require(join(outDir, 'quick-explore-shared.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

check('defaults match screenshot mosaic', () => {
  assert.equal(DEFAULT_QUICK_EXPLORE_SECTION.heading, 'Quick Explore');
  assert.equal(DEFAULT_QUICK_EXPLORE_SECTION.layout, 'mosaic');
  assert.equal(DEFAULT_QUICK_EXPLORE_SECTION.columns, 3);
});

check('section values are clamped and unknown layout falls back', () => {
  const section = normalizeQuickExploreSection({
    enabled: 0,
    heading: ' Explore ',
    layout: 'unknown',
    columns: 99,
    mobile_columns: 0,
    show_button: 0,
  });
  assert.equal(section.enabled, false);
  assert.equal(section.heading, 'Explore');
  assert.equal(section.layout, 'mosaic');
  assert.equal(section.columns, 5);
  assert.equal(section.mobileColumns, 1);
  assert.equal(section.showButton, false);
});

check('database card rows normalize to admin shape', () => {
  const card = normalizeQuickExploreCard({
    id: 7,
    title: ' Watches ',
    image_url: '/api/media/12',
    link_url: '/watch',
    button_text: 'Explore Now',
    size: 'tall',
    order_index: 3,
    is_active: 1,
    background_color: 'red',
    overlay_opacity: 120,
  });
  assert.equal(card.id, 7);
  assert.equal(card.title, 'Watches');
  assert.equal(card.imageUrl, '/api/media/12');
  assert.equal(card.backgroundColor, '#111827');
  assert.equal(card.overlayOpacity, 90);
});

check('unsafe links and images are rejected', () => {
  const section = normalizeQuickExploreSection({});
  const badLink = normalizeQuickExploreCard({ title: 'Bad', linkUrl: 'javascript:alert(1)' });
  assert.match(validateQuickExplore(section, [badLink]), /link must start/);
  const badImage = normalizeQuickExploreCard({ title: 'Bad', imageUrl: 'data:image/png;base64,x' });
  assert.match(validateQuickExplore(section, [badImage]), /image must/);
});

check('enabled section needs an active card', () => {
  const section = normalizeQuickExploreSection({ enabled: true });
  const hidden = normalizeQuickExploreCard({ title: 'Hidden', isActive: false });
  assert.match(validateQuickExplore(section, [hidden]), /Enable at least one/);
  assert.equal(validateQuickExplore({ ...section, enabled: false }, [hidden]), null);
});

check('mosaic slots are exact 2 + 1 tall + 2 and repeat every five', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map((index) => quickExploreMosaicSlot(index)),
    [
      'left-top',
      'middle-tall',
      'right-top',
      'left-bottom',
      'right-bottom',
      'left-top',
      'middle-tall',
    ]
  );
});

console.log(`\n${passed}/${passed} quick-explore tests passed`);
