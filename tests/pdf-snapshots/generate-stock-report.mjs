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
assert(p2.includes('Gaming Monitor (continued)'), 'page 2 item continued bar');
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
// Every item category starts on a fresh page with a new full header
// (Saiful: Bluetooth Headphone never mid-page): Accessories Keyboard,
// Accessories Mouse, Component Motherboard, Component RAM, Monitor
// 4K Monitor, Monitor Gaming Monitor = 6 pages.
assert.strictEqual(allPages.length, 6, 'each item category starts a fresh page');
const itemPages = [
  ['Accessories', 'Keyboard'],
  ['Accessories', 'Mouse'],
  ['Component', 'Motherboard'],
  ['Component', 'RAM'],
  ['Monitor', '4K Monitor'],
  ['Monitor', 'Gaming Monitor'],
];
itemPages.forEach(([cat, itemName], i) => {
  const page = allPages[i];
  assert(page.includes('Stock Report (Category, Item & Brand Wise)'), `full header title on ${itemName} first page`);
  assert(page.includes('As on:') && page.includes('Mobile:'), `full header meta on ${itemName} first page`);
  assert(page.includes(`Category: ${cat}`) && !page.includes('(continued)'), `category bar on ${itemName} page`);
  assert(page.includes(itemName), `item heading on its own page: ${itemName}`);
  assert(page.includes(`${itemName} Total`), `item total ends ${itemName} pages`);
  // No other item category heading/total shares this page.
  for (const [, other] of itemPages) {
    if (other !== itemName) {
      assert(!page.includes(`${other} Total`), `${other} total not on ${itemName} page`);
    }
  }
});
// Page 1: Accessories -> Keyboard -> brands only (Mouse is page 2).
assert(
  allPages[0].indexOf('Keyboard') < allPages[0].indexOf('Brand: Fantech') &&
    allPages[0].indexOf('Brand: Fantech') < allPages[0].indexOf('Brand: Logitech') &&
    allPages[0].indexOf('Brand: Logitech') < allPages[0].indexOf('Keyboard Total'),
  'page 1 hierarchy Accessories -> Keyboard -> brand with total in order'
);
assert(allPages[0].includes('(Gaming Keyboard)'), 'leaf context under Keyboard item');
assert(!allPages[0].includes('Category Total — Accessories'), 'category total after last item, not page 1');
assert(allPages[1].includes('Brand: Razer'), 'Mouse brands on Mouse page');
assert(allPages[1].includes('Category Total — Accessories'), 'Accessories total after Mouse (last item)');
assert(
  allPages[2].indexOf('Motherboard') < allPages[2].indexOf('Brand: ASUS'),
  'Component -> Motherboard -> brand'
);
assert(allPages[3].includes('Brand: Corsair'), 'RAM brands on RAM page');
assert(allPages[3].includes('Category Total — Component'), 'Component total after RAM (last item)');
assert(allPages[5].includes('Brand Subtotal — ASUS'), 'Monitor ASUS subtotal separate from Component ASUS');
assert(allPages[5].includes('Category Total — Monitor'), 'Monitor category total');
assert(allPages[5].includes('Grand Total') && allPages[5].includes('Qty: 103'), 'grand total last page');
assert(
  allPages.slice(0, 5).every((p) => !p.includes('Grand Total')),
  'grand total only last'
);
console.log(`wrote ${allFile} (${(allBuffer.length / 1024).toFixed(0)} KB)`);


