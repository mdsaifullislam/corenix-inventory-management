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
const item = (name, code, opening, inn, out, rate) => {
  const closing = opening + inn - out;
  sl += 1;
  return {
    sl,
    code,
    name,
    unit: 'Pcs',
    openingQty: opening,
    inQty: inn,
    outQty: out,
    closingQty: closing,
    rate,
    value: closing * rate,
  };
};

// Category 1 (Monitor): 2 brands, long enough to span pages.
const monitorAsus = Array.from({ length: 30 }, (_, i) =>
  item(`ASUS Monitor Model ${i + 1} 27 Inch IPS (4K Monitor)`, `ST-40${500 + i}`, 10, 2, 1, 32500)
);
const monitorLg = Array.from({ length: 25 }, (_, i) =>
  item(`LG Monitor Model ${i + 1} 24 Inch FHD`, `ST-20${600 + i}`, 8, 0, 3, 21500)
);
// Category 2 (Keyboard): 2 brands, short.
const kbFantech = [item('Fantech Shikari K515 Gaming Keyboard', 'ST-33044', 20, 5, 4, 1045)];
const kbLogitech = [item('Logitech K120 Wired Keyboard', 'ST-11022', 15, 0, 2, 950)];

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
  periodLabel: '01 Dec 2026 to 21 Dec 2026',
  asOnLabel: '21 Dec 2026',
  branchLabel: 'All Branches',
  filterLabel: 'In stock only',
  printedAt: '21 Dec 2026, 19:35',
  includeSerials: false,
  includePrices: true,
  notes: ['Opening / In / Out are from stock movement history for the period.'],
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
for (const [i, page] of pagesText.entries()) {
  assert(page.includes('Stock Report (Category & Brand Wise)'), `title on page ${i + 1}`);
  assert(page.includes('Opening') && page.includes('Closing') && page.includes('Stock Value'), `columns on page ${i + 1}`);
  assert(page.includes(`Page ${i + 1} of ${pagesText.length}`), `footer on page ${i + 1}`);
  assert(page.includes('Printed:'), `printed time on page ${i + 1}`);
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

console.log('ALL STOCK REPORT TESTS PASS');
