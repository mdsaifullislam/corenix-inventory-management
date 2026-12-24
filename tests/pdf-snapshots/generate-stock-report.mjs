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
    ).join('    '),
    unit: 'Pcs',
    qty,
    warehouseQty: 2,
    warranty: '1095',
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
  asOnLabel: '21-Dec-2026 07:35:00 PM',
  branchLabel: 'All Branches',
  filterLabel: 'In stock only',
  printedAt: '21-Dec-2026 07:35:00 PM',
  printedBy: 'Fahim',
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
  // Photo columns exactly.
  assert(page.includes('Product') && page.includes('Quantity') && page.includes('Unit') && page.includes('Ware') && page.includes('Warranty'), `photo columns on page ${i + 1}`);
  assert(!page.includes('Item Name') && !page.includes('Serial Numbers') && !page.includes('Total Qty') && !page.includes('Sl.'), `no old columns on page ${i + 1}`);
  assert(page.includes(`Page : ${i + 1} of ${pagesText.length}`), `footer page on page ${i + 1}`);
  assert(page.includes('Print Date :') && page.includes('By : Fahim'), `footer print date/by on page ${i + 1}`);
  if (firstPages.has(i)) {
    assert(page.includes('Current Stock') && page.includes('Group And Brand Wise Detail'), `title block on first page ${i + 1}`);
    assert(page.includes('Unit Level : Primary') && page.includes('As On 21-Dec-2026'), `unit level/as on first page ${i + 1}`);
    assert(page.includes('Phone :'), `shop header on first page ${i + 1}`);
    assert(page.includes('All Branches - Stock Qty. #'), `branch bar on first page ${i + 1}`);
  } else {
    assert(page.includes('Monitor (continued) - Stock Qty. #'), `continued bar on page ${i + 1}`);
    assert(!page.includes('Current Stock'), `no header box on continued page ${i + 1}`);
    assert(!page.includes('Phone :'), `no shop header on continued page ${i + 1}`);
  }
}
assert(p1.includes('Monitor - Stock Qty. #') && p1.includes('Gaming Monitor - Stock Qty. #'), 'page 1 category/item bars with qty');
assert(p1.includes('ASUS - Stock Qty. #'), 'page 1 brand bar with qty');
assert(p1.includes('Serial No(s) :'), 'serial label under product');
assert(p1.includes('SN-ST-40500-001'), 'serials under product name');
assert(p1.includes('11.00') && p1.includes('PCS') && p1.includes('1095'), 'qty 2 decimals, PCS, warranty days');
assert(p2.includes('Gaming Monitor (continued) - Stock Qty. #'), 'page 2 item continued bar');
assert(last.includes('Keyboard - Stock Qty. #'), 'last page keyboard bar');
assert(last.includes('Fantech - Stock Qty. #') && last.includes('Logitech - Stock Qty. #'), 'keyboard brand bars');
assert(!last.includes('Keyboard Total'), 'no item total row in photo style');
assert(last.includes('Grand Total'), 'grand total on last page (prices on)');
assert(!p1.includes('Grand Total'), 'no grand total on page 1');
assert(last.includes('৳'), 'taka sign renders');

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
          warranty: '365',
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
assert(kbText.includes('Keyboard - Stock Qty. # 56.00 PCS'), 'keyboard bar with qty');
assert(
  kbText.indexOf('Fantech - Stock Qty. # 30.00 PCS') < kbText.indexOf('Logitech - Stock Qty. #') &&
    kbText.indexOf('Logitech - Stock Qty. #') < kbText.indexOf('Razer - Stock Qty. #'),
  'brand bars in alphabetical order with qty'
);
assert(!kbText.includes('Gaming Keyboard)') && !kbText.includes('Wired Keyboard)'), 'no subcategory suffixes');
assert(kbText.includes('Grand Total') && kbText.includes('Qty: 56.00 PCS'), 'grand total qty');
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
          warranty: 'Product Life Time',
          qty: r.qty,
          rate: r.rate,
          value: r.value,
        })),
      })),
    })),
  })),
  asOnLabel: '24-Dec-2026 12:55:00 PM',
  branchLabel: 'All Branches',
  filterLabel: 'All products',
  printedAt: '24-Dec-2026 12:55:00 PM',
  printedBy: 'Saiful',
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
  assert(page.includes('Current Stock') && page.includes('Group And Brand Wise Detail'), `full header on ${itemName} first page`);
  assert(page.includes('All Branches - Stock Qty. # 103.00 PCS'), `branch bar grand qty on ${itemName} page`);
  assert(page.includes(`${cat} - Stock Qty. #`), `category bar on ${itemName} page`);
  assert(page.includes(`${itemName} - Stock Qty. #`), `item bar on its own page: ${itemName}`);
  for (const [, other] of itemPages) {
    if (other !== itemName) {
      assert(!page.includes(`${other} - Stock Qty. #`), `${other} bar not on ${itemName} page`);
    }
  }
});
assert(
  allPages[0].indexOf('Keyboard - Stock Qty.') < allPages[0].indexOf('Fantech - Stock Qty.') &&
    allPages[0].indexOf('Fantech - Stock Qty.') < allPages[0].indexOf('Logitech - Stock Qty.'),
  'page 1 hierarchy Accessories -> Keyboard -> brand bars in order'
);
assert(allPages[0].includes('(Gaming') && allPages[0].includes('Keyboard)'), 'leaf context under Keyboard item');
assert(allPages[1].includes('Razer - Stock Qty. #'), 'Mouse brands on Mouse page');
assert(
  allPages[2].indexOf('Motherboard - Stock Qty.') < allPages[2].indexOf('ASUS - Stock Qty.'),
  'Component -> Motherboard -> brand'
);
assert(allPages[3].includes('Corsair - Stock Qty. #'), 'RAM brands on RAM page');
assert(allPages[3].includes('Product Life'), 'lifetime warranty prints');
assert(allPages[5].includes('Grand Total') && allPages[5].includes('Qty: 103.00 PCS'), 'grand total last page');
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
    sl: ++btSl, code: `BT-${btSl}`, name, unit: 'Pcs', warranty: '365', qty, rate, value: qty * rate,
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
    printedAt: '24-Dec-2026 01:21:00 PM',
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
  // Adapter 1 page + Headphone flows (3 pages, photo header) + Speaker 1.
  assert.strictEqual(btPages.length, 5, 'adapter + headphone x3 + speaker pages');
  assert(btPages[0].includes('Bluetooth Adapter - Stock Qty. #'), 'adapter own page bar');
  assert(!btPages[0].includes('Bluetooth Headphone - Stock Qty.'), 'headphone not mid-page after adapter');
  assert(
    btPages[1].includes('Current Stock') &&
      btPages[1].includes('Accessories - Stock Qty. #') &&
      btPages[1].includes('Bluetooth Headphone - Stock Qty. #') &&
      btPages[1].includes('ACEFAST - Stock Qty. #'),
    'headphone fresh page with full header + bars'
  );
  assert(!btPages[1].includes('(continued)'), 'headphone first page not continued');
  assert(
    btPages[2].includes('Accessories (continued) - Stock Qty. #') &&
      btPages[2].includes('Bluetooth Headphone (continued) - Stock Qty. #') &&
      btPages[2].includes('Warranty'),
    'headphone continued page bars + columns'
  );
  assert(!btPages[2].includes('Current Stock'), 'no header box on continued page');
  assert(
    btPages[4].includes('Current Stock') &&
      btPages[4].includes('Bluetooth Speaker - Stock Qty. #') &&
      btPages[4].includes('Grand Total'),
    'speaker fresh page, grand total last'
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

  // Photo style All Branches: Product | Quantity | Unit Type |
  // Ware House | Warranty Day(s). Serials under the product name,
  // branch-labelled compactly; Ware House = warehouse qty only.
  const photoItem = (sl, code, name, qty, warehouseQty, warranty, serials, rate) => ({
    sl, code, name, serials, unit: 'Pcs', qty, warehouseQty, warranty,
    rate, value: qty * rate,
  });
  const photoData = {
    categories: [
      {
        name: 'Component',
        items: [
          {
            name: 'Ram',
            brands: [
              {
                name: 'Acer',
                items: [
                  photoItem(1, 'RAM-1', 'Acer Predator Vesta II 16GB 6000MHz DDR5 RGB Gaming RAM (Black)', 2, 0, 'Product Life Time',
                    'Shop 1: PBG32427020851    PBG32427020852', 6500),
                ],
              },
              {
                name: 'Adata',
                items: [
                  photoItem(2, 'RAM-2', 'Adata 8Gb 2666bus Laptop Ram(Original)', 4, 1, '1095',
                    'Warehouse: 2I3900265270\nShop 1: 2I3900265271    2I3900265245\nShop 2: 2I3900265247', 2400),
                  photoItem(3, 'RAM-3', 'Adata DDR3 1600 Bus Laptop Ram.', 1, 0, '365',
                    'Shop 2: 202374662', 1500),
                ],
              },
            ],
          },
        ],
      },
    ],
    asOnLabel: '24-Dec-2026 01:29:47 PM',
    branchLabel: 'All Branches',
    filterLabel: 'All products',
    printedAt: '24-Dec-2026 01:29:47 PM',
    printedBy: 'Fahim',
    includeSerials: true,
    includePrices: false,
    notes: [],
  };
  const photoBuffer = await renderToBuffer(
    React.createElement(StockReportDocument, { data: photoData, config })
  );
  const photoFile = join(here, 'stock-report-photo-style.pdf');
  writeFileSync(photoFile, photoBuffer);
  const photoText = execSync(`pdftotext -layout ${photoFile} -`, { encoding: 'utf8' });
  for (const needle of [
    'Current Stock',
    'Group And Brand Wise Detail',
    'Unit Level : Primary',
    'As On 24-Dec-2026 01:29:47 PM',
    'Phone :',
    'All Branches - Stock Qty. # 7.00 PCS',
    'Component - Stock Qty. # 7.00 PCS',
    'Ram - Stock Qty. # 7.00 PCS',
    'Acer - Stock Qty. # 2.00 PCS',
    'Adata - Stock Qty. # 5.00 PCS',
    'Product',
    'Quantity',
    'Unit',
    'Ware',
    'Warranty',
    'Serial No(s) :',
    'PBG32427020851',
    'Warehouse:',
    '2I3900265270',
    '2.00',
    '4.00',
    '1.00',
    'PCS',
    'Product Life',
    '1095',
    '365',
    'Print Date : 24-Dec-2026 01:29:47 PM',
    'By : Fahim',
    'Page : 1 of 1',
  ]) {
    assert(photoText.includes(needle), `photo style sample contains ${needle}`);
  }
  assert(!photoText.includes('Rate') && !photoText.includes('Stock Value'), 'no price columns when toggle off');
  assert(!photoText.includes('Grand Total'), 'no grand total row without prices (bars carry qty)');
  assert(!photoText.includes('Central Main Warehouse'), 'no branch columns in photo style');
  // Column order left to right.
  const headingLine =
    photoText.split('\n').find((l) => l.includes('Product') && l.includes('Quantity')) || '';
  assert(
    headingLine.indexOf('Product') < headingLine.indexOf('Quantity') &&
      headingLine.indexOf('Quantity') < headingLine.indexOf('Unit') &&
      headingLine.indexOf('Unit') < headingLine.indexOf('Ware') &&
      headingLine.indexOf('Ware') < headingLine.indexOf('Warranty'),
    'photo columns in order'
  );
  console.log(`wrote ${photoFile} (${(photoBuffer.length / 1024).toFixed(0)} KB)`);

  // Prices toggle on: Rate | Stock Value appended after Warranty.
  const pricedBuffer = await renderToBuffer(
    React.createElement(StockReportDocument, {
      data: { ...photoData, includeSerials: false, includePrices: true },
      config,
    })
  );
  const pricedText = execSync(
    `pdftotext -layout - -`,
    { input: pricedBuffer, encoding: 'utf8' }
  );
  assert(pricedText.includes('Rate') && pricedText.includes('Stock Value'), 'price columns appended');
  assert(pricedText.includes('Grand Total') && pricedText.includes('Qty: 7.00 PCS'), 'grand total with prices');
  assert(!pricedText.includes('Serial No(s)'), 'serials hidden when toggle off');
  console.log('photo style OK');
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

// Warranty Day(s) conversion from free-text warranty_period.
{
  const { formatWarrantyDays, shortBranchLabel, formatSerialsByBranch } = require(
    join(outDir, 'lib/stock-report-grouping.js')
  );
  const cases = [
    ['Lifetime Warranty', 'Product Life Time'],
    ['Life Time Warranty', 'Product Life Time'],
    ['Limited Lifetime Warranty', 'Product Life Time'],
    ['1 Year Official Warranty', '365'],
    ['03 years Service Warranty (No parts warranty)', '1095'],
    ['6 Months Warranty', '180'],
    ['07 Days Brand warranty.', '7'],
    ['No Warranty', '0'],
    ['(No parts warranty)', '0'],
    ['HPE 3Y Tech Care Basic Service', '1095'],
    ['One-year Apple warranty', '365'],
    ['36 Months', '1080'],
    ['', ''],
    [null, ''],
    ['Official Warranty', ''],
  ];
  for (const [raw, expected] of cases) {
    assert.strictEqual(formatWarrantyDays(raw), expected, `warranty ${raw}`);
  }
  assert.strictEqual(shortBranchLabel('Central Main Warehouse'), 'Warehouse');
  assert.strictEqual(shortBranchLabel('Shop 1 (Uttara Flagship)'), 'Shop 1');
  assert.strictEqual(
    formatSerialsByBranch(
      [
        { branchId: 1, branchName: 'Central Main Warehouse', serials: ['A1'] },
        { branchId: 2, branchName: 'Shop 1 (Uttara Flagship)', serials: ['B1', 'B2'] },
      ],
      { labelBranches: true, spaced: true, shortLabels: true }
    ),
    'Warehouse: A1\nShop 1: B1    B2',
    'photo serial lines spaced with short branch labels'
  );
  console.log('warranty conversion OK');
}

console.log('ALL STOCK REPORT TESTS PASS');
