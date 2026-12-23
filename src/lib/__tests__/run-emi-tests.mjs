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
  `npx tsc ${join(libDir, 'emi.ts')} ${join(libDir, 'emi-config-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const { calculateEmi, calculateEmiCharges } = require(join(outDir, 'emi.js'));
const {
  validateEmiConfig, publicEmiConfig, cloneDefaultEmiConfig,
  emiAvailable, hasZeroChargeEmi, lowestEmiMonthly,
  DEFAULT_EMI_CONFIG, DEFAULT_EMI_CHARGES,
} =
  require(join(outDir, 'emi-config-shared.js'));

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

check('default EMI config validates and seeds the 8 hardcoded banks', () => {
  const config = validateEmiConfig(cloneDefaultEmiConfig());
  assert.equal(config.banks.length, 8);
  assert.deepEqual(
    config.banks.map((b) => [b.id, b.maxTenure, b.feePercent]),
    DEFAULT_EMI_CONFIG.banks.map((b) => [b.id, b.maxTenure, b.feePercent])
  );
  assert.equal(config.settings.minPrice, 5000);
  assert.deepEqual(config.settings.allowedTenures, [3, 6, 9, 12, 18, 24, 30, 36]);
  assert.deepEqual(config.banks[0].charges, DEFAULT_EMI_CHARGES);
});

check('config validation rejects bad rates and tenures', () => {
  const bad = (mutate) => {
    const config = cloneDefaultEmiConfig();
    mutate(config);
    assert.throws(() => validateEmiConfig(config));
  };
  bad((c) => { c.banks[0].feePercent = 101; });
  bad((c) => { c.banks[0].interestRatePercent = -1; });
  bad((c) => { c.banks[0].maxTenure = 61; });
  bad((c) => { c.banks[0].maxTenure = 0; });
  bad((c) => { c.banks[0].scheme = 'weekly'; });
  bad((c) => { c.settings.allowedTenures = [3, 61]; });
  bad((c) => { c.settings.defaultTenure = 10; }); // not in allowed list
  bad((c) => { c.settings.minPrice = -5; });
  bad((c) => { c.banks.forEach((b) => { b.enabled = false; }); }); // enabled, no bank
  bad((c) => { c.banks = []; });
  bad((c) => { c.banks[0].charges['12'] = 101; });
  bad((c) => { c.banks[0].charges['12'] = -0.5; });
  bad((c) => { c.banks[0].charges = 'flat'; });
});

check('config normalization: sort, slug ids, public filter', () => {
  const config = cloneDefaultEmiConfig();
  config.banks.reverse();
  config.banks[0].enabled = false;
  config.banks.push({
    id: '', name: 'Test Bank!', shortName: 'Test', cards: '', maxTenure: 6,
    feePercent: 1.5, interestRatePercent: 0, scheme: 'zero_percent',
    charges: { '3': 1, '6': 2 }, enabled: true, sortOrder: 99,
  });
  const normalized = validateEmiConfig(config);
  assert.equal(normalized.banks.at(-1).id, 'test-bank');
  assert.deepEqual(normalized.banks.map((b) => b.sortOrder), normalized.banks.map((_, i) => i));
  const pub = publicEmiConfig(normalized);
  assert.ok(pub.banks.every((b) => b.enabled));
  assert.equal(pub.banks.length, normalized.banks.length - 1);
});

check('charge table matches the 32,000 example exactly', () => {
  const rows = calculateEmiCharges(32000, [3, 6, 9, 12, 18, 24, 30, 36], DEFAULT_EMI_CHARGES);
  assert.deepEqual(
    rows.map((r) => [r.months, r.charge, r.installment, r.overallCost]),
    [
      [3, 1664, 11221, 33664],
      [6, 2192, 5699, 34192],
      [9, 2925, 3881, 34925],
      [12, 3686, 2974, 35686],
      [18, 4899, 2050, 36899],
      [24, 6643, 1610, 38643],
      [30, 7107, 1304, 39107],
      [36, 8563, 1127, 40563],
    ]
  );
  assert.deepEqual(rows.map((r) => r.chargePercent), [5.2, 6.85, 9.14, 11.52, 15.31, 20.76, 22.21, 26.76]);
  for (const r of rows) assert.equal(r.overallCost, 32000 + r.charge);
});

check('legacy config without charges gets defaults + 30-month row', () => {
  const legacy = cloneDefaultEmiConfig();
  legacy.settings.allowedTenures = [3, 6, 9, 12, 18, 24, 36]; // old default
  legacy.banks.forEach((b) => delete b.charges);
  const config = validateEmiConfig(legacy);
  assert.deepEqual(config.settings.allowedTenures, [3, 6, 9, 12, 18, 24, 30, 36]);
  assert.deepEqual(config.banks[0].charges, DEFAULT_EMI_CHARGES);
  // A customized tenure list is not migrated.
  const custom = cloneDefaultEmiConfig();
  custom.settings.allowedTenures = [6, 12];
  custom.banks.forEach((b) => delete b.charges);
  assert.deepEqual(validateEmiConfig(custom).settings.allowedTenures, [6, 12]);
});

check('custom charges preserved, missing tenures filled, public copy is deep', () => {
  const config = cloneDefaultEmiConfig();
  config.banks[0].charges = { '12': 0, '15': 13.5 };
  config.settings.allowedTenures = [3, 12, 15];
  config.settings.defaultTenure = 12;
  const normalized = validateEmiConfig(config);
  assert.equal(normalized.banks[0].charges['12'], 0);
  assert.equal(normalized.banks[0].charges['15'], 13.5);
  assert.equal(normalized.banks[0].charges['3'], DEFAULT_EMI_CHARGES['3']);
  const pub = publicEmiConfig(normalized);
  pub.banks[0].charges['12'] = 99;
  assert.equal(normalized.banks[0].charges['12'], 0);
});

check('surface gating: enabled, minimum, enabled bank', () => {
  const config = cloneDefaultEmiConfig(); // enabled, min 5000, 8 banks
  assert.equal(emiAvailable(config, 5000), true);
  assert.equal(emiAvailable(config, 4999), false);
  assert.equal(emiAvailable(config, 0), false);
  config.settings.minPrice = 20000;
  assert.equal(emiAvailable(config, 16000), false);
  assert.equal(emiAvailable(config, 20000), true);
  config.settings.enabled = false;
  assert.equal(emiAvailable(config, 100000), false);
  config.settings.enabled = true;
  config.banks.forEach((b) => { b.enabled = false; });
  assert.equal(emiAvailable(config, 100000), false);
});

check('0% label only when a bank really charges 0% within its max', () => {
  const config = cloneDefaultEmiConfig(); // seeded charges all > 0
  assert.equal(hasZeroChargeEmi(config), false);
  config.banks[0].charges['12'] = 0; // City Bank max 36
  assert.equal(hasZeroChargeEmi(config), true);
  config.banks[0].charges['12'] = 5;
  const dbbl = config.banks.find((b) => b.id === 'dbbl'); // max 12
  dbbl.charges['36'] = 0; // beyond max tenure: does not count
  assert.equal(hasZeroChargeEmi(config), false);
  dbbl.charges['6'] = 0;
  assert.equal(hasZeroChargeEmi(config), true);
  dbbl.enabled = false;
  assert.equal(hasZeroChargeEmi(config), false);
  config.settings.enabled = false;
  dbbl.enabled = true;
  assert.equal(hasZeroChargeEmi(config), false);
});

check('lowest monthly uses charges, bank max, gating', () => {
  const config = cloneDefaultEmiConfig();
  // 32,000: longest tenure wins -> City Bank 36mo, 1127/mo (screenshot row).
  assert.deepEqual(lowestEmiMonthly(config, 32000), {
    installment: 1127, months: 36, bankShortName: 'City Amex / Visa', chargePercent: 26.76,
  });
  // City disabled -> best is a 24-month bank: round(38643/24) = 1610.
  config.banks[0].enabled = false;
  const next = lowestEmiMonthly(config, 32000);
  assert.equal(next.installment, 1610);
  assert.equal(next.months, 24);
  // Below minimum / disabled -> null (surface hides the figure).
  assert.equal(lowestEmiMonthly(config, 4999), null);
  config.settings.enabled = false;
  assert.equal(lowestEmiMonthly(config, 32000), null);
});

console.log(`\nAll ${passed} EMI tests passed.`);