// Item category new page (Saiful screenshot): Bluetooth Headphone
// must start on a fresh page with a new full header, not mid-page
// after Bluetooth Adapter. A long item category flows to continued
// pages (continued bars only), then the next item category starts
// fresh again with the full header.
{
  let btSl = 0;
  const btItem = (name, qty, rate) => ({
    sl: ++btSl, code: `BT-${btSl}`, name, unit: 'Pcs', qty, rate, value: qty * rate,
  });
  const btData = {
    categories: [
      {
        name: 'Accessories',
        items: [
          {
            name: 'Bluetooth Adapter',
            brands: [{ name: 'TP-Link', items: [btItem('TP-Link UB500 Bluetooth Adapter', 9, 950)] }],
          },
          {
            name: 'Bluetooth Headphone',
            brands: [
              {
                name: 'ACEFAST',
                items: Array.from({ length: 40 }, (_, i) =>
                  btItem(`ACEFAST Bluetooth Headphone Model ${i + 1}`, 6, 2450)
                ),
              },
              { name: 'QCY', items: [btItem('QCY T13 Bluetooth Headphone', 14, 1850)] },
            ],
          },
          {
            name: 'Bluetooth Speaker',
            brands: [{ name: 'QCY', items: [btItem('QCY SP7 Bluetooth Speaker', 5, 3200)] }],
          },
        ],
      },
    ],
    asOnLabel: '24 Dec 2026',
    branchLabel: 'All Branches',
    filterLabel: 'All products',
    printedAt: '24 Dec 2026, 13:21',
    includeSerials: false,
    includePrices: true,
    notes: [],
  };
  const btBuffer = await renderToBuffer(
    React.createElement(StockReportDocument, { data: btData, config })
  );
  const btFile = join(here, 'stock-report-item-new-page.pdf');
  writeFileSync(btFile, btBuffer);
  const btPages = execSync(`pdftotext -layout ${btFile} -`, { encoding: 'utf8' })
    .split('\f')
    .filter((p) => p.trim().length > 0);
  // Adapter 1 page + Headphone flows (2 pages) + Speaker 1 page.
  assert.strictEqual(btPages.length, 4, 'adapter + headphone x2 + speaker pages');
  assert(btPages[0].includes('Bluetooth Adapter') && btPages[0].includes('Bluetooth Adapter Total'), 'adapter own page');
  assert(!btPages[0].includes('Bluetooth Headphone'), 'headphone not mid-page after adapter');
  assert(
    btPages[1].includes('Stock Report (Category, Item & Brand Wise)') &&
      btPages[1].includes('Category: Accessories') &&
      btPages[1].includes('Bluetooth Headphone') &&
      btPages[1].includes('Brand: ACEFAST'),
    'headphone fresh page with full header + category/item bars'
  );
  assert(!btPages[1].includes('(continued)'), 'headphone first page not continued');
  assert(
    btPages[2].includes('Category: Accessories (continued)') &&
      btPages[2].includes('Bluetooth Headphone (continued)'),
    'headphone continued page bars'
  );
  assert(
    !btPages[2].includes('Stock Report (Category, Item & Brand Wise)'),
    'no full header on continued page'
  );
  assert(btPages[2].includes('Bluetooth Headphone Total'), 'item total ends headphone pages');
  assert(
    btPages[3].includes('Stock Report (Category, Item & Brand Wise)') &&
      btPages[3].includes('Bluetooth Speaker') &&
      btPages[3].includes('Category Total — Accessories') &&
      btPages[3].includes('Grand Total'),
    'speaker fresh page, category + grand totals last'
  );
  console.log(`wrote ${btFile} (${(btBuffer.length / 1024).toFixed(0)} KB)`);
  console.log('item category new page OK');
}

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

