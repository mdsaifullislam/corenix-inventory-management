/**
 * Unit tests for src/lib/checkout.ts (+ the pricing rule it reuses).
 * No test runner, no new dependencies: compiles the pure TypeScript
 * modules with the project's own tsc into a temp dir, then runs
 * node:assert checks (same pattern as run-sanitize-html-tests.mjs).
 *
 * Run:  node src/lib/__tests__/run-checkout-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-checkout-tests-'));

execSync(
  `npx tsc ${join(libDir, 'checkout.ts')} ${join(libDir, 'pricing.ts')} ` +
    `--outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);

const require = createRequire(import.meta.url);
const {
  validateCheckoutInput,
  priceOrder,
  stockTransition,
  isOrderTransitionAllowed,
  planPayment,
  dueAmountFor,
  SHIPPING_FEES,
  MAX_QTY_PER_ITEM,
} = require(join(outDir, 'checkout.js'));
const { parseVariantLine, resolveVariant } = require(join(outDir, 'variant-line-shared.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

const validBody = () => ({
  customerName: 'Test Buyer',
  customerPhone: '01712345678',
  customerEmail: '',
  deliveryType: 'inside_dhaka',
  shippingAddress: 'House 1, Road 2, Dhaka',
  paymentMethod: 'cod',
  items: [{ id: 5, quantity: 2 }],
});

// --- Validation -------------------------------------------------------------

check('valid input passes; branch derived from delivery type', () => {
  const r = validateCheckoutInput(validBody());
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.value.branchId, 2);
  assert.deepStrictEqual(r.value.lines, [{ productId: 5, quantity: 2, variantValueIds: [] }]);
  const shop2 = validateCheckoutInput({ ...validBody(), deliveryType: 'shop2' });
  assert.strictEqual(shop2.value.branchId, 3);
});

check('client-sent prices/totals/branch are ignored, not read', () => {
  const r = validateCheckoutInput({
    ...validBody(),
    branchId: 999,
    subtotal: 1,
    shippingFee: -5000,
    discountAmount: 999999,
    items: [{ id: 5, quantity: 1, price: 1 }],
  });
  assert.ok(r.ok);
  assert.strictEqual(r.value.branchId, 2);
  assert.strictEqual('subtotal' in r.value, false);
});

check('empty cart cannot check out', () => {
  assert.strictEqual(validateCheckoutInput({ ...validBody(), items: [] }).ok, false);
  assert.strictEqual(validateCheckoutInput({ ...validBody(), items: undefined }).ok, false);
});

check('quantity must be a positive whole number within the cap', () => {
  for (const quantity of [0, -5, 1.5, 9999, MAX_QTY_PER_ITEM + 1, 'two', NaN]) {
    const r = validateCheckoutInput({ ...validBody(), items: [{ id: 5, quantity }] });
    assert.strictEqual(r.ok, false, `quantity ${quantity} should be rejected`);
  }
});

check('duplicate lines aggregate before the cap is applied', () => {
  const ok = validateCheckoutInput({
    ...validBody(),
    items: [
      { id: 5, quantity: 3 },
      { id: 5, quantity: 4 },
      { id: 9, quantity: 1 },
    ],
  });
  assert.ok(ok.ok);
  assert.deepStrictEqual(ok.value.lines, [
    { productId: 5, quantity: 7, variantValueIds: [] },
    { productId: 9, quantity: 1, variantValueIds: [] },
  ]);
  const overCap = validateCheckoutInput({
    ...validBody(),
    items: [
      { id: 5, quantity: MAX_QTY_PER_ITEM },
      { id: 5, quantity: 1 },
    ],
  });
  assert.strictEqual(overCap.ok, false);
});

check('variant cart id parses (not NaN) and variants stay separate lines', () => {
  const r = validateCheckoutInput({
    ...validBody(),
    items: [
      { id: '5-45-67', quantity: 1 },
      { id: '5-46', productId: 5, variantValueIds: [46], quantity: 2 },
      { id: 5, quantity: 1 },
      { id: '5-45-67', quantity: 1 },
    ],
  });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual(r.value.lines, [
    { productId: 5, quantity: 1, variantValueIds: [] },
    { productId: 5, quantity: 2, variantValueIds: [45, 67] },
    { productId: 5, quantity: 2, variantValueIds: [46] },
  ]);
  // Contradictory / malformed variant refs are rejected, not guessed.
  for (const item of [
    { id: '5-45', productId: 9, quantity: 1 },
    { id: '5-45', variantValueIds: [46], quantity: 1 },
    { id: '5-45-45', quantity: 1 },
    { id: 'abc-45', quantity: 1 },
    { productId: 5, variantValueIds: ['x'], quantity: 1 },
  ]) {
    assert.strictEqual(
      validateCheckoutInput({ ...validBody(), items: [item] }).ok,
      false,
      JSON.stringify(item)
    );
  }
  // The per-product cap counts variant lines combined.
  assert.strictEqual(
    validateCheckoutInput({
      ...validBody(),
      items: [
        { id: '5-45', quantity: MAX_QTY_PER_ITEM },
        { id: '5-46', quantity: 1 },
      ],
    }).ok,
    false
  );
});

check('name, phone and address are required; email validated if given', () => {
  assert.strictEqual(validateCheckoutInput({ ...validBody(), customerName: ' ' }).ok, false);
  assert.strictEqual(validateCheckoutInput({ ...validBody(), customerPhone: '12' }).ok, false);
  assert.strictEqual(validateCheckoutInput({ ...validBody(), shippingAddress: '' }).ok, false);
  assert.strictEqual(validateCheckoutInput({ ...validBody(), customerEmail: 'not-an-email' }).ok, false);
  assert.ok(validateCheckoutInput({ ...validBody(), customerEmail: 'a@b.com' }).ok);
});

check('delivery type and payment method are whitelisted', () => {
  assert.strictEqual(validateCheckoutInput({ ...validBody(), deliveryType: 'free_everything' }).ok, false);
  assert.strictEqual(validateCheckoutInput({ ...validBody(), paymentMethod: 'barter' }).ok, false);
});

// --- Pricing ----------------------------------------------------------------

const gpu = {
  id: 5,
  name: 'Big GPU',
  sku: 'GPU-5',
  warranty_period: '3 Years',
  selling_price: '500000',
  discount_price: '480000',
  special_price: null,
  purchase_cost: '420000',
  avg_cost: '0',
};

check('server repricing: discount price below selling price counts', () => {
  const priced = priceOrder([{ product: gpu, quantity: 1 }], 'inside_dhaka');
  assert.strictEqual(priced.lines[0].unitPrice, 480000);
  assert.strictEqual(priced.subtotal, 480000);
  assert.strictEqual(priced.shippingFee, SHIPPING_FEES.inside_dhaka);
  assert.strictEqual(priced.discountAmount, 0);
  assert.strictEqual(priced.totalAmount, 480000 + 70);
});

check('live special price wins over discount price', () => {
  const priced = priceOrder([{ product: { ...gpu, special_price: '450000' }, quantity: 2 }], 'shop1');
  assert.strictEqual(priced.lines[0].unitPrice, 450000);
  assert.strictEqual(priced.subtotal, 900000);
  assert.strictEqual(priced.shippingFee, 0);
});

check('special/discount at or above selling price is ignored (store rule)', () => {
  const priced = priceOrder(
    [{ product: { ...gpu, discount_price: '510000', special_price: '500000' }, quantity: 1 }],
    'outside_dhaka'
  );
  assert.strictEqual(priced.lines[0].unitPrice, 500000);
  assert.strictEqual(priced.shippingFee, 130);
});

check('profit comes from real purchase cost, never a flat percentage', () => {
  const priced = priceOrder([{ product: gpu, quantity: 1 }], 'inside_dhaka');
  assert.strictEqual(priced.cogsTotal, 420000);
  assert.strictEqual(priced.grossProfit, 480000 - 420000);
  const noCost = priceOrder(
    [{ product: { ...gpu, purchase_cost: '0', avg_cost: '0' }, quantity: 1 }],
    'shop1'
  );
  assert.strictEqual(noCost.cogsTotal, 0);
  assert.strictEqual(noCost.grossProfit, 480000);
});

check('Call-for-Price product (no online price) cannot be ordered', () => {
  assert.throws(
    () =>
      priceOrder(
        [{ product: { ...gpu, selling_price: '0', discount_price: null }, quantity: 1 }],
        'shop1'
      ),
    /Call for Price/
  );
});

check('variant adjustment rides on the effective price; label/SKU carried', () => {
  const priced = priceOrder(
    [
      {
        product: gpu,
        quantity: 2,
        variantValueIds: [45],
        variantAdjustment: 2000,
        variantLabel: 'Color: Red',
        variantSkuSuffix: 'RED',
      },
      { product: gpu, quantity: 1, variantValueIds: [46], variantAdjustment: -1000, variantLabel: 'Color: Blue' },
    ],
    'shop1'
  );
  // Discount base 480000 + 2000 / - 1000, per variant line.
  assert.strictEqual(priced.lines[0].unitPrice, 482000);
  assert.strictEqual(priced.lines[0].productName, 'Big GPU (Color: Red)');
  assert.strictEqual(priced.lines[0].sku, 'GPU-5-RED');
  assert.strictEqual(priced.lines[1].unitPrice, 479000);
  assert.strictEqual(priced.subtotal, 482000 * 2 + 479000);
  // Adjustment alone never creates a price for a Call-for-Price base.
  assert.throws(
    () =>
      priceOrder(
        [{ product: { ...gpu, selling_price: '0', discount_price: null }, quantity: 1, variantAdjustment: 5000 }],
        'shop1'
      ),
    /Call for Price/
  );
});

check('variant resolution validates ownership, group uniqueness, stock', () => {
  const rows = [
    { value_id: 45, option_id: 1, product_id: 5, group_name: 'Color', label: 'Red', price_adjustment: '2000', sku_suffix: 'RED', quantity: null },
    { value_id: 46, option_id: 1, product_id: 5, group_name: 'Color', label: 'Blue', price_adjustment: -1000, sku_suffix: 'BLU', quantity: 3 },
    { value_id: 67, option_id: 2, product_id: 5, group_name: 'Type', label: 'Wireless', price_adjustment: 500, sku_suffix: null, quantity: 0 },
    { value_id: 99, option_id: 3, product_id: 9, group_name: 'Color', label: 'Green', price_adjustment: 1, sku_suffix: null, quantity: null },
  ];
  const ok = resolveVariant({ productId: 5, variantValueIds: [45] }, rows, 'Big GPU');
  assert.strictEqual(ok.adjustment, 2000);
  assert.strictEqual(ok.label, 'Color: Red');
  assert.strictEqual(ok.skuSuffix, 'RED');
  // Two values from one group, another product's value, a missing
  // value, and an out-of-stock value all fail loudly.
  assert.throws(() => resolveVariant({ productId: 5, variantValueIds: [45, 46] }, rows, 'Big GPU'), /Only one/);
  assert.throws(() => resolveVariant({ productId: 5, variantValueIds: [99] }, rows, 'Big GPU'), /no longer available/);
  assert.throws(() => resolveVariant({ productId: 5, variantValueIds: [1234] }, rows, 'Big GPU'), /no longer available/);
  assert.throws(() => resolveVariant({ productId: 5, variantValueIds: [67] }, rows, 'Big GPU'), /out of stock/);
  // POS shapes: numeric productId with a non-product cart key, and a
  // variant key in productId, both parse; other-house keys do not.
  assert.deepStrictEqual(parseVariantLine({ id: 'p-5', productId: 5, variantValueIds: [45] }), {
    productId: 5,
    variantValueIds: [45],
  });
  assert.deepStrictEqual(parseVariantLine({ productId: '5-45' }), {
    productId: 5,
    variantValueIds: [45],
  });
  assert.strictEqual(parseVariantLine({ id: 'oh-5' }), null);
});

// --- Reservation lifecycle ----------------------------------------------------

check('cancel releases, deliver deducts, repeats move nothing', () => {
  assert.deepStrictEqual(stockTransition('pending', 'cancelled'), {
    reservedDelta: -1,
    quantityDelta: 0,
    requiresAvailable: false,
  });
  assert.deepStrictEqual(stockTransition('shipped', 'delivered'), {
    reservedDelta: -1,
    quantityDelta: -1,
    requiresAvailable: false,
  });
  for (const s of ['pending', 'confirmed', 'delivered', 'cancelled']) {
    assert.deepStrictEqual(stockTransition(s, s), {
      reservedDelta: 0,
      quantityDelta: 0,
      requiresAvailable: false,
    });
  }
  // Same stock effect, different label: no movement.
  assert.strictEqual(stockTransition('pending', 'shipped').reservedDelta, 0);
  assert.strictEqual(stockTransition('cancelled', 'returned').quantityDelta, 0);
});

check('reversals restore stock exactly; re-claiming needs availability', () => {
  // Delivered by mistake -> back to pending: unit returns and is re-reserved.
  assert.deepStrictEqual(stockTransition('delivered', 'pending'), {
    reservedDelta: 1,
    quantityDelta: 1,
    requiresAvailable: false,
  });
  // Delivered -> cancelled/returned: unit restocks, nothing reserved.
  assert.deepStrictEqual(stockTransition('delivered', 'returned'), {
    reservedDelta: 0,
    quantityDelta: 1,
    requiresAvailable: false,
  });
  // Cancelled -> pending/delivered claims stock again: must check.
  assert.deepStrictEqual(stockTransition('cancelled', 'pending'), {
    reservedDelta: 1,
    quantityDelta: 0,
    requiresAvailable: true,
  });
  assert.deepStrictEqual(stockTransition('cancelled', 'delivered'), {
    reservedDelta: 0,
    quantityDelta: -1,
    requiresAvailable: true,
  });
});


// --- Order/payment transition rules + money coupling --------------------------

check('order transitions: forward + reversals only, no any-to-any', () => {
  for (const [from, to] of [
    ['pending','confirmed'],['pending','cancelled'],['confirmed','processing'],
    ['processing','shipped'],['shipped','delivered'],['shipped','returned'],
    ['delivered','cancelled'],['delivered','returned'],['delivered','shipped'],
    ['cancelled','pending'],['returned','delivered'],['pending','pending'],
  ]) assert.strictEqual(isOrderTransitionAllowed(from, to), true, `${from}->${to}`);
  for (const [from, to] of [
    ['pending','delivered'],['pending','shipped'],['cancelled','delivered'],
    ['cancelled','confirmed'],['returned','pending'],['returned','cancelled'],
    ['delivered','pending'],['delivered','confirmed'],['shipped','cancelled'],
    ['confirmed','delivered'],
  ]) assert.strictEqual(isOrderTransitionAllowed(from, to), false, `${from}->${to}`);
});

check('planPayment moves money with ledger deltas; retries are no-ops', () => {
  // unpaid -> paid: full amount in
  assert.deepStrictEqual(
    planPayment({ fromStatus: 'unpaid', paidAmount: 0, totalAmount: 1000, toStatus: 'paid' }),
    { ok: true, paymentStatus: 'paid', paidAmount: 1000, ledger: { amount: 1000, status: 'completed' } });
  // paid -> paid again: nothing moves
  assert.strictEqual(
    planPayment({ fromStatus: 'paid', paidAmount: 1000, totalAmount: 1000, toStatus: 'paid' }).ledger, null);
  // partial top-up, then refund of what is held
  assert.deepStrictEqual(
    planPayment({ fromStatus: 'partially_paid', paidAmount: 400, totalAmount: 1000, toStatus: 'paid' }).ledger,
    { amount: 600, status: 'completed' });
  assert.deepStrictEqual(
    planPayment({ fromStatus: 'paid', paidAmount: 1000, totalAmount: 1000, toStatus: 'refunded' }),
    { ok: true, paymentStatus: 'refunded', paidAmount: 0, ledger: { amount: 1000, status: 'refunded' } });
  // paid -> partially_paid is a partial refund
  assert.deepStrictEqual(
    planPayment({ fromStatus: 'paid', paidAmount: 1000, totalAmount: 1000, toStatus: 'partially_paid', requestedPaidAmount: 300 }).ledger,
    { amount: 700, status: 'refunded' });
});

check('planPayment rejects invented money', () => {
  assert.strictEqual(planPayment({ fromStatus: 'unpaid', paidAmount: 0, totalAmount: 1000, toStatus: 'refunded' }).ok, false);
  assert.strictEqual(planPayment({ fromStatus: 'unpaid', paidAmount: 0, totalAmount: 1000, toStatus: 'partially_paid' }).ok, false);
  assert.strictEqual(planPayment({ fromStatus: 'unpaid', paidAmount: 0, totalAmount: 1000, toStatus: 'partially_paid', requestedPaidAmount: 1000 }).ok, false);
  assert.strictEqual(planPayment({ fromStatus: 'unpaid', paidAmount: 0, totalAmount: 1000, toStatus: 'partially_paid', requestedPaidAmount: -5 }).ok, false);
});

check('due is zero for cancelled/returned, total-held otherwise', () => {
  assert.strictEqual(dueAmountFor('cancelled', 1000, 0), 0);
  assert.strictEqual(dueAmountFor('returned', 1000, 0), 0);
  assert.strictEqual(dueAmountFor('delivered', 1000, 400), 600);
  assert.strictEqual(dueAmountFor('pending', 1000, 1000), 0);
});

console.log(`\nAll ${passed} checkout tests passed.`);
