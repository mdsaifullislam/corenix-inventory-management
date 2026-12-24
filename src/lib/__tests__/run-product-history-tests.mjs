/**
 * Unit tests for src/lib/product-history-shared.ts (timeline aggregation).
 * Run: node src/lib/__tests__/run-product-history-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-history-tests-'));
execSync(
  `npx tsc ${join(libDir, 'product-history-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { splitSerials, serialMatches, hasExactSerial, eventsForSerial, sortEvents, filterEvents, summarizeEvents, saleProfit, resolveSerialCandidate, serialEventHeadline } =
  require(join(outDir, 'product-history-shared.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('ok -', name); };

const ev = (over) => ({
  id: 'x', type: 'pos_sale', date: '2026-12-20T10:00:00.000Z', title: 't', party: null,
  partyPhone: null, branchId: 2, branchName: 'Shop 1', quantity: 1, qtyDelta: -1,
  unitPrice: null, totalAmount: null, paidAmount: null, dueAmount: null,
  paymentStatus: null, paymentMethod: null, profit: null, serials: [],
  reference: null, href: null, status: null, notes: null, ...over,
});

check('splitSerials comma/space/json-array', () => {
  assert.deepEqual(splitSerials('SN-1, SN-2 SN-3'), ['SN-1', 'SN-2', 'SN-3']);
  assert.deepEqual(splitSerials(['SN-1', ' SN-2 ']), ['SN-1', 'SN-2']);
  assert.deepEqual(splitSerials(null), []);
  assert.deepEqual(splitSerials('["SN-1","SN-2"]'), ['SN-1', 'SN-2']);
});

check('serialMatches partial case-insensitive', () => {
  assert.equal(serialMatches(['GEN-MSI-004'], 'msi-004'), true);
  assert.equal(serialMatches(['GEN-MSI-004'], 'xyz'), false);
  assert.equal(serialMatches([], ''), true);
});

check('eventsForSerial exact unit only', () => {
  const events = [
    ev({ id: 'hp', serials: ['SN-1', 'SN-2'] }),
    ev({ id: 'pos', serials: ['sn-1'] }),
    ev({ id: 'partial', serials: ['SN-10'] }),
    ev({ id: 'none', serials: [] }),
  ];
  assert.equal(hasExactSerial(['SN-1'], 'sn-1'), true);
  assert.equal(hasExactSerial(['SN-10'], 'SN-1'), false);
  assert.deepEqual(eventsForSerial(events, 'SN-1').map((e) => e.id), ['hp', 'pos']);
});

check('sortEvents newest first, undated last', () => {
  const sorted = sortEvents([
    ev({ id: 'old', date: '2026-12-01T00:00:00Z' }),
    ev({ id: 'none', date: null }),
    ev({ id: 'new', date: '2026-12-24T00:00:00Z' }),
  ]);
  assert.deepEqual(sorted.map((e) => e.id), ['new', 'old', 'none']);
});

check('filterEvents type/date/branch/party/serial', () => {
  const events = [
    ev({ id: 'hp', type: 'house_purchase', party: 'Ryans', branchId: 1, date: '2026-12-10T05:00:00Z', serials: ['SN-1'] }),
    ev({ id: 'pos', type: 'pos_sale', party: 'Karim', partyPhone: '01711', branchId: 2, date: '2026-12-20T05:00:00Z', serials: ['SN-1'] }),
    ev({ id: 'tr', type: 'transfer', branchId: 1, toBranchId: 3, date: '2026-12-15T05:00:00Z' }),
  ];
  assert.deepEqual(filterEvents(events, { type: 'house_purchase' }).map((e) => e.id), ['hp']);
  assert.deepEqual(filterEvents(events, { from: '2026-12-14', to: '2026-12-21' }).map((e) => e.id), ['pos', 'tr']);
  assert.deepEqual(filterEvents(events, { branchId: 3 }).map((e) => e.id), ['tr']);
  assert.deepEqual(filterEvents(events, { party: '01711' }).map((e) => e.id), ['pos']);
  assert.deepEqual(filterEvents(events, { serial: 'sn-1' }).map((e) => e.id), ['hp', 'pos']);
});

check('summarizeEvents purchase/sale/profit/due', () => {
  const s = summarizeEvents([
    ev({ type: 'house_purchase', quantity: 4, qtyDelta: 4, totalAmount: 480000, dueAmount: 480000, date: '2026-12-10T00:00:00Z' }),
    ev({ type: 'house_sale', quantity: 1, totalAmount: 130000, dueAmount: 30000, profit: 10000, date: '2026-12-12T00:00:00Z' }),
    ev({ type: 'pos_sale', quantity: 2, totalAmount: 260000, dueAmount: 0, profit: null, date: '2026-12-20T00:00:00Z' }),
    ev({ type: 'transfer', date: '2026-12-11T00:00:00Z' }),
    ev({ type: 'rma', date: '2026-12-21T00:00:00Z' }),
  ]);
  assert.equal(s.purchasedQty, 4);
  assert.equal(s.purchasedValue, 480000);
  assert.equal(s.soldQty, 3);
  assert.equal(s.soldValue, 390000);
  assert.equal(s.profit, 10000);
  assert.equal(s.profitKnownSales, 1);
  assert.equal(s.houseDue, 450000);
  assert.equal(s.transfers, 1);
  assert.equal(s.rmaCases, 1);
  assert.equal(s.firstEvent, '2026-12-10T00:00:00Z');
  assert.equal(s.lastEvent, '2026-12-21T00:00:00Z');
});

check('saleProfit only with real cost', () => {
  assert.equal(saleProfit(130000, 120000, 2), 20000);
  assert.equal(saleProfit(130000, 0, 2), null);
  assert.equal(saleProfit(130000, null, 2), null);
});

check('resolveSerialCandidate fallback when matchedSerial missing', () => {
  // Saiful case: q=SN-ST-25425-005 auto-opened product, no matchedSerial
  assert.equal(resolveSerialCandidate({ q: 'SN-ST-25425-005', matchedSerial: null, autoOpened: true }), 'SN-ST-25425-005');
  assert.equal(resolveSerialCandidate({ q: 'SN-1', matchedSerial: 'SN-9, SN-1', autoOpened: true }), 'SN-1');
  assert.equal(resolveSerialCandidate({ q: 'adapter', serialParam: 'SN-2', autoOpened: false }), 'SN-2');
  assert.equal(resolveSerialCandidate({ q: 'adapter', matchedSerial: null, autoOpened: false }), '');
});

check('serialEventHeadline explicit purchase/sale/transfer', () => {
  assert.equal(serialEventHeadline(ev({ type: 'house_purchase', party: 'Ryans' })), 'Purchased from Ryans');
  assert.equal(serialEventHeadline(ev({ type: 'pos_sale', party: 'Raihan' })), 'Sold to Raihan (POS)');
  assert.equal(serialEventHeadline(ev({ type: 'house_sale', party: 'UCC' })), 'Sold to UCC (house)');
  assert.equal(serialEventHeadline(ev({ type: 'transfer', branchName: 'Warehouse', toBranchName: 'Shop 1' })), 'Transferred Warehouse → Shop 1');
});

console.log(`\n${passed} product-history tests passed`);
