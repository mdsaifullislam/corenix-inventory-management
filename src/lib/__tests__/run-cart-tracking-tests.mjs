/**
 * Unit tests for src/lib/cart-tracking-shared.ts (abandoned-cart
 * status logic + sync payload validation).
 * Run: node src/lib/__tests__/run-cart-tracking-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-cart-tests-'));
execSync(
  `npx tsc ${join(libDir, 'cart-tracking-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const {
  ABANDONED_AFTER_MINUTES,
  deriveCartStatus,
  isValidCartSessionKey,
  validateCartSyncPayload,
  cartIdentityFromDecoded,
} = require(join(outDir, 'cart-tracking-shared.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

const now = new Date('2026-12-24T14:00:00+06:00').getTime();
const minsAgo = (m) => new Date(now - m * 60_000);

check('threshold is 30 minutes', () => {
  assert.equal(ABANDONED_AFTER_MINUTES, 30);
});

check('recent cart with items is active', () => {
  assert.equal(deriveCartStatus({ itemCount: 2, lastActivityAt: minsAgo(5), now }), 'active');
  assert.equal(deriveCartStatus({ itemCount: 2, lastActivityAt: minsAgo(30), now }), 'active');
});

check('idle over 30 min with items and no order is abandoned', () => {
  assert.equal(deriveCartStatus({ itemCount: 1, lastActivityAt: minsAgo(31), now }), 'abandoned');
  assert.equal(deriveCartStatus({ itemCount: 3, lastActivityAt: minsAgo(60 * 26), now }), 'abandoned');
});

check('converted wins over idle time', () => {
  assert.equal(
    deriveCartStatus({ itemCount: 1, convertedOrderId: 42, lastActivityAt: minsAgo(999), now }),
    'converted'
  );
  assert.equal(
    deriveCartStatus({ itemCount: 0, storedStatus: 'converted', lastActivityAt: minsAgo(999), now }),
    'converted'
  );
});

check('empty cart is cleared, never abandoned', () => {
  assert.equal(deriveCartStatus({ itemCount: 0, lastActivityAt: minsAgo(999), now }), 'cleared');
});

check('session key validation', () => {
  assert.equal(isValidCartSessionKey('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidCartSessionKey('short'), false);
  assert.equal(isValidCartSessionKey('has spaces in it........'), false);
  assert.equal(isValidCartSessionKey(null), false);
  assert.equal(isValidCartSessionKey(12345678901234567890), false);
});

check('valid payload normalises totals', () => {
  const payload = validateCartSyncPayload({
    sessionKey: '550e8400-e29b-41d4-a716-446655440000',
    items: [
      { itemKey: '17', productId: 17, name: 'Ryzen 7', quantity: 2, unitPrice: 13700 },
      { itemKey: '99-color-red', productId: 99, name: 'Keyboard', quantity: 1, unitPrice: 2850.5 },
    ],
  });
  assert.ok(payload);
  assert.equal(payload.itemCount, 3);
  assert.equal(payload.totalValue, 13700 * 2 + 2850.5);
});

check('empty items payload is valid (cart cleared)', () => {
  const payload = validateCartSyncPayload({
    sessionKey: '550e8400-e29b-41d4-a716-446655440000',
    items: [],
  });
  assert.ok(payload);
  assert.equal(payload.itemCount, 0);
  assert.equal(payload.totalValue, 0);
});

check('invalid payloads rejected', () => {
  const key = '550e8400-e29b-41d4-a716-446655440000';
  assert.equal(validateCartSyncPayload(null), null);
  assert.equal(validateCartSyncPayload({ sessionKey: 'x', items: [] }), null);
  assert.equal(validateCartSyncPayload({ sessionKey: key, items: 'nope' }), null);
  assert.equal(
    validateCartSyncPayload({ sessionKey: key, items: [{ itemKey: '1', name: 'A', quantity: 0, unitPrice: 10 }] }),
    null
  );
  assert.equal(
    validateCartSyncPayload({ sessionKey: key, items: [{ itemKey: '1', name: 'A', quantity: 21, unitPrice: 10 }] }),
    null
  );
  assert.equal(
    validateCartSyncPayload({ sessionKey: key, items: [{ itemKey: '1', name: 'A', quantity: 1, unitPrice: -5 }] }),
    null
  );
  assert.equal(
    validateCartSyncPayload({ sessionKey: key, items: [{ itemKey: '1', name: '', quantity: 1, unitPrice: 10 }] }),
    null
  );
});

check('duplicate item keys deduped', () => {
  const payload = validateCartSyncPayload({
    sessionKey: '550e8400-e29b-41d4-a716-446655440000',
    items: [
      { itemKey: '17', name: 'Ryzen 7', quantity: 1, unitPrice: 13700 },
      { itemKey: '17', name: 'Ryzen 7', quantity: 1, unitPrice: 13700 },
    ],
  });
  assert.equal(payload.items.length, 1);
  assert.equal(payload.itemCount, 1);
});

check('staff token maps to staffUserId, never customerId (Guest bug)', () => {
  assert.deepEqual(cartIdentityFromDecoded([null, { type: 'staff', userId: 1 }]), {
    customerId: null,
    staffUserId: 1,
  });
});

check('customer token maps to customerId from either cookie', () => {
  assert.deepEqual(cartIdentityFromDecoded([{ type: 'customer', userId: 7 }, null]), {
    customerId: 7,
    staffUserId: null,
  });
  // Register sets the customer token in both cookies — same id, once.
  assert.deepEqual(
    cartIdentityFromDecoded([
      { type: 'customer', userId: 7 },
      { type: 'customer', userId: 7 },
    ]),
    { customerId: 7, staffUserId: null }
  );
});

check('guest / invalid tokens map to no identity', () => {
  assert.deepEqual(cartIdentityFromDecoded([null, undefined]), {
    customerId: null,
    staffUserId: null,
  });
  assert.deepEqual(
    cartIdentityFromDecoded([{ type: 'staff', userId: 'x' }, { type: 'other', userId: 3 }]),
    { customerId: null, staffUserId: null }
  );
});

console.log(`\nALL CART TRACKING TESTS PASS (${passed})`);
