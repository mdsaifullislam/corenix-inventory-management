/**
 * Visual test for the standard Stock Report (Category, Item & Brand
 * Wise) PDF: root -> item category -> brand.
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
      items: [
        {
          name: 'Gaming Monitor',
          brands: [
            { name: 'ASUS', items: monitorAsus },
            { name: 'LG', items: monitorLg },
          ],
        },
      ],
    },
    {
      // Selected item category: brand only, no item level.
      name: 'Keyboard',
      items: [
        {
          name: '',
          brands: [
            { name: 'Fantech', items: kbFantech },
            { name: 'Logitech', items: kbLogitech },
          ],
        },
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
    assert(page.includes('Stock Report (Category, Item & Brand Wise)'), `title on category first page ${i + 1}`);
    assert(page.includes('As on:'), `as-on header on category first page ${i + 1}`);
    assert(page.includes('Mobile:'), `company header on category first page ${i + 1}`);
  } else {
    // Continued pages: NO report header, only (continued) bar + columns.
    assert(page.includes('Category: Monitor (continued)'), `continued bar on page ${i + 1}`);
    assert(!page.includes('Stock Report (Category, Item & Brand Wise)'), `no title on continued page ${i + 1}`);
    assert(!page.includes('As on:'), `no as-on meta on continued page ${i + 1}`);
    assert(!page.includes('Mobile:'), `no company header on continued page ${i + 1}`);
    assert(!page.includes('Branch:'), `no branch meta on continued page ${i + 1}`);
  }
}
assert(p1.includes('Category: Monitor') && !p1.includes('(continued)'), 'page 1 category bar');
assert(p1.includes('Gaming Monitor'), 'page 1 item category heading');
assert(p1.includes('Brand: ASUS'), 'page 1 brand header');
assert(p2.includes('Category: Monitor (continued)'), 'page 2 continued bar');
assert(last.includes('Category: Keyboard'), 'last page keyboard category');
assert(last.includes('Brand: Fantech') && last.includes('Brand: Logitech'), 'keyboard brands');
assert(last.includes('Brand Subtotal'), 'brand subtotal');
assert(last.includes('Category Total'), 'category total');
assert(!last.includes('Keyboard Total'), 'brand-only report has no item total');
assert(pagesText.some((p) => p.includes('Gaming Monitor Total')), 'item category total');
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
const { groupStockReportRows, findBrandCategoryIds } = require(join(outDir, 'lib/stock-report-grouping.js'));
const kbRow = (name, brandName, categoryName, qty, rate) => ({
  name,
  brandName,
  categoryName, // leaf subcategory — must not become a section
  groupCategoryName: 'Keyboard', // selected item category
  itemCategoryName: '', // brand only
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
assert.strictEqual(kbGroups[0].items.length, 1, 'one unnamed item group (brand only)');
assert.strictEqual(kbGroups[0].items[0].name, '', 'no item level for selected Keyboard');
assert.deepStrictEqual(
  kbGroups[0].items[0].brands.map((b) => b.name),
  ['Fantech', 'Logitech', 'Razer'],
  'brands alphabetical, case variants merged'
);
assert.deepStrictEqual(
  kbGroups[0].items[0].brands[0].rows.map((r) => r.name),
  ['Fantech ATOM63 Wireless', 'Fantech Shikari K515 Gaming Keyboard'],
  'items alphabetical within brand'
);
assert.strictEqual(kbGroups[0].items[0].brands[1].rows.length, 2, 'Logitech case variants merged');
assert.strictEqual(kbGroups[0].items[0].brands[0].totalQty, 30, 'Fantech subtotal qty');
assert.strictEqual(kbGroups[0].totalQty, 56, 'Keyboard category total qty');
assert.strictEqual(kbGroups[0].totalProducts, 6);

let kbSl = 0;
const kbData = {
  categories: kbGroups.map((g) => ({
    name: g.name,
    items: g.items.map((itemCat) => ({
      name: itemCat.name,
      brands: itemCat.brands.map((b) => ({
        name: b.name,
        items: b.rows.map((r) => ({
          sl: ++kbSl,
          code: `KB-${kbSl}`,
          name: r.name, // no subcategory suffix in brand-only mode
          unit: 'Pcs',
          qty: r.qty,
          rate: r.rate,
          value: r.value,
        })),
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
assert(!kbText.includes('Keyboard Total'), 'no item total in brand-only report');
assert(kbText.includes('Grand Total') && kbText.includes('Qty: 56'), 'grand total qty');
console.log(`wrote ${kbFile} (${(kbBuffer.length / 1024).toFixed(0)} KB)`);

// --- All categories: root -> item category -> brand ------------------
// Saiful: Accessories -> Keyboard -> brand, erokom. Rows arrive
// shuffled; groupCategoryName is the ROOT category and
// itemCategoryName the child of root, both resolved in
// stock-report.ts (leaf 'Gaming Keyboard' rolls into Keyboard). The
// same brand in different item categories/roots (Logitech in
// Keyboard and Mouse, ASUS in Component and Monitor) must stay
// separate, never merged across sections.
const allRow = (name, brandName, categoryName, itemCategoryName, groupCategoryName, qty, rate) => ({
  name,
  brandName,
  categoryName, // leaf category — context only, not a section
  itemCategoryName, // child of root
  groupCategoryName, // root category
  qty,
  value: qty * rate,
  rate,
});
const allGroups = groupStockReportRows([
  allRow('ASUS ROG Strix XG27ACS Monitor', 'ASUS', 'Gaming Monitor', 'Gaming Monitor', 'Monitor', 6, 32000),
  allRow('Logitech K120 Wired Keyboard', 'Logitech', 'Keyboard', 'Keyboard', 'Accessories', 13, 950),
  allRow('ASUS Prime B760M Motherboard', 'ASUS', 'Motherboard', 'Motherboard', 'Component', 8, 18500),
  allRow('Logitech M331 Silent Mouse', 'Logitech', 'Mouse', 'Mouse', 'Accessories', 10, 1450),
  allRow('Fantech Shikari K515 Gaming Keyboard', 'Fantech', 'Gaming Keyboard', 'Keyboard', 'Accessories', 21, 1045),
  allRow('LG UltraGear 27GP850 Monitor', 'LG', '4K Monitor', '4K Monitor', 'Monitor', 4, 42000),
  allRow('MSI B760 Tomahawk Motherboard', 'MSI', 'Motherboard', 'Motherboard', 'Component', 5, 21000),
  allRow('Razer DeathAdder V3 Mouse', 'Razer', 'Gaming Mouse', 'Mouse', 'Accessories', 7, 6500),
  allRow('ASUS TUF VG249Q Monitor', 'asus', 'Gaming Monitor', 'Gaming Monitor', 'Monitor', 3, 24000),
  allRow('Logitech G213 Prodigy Keyboard', 'logitech', 'Gaming Keyboard', 'Keyboard', 'Accessories', 6, 5900),
  allRow('Corsair Vengeance 16GB RAM', 'Corsair', 'RAM (Desktop)', 'RAM', 'Component', 20, 6500),
]);
assert.deepStrictEqual(
  allGroups.map((g) => g.name),
  ['Accessories', 'Component', 'Monitor'],
  'root categories alphabetical'
);
assert.deepStrictEqual(
  allGroups.map((g) => g.items.map((i) => i.name)),
  [
    ['Keyboard', 'Mouse'],
    ['Motherboard', 'RAM'],
    ['4K Monitor', 'Gaming Monitor'],
  ],
  'item categories alphabetical inside each root'
);
assert.deepStrictEqual(
  allGroups[0].items.map((i) => i.brands.map((b) => b.name)),
  [
    ['Fantech', 'Logitech'],
    ['Logitech', 'Razer'],
  ],
  'brands alphabetical inside each item category, same brand kept per item'
);
assert.deepStrictEqual(
  allGroups[2].items[1].brands[0].rows.map((r) => r.name),
  ['ASUS ROG Strix XG27ACS Monitor', 'ASUS TUF VG249Q Monitor'],
  'items alphabetical, brand case variants merged within item category'
);
assert.strictEqual(allGroups[0].items[0].brands[1].totalQty, 19, 'Keyboard Logitech subtotal qty');
assert.strictEqual(allGroups[0].items[0].totalQty, 40, 'Keyboard item category total qty');
assert.strictEqual(allGroups[0].items[1].totalQty, 17, 'Mouse item category total qty');
assert.strictEqual(allGroups[0].totalQty, 57, 'Accessories category total qty');
assert.strictEqual(allGroups[1].totalQty, 33, 'Component category total qty');
assert.strictEqual(
  allGroups.reduce((a, g) => a + g.totalQty, 0),
  103,
  'grand total qty across categories'
);

// Selected root (Accessories) resolves to the same shape with one
// root group: item category -> brand under Accessories.
const accGroups = groupStockReportRows(
  allGroups[0].items.flatMap((i) => i.brands.flatMap((b) => b.rows))
);
assert.strictEqual(accGroups.length, 1, 'selected root = one category section');
assert.deepStrictEqual(
  accGroups[0].items.map((i) => i.name),
  ['Keyboard', 'Mouse'],
  'selected Accessories shows Keyboard, Mouse item categories'
);

let allSl = 0;
const allData = {
  categories: allGroups.map((g) => ({
    name: g.name,
    items: g.items.map((itemCat) => ({
      name: itemCat.name,
      brands: itemCat.brands.map((b) => ({
        name: b.name,
        items: b.rows.map((r) => ({
          sl: ++allSl,
          code: `ALL-${allSl}`,
          // Leaf category as context under its item category, as the
          // route does (Gaming Keyboard under Keyboard).
          name:
            r.categoryName !== r.itemCategoryName && r.categoryName !== r.groupCategoryName
              ? `${r.name} (${r.categoryName})`
              : r.name,
          unit: 'Pcs',
          qty: r.qty,
          rate: r.rate,
          value: r.value,
        })),
      })),
    })),
  })),
  asOnLabel: '24 Dec 2026',
  branchLabel: 'All Branches',
  filterLabel: 'All products',
  printedAt: '24 Dec 2026, 12:55',
  includeSerials: false,
  includePrices: true,
  notes: [],
};
const allBuffer = await renderToBuffer(
  React.createElement(StockReportDocument, { data: allData, config })
);
const allFile = join(here, 'stock-report-all-category-brand-wise.pdf');
writeFileSync(allFile, allBuffer);
const allText = execSync(`pdftotext -layout ${allFile} -`, { encoding: 'utf8' });
const allPages = allText.split('\f').filter((p) => p.trim().length > 0);
assert.strictEqual(allPages.length, 3, 'each root category starts a fresh page');
// Page 1: Accessories -> Keyboard -> brands, then Mouse -> brands.
assert(allPages[0].includes('Category: Accessories'), 'page 1 Accessories');
assert(
  allPages[0].indexOf('Keyboard') < allPages[0].indexOf('Brand: Fantech') &&
    allPages[0].indexOf('Brand: Fantech') < allPages[0].indexOf('Brand: Logitech') &&
    allPages[0].indexOf('Keyboard Total') <
      allPages[0].indexOf('Mouse') &&
    allPages[0].indexOf('Mouse') < allPages[0].indexOf('Brand: Razer') &&
    allPages[0].indexOf('Mouse Total') <
      allPages[0].indexOf('Category Total — Accessories'),
  'page 1 hierarchy Accessories -> Keyboard/Mouse -> brand with totals in order'
);
assert(allPages[0].includes('(Gaming Keyboard)'), 'leaf context under Keyboard item');
assert(!allPages[0].includes('Category: Component'), 'no next category on page 1');
assert(allPages[1].includes('Category: Component'), 'page 2 Component');
assert(
  allPages[1].indexOf('Motherboard') < allPages[1].indexOf('Brand: ASUS') &&
    allPages[1].indexOf('Motherboard Total') <
      allPages[1].indexOf('RAM') &&
    allPages[1].indexOf('Brand: Corsair') <
      allPages[1].indexOf('RAM Total'),
  'Component hierarchy Motherboard/RAM -> brand'
);
assert(allPages[2].includes('Category: Monitor'), 'page 3 Monitor');
assert(allPages[2].includes('4K Monitor Total'), '4K Monitor item total');
assert(allPages[2].includes('Brand Subtotal — ASUS'), 'Monitor ASUS subtotal separate from Component ASUS');
assert(allPages[2].includes('Category Total — Monitor'), 'Monitor category total');
assert(allPages[2].includes('Grand Total') && allPages[2].includes('Qty: 103'), 'grand total last page');
assert(!allPages[0].includes('Grand Total') && !allPages[1].includes('Grand Total'), 'grand total only last');
console.log(`wrote ${allFile} (${(allBuffer.length / 1024).toFixed(0)} KB)`);


// Brands are not categories: brand nodes in the tree are detected so
// the dropdown hides them and grouping rolls up to the real category.
{
  const cats = [
    { id: 1, name: 'Accessories', parentId: null },
    { id: 2, name: 'Keyboard', parentId: 1 },
    { id: 3, name: 'AJAZZ', parentId: 2 },
    { id: 4, name: 'Logitech', parentId: 2 },
    { id: 5, name: 'MCHOSE', parentId: 2 }, // brand missing from brands table
    { id: 6, name: 'Gaming Keyboard', parentId: 2 },
    { id: 7, name: 'Monitor', parentId: null },
    { id: 8, name: 'Xiaomi', parentId: 7 },
    { id: 9, name: 'Gaming Monitor', parentId: 7 },
    { id: 10, name: '4K Monitor', parentId: 7 },
    { id: 11, name: 'Cable', parentId: 1 },
    { id: 12, name: 'HDMI Cable', parentId: 11 },
    { id: 13, name: 'Component', parentId: null },
    { id: 14, name: 'Motherboard', parentId: 13 },
    { id: 15, name: 'MSI (Intel)', parentId: 14 },
    { id: 16, name: 'ASUS (AMD)', parentId: 14 },
    { id: 17, name: 'Graphics Card', parentId: 13 },
    { id: 18, name: 'ZOTAC', parentId: 17 },
    { id: 19, name: 'NVIDIA', parentId: 17 },
    { id: 20, name: 'GIGABYTE', parentId: 17 },
  ];
  const brandIds = findBrandCategoryIds(cats, ['AJAZZ', 'Logitech', 'Xiaomi', 'MSI', 'ASUS', 'NVIDIA', 'Gigabyte']);
  for (const id of [3, 4, 5, 8, 15, 16, 18, 19, 20]) {
    assert(brandIds.has(id), `category ${id} is a brand node`);
  }
  for (const id of [1, 2, 6, 7, 9, 10, 11, 12, 13, 14, 17]) {
    assert(!brandIds.has(id), `category ${id} is a real category`);
  }
  console.log('brand-category detection OK');
}

// Bluetooth Speakers leak (Saiful screenshot): only 6 of its 16 brand
// children exist in the brands table, so a 50% sibling rule missed
// Ikarao/LDNIO/Monster/QCY/RECCI/SteelSeries/Thonet & Vander/TOZO.
// The 30% rule must hide every brand child while keeping the parent
// and a real subcategory sitting among the brands.
{
  const inBrandsTable = ['BWOO', 'Jiayou', 'Onikuma', 'Sony', 'Unikyy', 'Yison'];
  const missingFromBrandsTable = [
    'Ikarao', 'LDNIO', 'Monster', 'QCY', 'RECCI', 'SteelSeries',
    'Thonet & Vander', 'TOZO', 'Tribit', 'Weofly',
  ];
  const cats = [
    { id: 1, name: 'Accessories', parentId: null },
    { id: 2, name: 'Bluetooth Speakers', parentId: 1 },
    ...inBrandsTable.map((name, i) => ({ id: 10 + i, name, parentId: 2 })),
    ...missingFromBrandsTable.map((name, i) => ({ id: 20 + i, name, parentId: 2 })),
    { id: 40, name: 'Portable Speaker', parentId: 2 },
    { id: 41, name: 'Feature Phone', parentId: 1 },
    { id: 42, name: 'Nokia', parentId: 41 },
    { id: 43, name: 'Motorola', parentId: 41 },
    { id: 44, name: 'Symphony', parentId: 41 },
    { id: 45, name: 'XTRA', parentId: 41 },
  ];
  const brandIds = findBrandCategoryIds(cats, [...inBrandsTable, 'Symphony', 'XTRA']);
  for (const c of cats) {
    if (c.parentId === 2 && c.id !== 40) {
      assert(brandIds.has(c.id), `${c.name} under Bluetooth Speakers is a brand node`);
    }
  }
  for (const id of [42, 43]) assert(brandIds.has(id), `category ${id} is a brand node`);
  for (const id of [1, 2, 40, 41]) {
    assert(!brandIds.has(id), `category ${id} is a real category`);
  }
  console.log('bluetooth speakers brand detection OK');
}

// Serials by branch (Saiful): All Branches must show which serial is
// situated in which branch; a single branch needs no label.
{
  const { groupSerialsByBranch, formatSerialsByBranch } = require(
    join(outDir, 'lib/stock-report-grouping.js')
  );
  const groups = groupSerialsByBranch([
    { branchId: 3, branchName: 'Shop 2 Dhanmondi', serial: 'SN-DHA-001' },
    { branchId: 2, branchName: 'Shop 1 Uttara', serial: 'SN-UTT-001' },
    { branchId: 2, branchName: 'Shop 1 Uttara', serial: 'SN-UTT-002' },
    { branchId: 1, branchName: 'Central Main Warehouse', serial: 'SN-WH-001' },
  ]);
  assert.deepStrictEqual(
    groups.map((g) => g.branchName),
    ['Central Main Warehouse', 'Shop 1 Uttara', 'Shop 2 Dhanmondi'],
    'serial branches in branch id order'
  );
  assert.strictEqual(
    formatSerialsByBranch(groups, { labelBranches: true }),
    'Central Main Warehouse: SN-WH-001\n' +
      'Shop 1 Uttara: SN-UTT-001, SN-UTT-002\n' +
      'Shop 2 Dhanmondi: SN-DHA-001',
    'all-branches serial cell labels each branch'
  );
  assert.strictEqual(
    formatSerialsByBranch([groups[1]], { labelBranches: false }),
    'SN-UTT-001, SN-UTT-002',
    'single-branch serial cell has no label'
  );
  assert.strictEqual(
    formatSerialsByBranch(groups, { labelBranches: true, maxSerials: 2 }),
    'Central Main Warehouse: SN-WH-001\nShop 1 Uttara: SN-UTT-001, +2 more',
    'serial cap counts across branches'
  );
  assert.strictEqual(formatSerialsByBranch([], { labelBranches: true }), '—');

  const branchData = {
    categories: [
      {
        name: 'Keyboard',
        items: [
          {
            name: '',
            brands: [
              {
                name: 'Logitech',
                items: [
                  {
                    sl: 1,
                    code: 'KB-1',
                    name: 'Logitech K120 Wired Keyboard',
                    serials: formatSerialsByBranch(groups, { labelBranches: true }),
                    unit: 'Pcs',
                    qty: 4,
                    rate: 950,
                    value: 3800,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
    asOnLabel: '24 Dec 2026',
    branchLabel: 'All Branches',
    filterLabel: 'All products',
    printedAt: '24 Dec 2026, 13:10',
    includeSerials: true,
    includePrices: true,
    notes: [
      'Serial numbers are available units only, grouped by the branch each unit sits in.',
    ],
  };
  const branchBuffer = await renderToBuffer(
    React.createElement(StockReportDocument, { data: branchData, config })
  );
  const branchFile = join(here, 'stock-report-serials-by-branch.pdf');
  writeFileSync(branchFile, branchBuffer);
  const branchText = execSync(`pdftotext -layout ${branchFile} -`, { encoding: 'utf8' });
  for (const needle of [
    'Central Main Warehouse:',
    'SN-WH-001',
    'Shop 1 Uttara:',
    'SN-UTT-001',
    'SN-UTT-002',
    'Shop 2 Dhanmondi:',
    'SN-DHA-001',
  ]) {
    assert(branchText.includes(needle), `branch serial sample contains ${needle}`);
  }
  assert(
    branchText.indexOf('Shop 1 Uttara:') < branchText.indexOf('Shop 2 Dhanmondi:'),
    'branch serial lines in branch order'
  );
  console.log(`wrote ${branchFile} (${(branchBuffer.length / 1024).toFixed(0)} KB)`);
  console.log('serials by branch OK');
}

console.log('ALL STOCK REPORT TESTS PASS');
