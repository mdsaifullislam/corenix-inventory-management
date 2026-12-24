/**
 * Visual test for the standard Stock Report (Category & Brand Wise) PDF.
 * Renders 2 categories x 2 brands, with the first category long enough
 * to span multiple pages, asserting per-page headers, "(continued)"
 * category bars, brand/category/grand totals and page breaks.
 *
 * Run:  node tests/pdf-snapshots/generate-stock-report.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-stock-tests-'));

execSync(
  `npx tsc ${join(root, 'src/components/pdf/StockReportDocument.tsx')} ` +
    `${join(root, 'src/lib/quote-config.ts')} ` +
    `${join(root, 'src/lib/stock-report-grouping.ts')} ` +
    `--outDir ${outDir} --rootDir ${join(root, 'src')} --module commonjs --target es2022 ` +
    `--moduleResolution node10 --jsx react --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: root }
);

process.env.NODE_PATH = join(root, 'node_modules');
Module._initPaths();
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToBuffer } = require('@react-pdf/renderer');
const { StockReportDocument } = require(join(outDir, 'components/pdf/StockReportDocument.js'));
const { quoteConfig } = require(join(outDir, 'lib/quote-config.js'));
const config = { ...quoteConfig, shopName: 'Bytex' };

let sl = 0;
const item = (name, code, qty, rate) => {
  sl += 1;
  return {
    sl,
    code,
    name,
    serials: Array.from({ length: Math.min(qty, 10) }, (_, i) =>
      `SN-${code}-${String(i + 1).padStart(3, '0')}`
    ).join(', '),
    unit: 'Pcs',
    qty,
    rate,
    value: qty * rate,
  };
};

// Category 1 (Monitor): 2 brands, long enough to span pages.
const monitorAsus = Array.from({ length: 30 }, (_, i) =>
  item(`ASUS Monitor Model ${i + 1} 27 Inch IPS (4K Monitor)`, `ST-40${500 + i}`, 11, 32500)
);
const monitorLg = Array.from({ length: 25 }, (_, i) =>
  item(`LG Monitor Model ${i + 1} 24 Inch FHD`, `ST-20${600 + i}`, 5, 21500)
);
// Category 2 (Keyboard): 2 brands, short.
const kbFantech = [item('Fantech Shikari K515 Gaming Keyboard', 'ST-33044', 21, 1045)];
const kbLogitech = [item('Logitech K120 Wired Keyboard', 'ST-11022', 13, 950)];

const data = {
  categories: [
    {
      name: 'Monitor',
      brands: [
        { name: 'ASUS', items: monitorAsus },
        { name: 'LG', items: monitorLg },
      ],
    },
    {
      name: 'Keyboard',
      brands: [
        { name: 'Fantech', items: kbFantech },
        { name: 'Logitech', items: kbLogitech },
      ],
    },
  ],
  asOnLabel: '21 Dec 2026',
  branchLabel: 'All Branches',
  filterLabel: 'In stock only',
  printedAt: '21 Dec 2026, 19:35',
  includeSerials: true,
  includePrices: true,
  notes: ['Qty is available stock (on-hand minus reserved), published products only.']
};

const buffer = await renderToBuffer(
  React.createElement(StockReportDocument, { data, config })
);
const outFile = join(here, 'stock-report-standard.pdf');
writeFileSync(outFile, buffer);
console.log(`wrote ${outFile} (${(buffer.length / 1024).toFixed(0)} KB)`);

// Per-page text assertions via pdftotext.
const pagesText = execSync(`pdftotext -layout ${outFile} -`, { encoding: 'utf8' })
  .split('\f')
  .filter((p) => p.trim().length > 0);
console.log(`pages: ${pagesText.length}`);
assert(pagesText.length >= 3, 'long category should span pages + keyboard page');

const [p1, p2] = pagesText;
const last = pagesText[pagesText.length - 1];
// Category first pages: page 1 (Monitor) and last page (Keyboard).
// Everything between is a Monitor continuation page.
const firstPages = new Set([0, pagesText.length - 1]);
for (const [i, page] of pagesText.entries()) {
  assert(page.includes('Item Name') && page.includes('Serial Numbers') && page.includes('Qty') && page.includes('Stock Value'), `columns on page ${i + 1}`);
  assert(!page.includes('Item Code') && !page.includes('Opening') && !page.includes('In Qty') && !page.includes('Out Qty') && !page.includes('Closing'), `no removed columns on page ${i + 1}`);
  assert(page.includes(`Page ${i + 1} of ${pagesText.length}`), `footer on page ${i + 1}`);
  assert(page.includes('Printed:'), `printed time on page ${i + 1}`);
  if (firstPages.has(i)) {
    // Full report header on each category's first page.
    assert(page.includes('Stock Report (Category & Brand Wise)'), `title on category first page ${i + 1}`);
    assert(page.includes('As on:'), `as-on header on category first page ${i + 1}`);
    assert(page.includes('Mobile:'), `company header on category first page ${i + 1}`);
  } else {
    // Continued pages: NO report header, only (continued) bar + columns.
    assert(page.includes('Category: Monitor (continued)'), `continued bar on page ${i + 1}`);
    assert(!page.includes('Stock Report (Category & Brand Wise)'), `no title on continued page ${i + 1}`);
    assert(!page.includes('As on:'), `no as-on meta on continued page ${i + 1}`);
    assert(!page.includes('Mobile:'), `no company header on continued page ${i + 1}`);
    assert(!page.includes('Branch:'), `no branch meta on continued page ${i + 1}`);
  }
}
assert(p1.includes('Category: Monitor') && !p1.includes('(continued)'), 'page 1 category bar');
assert(p1.includes('Brand: ASUS'), 'page 1 brand header');
assert(p2.includes('Category: Monitor (continued)'), 'page 2 continued bar');
assert(last.includes('Category: Keyboard'), 'last page keyboard category');
assert(last.includes('Brand: Fantech') && last.includes('Brand: Logitech'), 'keyboard brands');
assert(last.includes('Brand Subtotal'), 'brand subtotal');
assert(last.includes('Category Total'), 'category total');
assert(last.includes('Grand Total'), 'grand total on last page');
assert(!p1.includes('Grand Total'), 'no grand total on page 1');
assert(pagesText.some((p) => p.includes('Brand Subtotal — ASUS')), 'ASUS subtotal');
assert(pagesText.some((p) => p.includes('Category Total — Monitor')), 'Monitor total');
assert(last.includes('৳'), 'taka sign renders');
assert(last.includes('ST-33044'), 'item code under item name');
assert(p1.includes('SN-ST-40500-001'), 'serial numbers column');

// --- Single selected category: item-wise, brand-wise -----------------
// Saiful: select Keyboard -> Keyboard brands wise. Rows arrive shuffled
// across subcategories/brands (incl. a case-variant brand name); the
// shared grouping must yield ONE Category: Keyboard section, brands
// alphabetical, items alphabetical, brand subtotals, grand total.
const { groupStockReportRows } = require(join(outDir, 'lib/stock-report-grouping.js'));
const kbRow = (name, brandName, categoryName, qty, rate) => ({
  name,
  brandName,
  categoryName, // leaf subcategory — must not become a section
  groupCategoryName: 'Keyboard', // selected category
  qty,
  value: qty * rate,
  rate,
});
const kbGroups = groupStockReportRows([
  kbRow('Razer BlackWidow V4', 'Razer', 'Gaming Keyboard', 4, 14500),
  kbRow('Logitech K120 Wired Keyboard', 'Logitech', 'Wired Keyboard', 13, 950),
  kbRow('Fantech Shikari K515 Gaming Keyboard', 'Fantech', 'Gaming Keyboard', 21, 1045),
  kbRow('Logitech G213 Prodigy', 'logitech', 'Gaming Keyboard', 6, 5900),
  kbRow('Fantech ATOM63 Wireless', 'Fantech', 'Wireless Keyboard', 9, 2850),
  kbRow('Razer Ornata V3', 'Razer', 'Gaming Keyboard', 3, 8900),
]);
assert.strictEqual(kbGroups.length, 1, 'one category section for selected Keyboard');
assert.strictEqual(kbGroups[0].name, 'Keyboard');
assert.deepStrictEqual(
  kbGroups[0].brands.map((b) => b.name),
  ['Fantech', 'Logitech', 'Razer'],
  'brands alphabetical, case variants merged'
);
assert.deepStrictEqual(
  kbGroups[0].brands[0].rows.map((r) => r.name),
  ['Fantech ATOM63 Wireless', 'Fantech Shikari K515 Gaming Keyboard'],
  'items alphabetical within brand'
);
assert.strictEqual(kbGroups[0].brands[1].rows.length, 2, 'Logitech case variants merged');
assert.strictEqual(kbGroups[0].brands[0].totalQty, 30, 'Fantech subtotal qty');
assert.strictEqual(kbGroups[0].totalQty, 56, 'Keyboard category total qty');
assert.strictEqual(kbGroups[0].totalProducts, 6);

let kbSl = 0;
const kbData = {
  categories: kbGroups.map((g) => ({
    name: g.name,
    brands: g.brands.map((b) => ({
      name: b.name,
      items: b.rows.map((r) => ({
        sl: ++kbSl,
        code: `KB-${kbSl}`,
        name: r.name, // no subcategory suffix in single-item mode
        unit: 'Pcs',
        qty: r.qty,
        rate: r.rate,
        value: r.value,
      })),
    })),
  })),
  asOnLabel: '24 Dec 2026',
  branchLabel: 'All Branches',
  filterLabel: 'All products',
  printedAt: '24 Dec 2026, 12:45',
  includeSerials: false,
  includePrices: true,
  notes: [],
};
const kbBuffer = await renderToBuffer(
  React.createElement(StockReportDocument, { data: kbData, config })
);
const kbFile = join(here, 'stock-report-keyboard-brand-wise.pdf');
writeFileSync(kbFile, kbBuffer);
const kbText = execSync(`pdftotext -layout ${kbFile} -`, { encoding: 'utf8' });
assert(kbText.includes('Category: Keyboard'), 'keyboard category bar');
assert(
  kbText.indexOf('Brand: Fantech') < kbText.indexOf('Brand: Logitech') &&
    kbText.indexOf('Brand: Logitech') < kbText.indexOf('Brand: Razer'),
  'brand sections in alphabetical order'
);
assert(!kbText.includes('Gaming Keyboard)') && !kbText.includes('Wired Keyboard)'), 'no subcategory suffixes');
assert(kbText.includes('Brand Subtotal — Fantech'), 'fantech subtotal');
assert(kbText.includes('Category Total — Keyboard'), 'keyboard category total');
assert(kbText.includes('Grand Total') && kbText.includes('Qty: 56'), 'grand total qty');
console.log(`wrote ${kbFile} (${(kbBuffer.length / 1024).toFixed(0)} KB)`);

// --- All categories: category wise, then brand wise ------------------
// Saiful: select All -> print category wise, then brand wise inside
// each category. Rows arrive shuffled; groupCategoryName is the ROOT
// category resolved in stock-report.ts (leaf subcategories like
// '4K Monitor' / 'Keyboard' never become their own sections), and the
// same brand in two categories (ASUS, Logitech) must stay separate
// per category, never merged across categories.
const allRow = (name, brandName, categoryName, groupCategoryName, qty, rate) => ({
  name,
  brandName,
  categoryName, // leaf subcategory — context only, not a section
  groupCategoryName, // root category
  qty,
  value: qty * rate,
  rate,
});
const allGroups = groupStockReportRows([
  allRow('ASUS ROG Strix XG27ACS Monitor', 'ASUS', 'Gaming Monitor', 'Monitor', 6, 32000),
  allRow('Logitech K120 Wired Keyboard', 'Logitech', 'Keyboard', 'Accessories', 13, 950),
  allRow('ASUS Prime B760M Motherboard', 'ASUS', 'Motherboard', 'Component', 8, 18500),
  allRow('Fantech Shikari K515 Gaming Keyboard', 'Fantech', 'Keyboard', 'Accessories', 21, 1045),
  allRow('LG UltraGear 27GP850 Monitor', 'LG', '4K Monitor', 'Monitor', 4, 42000),
  allRow('MSI B760 Tomahawk Motherboard', 'MSI', 'Motherboard', 'Component', 5, 21000),
  allRow('ASUS TUF VG249Q Monitor', 'asus', 'Gaming Monitor', 'Monitor', 3, 24000),
  allRow('Logitech G213 Prodigy Keyboard', 'logitech', 'Keyboard', 'Accessories', 6, 5900),
  allRow('Corsair Vengeance 16GB RAM', 'Corsair', 'RAM (Desktop)', 'Component', 20, 6500),
]);
assert.deepStrictEqual(
  allGroups.map((g) => g.name),
  ['Accessories', 'Component', 'Monitor'],
  'root categories alphabetical, subcategories not sections'
);
assert.deepStrictEqual(
  allGroups.map((g) => g.brands.map((b) => b.name)),
  [
    ['Fantech', 'Logitech'],
    ['ASUS', 'Corsair', 'MSI'],
    ['ASUS', 'LG'],
  ],
  'brands alphabetical inside each category, same brand kept per category'
);
assert.deepStrictEqual(
  allGroups[2].brands[0].rows.map((r) => r.name),
  ['ASUS ROG Strix XG27ACS Monitor', 'ASUS TUF VG249Q Monitor'],
  'items alphabetical, brand case variants merged within category'
);
assert.strictEqual(allGroups[0].brands[1].totalQty, 19, 'Accessories Logitech subtotal qty');
assert.strictEqual(allGroups[1].totalQty, 33, 'Component category total qty');
assert.strictEqual(
  allGroups.reduce((a, g) => a + g.totalQty, 0),
  86,
  'grand total qty across categories'
);

let allSl = 0;
const allData = {
  categories: allGroups.map((g) => ({
    name: g.name,
    brands: g.brands.map((b) => ({
      name: b.name,
      items: b.rows.map((r) => ({
        sl: ++allSl,
        code: `ALL-${allSl}`,
        // All-mode keeps leaf category as item context, as the route does.
        name: r.categoryName !== r.groupCategoryName ? `${r.name} (${r.categoryName})` : r.name,
        unit: 'Pcs',
        qty: r.qty,
        rate: r.rate,
        value: r.value,
      })),
    })),
  })),
  asOnLabel: '24 Dec 2026',
  branchLabel: 'All Branches',
  filterLabel: 'All products',
  printedAt: '24 Dec 2026, 12:50',
  includeSerials: false,
  includePrices: true,
  notes: [],
};
const allBuffer = await renderToBuffer(
  React.createElement(StockReportDocument, { data: allData, config })
);
const allFile = join(here, 'stock-report-all-category-brand-wise.pdf');
writeFileSync(allFile, allBuffer);
const allPages = execSync(`pdftotext -layout ${allFile} -`, { encoding: 'utf8' })
  .split('\f')
  .filter((p) => p.trim().length > 0);
assert.strictEqual(allPages.length, 3, 'each category starts a fresh page');
assert(allPages[0].includes('Category: Accessories'), 'page 1 Accessories');
assert(allPages[0].includes('Brand: Fantech') && allPages[0].includes('Brand: Logitech'), 'page 1 brands');
assert(allPages[0].includes('Category Total — Accessories'), 'page 1 category total');
assert(!allPages[0].includes('Category: Component'), 'no next category on page 1');
assert(allPages[1].includes('Category: Component'), 'page 2 Component');
assert(
  allPages[1].indexOf('Brand: ASUS') < allPages[1].indexOf('Brand: Corsair') &&
    allPages[1].indexOf('Brand: Corsair') < allPages[1].indexOf('Brand: MSI'),
  'Component brands alphabetical'
);
assert(allPages[2].includes('Category: Monitor'), 'page 3 Monitor');
assert(allPages[2].includes('Brand Subtotal — ASUS'), 'Monitor ASUS subtotal separate from Component ASUS');
assert(allPages[2].includes('Category Total — Monitor'), 'Monitor category total');
assert(allPages[2].includes('Grand Total') && allPages[2].includes('Qty: 86'), 'grand total last page');
assert(!allPages[0].includes('Grand Total') && !allPages[1].includes('Grand Total'), 'grand total only last');
console.log(`wrote ${allFile} (${(allBuffer.length / 1024).toFixed(0)} KB)`);

console.log('ALL STOCK REPORT TESTS PASS');