// Serials by branch (Saiful): which serial is situated in which
// branch; a single branch needs no label. All Branches then became a
// separate column for each branch (below).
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

  // Separate column for each branch (Saiful): All Branches prints
  // Sl. | Item Name | Central Main Warehouse | Shop 1 (Uttara
  // Flagship) | Shop 2 (Dhanmondi Branch) | Unit | Total Qty | Rate |
  // Stock Value. Branch cell = that branch qty with its serials in
  // small text under it (long lists wrap inside the column); no
  // separate Serial Numbers column. Subtotals align per branch.
  const branchColumns = [
    { id: 1, name: 'Central Main Warehouse' },
    { id: 2, name: 'Shop 1 (Uttara Flagship)' },
    { id: 3, name: 'Shop 2 (Dhanmondi Branch)' },
  ];
  const serialList = (prefix, n) =>
    Array.from({ length: n }, (_, i) => `${prefix}-${String(i + 1).padStart(3, '0')}`).join(', ');
  const branchItem = (sl, code, name, cells, rate) => ({
    sl,
    code,
    name,
    branchCells: cells.map(([qty, serials]) => ({ qty, serials })),
    unit: 'Pcs',
    qty: cells.reduce((a, c) => a + c[0], 0),
    rate,
    value: cells.reduce((a, c) => a + c[0], 0) * rate,
  });
  const branchData = {
    categories: [
      {
        name: 'Accessories',
        items: [
          {
            name: 'Mouse',
            brands: [
              {
                name: 'Logitech',
                items: [
                  branchItem(1, 'MS-1', 'Logitech M331 Silent Mouse', [
                    [5, serialList('SN-WH', 5)],
                    [7, serialList('SN-UTT', 7)],
                    [5, serialList('SN-DHA', 5)],
                  ], 1450),
                  branchItem(2, 'MS-2', 'Logitech G304 Wireless Mouse', [
                    [2, serialList('SN-WH', 2)],
                    [3, serialList('SN-UTT', 3)],
                    [1, serialList('SN-DHA', 1)],
                  ], 3900),
                ],
              },
              {
                name: 'Razer',
                items: [
                  // Long serial lists: 30 / 25 / 20 in narrow columns.
                  branchItem(3, 'MS-3', 'Razer DeathAdder V3 Mouse', [
                    [30, serialList('SN-WH', 30)],
                    [25, serialList('SN-UTT', 25)],
                    [20, serialList('SN-DHA', 20)],
                  ], 6500),
                  branchItem(4, 'MS-4', 'Razer Viper Mini Mouse', [
                    [0, undefined],
                    [4, serialList('SN-UTT', 4)],
                    [0, undefined],
                  ], 3200),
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
    printedAt: '24 Dec 2026, 13:13',
    includeSerials: true,
    includePrices: true,
    branchColumns,
    notes: [
      'Each branch has its own column (RMA hub excluded); Total Qty is the sum across branches.',
      'Serial numbers are available units only, printed under the qty of the branch each unit sits in; max 30 printed per branch.',
    ],
  };
  const branchBuffer = await renderToBuffer(
    React.createElement(StockReportDocument, { data: branchData, config })
  );
  const branchFile = join(here, 'stock-report-branch-columns.pdf');
  writeFileSync(branchFile, branchBuffer);
  const branchText = execSync(`pdftotext -layout ${branchFile} -`, { encoding: 'utf8' });
  const branchPages = branchText.split('\f').filter((pg) => pg.trim().length > 0);
  assert(branchPages.length <= 2, 'branch columns sample fits A4 portrait (long serial rows may flow to a continued page)');
  if (branchPages.length > 1) {
    assert(branchPages[1].includes('Category: Accessories (continued)'), 'continued bar repeats');
    assert(branchPages[1].includes('Central Main') && branchPages[1].includes('Total Qty'), 'branch headings repeat on continued page');
  }
  for (const needle of [
    'Central Main',
    'Warehouse',
    'Shop 1 (Uttara',
    'Flagship)',
    'Shop 2',
    '(Dhanmondi',
    'Branch)',
    'Total Qty',
    'Rate',
    'Stock Value',
    'SN-WH-030', // long warehouse serial list wraps in its column
    'SN-UTT-025',
    'SN-DHA-020',
    'Grand Total',
  ]) {
    assert(branchText.includes(needle), `branch columns sample contains ${needle}`);
  }
  assert(!branchText.includes('Serial Numbers'), 'no separate serial column in branch mode');
  assert(!branchText.includes('CORENIX RMA'), 'RMA hub has no column');
  // Branch headers left to right: Warehouse, Shop 1, Shop 2, Total Qty.
  const headingLine =
    branchText.split('\n').find((l) => l.includes('Sl.') && l.includes('Item Name')) || '';
  assert(
    headingLine.indexOf('Central Main') < headingLine.indexOf('Shop 1 (Uttara') &&
      headingLine.indexOf('Shop 1 (Uttara') < headingLine.indexOf('Shop 2') &&
      headingLine.indexOf('Shop 2') < headingLine.indexOf('Total Qty'),
    'branch columns in branch order before Total Qty'
  );
  // Subtotal rows align per branch: Logitech 7/10/6 = 23, Razer
  // 30/29/20 = 79, Mouse/Category/Grand 37/39/26 = 102.
  const lineWith = (label) =>
    branchText.split('\n').find((l) => l.includes(label)) || '';
  assert(/7\s+10\s+6\s+23\b/.test(lineWith('Brand Subtotal — Logitech')), 'Logitech branch subtotal aligned');
  assert(/30\s+29\s+20\s+79\b/.test(lineWith('Brand Subtotal — Razer')), 'Razer branch subtotal aligned');
  assert(/37\s+39\s+26\s+102\b/.test(lineWith('Mouse Total')), 'item total branch sums aligned');
  assert(/37\s+39\s+26\s+102\b/.test(lineWith('Category Total —')), 'category total branch sums aligned');
  assert(/37\s+39\s+26\s+102\b/.test(lineWith('Grand Total')), 'grand total branch sums aligned');
  console.log(`wrote ${branchFile} (${(branchBuffer.length / 1024).toFixed(0)} KB)`);

  // Prices toggle off: branch columns stay, Rate/Stock Value go.
  const noPriceBuffer = await renderToBuffer(
    React.createElement(StockReportDocument, {
      data: { ...branchData, includeSerials: false, includePrices: false, notes: [] },
      config,
    })
  );
  const noPriceFile = join(here, 'stock-report-branch-columns-no-prices.pdf');
  writeFileSync(noPriceFile, noPriceBuffer);
  const noPriceText = execSync(`pdftotext -layout ${noPriceFile} -`, { encoding: 'utf8' });
  assert(noPriceText.includes('Central Main') && noPriceText.includes('Total Qty'), 'branch columns without prices');
  assert(!noPriceText.includes('Rate') && !noPriceText.includes('Stock Value'), 'rate/value hidden');
  assert(!noPriceText.includes('SN-WH-001'), 'serials hidden when toggle off');
  assert(/37\s+39\s+26\s+102\b/.test(noPriceText.split('\n').find((l) => l.includes('Grand Total')) || ''), 'grand branch sums without prices');
  console.log(`wrote ${noPriceFile} (${(noPriceBuffer.length / 1024).toFixed(0)} KB)`);
  console.log('branch columns OK');
}

// Grouping carries per-branch totals for preview/PDF subtotal rows.
{
  const { branchQtyOf } = require(join(outDir, 'lib/stock-report-grouping.js'));
  const row = (name, brandName, branchQty) => ({
    name,
    brandName,
    groupCategoryName: 'Accessories',
    itemCategoryName: 'Mouse',
    qty: branchQty.reduce((a, b) => a + b.qty, 0),
    value: 0,
    branchQty,
  });
  const groups = groupStockReportRows([
    row('Logitech M331', 'Logitech', [
      { branchId: 1, qty: 5 },
      { branchId: 2, qty: 7 },
      { branchId: 3, qty: 5 },
    ]),
    row('Logitech G304', 'Logitech', [
      { branchId: 2, qty: 3 },
      { branchId: 3, qty: 1 },
    ]),
    row('Razer DeathAdder', 'Razer', [
      { branchId: 1, qty: 30 },
      { branchId: 2, qty: 25 },
      { branchId: 3, qty: 20 },
    ]),
  ]);
  const mouse = groups[0].items[0];
  assert.deepStrictEqual(
    mouse.brands[0].totalBranchQty,
    [
      { branchId: 1, qty: 5 },
      { branchId: 2, qty: 10 },
      { branchId: 3, qty: 6 },
    ],
    'brand branch subtotal (missing branch counts as absent)'
  );
  assert.strictEqual(branchQtyOf(mouse.brands[0].totalBranchQty, 1), 5);
  assert.strictEqual(branchQtyOf(mouse.brands[0].totalBranchQty, 99), 0, 'unknown branch qty 0');
  assert.deepStrictEqual(
    mouse.totalBranchQty.map((b) => b.qty),
    [35, 35, 26],
    'item category branch totals'
  );
  assert.deepStrictEqual(
    groups[0].totalBranchQty.map((b) => b.qty),
    [35, 35, 26],
    'category branch totals'
  );
  assert.strictEqual(
    groups[0].totalBranchQty.reduce((a, b) => a + b.qty, 0),
    groups[0].totalQty,
    'branch columns sum to total qty'
  );
  console.log('branch grouping totals OK');
}

console.log('ALL STOCK REPORT TESTS PASS');
