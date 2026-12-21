/**
 * Visual tests for the shared report/invoice PDFs (all print flows).
 * Renders a generic report (small + 60-row multi-page + landscape) and an
 * invoice to PDF files in this folder, asserting page counts, embedded
 * fonts, and that the taka sign ৳ survives text extraction when pdftotext
 * is available.
 *
 * Run:  node tests/pdf-snapshots/generate-reports.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-report-tests-'));

execSync(
  `npx tsc ${join(root, 'src/components/pdf/PdfShell.tsx')} ${join(root, 'src/lib/quote-config.ts')} ` +
    `--outDir ${outDir} --rootDir ${join(root, 'src')} --module commonjs --target es2022 ` +
    `--moduleResolution node10 --jsx react --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: root }
);

process.env.NODE_PATH = join(root, 'node_modules');
Module._initPaths();
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToBuffer } = require('@react-pdf/renderer');
const { ReportDocument, InvoiceDocument } = require(join(outDir, 'components/pdf/PdfShell.js'));
const { quoteConfig, amountInWords } = require(join(outDir, 'lib/quote-config.js'));

const config = { ...quoteConfig, shopName: 'Bytex' };
const tk = (n) => '৳ ' + Math.round(n).toLocaleString('en-IN');

const report = {
  title: 'EMI Payment Plan',
  subtitle: 'MSI GeForce RTX 5070 12GB',
  meta: [
    { label: 'Bank / Card', value: 'City Bank PLC' },
    { label: 'Scheme', value: '0% Interest EMI' },
    { label: 'Tenure', value: '12 months' },
  ],
  sections: [
    {
      heading: 'Plan Summary',
      columns: [
        { label: 'Item', width: 2 },
        { label: 'Amount', align: 'right', width: 1.2 },
      ],
      rows: [
        ['Product Price', tk(119000)],
        ['Down Payment', tk(19000)],
        ['Monthly EMI', tk(8333)],
      ],
    },
    {
      heading: 'Amortization Schedule',
      columns: [
        { label: 'Month', align: 'center', width: 0.7 },
        { label: 'EMI', align: 'right', width: 1.1 },
        { label: 'Ending Balance', align: 'right', width: 1.4 },
      ],
      rows: Array.from({ length: 12 }, (_, i) => [
        String(i + 1),
        tk(8333),
        tk(Math.max(0, 100000 - 8333 * (i + 1))),
      ]),
    },
  ],
  notes: ['EMI availability is subject to bank approval.'],
};

const bigReport = {
  title: 'Detailed Sales & Profit Report',
  landscape: true,
  meta: [{ label: 'Branch', value: 'All Branches' }],
  sections: [
    {
      heading: 'Sold Items',
      columns: [
        { label: 'Invoice', width: 1.3 },
        { label: 'Product', width: 2.6 },
        { label: 'Qty', align: 'center', width: 0.5 },
        { label: 'Selling', align: 'right', width: 1 },
        { label: 'Gross Profit', align: 'right', width: 1.1 },
      ],
      rows: Array.from({ length: 60 }, (_, i) => [
        `POS-SHOP-1-20261221-${1000 + i}`,
        `Sample Product ${i + 1} — বাংলা নাম সহ`,
        '1',
        tk(26500),
        tk(3200),
      ]),
      totalsRow: ['', 'Total', '60', tk(1590000), tk(192000)],
    },
  ],
};

// Stock-report style: one category per page, full header repeated on each
// category's first page (pageBreakBefore sections).
const categoryReport = {
  title: 'Stock Report',
  subtitle: 'All Categories · All Branches',
  meta: [
    { label: 'Category', value: 'All Categories' },
    { label: 'Generated', value: '21 Dec 2026, 6:30 PM' },
  ],
  sections: ['Processor', 'Motherboard', 'Graphics Card'].map((name, gi) => ({
    heading: `${name} (3 products)`,
    pageBreakBefore: gi > 0,
    columns: [
      { label: '#', align: 'center', width: 0.4 },
      { label: 'Product', width: 3 },
      { label: 'Serial Numbers', width: 3 },
      { label: 'Qty', align: 'center', width: 0.6 },
      { label: 'Unit Price', align: 'right', width: 1.2 },
      { label: 'Total Value', align: 'right', width: 1.3 },
    ],
    rows: [1, 2, 3].map((n) => [
      String(gi * 3 + n),
      `${name} Sample Product ${n}`,
      `SN-${name.slice(0, 3).toUpperCase()}-00${n}`,
      '5',
      tk(10000),
      tk(50000),
    ]),
    totalsRow: ['', `${name} subtotal`, '15 serials', '15', '', tk(150000)],
  })),
  totals: [
    { label: 'Grand Total Value', value: tk(450000), bold: true, green: true },
  ],
  notes: ['Quantity is available stock (on-hand minus reserved).'],
};

const invoice = {
  title: 'Sales Invoice',
  docNumber: 'POS-SHOP-1-20261221-0001',
  date: '21 Dec 2026',
  customerLines: ['Test Customer', 'Phone: +880 1XXX-XXXXXX', 'Uttara, Dhaka'],
  meta: [
    { label: 'Branch', value: 'Shop 1 (Uttara Flagship)' },
    { label: 'Payment', value: 'CASH POS (PAID)' },
  ],
  items: [
    {
      name: 'AMD Ryzen 7 9700X 8-Core AM5 Processor',
      detail: 'SKU: CPU-9700X · Serial: SN-123456',
      warranty: '3 Years',
      qty: 1,
      unitPrice: 26500,
      total: 26500,
    },
    {
      name: 'WD Blue SN5000 1TB NVMe SSD',
      detail: 'SKU: SSD-SN5000-1TB',
      warranty: '5 Years',
      qty: 2,
      unitPrice: 17500,
      total: 35000,
    },
  ],
  totals: [
    { label: 'Subtotal', value: tk(61500) },
    { label: 'Grand Total', value: tk(61500), bold: true, green: true },
  ],
  amountInWords: amountInWords(61500),
  notes: ['Official brand warranty applies as stated on invoice lines.'],
  signatures: ['Received By', 'Sold By', 'Authorized By'],
};

function pageCount(pdf) {
  const text = pdf.toString('latin1');
  const counts = [...text.matchAll(/\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
  return counts.length ? Math.max(...counts) : (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
}

const cases = [
  ['report-emi.pdf', React.createElement(ReportDocument, { data: report, config }), 1],
  ['report-60-rows-landscape.pdf', React.createElement(ReportDocument, { data: bigReport, config }), 2],
  ['invoice-sample.pdf', React.createElement(InvoiceDocument, { data: invoice, config }), 1],
  ['stock-report-categories.pdf', React.createElement(ReportDocument, { data: categoryReport, config }), 3],
];

let failed = 0;
for (const [file, element, minPages] of cases) {
  try {
    const buffer = await renderToBuffer(element);
    writeFileSync(join(here, file), buffer);
    const pages = pageCount(buffer);
    assert.ok(buffer.length > 5000, 'PDF suspiciously small');
    assert.ok(pages >= minPages, `expected >= ${minPages} page(s), got ${pages}`);
    const raw = readFileSync(join(here, file)).toString('latin1');
    assert.ok(/Inter|NotoSansBengali/.test(raw), 'embedded fonts not found in PDF');
    // Taka sign check via pdftotext when available.
    try {
      const text = execSync(`pdftotext ${join(here, file)} -`, { encoding: 'utf8' });
      if (file === 'stock-report-categories.pdf') {
        // Each category page must repeat the full header like page 1:
        // shop name, report title and meta lines on every page.
        for (let pg = 1; pg <= pages; pg++) {
          const pageText = execSync(
            `pdftotext -f ${pg} -l ${pg} ${join(here, file)} -`,
            { encoding: 'utf8' }
          );
          for (const needle of ['Bytex', 'Stock Report', 'Generated', '21 Dec 2026']) {
            assert.ok(
              pageText.includes(needle),
              `page ${pg} missing repeated header text "${needle}"`
            );
          }
        }
        console.log(`ok - header repeated on all ${pages} category pages`);
      }
      assert.ok(text.includes('৳'), 'taka sign ৳ missing from extracted text');
      console.log(`ok - ${file}: ${pages} page(s), ${buffer.length} bytes, ৳ verified`);
    } catch (e) {
      if (e.code === 'ENOENT' || /not found/.test(String(e.message))) {
        console.log(`ok - ${file}: ${pages} page(s), ${buffer.length} bytes (pdftotext unavailable, ৳ unchecked)`);
      } else {
        throw e;
      }
    }
  } catch (e) {
    failed++;
    console.error(`FAIL - ${file}: ${e.message}`);
  }
}
if (failed) process.exit(1);
console.log('All report/invoice PDF cases passed.');
