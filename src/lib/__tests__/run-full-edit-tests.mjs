/**
 * Unit tests for src/lib/full-edit-shared.ts (admin full-edit pure
 * reconciliation helpers: totals, payment allocation/log plan,
 * serial diff, status-effect classification, user guards).
 * Run: node src/lib/__tests__/run-full-edit-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-full-edit-tests-'));
execSync(
  `npx tsc ${join(libDir, 'full-edit-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const {
  roundMoney, moneyEq, normalizeApprovalStatus,
  derivePartnerPaymentStatus, derivePosPaymentStatus,
  computeLineTotals, partnerTotals, posTotals, allocatePaidAcrossLines,
  planPaymentLogReconcile, serialDiff, serialSetsEqual, serialQuantityError,
  partnerEffect, posEffect, transferEffect, effectTransition,
  isSuperAdminRole, userEditGuard, isValidDateOnly, dateOnlyOf,
} = require(join(outDir, 'full-edit-shared.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

check('money rounding + equality', () => {
  assert.equal(roundMoney(10.005), 10.01);
  assert.equal(roundMoney(-0.001), 0);
  assert.equal(moneyEq(100, 100.004), true);
  assert.equal(moneyEq(100, 100.02), false);
});

check('approval status normalization (legacy NULL = approved)', () => {
  assert.equal(normalizeApprovalStatus(null), 'approved');
  assert.equal(normalizeApprovalStatus(undefined), 'approved');
  assert.equal(normalizeApprovalStatus('pending'), 'pending');
  assert.equal(normalizeApprovalStatus('REJECTED'), 'rejected');
  assert.equal(normalizeApprovalStatus('whatever'), 'approved');
});

check('partner payment status derivation', () => {
  assert.equal(derivePartnerPaymentStatus(0, 1000), 'lend');
  assert.equal(derivePartnerPaymentStatus(400, 1000), 'partially_paid');
  assert.equal(derivePartnerPaymentStatus(1000, 1000), 'paid');
  assert.equal(derivePartnerPaymentStatus(0, 0), 'paid');
});

check('POS payment status derivation', () => {
  assert.equal(derivePosPaymentStatus(0, 1000), 'unpaid');
  assert.equal(derivePosPaymentStatus(1, 1000), 'partially_paid');
  assert.equal(derivePosPaymentStatus(1000, 1000), 'paid');
});

check('line totals, subtotal, cogs', () => {
  const t = computeLineTotals([
    { quantity: 2, price: 500, cost: 300 },
    { quantity: 1, price: 250.5, cost: 100 },
  ]);
  assert.deepEqual(t.lineTotals, [1000, 250.5]);
  assert.deepEqual(t.lineCosts, [600, 100]);
  assert.equal(t.subtotal, 1250.5);
  assert.equal(t.cogs, 700);
});

check('partner totals: lend keeps paid, non-lend settles in full', () => {
  const lines = [{ quantity: 2, price: 1000 }, { quantity: 1, price: 500 }];
  const lend = partnerTotals(lines, 1000, true);
  assert.equal(lend.total, 2500);
  assert.equal(lend.paid, 1000);
  assert.equal(lend.due, 1500);
  assert.equal(lend.paymentStatus, 'partially_paid');
  const settled = partnerTotals(lines, 1000, false);
  assert.equal(settled.paid, 2500);
  assert.equal(settled.due, 0);
  assert.equal(settled.paymentStatus, 'paid');
});

check('partner totals: returned/cancelled lines carry no money', () => {
  const lines = [
    { quantity: 1, price: 1000, status: 'returned_to_house' },
    { quantity: 1, price: 500, status: 'in_stock' },
    { quantity: 1, price: 300, status: 'cancelled' },
  ];
  // Unpaid return: only the active line is owed.
  const unpaid = partnerTotals(lines, 0, true);
  assert.equal(unpaid.total, 500);
  assert.equal(unpaid.grossTotal, 1800);
  assert.equal(unpaid.due, 500);
  // Paid in full before the return: excess is an advance owed back,
  // due clamps to 0, and non-lend must not force paid down to total.
  const paidBack = partnerTotals(lines, 1800, false);
  assert.equal(paidBack.total, 500);
  assert.equal(paidBack.paid, 1800);
  assert.equal(paidBack.due, 0);
  assert.equal(paidBack.paymentStatus, 'paid');
  // Sale side: returned_by_house excluded the same way.
  const sale = partnerTotals(
    [{ quantity: 1, price: 700, status: 'returned_by_house' },
     { quantity: 1, price: 200, status: 'completed' }], 0, true);
  assert.equal(sale.total, 200);
});

check('paid allocation skips returned/cancelled lines', () => {
  const alloc = allocatePaidAcrossLines(
    [1000, 500, 300], 400, ['returned_to_house', 'in_stock', 'cancelled']);
  assert.deepEqual(alloc.map((a) => a.paid), [0, 400, 0]);
  assert.deepEqual(alloc.map((a) => a.due), [0, 100, 0]);
});

check('POS totals: discount/shipping/tax/profit', () => {
  const t = posTotals(
    [{ quantity: 2, price: 1000, cost: 600 }, { quantity: 1, price: 500, cost: 200 }],
    { discount: 300, shippingFee: 100, tax: 50, paid: 2350 }
  );
  assert.equal(t.subtotal, 2500);
  assert.equal(t.total, 2350);
  assert.equal(t.cogs, 1400);
  assert.equal(t.profit, 800); // shipping/tax are pass-through
  assert.equal(t.due, 0);
  assert.equal(t.paymentStatus, 'paid');
  const capped = posTotals([{ quantity: 1, price: 100, cost: 10 }],
    { discount: 9999, shippingFee: 0, tax: 0, paid: 0 });
  assert.equal(capped.discount, 100);
  assert.equal(capped.total, 0);
});

check('paid allocation across lines is FIFO and foots', () => {
  const alloc = allocatePaidAcrossLines([1000, 500, 300], 1200);
  assert.deepEqual(alloc.map((a) => a.paid), [1000, 200, 0]);
  assert.deepEqual(alloc.map((a) => a.due), [0, 300, 300]);
  assert.deepEqual(alloc.map((a) => a.paymentStatus),
    ['paid', 'partially_paid', 'lend']);
  const none = allocatePaidAcrossLines([100], 0);
  assert.equal(none[0].paymentStatus, 'lend');
  const full = allocatePaidAcrossLines([100, 50], 150);
  assert.deepEqual(full.map((a) => a.paymentStatus), ['paid', 'paid']);
});

check('payment log plan: no-op when already equal', () => {
  assert.deepEqual(planPaymentLogReconcile([500, 300], 800), []);
  assert.deepEqual(planPaymentLogReconcile([], 0), []);
});

check('payment log plan: increase grows latest row / creates first', () => {
  assert.deepEqual(planPaymentLogReconcile([], 750),
    [{ type: 'create', amount: 750 }]);
  assert.deepEqual(planPaymentLogReconcile([500, 300], 1000),
    [{ type: 'update', index: 1, amount: 500 }]);
});

check('payment log plan: decrease shrinks latest first, deletes excess', () => {
  assert.deepEqual(planPaymentLogReconcile([500, 300], 600),
    [{ type: 'update', index: 1, amount: 100 }]);
  assert.deepEqual(planPaymentLogReconcile([500, 300], 400),
    [{ type: 'delete', index: 1 }, { type: 'update', index: 0, amount: 400 }]);
  assert.deepEqual(planPaymentLogReconcile([500, 300], 0),
    [{ type: 'delete', index: 1 }, { type: 'delete', index: 0 }]);
  // Plan always foots to the target.
  for (const target of [0, 1, 250, 799.99, 800, 801, 5000]) {
    const amounts = [500, 300];
    for (const op of planPaymentLogReconcile(amounts, target)) {
      if (op.type === 'create') amounts.push(op.amount);
      else if (op.type === 'update') amounts[op.index] = op.amount;
      else amounts[op.index] = 0;
    }
    assert.equal(roundMoney(amounts.reduce((s, v) => s + v, 0)), target);
  }
});

check('serial diff is case-insensitive', () => {
  const d = serialDiff(['A1', 'B2', 'C3'], ['b2', 'C3', 'D4']);
  assert.deepEqual(d.added, ['D4']);
  assert.deepEqual(d.removed, ['A1']);
  assert.deepEqual(d.kept.sort(), ['B2', 'C3']);
  assert.equal(serialSetsEqual(['A1', 'b2'], ['B2', 'a1']), true);
  assert.equal(serialSetsEqual(['A1'], ['A1', 'A2']), false);
  assert.equal(serialSetsEqual([], []), true);
});

check('serial quantity validation', () => {
  assert.equal(serialQuantityError(['A', 'B'], 2, { required: true, label: 'GPU' }), null);
  assert.match(serialQuantityError([], 1, { required: true, label: 'GPU' }), /serial/);
  assert.match(serialQuantityError(['A'], 2, { required: true, label: 'GPU' }), /quantity is 2/);
  assert.equal(serialQuantityError([], 5, { required: false, label: 'Cable' }), null);
  assert.match(serialQuantityError(['A', 'a'], 2, { required: false, label: 'X' }), /more than once/);
  assert.match(serialQuantityError(['A', ''], 2, { required: true, label: 'X' }), /no blanks/);
});

check('partner effect: only approved holds stock', () => {
  assert.equal(partnerEffect('approved'), 'applied');
  assert.equal(partnerEffect(null), 'applied');
  assert.equal(partnerEffect('pending'), 'none');
  assert.equal(partnerEffect('rejected'), 'none');
});

check('POS effect: approved + fulfilled only', () => {
  assert.equal(posEffect('approved', 'delivered'), 'applied');
  assert.equal(posEffect('approved', 'confirmed'), 'applied');
  assert.equal(posEffect('pending', 'delivered'), 'none');
  assert.equal(posEffect('pending', 'pending'), 'none');
  assert.equal(posEffect('approved', 'cancelled'), 'none');
  assert.equal(posEffect('approved', 'returned'), 'none');
  assert.equal(posEffect('rejected', 'cancelled'), 'none');
  assert.equal(posEffect('approved', 'pending'), 'none');
});

check('transfer effect classification', () => {
  assert.equal(transferEffect('approved', 'received'), 'received');
  assert.equal(transferEffect('approved', 'in_transit'), 'in_transit');
  assert.equal(transferEffect('approved', 'pending'), 'in_transit');
  assert.equal(transferEffect('approved', 'cancelled'), 'none');
  assert.equal(transferEffect('pending', 'pending'), 'none');
  assert.equal(transferEffect('pending', 'received'), 'none');
  assert.equal(transferEffect('rejected', 'cancelled'), 'none');
});

check('effect transitions decide reverse/apply', () => {
  assert.deepEqual(effectTransition('none', 'applied', 'none'),
    { reverseOld: false, applyNew: true, changed: true });
  assert.deepEqual(effectTransition('applied', 'none', 'none'),
    { reverseOld: true, applyNew: false, changed: true });
  assert.deepEqual(effectTransition('received', 'in_transit', 'none'),
    { reverseOld: true, applyNew: true, changed: true });
  assert.deepEqual(effectTransition('none', 'none', 'none'),
    { reverseOld: false, applyNew: false, changed: false });
});

check('super admin role detection', () => {
  assert.equal(isSuperAdminRole({ id: 1 }), true);
  assert.equal(isSuperAdminRole({ id: 9, slug: 'super_admin' }), true);
  assert.equal(isSuperAdminRole({ id: 9, name: 'Super Admin' }), true);
  assert.equal(isSuperAdminRole({ id: 2, slug: 'admin', name: 'Admin' }), false);
  assert.equal(isSuperAdminRole(null), false);
});

const guardBase = {
  actorId: 2, actorIsSuperAdmin: false, targetId: 5,
  targetWasSuperAdmin: false, targetWillBeSuperAdmin: false,
  sensitiveChange: true, roleChanged: true, willBeInactive: false,
  otherActiveSuperAdmins: 1,
};

check('user guard: ordinary admin edit allowed', () => {
  assert.equal(userEditGuard(guardBase), null);
  assert.equal(userEditGuard({ ...guardBase, willBeInactive: true }), null);
});

check('user guard: self demote/deactivate blocked', () => {
  assert.match(userEditGuard({ ...guardBase, actorId: 5 }), /own role/);
  assert.match(userEditGuard({
    ...guardBase, actorId: 5, roleChanged: false, willBeInactive: true,
  }), /own account/);
  // Self name/phone/password edit is fine.
  assert.equal(userEditGuard({
    ...guardBase, actorId: 5, roleChanged: false, willBeInactive: false,
  }), null);
});

check('user guard: last super admin cannot be demoted/deactivated', () => {
  const last = {
    ...guardBase, actorIsSuperAdmin: true, targetWasSuperAdmin: true,
    targetWillBeSuperAdmin: false, otherActiveSuperAdmins: 0,
  };
  assert.match(userEditGuard(last), /last active Super Admin/);
  assert.match(userEditGuard({
    ...last, targetWillBeSuperAdmin: true, roleChanged: false, willBeInactive: true,
  }), /last active Super Admin/);
  assert.equal(userEditGuard({ ...last, otherActiveSuperAdmins: 1 }), null);
});

check('user guard: only super admin assigns/touches super admin', () => {
  assert.match(userEditGuard({ ...guardBase, targetWillBeSuperAdmin: true }),
    /Only a Super Administrator can assign/);
  assert.match(userEditGuard({
    ...guardBase, targetWasSuperAdmin: true, targetWillBeSuperAdmin: true,
    roleChanged: false,
  }), /Only a Super Administrator can change/);
  // Non-sensitive touch (name/phone) of a super admin by admin is ok.
  assert.equal(userEditGuard({
    ...guardBase, targetWasSuperAdmin: true, targetWillBeSuperAdmin: true,
    roleChanged: false, sensitiveChange: false,
  }), null);
  assert.equal(userEditGuard({
    ...guardBase, actorIsSuperAdmin: true, targetWillBeSuperAdmin: true,
  }), null);
});

check('date validation', () => {
  assert.equal(isValidDateOnly('2026-12-25'), true);
  assert.equal(isValidDateOnly('2026-02-29'), false); // 2026 not a leap year
  assert.equal(isValidDateOnly('2024-02-29'), true);
  assert.equal(isValidDateOnly('25-12-2026'), false);
  assert.equal(isValidDateOnly('2026-13-01'), false);
  assert.equal(isValidDateOnly(''), false);
  assert.equal(dateOnlyOf(new Date(2026, 11, 25, 23, 59)), '2026-12-25');
  assert.equal(dateOnlyOf(null), null);
  assert.equal(dateOnlyOf('not a date'), null);
});

console.log(`\n${passed} full-edit tests passed`);
