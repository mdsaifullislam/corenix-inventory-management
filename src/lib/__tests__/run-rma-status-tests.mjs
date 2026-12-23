/**
 * Unit tests for src/lib/rma-status.ts (requested-for-warranty lifecycle).
 * Run: node src/lib/__tests__/run-rma-status-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-rma-status-tests-'));
execSync(
  `npx tsc ${join(libDir, 'rma-status.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const {
  RMA_STATUSES, RMA_STEPS, RMA_STATUS_STEP,
  isRmaStatus, isRmaTerminal, isRmaActive, isRmaInHub, rmaStatusLabel,
} = require(join(outDir, 'rma-status.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

check('requested is the initial status, rejected exists, 13 values', () => {
  assert.equal(RMA_STATUSES[0], 'requested');
  assert.ok(RMA_STATUSES.includes('rejected'));
  assert.equal(RMA_STATUSES.length, 13);
  assert.equal(new Set(RMA_STATUSES).size, 13);
});

check('7 tracking stages, requested first', () => {
  assert.equal(RMA_STEPS.length, 7);
  assert.equal(RMA_STEPS[0].key, 'requested');
  assert.equal(RMA_STEPS[0].label, 'Requested for Warranty');
  assert.equal(RMA_STEPS[6].key, 'delivered');
});

check('step mapping: rejected stays at request stage, repair variants share stage', () => {
  assert.equal(RMA_STATUS_STEP.requested, 0);
  assert.equal(RMA_STATUS_STEP.rejected, 0);
  assert.equal(RMA_STATUS_STEP.received, 1);
  for (const s of ['repair', 'vendor', 'waiting_vendor', 'replacement', 'refund']) {
    assert.equal(RMA_STATUS_STEP[s], 4, s);
  }
  assert.equal(RMA_STATUS_STEP.ready_for_customer, 5);
  assert.equal(RMA_STATUS_STEP.delivered, 6);
  for (const s of RMA_STATUSES) assert.ok(s in RMA_STATUS_STEP, s);
});

check('active/terminal: requested active, rejected terminal', () => {
  assert.equal(isRmaActive('requested'), true);
  assert.equal(isRmaTerminal('requested'), false);
  assert.equal(isRmaTerminal('rejected'), true);
  assert.equal(isRmaActive('rejected'), false);
  assert.equal(isRmaTerminal('delivered'), true);
  assert.equal(isRmaTerminal('closed'), true);
  assert.equal(isRmaActive('repair'), true);
  assert.equal(isRmaActive(null), false);
});

check('in-hub only after approve/receive', () => {
  assert.equal(isRmaInHub('requested'), false);
  assert.equal(isRmaInHub('rejected'), false);
  assert.equal(isRmaInHub('delivered'), false);
  for (const s of ['received', 'inspection', 'diagnosis', 'repair', 'vendor', 'waiting_vendor', 'replacement', 'refund', 'ready_for_customer']) {
    assert.equal(isRmaInHub(s), true, s);
  }
});

check('labels + validation', () => {
  assert.equal(rmaStatusLabel('requested'), 'Requested for Warranty');
  assert.equal(rmaStatusLabel('rejected'), 'Rejected');
  assert.equal(rmaStatusLabel('received'), 'Received Product');
  assert.equal(RMA_STEPS[1].label, 'Received Product');
  assert.equal(isRmaStatus('requested'), true);
  assert.equal(isRmaStatus('pending'), false);
  assert.equal(isRmaStatus(null), false);
});

console.log(`\n${passed}/${passed} rma-status tests passed`);
