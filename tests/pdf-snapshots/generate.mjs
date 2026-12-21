/**
 * Visual tests for the PC Builder PDF quote.
 * Renders sample builds (3 / 12 / 30 rows + missing price) to PDF files
 * in this folder. No test runner, no extra deps: compiles the quote
 * template with the project's tsc, then renders with @react-pdf/renderer.
 *
 * Run:  node tests/pdf-snapshots/generate.mjs
 */
import assert from 'node:assert';
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const outDir = mkdtempSync(join(tmpdir(), 'bytex-quote-tests-'));

execSync(
  `npx tsc ${join(root, 'src/components/quote/QuoteDocument.tsx')} ${join(root, 'src/lib/quote-config.ts')} ` +
    `--outDir ${outDir} --rootDir ${join(root, 'src')} --module commonjs --target es2022 ` +
    `--moduleResolution node10 --jsx react --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: root }
);

process.env.NODE_PATH = join(root, 'node_modules');
Module._initPaths();
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToBuffer } = require('@react-pdf/renderer');
const QuoteDocument = require(join(outDir, 'components/quote/QuoteDocument.js')).default;
const { quoteConfig } = require(join(outDir, 'lib/quote-config.js'));

const config = { ...quoteConfig, shopName: 'Bytex' };
const base = {
  quoteNumber: 'PIT-20261221-0001',
  date: '21 Dec 2026',
  validUntil: '24 Dec 2026',
  customer: { name: 'Test Customer', phone: '+880 1XXX-XXXXXX', email: 'customer@example.com' },
  config,
};

const catalog = [
  ['Processor', 'AMD Ryzen 7 9700X 8-Core 16-Thread AM5 Processor', 26500],
  ['Motherboard', 'MSI B650M Gaming Plus WiFi DDR5 AM5 Motherboard', 18900],
  ['RAM', 'Kingston FURY Beast RGB 16GB DDR5 6000MHz Desktop RAM', 27500],
  ['Graphics Card', 'MSI GeForce RTX 5070 12G DOCTOR DOOM EDITION OC 12GB GDDR7', 119000],
  ['Storage', 'WD Blue SN5000 1TB PCIe Gen4 NVMe M.2 SSD', 17500],
  ['Power Supply', 'Corsair RM750e 750W 80 Plus Gold Fully Modular PSU', 13500],
  ['Casing', 'Montech AIR 100 ARGB Micro-ATX Gaming Case with 4 Fans', 6500],
  ['CPU Cooler', 'DeepCool AK400 Digital ARGB Single Tower Air Cooler', 4200],
  ['Monitor', 'MSI G274F 27" FHD 180Hz Rapid IPS Gaming Monitor', 28900],
  ['Keyboard', 'Fantech Shikari K515 RGB Membrane Gaming Keyboard', 950],
  ['Mouse', 'Logitech G304 Lightspeed Wireless Gaming Mouse', 3900],
  ['UPS', 'Prolink PRO1201SFC 1200VA Offline UPS with AVR', 7800],
];
const item = ([component, productName, unitPrice], qty = 1) => ({ component, productName, unitPrice, qty });

const cases = [
  ['quote-3-rows.pdf', { ...base, items: catalog.slice(0, 3).map((c) => item(c)) }],
  ['quote-12-rows.pdf', {
    ...base,
    items: catalog.map((c) => item(c)),
    discount: 2000,
    delivery: 500,
    compatibilityNote: 'Estimated build power: 520W. Recommended PSU: 750W or higher.',
  }],
  ['quote-30-rows.pdf', {
    ...base,
    items: Array.from({ length: 30 }, (_, i) => item(catalog[i % catalog.length], (i % 3) + 1)),
  }],
  ['quote-missing-price.pdf', {
    ...base,
    customer: undefined,
    items: [
      item(catalog[0]),
      { component: 'Graphics Card', productName: 'ASUS ROG Astral GeForce RTX 5090 32GB GDDR7 OC Edition', unitPrice: null, qty: 1 },
      item(catalog[4]),
    ],
  }],
];

function pageCount(pdf) {
  const text = pdf.toString('latin1');
  const counts = [...text.matchAll(/\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
  return counts.length ? Math.max(...counts) : (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
}

let failed = 0;
for (const [file, data] of cases) {
  try {
    const buffer = await renderToBuffer(React.createElement(QuoteDocument, { data }));
    writeFileSync(join(here, file), buffer);
    const pages = pageCount(buffer);
    assert.ok(buffer.length > 5000, 'PDF suspiciously small');
    assert.ok(pages >= 1, 'no pages');
    if (file.includes('30-rows')) assert.ok(pages >= 2, `30 rows should span pages, got ${pages}`);
    // Embedded font check: subset font names appear in the PDF.
    const raw = readFileSync(join(here, file)).toString('latin1');
    assert.ok(/Inter|NotoSansBengali/.test(raw), 'embedded quote fonts not found in PDF');
    console.log(`ok - ${file}: ${pages} page(s), ${buffer.length} bytes`);
  } catch (e) {
    failed++;
    console.error(`FAIL - ${file}: ${e.message}`);
  }
}
if (failed) process.exit(1);
console.log('All PDF snapshot cases passed.');
