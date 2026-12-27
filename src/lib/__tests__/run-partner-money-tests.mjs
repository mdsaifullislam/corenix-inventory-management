/**
 * Unit tests for src/lib/partner-money.ts (partner invoice money + ledger).
 * Same pattern as the other run-*-tests: compile the pure module with the
 * project's tsc, then node:assert.
 * Run: node src/lib/__tests__/run-partner-money-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-partner-money-tests-'));
execSync(
  `npx tsc ${join(libDir, 'partner-money.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { deriveStatus, invoiceMoney, validatePaymentAmount, buildLedger, roundMoney, allocateHousePaymentFifo,
  validateInitialPaid, assertPaidWithinTotal, sumInvoicePayments, initialPaymentLogDiff,
  planLineAllocation, validateHousePaymentDate, dhakaToday } =
  require(join(outDir, 'partner-money.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

check('deriveStatus: lend / partial / paid, paisa epsilon', () => {
  assert.equal(deriveStatus(0, 1000), 'lend');
  assert.equal(deriveStatus(1, 999), 'partially_paid');
  assert.equal(deriveStatus(1000, 0), 'paid');
  assert.equal(deriveStatus(0, 0), 'paid'); // zero-total invoice
  assert.equal(deriveStatus(999.999, 0.001), 'paid'); // sub-paisa residue
  assert.equal(deriveStatus(0.001, 100), 'lend');
});

check('invoiceMoney derives due/status from total+paid, rounds to paisa', () => {
  assert.deepEqual(invoiceMoney('103309.00', '0'), {
    total_amount: 103309, paid_amount: 0, due_amount: 103309, payment_status: 'lend',
  });
  assert.deepEqual(invoiceMoney(1000.1, 333.33), {
    total_amount: 1000.1, paid_amount: 333.33, due_amount: 666.77, payment_status: 'partially_paid',
  });
  // Legacy overpaid header: due floors at 0, status paid, paid shown as-is.
  assert.deepEqual(invoiceMoney(1000, 1200), {
    total_amount: 1000, paid_amount: 1200, due_amount: 0, payment_status: 'paid',
  });
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
});

check('validatePaymentAmount rejects overpayment / zero / NaN, caps only paisa dust', () => {
  assert.equal(validatePaymentAmount(500, 1000), 500);
  assert.equal(validatePaymentAmount(1000, 1000), 1000);
  assert.equal(validatePaymentAmount(1000.004, 1000), 1000);
  assert.throws(() => validatePaymentAmount(1000.01, 1000), /exceeds the invoice due of 1000\.00/);
  assert.throws(() => validatePaymentAmount(0, 1000), /greater than zero/);
  assert.throws(() => validatePaymentAmount(-5, 1000), /greater than zero/);
  assert.throws(() => validatePaymentAmount('abc', 1000), /greater than zero/);
  assert.throws(() => validatePaymentAmount(Infinity, 1000), /greater than zero/);
  assert.throws(() => validatePaymentAmount(10, 0), /already fully paid/);
});

const inv = (no, type, total, date) => ({
  invoice_no: no, type, house_name: 'Ryans', total_amount: total, created_at: date,
});
const pay = (type, amount, date, ref = 'REF') => ({
  reference_no: ref, type, house_name: 'Ryans', amount, created_at: date, invoice_no: ref,
});

check('ledger signs: purchase Cr, payment Dr, sale Dr, collection Cr; Ryans-style Cr closing', () => {
  const l = buildLedger(
    [inv('P1', 'purchase', 150000, '2026-12-01T10:00:00'), inv('S1', 'sale', 20000, '2026-12-03T10:00:00')],
    [pay('purchase_payment', 46691, '2026-12-02T10:00:00', 'P1'),
     pay('sale_collection', 20000, '2026-12-04T10:00:00', 'S1')]
  );
  // -150000 +46691 +20000 -20000 = -103309 (Cr: we owe the house)
  assert.equal(l.closing_balance, -103309);
  assert.equal(l.opening_balance, 0);
  assert.equal(l.total_debit, 66691);
  assert.equal(l.total_credit, 170000);
  assert.equal(l.closing_balance, l.opening_balance + l.total_debit - l.total_credit);
  assert.deepEqual(l.activities.map((a) => a.balance), [-150000, -103309, -83309, -103309]);
  assert.deepEqual(l.activities.map((a) => a.type_display), ['Purchase', 'Payment', 'Sales', 'Collection']);
});

check('ledger closing equals sale dues minus purchase dues when payments = paid', () => {
  const invoices = [inv('P1', 'purchase', 80000, '2026-12-01T09:00:00'), inv('S1', 'sale', 50000, '2026-12-01T10:00:00')];
  const payments = [pay('purchase_payment', 30000, '2026-12-02T09:00:00', 'P1'),
                    pay('sale_collection', 10000, '2026-12-02T10:00:00', 'S1')];
  const l = buildLedger(invoices, payments);
  const purchaseDue = invoiceMoney(80000, 30000).due_amount;
  const saleDue = invoiceMoney(50000, 10000).due_amount;
  assert.equal(l.closing_balance, saleDue - purchaseDue);
});

check('period filter: opening = before period, inclusive end date, closing = opening + period', () => {
  const invoices = [inv('P1', 'purchase', 100000, '2026-11-30T23:59:59.900'),
                    inv('P2', 'purchase', 10000, '2026-12-31T23:59:59.900'),
                    inv('P3', 'purchase', 7777, '2027-01-01T00:00:00')];
  const payments = [pay('purchase_payment', 40000, '2026-12-01T00:00:00', 'P1')];
  const l = buildLedger(invoices, payments, { fromDate: '2026-12-01', toDate: '2026-12-31' });
  assert.equal(l.opening_balance, -100000);
  assert.equal(l.activities.length, 2); // 1 Dec payment + 31 Dec 23:59:59.900 invoice
  assert.equal(l.total_debit, 40000);
  assert.equal(l.total_credit, 10000);
  assert.equal(l.closing_balance, -70000);
  assert.equal(l.closing_balance, l.opening_balance + l.total_debit - l.total_credit);
});

check('bad/reversed dates rejected instead of silently widening the period', () => {
  assert.throws(() => buildLedger([], [], { fromDate: '01/12/2026' }), /YYYY-MM-DD/);
  assert.throws(() => buildLedger([], [], { toDate: '2026-02-30' }), /not a real calendar date/);
  assert.throws(() => buildLedger([], [], { fromDate: '2026-12-31', toDate: '2026-12-01' }), /on or before/);
});

check('legacy invoice-typed payment rows and unknown types never double-count', () => {
  const l = buildLedger(
    [inv('P1', 'purchase', 50000, '2026-12-01T10:00:00'), inv('X1', 'weird', 99999, '2026-12-01T11:00:00')],
    [pay('purchase_invoice', 50000, '2026-12-01T10:00:00', 'P1'),
     pay('purchase_payment', 50000, '2026-12-02T10:00:00', 'P1')]
  );
  assert.equal(l.activities.length, 2);
  assert.equal(l.closing_balance, 0);
});

check('same-instant invoice sorts before its payment; float dust rounded', () => {
  const l = buildLedger(
    [inv('P1', 'purchase', 0.3, '2026-12-01T10:00:00')],
    [pay('purchase_payment', 0.1, '2026-12-01T10:00:00', 'P1'),
     pay('purchase_payment', 0.2, '2026-12-01T10:00:01', 'P1')]
  );
  assert.deepEqual(l.activities.map((a) => a.type_display), ['Purchase', 'Payment', 'Payment']);
  assert.equal(l.closing_balance, 0);
});


const openInv = (id, no, total, paid, date) => ({
  id, invoice_no: no, total_amount: total, paid_amount: paid, created_at: date,
});

check('house payment FIFO: oldest first, partial last, statuses derived', () => {
  // Deliberately unordered input; P2 is older than P1, P0 already paid.
  const plan = allocateHousePaymentFifo([
    openInv(2, 'P1', 100000, 0, '2026-12-05T10:00:00'),
    openInv(1, 'P2', 50000, 20000, '2026-12-01T10:00:00'),
    openInv(3, 'P0', 9999, 9999, '2026-11-01T10:00:00'),
    openInv(4, 'P3', 40000, 0, '2026-12-10T10:00:00'),
  ], 100000, 'pay');
  assert.equal(plan.total_due, 170000);
  assert.equal(plan.remaining_due, 70000);
  assert.deepEqual(plan.allocations.map((a) => [a.invoice_no, a.amount, a.due_after, a.payment_status]), [
    ['P2', 30000, 0, 'paid'],
    ['P1', 70000, 30000, 'partially_paid'],
  ]);
  assert.equal(plan.allocations.reduce((s, a) => s + a.amount, 0), 100000);
});

check('house payment FIFO: exact total clears all; paisa dust; same-instant id order', () => {
  const plan = allocateHousePaymentFifo([
    openInv(9, 'S2', 100.1, 0, '2026-12-01T10:00:00'),
    openInv(8, 'S1', 200.2, 0, '2026-12-01T10:00:00'),
  ], 300.304, 'collect');
  assert.equal(plan.amount, 300.3);
  assert.equal(plan.remaining_due, 0);
  assert.deepEqual(plan.allocations.map((a) => a.invoice_no), ['S1', 'S2']);
});

check('house payment FIFO: overpayment / zero / nothing due rejected per direction', () => {
  const open = [openInv(1, 'P1', 50000, 10000, '2026-12-01T10:00:00')];
  assert.throws(() => allocateHousePaymentFifo(open, 40000.01, 'pay'), /exceeds the house's total payable due of 40000\.00/);
  assert.throws(() => allocateHousePaymentFifo(open, 0, 'pay'), /greater than zero/);
  assert.throws(() => allocateHousePaymentFifo(open, 'abc', 'collect'), /greater than zero/);
  assert.throws(() => allocateHousePaymentFifo([], 100, 'pay'), /no open purchase dues/);
  assert.throws(() => allocateHousePaymentFifo([openInv(1, 'S1', 100, 100, '2026-12-01')], 100, 'collect'), /no open sale dues/);
});

check('payment history row carries method/reference/notes for ledger display', () => {
  const l = buildLedger(
    [inv('P1', 'purchase', 50000, '2026-12-01T10:00:00')],
    [{ type: 'purchase_payment', amount: 20000, created_at: '2026-12-24T12:00:00', reference_no: 'P1', invoice_no: 'P1', house_name: 'Ryans', payment_method: 'Bank Transfer', payment_reference: 'TXN-9', notes: 'House payment', payment_id: 7 }]
  );
  const row = l.activities.find((a) => a.type === 'purchase_payment');
  assert.equal(row.type_display, 'Payment');
  assert.equal(row.debit, 20000);
  assert.equal(row.payment_method, 'Bank Transfer');
  assert.equal(row.payment_reference, 'TXN-9');
  assert.equal(row.balance, -30000);
});

check('ledger strict input-time sequence: latest input last, no end-of-day hack', () => {
  // created_at is input time. A legacy noon-stamped payment sorts at noon,
  // before afternoon purchases — never pushed to end of day.
  const l = buildLedger(
    [
      { ...inv('OHP-1', 'purchase', 6300000, '2026-12-24T15:10:00'), id: 41 },
      { ...inv('OHP-2', 'purchase', 124000, '2026-12-24T16:20:00'), id: 42 },
      { ...inv('OHS-1', 'sale', 480000, '2026-12-24T17:05:00'), id: 43 },
    ],
    [
      { ...pay('purchase_payment', 800, '2026-12-24T12:00:00', 'DEMO-PUR-203'), payment_id: 99 },
      { ...pay('sale_collection', 200000, '2026-12-24T18:30:00', 'OHS-1'), payment_id: 100 },
      { ...pay('purchase_payment', 10000, '2026-12-24T19:00:00', 'OHP-1'), payment_id: 101 },
    ]
  );
  assert.deepEqual(l.activities.map((a) => a.doc_no),
    ['DEMO-PUR-203', 'OHP-1', 'OHP-2', 'OHS-1', 'OHS-1', 'OHP-1']);
  assert.deepEqual(l.activities.map((a) => a.type_display),
    ['Payment', 'Purchase', 'Purchase', 'Sales', 'Collection', 'Payment']);
  assert.equal(l.activities.at(-1).balance, l.closing_balance);
});

check('backdated payment entered last appears last; display/filter use payment_date', () => {
  const l = buildLedger(
    [{ ...inv('P1', 'purchase', 50000, '2026-12-20T10:00:00'), id: 1 }],
    [{ ...pay('purchase_payment', 20000, '2026-12-24T19:35:00', 'P1'),
       payment_id: 5, payment_date: '2026-12-10' }]
  );
  // Input order wins over activity date: payment is last, shows 10 Dec.
  assert.deepEqual(l.activities.map((a) => a.type_display), ['Purchase', 'Payment']);
  assert.equal(l.activities.at(-1).date, '2026-12-10');
  assert.equal(l.activities.at(-1).balance, -30000);
  // Period filter keys off the activity date.
  const dec = buildLedger(
    [{ ...inv('P1', 'purchase', 50000, '2026-12-20T10:00:00'), id: 1 }],
    [{ ...pay('purchase_payment', 20000, '2026-12-24T19:35:00', 'P1'),
       payment_id: 5, payment_date: '2026-11-10' }],
    { fromDate: '2026-12-01', toDate: '2026-12-31' }
  );
  assert.equal(dec.opening_balance, 20000); // November payment is opening
  assert.deepEqual(dec.activities.map((a) => a.type_display), ['Purchase']);
  assert.equal(dec.closing_balance, -30000);
});

check('ledger same-instant ties use invoice-before-payment then database id', () => {
  const l = buildLedger(
    [
      { ...inv('P2', 'purchase', 200, '2026-12-24T10:00:00'), id: 20 },
      { ...inv('P1', 'purchase', 100, '2026-12-24T10:00:00'), id: 10 },
    ],
    [
      { ...pay('purchase_payment', 20, '2026-12-24T10:00:00', 'P2'), payment_id: 200 },
      { ...pay('purchase_payment', 10, '2026-12-24T10:00:00', 'P1'), payment_id: 100 },
    ]
  );
  assert.deepEqual(l.activities.map((a) => [a.type_display, a.doc_no]), [
    ['Purchase', 'P1'],
    ['Purchase', 'P2'],
    ['Payment', 'P1'],
    ['Payment', 'P2'],
  ]);
});


check('validateInitialPaid: paid>total rejected (lend and non-lend), rounding, non-lend full', () => {
  assert.deepEqual(validateInitialPaid(1000.1, 333.33, { isLend: true }), {
    total_amount: 1000.1, paid_amount: 333.33, due_amount: 666.77, payment_status: 'partially_paid',
  });
  assert.throws(() => validateInitialPaid(1000, 1000.01, { isLend: true }),
    /Paid amount 1000\.01 exceeds the invoice total of 1000\.00/);
  assert.throws(() => validateInitialPaid(1000, 1500, { isLend: false, label: 'Collected amount' }),
    /Collected amount 1500\.00 exceeds the invoice total/);
  assert.throws(() => validateInitialPaid(1000, -1, { isLend: true }), /cannot be negative/);
  assert.throws(() => validateInitialPaid(1000, 'abc', { isLend: true }), /cannot be negative/);
  // Paisa dust above the total clamps; non-lend is paid in full.
  assert.equal(validateInitialPaid(1000, 1000.004, { isLend: true }).paid_amount, 1000);
  assert.deepEqual(validateInitialPaid(1000, 0, { isLend: false }), {
    total_amount: 1000, paid_amount: 1000, due_amount: 0, payment_status: 'paid',
  });
  assert.throws(() => assertPaidWithinTotal(500, 600), /exceeds the invoice total of 500\.00/);
  assert.deepEqual(assertPaidWithinTotal('500.00', '500.004'), { total_amount: 500, paid_amount: 500 });
});

check('sumInvoicePayments counts only the correct type for the invoice', () => {
  const rows = [
    { type: 'purchase_payment', amount: 100.1 },
    { type: 'sale_collection', amount: 999 },
    { type: 'purchase_invoice', amount: 500 },
    { type: 'purchase_payment', amount: 0.2 },
  ];
  assert.equal(sumInvoicePayments('purchase', rows), 100.3);
  assert.equal(sumInvoicePayments('sale', rows), 999);
  assert.equal(sumInvoicePayments('weird', rows), 0);
  assert.equal(sumInvoicePayments('purchase', []), 0);
});

check('initialPaymentLogDiff reconciles by sum, not existence', () => {
  assert.equal(initialPaymentLogDiff(50000, []), 50000);
  assert.equal(initialPaymentLogDiff(50000, [50000]), 0);
  assert.equal(initialPaymentLogDiff(50000, [20000, 10000.1]), 19999.9); // partial log topped up
  assert.equal(initialPaymentLogDiff(50000, [60000]), -10000); // log exceeds header
  assert.equal(initialPaymentLogDiff(0, []), 0);
});

check('planLineAllocation: derived line due, cancelled/returned excluded, drift healed', () => {
  const lines = [
    // Stored due would say plenty; derived due is 0 (already paid).
    { id: 1, total_amount: 1000, paid_amount: 1000, status: 'in_stock' },
    { id: 2, total_amount: 2000, paid_amount: 500, status: 'cancelled' },
    { id: 3, total_amount: 2000, paid_amount: 0, status: 'returned_to_house' },
    { id: 4, total_amount: 2000, paid_amount: 0, status: 'returned_by_house' },
    { id: 5, total_amount: 3000.1, paid_amount: 1000, status: 'sold' },
    { id: 6, total_amount: 1000, paid_amount: 1200, status: 'completed' }, // overpaid: due clamps 0
    { id: 7, total_amount: 800, paid_amount: 0, status: 'completed' },
  ];
  const plan = planLineAllocation(lines, 2500);
  assert.deepEqual(plan.map((a) => [a.id, a.amount, a.paid_after, a.due_after, a.payment_status]), [
    [5, 2000.1, 3000.1, 0, 'paid'],
    [7, 499.9, 499.9, 300.1, 'partially_paid'],
  ]);
  assert.equal(plan.reduce((s, a) => s + a.amount, 0), 2500);
  assert.deepEqual(planLineAllocation(lines, 0), []);
});

check('ledger excludes orphan and type-mismatched payments', () => {
  const l = buildLedger(
    [{ ...inv('P1', 'purchase', 50000, '2026-12-01T10:00:00'), id: 1 },
     { ...inv('S1', 'sale', 30000, '2026-12-02T10:00:00'), id: 2 }],
    [
      { ...pay('purchase_payment', 20000, '2026-12-03T10:00:00', 'P1'), payment_id: 11, invoice_id: 1, invoice_type: 'purchase' },
      // Mismatched: collection against a purchase invoice.
      { ...pay('sale_collection', 9999, '2026-12-03T11:00:00', 'P1'), payment_id: 12, invoice_id: 1, invoice_type: 'purchase' },
      // Orphan: linked invoice no longer exists.
      { ...pay('purchase_payment', 8888, '2026-12-03T12:00:00', 'GONE'), payment_id: 13, invoice_id: 999, invoice_type: null },
      { ...pay('sale_collection', 30000, '2026-12-04T10:00:00', 'S1'), payment_id: 14, invoice_id: 2, invoice_type: 'sale' },
    ]
  );
  assert.deepEqual(l.activities.map((a) => a.type_display),
    ['Purchase', 'Sales', 'Payment', 'Collection']);
  assert.equal(l.closing_balance, -30000); // sale due 0 - purchase due 30000
});

check('house payment date: future judged by Dhaka today, not server today', () => {
  // 19:30 UTC on 26 Dec = 01:30 Dhaka on 27 Dec: Dhaka-today allowed.
  const earlyDhaka = new Date('2026-12-26T19:30:00Z');
  assert.equal(dhakaToday(earlyDhaka), '2026-12-27');
  assert.equal(validateHousePaymentDate('2026-12-27', earlyDhaka), '2026-12-27');
  assert.throws(() => validateHousePaymentDate('2026-12-28', earlyDhaka), /cannot be in the future/);
  // 17:00 UTC = 23:00 Dhaka same day: tomorrow still future.
  const lateDhaka = new Date('2026-12-26T17:00:00Z');
  assert.equal(dhakaToday(lateDhaka), '2026-12-26');
  assert.throws(() => validateHousePaymentDate('2026-12-27', lateDhaka), /cannot be in the future/);
  assert.throws(() => validateHousePaymentDate('2026-02-30', lateDhaka), /not a real calendar date/);
  assert.throws(() => validateHousePaymentDate('27-12-2026', lateDhaka), /YYYY-MM-DD/);
});

check('particular + exact type labels: notes / Credit / method / Ref, Cash default, purchase return Dr', () => {
  const l = buildLedger(
    [
      { ...inv('P1', 'purchase', 10000, '2026-12-01T10:00:00'), notes: '  Urgent stock  ', is_lend: 1 },
      { ...inv('S1', 'sale', 4000, '2026-12-02T10:00:00'), is_lend: 1 },
      { ...inv('P2', 'purchase', 6000, '2026-12-03T10:00:00'), is_lend: 0, payment_method: 'Bank Transfer' },
      { ...inv('P3', 'purchase', 1000, '2026-12-04T10:00:00'), is_lend: 0 },
      { ...inv('S2', 'sale', 2000, '2026-12-05T10:00:00'), is_lend: 0 },
      { ...inv('PR1', 'purchase_return', 1500, '2026-12-06T10:00:00'), is_lend: 0 },
    ],
    [
      { ...pay('purchase_payment', 3000, '2026-12-07T10:00:00', 'P1'), payment_reference: 'TXN-1' },
      { ...pay('sale_collection', 1000, '2026-12-08T10:00:00', 'S1'), payment_method: 'bKash' },
    ]
  );
  assert.deepEqual(l.activities.map((a) => [a.type_display, a.particular, a.debit, a.credit]), [
    ['Purchase', 'Urgent stock', 0, 10000],
    ['Sales', 'Credit', 4000, 0],
    ['Purchase', 'Bank Transfer', 0, 6000],
    ['Purchase', 'Purchase Ref', 0, 1000],
    ['Sales', 'Sales Ref', 2000, 0],
    ['Purchase Return', 'Purchase Return Ref', 1500, 0],
    ['Payment', 'Cash · TXN-1', 3000, 0],
    ['Collection', 'bKash', 0, 1000],
  ]);
  assert.equal(l.closing_balance, l.opening_balance + l.total_debit - l.total_credit);
  assert.equal(l.transaction_summary.selective.purchase_return, 1500);
});

check('transaction summary: selective range + anchor month partial and previous two full months', () => {
  const invoices = [
    inv('PO', 'purchase', 10000, '2026-10-05T10:00:00'),
    inv('SO', 'sale', 4000, '2026-10-06T10:00:00'),
    inv('PRO', 'purchase_return', 500, '2026-10-09T10:00:00'),
    inv('PN', 'purchase', 20000, '2026-11-05T10:00:00'),
    inv('SN', 'sale', 8000, '2026-11-06T10:00:00'),
    inv('PD', 'purchase', 30000, '2026-12-02T10:00:00'),
    inv('SD', 'sale', 12000, '2026-12-03T10:00:00'),
    inv('PRD', 'purchase_return', 1500, '2026-12-06T10:00:00'),
    inv('PJ', 'purchase', 99999, '2027-01-02T10:00:00'),
  ];
  const payments = [
    pay('purchase_payment', 3000, '2026-10-07T10:00:00', 'PO'),
    pay('sale_collection', 1000, '2026-10-08T10:00:00', 'SO'),
    // Backdated: entered 20 Dec, activity date 7 Nov -> counts in November.
    { ...pay('purchase_payment', 5000, '2026-12-20T10:00:00', 'PN'), payment_date: '2026-11-07' },
    pay('sale_collection', 2000, '2026-11-08T10:00:00', 'SN'),
    pay('purchase_payment', 7000, '2026-12-04T10:00:00', 'PD'),
    pay('sale_collection', 3000, '2026-12-05T10:00:00', 'SD'),
  ];
  const l = buildLedger(invoices, payments, { fromDate: '2026-12-01', toDate: '2026-12-27' });
  assert.deepEqual(l.transaction_summary.selective, {
    label: 'Selective', range_label: '2026-12-01 to 2026-12-27',
    sales: 12000, collection: 3000, purchase: 30000, purchase_return: 1500, payment: 7000,
  });
  assert.deepEqual(l.transaction_summary.months, [
    { label: 'December 2026', range_label: '2026-12-01 to 2026-12-27',
      sales: 12000, collection: 3000, purchase: 30000, purchase_return: 1500, payment: 7000 },
    { label: 'November 2026', range_label: '2026-11-01 to 2026-11-30',
      sales: 8000, collection: 2000, purchase: 20000, purchase_return: 0, payment: 5000 },
    { label: 'October 2026', range_label: '2026-10-01 to 2026-10-31',
      sales: 4000, collection: 1000, purchase: 10000, purchase_return: 500, payment: 3000 },
  ]);
  // No period: selective is all-time (January purchase included), months
  // anchor on Dhaka today (26 Dec 19:30 UTC = 27 Dec in Dhaka).
  const all = buildLedger(invoices, payments, { now: new Date('2026-12-26T19:30:00Z') });
  assert.deepEqual(all.transaction_summary.selective, {
    label: 'Selective', range_label: 'All time',
    sales: 24000, collection: 6000, purchase: 159999, purchase_return: 2000, payment: 15000,
  });
  assert.deepEqual(all.transaction_summary.months.map((m) => m.range_label),
    ['2026-12-01 to 2026-12-27', '2026-11-01 to 2026-11-30', '2026-10-01 to 2026-10-31']);
  // Single-bound selective labels.
  assert.equal(buildLedger([], [], { fromDate: '2026-12-01' }).transaction_summary.selective.range_label,
    'From 2026-12-01');
  assert.equal(buildLedger([], [], { toDate: '2026-12-27' }).transaction_summary.selective.range_label,
    'Up to 2026-12-27');
});

check('house payment FIFO: random partial amount foots exactly', () => {
  const plan = allocateHousePaymentFifo([
    openInv(1, 'PA', 12345.67, 2345.67, '2026-12-01T10:00:00'),
    openInv(2, 'PB', 20000, 0, '2026-12-02T10:00:00'),
    openInv(3, 'PC', 7777.77, 0, '2026-12-03T10:00:00'),
  ], 27483.57, 'pay');
  assert.deepEqual(plan.allocations.map((a) => [a.invoice_no, a.amount, a.due_after, a.payment_status]), [
    ['PA', 10000, 0, 'paid'],
    ['PB', 17483.57, 2516.43, 'partially_paid'],
  ]);
  assert.equal(plan.allocations.reduce((s, a) => roundMoney(s + a.amount), 0), 27483.57);
  assert.equal(plan.total_due, 37777.77);
  assert.equal(plan.remaining_due, 10294.2);
});

console.log(`\nAll ${passed} partner-money tests passed.`);
