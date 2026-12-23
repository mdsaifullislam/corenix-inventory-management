/**
 * Unit tests for src/lib/emi.ts. Same pattern as the other run-*-tests:
 * compile the pure module with the project's tsc, then node:assert.
 * Run: node src/lib/__tests__/run-emi-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-emi-tests-'));
execSync(
  `npx tsc ${join(libDir, 'emi.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const { calculateEmi } = createRequire(import.meta.url)(join(outDir, 'emi.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}
function invariants(r, down) {
  const sum = r.schedule.reduce((s, row) => s + row.emi, 0);
  assert.equal(sum, r.installmentsTotal, 'schedule sums to installmentsTotal');
  assert.equal(r.totalPayable, down + r.installmentsTotal, 'down counted once');
  assert.equal(
    r.installmentsTotal,
    r.principal + r.fee + r.totalInterest,
    'installments = principal + fee + interest'
  );
  assert.ok(r.schedule.every((row) => row.emi >= 0 && row.principal >= 0 && row.interest >= 0));
  if (r.schedule.length) assert.equal(r.schedule.at(-1).endingBalance, 0);
}

check('0% no fee: equal installments, exact sum', () => {
  const r = calculateEmi({ price: 16000, downPayment: 0, months: 12, scheme: 'zero_percent', annualRatePercent: 0, feePercent: 0 });
  invariants(r, 0);
  assert.equal(r.totalInterest, 0);
  assert.equal(r.totalPayable, 16000);
});

check('fee is financed into monthly + schedule + total', () => {
  const r = calculateEmi({ price: 100000, downPayment: 20000, months: 12, scheme: 'zero_percent', annualRatePercent: 0, feePercent: 2 });
  invariants(r, 20000);
  assert.equal(r.fee, 1600);
  assert.equal(r.installmentsTotal, 81600);
  assert.equal(r.monthlyEmi, 6800);
  assert.equal(r.totalPayable, 101600);
});

check('flat rate interest exact (audit 708 vs 700 case shape)', () => {
  const r = calculateEmi({ price: 12000, downPayment: 0, months: 12, scheme: 'flat_rate', annualRatePercent: 7, feePercent: 0 });
  invariants(r, 0);
  assert.equal(r.totalInterest, 840);
  assert.equal(r.schedule.reduce((s, x) => s + x.interest, 0), 840);
});

check('reducing balance with fee + down payment', () => {
  const r = calculateEmi({ price: 250000, downPayment: 50000, months: 24, scheme: 'reducing_balance', annualRatePercent: 9.5, feePercent: 1.5 });
  invariants(r, 50000);
  assert.ok(r.totalInterest > 0);
});

check('tiny principal, long tenure: no negative installment', () => {
  const r = calculateEmi({ price: 100, downPayment: 90, months: 36, scheme: 'zero_percent', annualRatePercent: 0, feePercent: 0 });
  invariants(r, 90);
  assert.equal(r.installmentsTotal, 10);
});

check('down payment clamped, fully paid = no schedule', () => {
  const r = calculateEmi({ price: 5000, downPayment: 99999, months: 12, scheme: 'zero_percent', annualRatePercent: 0, feePercent: 2 });
  assert.equal(r.principal, 0);
  assert.equal(r.totalPayable, 5000);
  assert.equal(r.schedule.length, 0);
});

check('all schemes/tenures invariant sweep', () => {
  for (const scheme of ['zero_percent', 'flat_rate', 'reducing_balance'])
    for (const months of [3, 6, 9, 12, 18, 24, 36])
      for (const feePercent of [0, 1.5, 3]) {
        const r = calculateEmi({ price: 137999, downPayment: 12345, months, scheme, annualRatePercent: 11, feePercent });
        invariants(r, 12345);
      }
});

console.log(`\nAll ${passed} EMI tests passed.`);
