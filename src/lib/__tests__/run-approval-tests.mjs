/**
 * Unit tests for src/lib/approvals-shared.ts (purchase/transfer approval).
 * Run: node src/lib/__tests__/run-approval-tests.mjs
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
const outDir = mkdtempSync(join(tmpdir(), 'bytex-approval-tests-'));
execSync(
  `npx tsc ${join(libDir, 'approvals-shared.ts')} --outDir ${outDir} --module commonjs --target es2022 --moduleResolution node10 --esModuleInterop --skipLibCheck`,
  { stdio: 'inherit', cwd: join(libDir, '..', '..') }
);
const require = createRequire(import.meta.url);
const {
  isApprovalExemptAdmin,
  canApproveRequests,
  canApproveSection,
  approvalSectionForKind,
  needsApproval,
  canReviewRequest,
  effectiveApprovalStatus,
  isApprovedRow,
} = require(join(outDir, 'approvals-shared.js'));

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };

const superAdmin = { id: 1, role_id: 1, role_slug: 'super-admin', role_name: 'Super Admin' };
const admin = { id: 2, role_id: 2, role_slug: 'admin', role_name: 'Admin' };
const manager = { id: 3, role_id: 5, role_slug: 'shop-manager', role_name: 'Shop Manager', menu_access: null };
const approver = { id: 4, role_id: 9, role_slug: 'warehouse-supervisor', role_name: 'Warehouse Supervisor', menu_access: JSON.stringify(['/admin/approvals', '/admin/inventory']) };
const tickedNoApprovals = { id: 5, role_id: 10, role_slug: 'sales', role_name: 'Sales', menu_access: JSON.stringify(['/admin/pos']) };
const warehouseAdmin = { id: 6, role_id: 11, role_slug: 'warehouse-admin', role_name: 'Warehouse Admin', menu_access: null };

check('admin and super admin are exempt (auto-approved)', () => {
  assert.equal(isApprovalExemptAdmin(superAdmin), true);
  assert.equal(isApprovalExemptAdmin(admin), true);
  assert.equal(needsApproval(admin), false);
  assert.equal(needsApproval(superAdmin), false);
});

check('non-admin needs approval, incl. approver and legacy NULL role', () => {
  assert.equal(needsApproval(manager), true);
  assert.equal(needsApproval(approver), true);
  assert.equal(needsApproval(warehouseAdmin), true);
  assert.equal(needsApproval(null), true);
});

check('who can approve: admin always, ticked Approvals menu, else no', () => {
  assert.equal(canApproveRequests(superAdmin), true);
  assert.equal(canApproveRequests(admin), true);
  assert.equal(canApproveRequests(approver), true);
  assert.equal(canApproveRequests(manager), false); // NULL selection does not grant
  assert.equal(canApproveRequests(tickedNoApprovals), false);
  assert.equal(canApproveRequests(warehouseAdmin), false);
  assert.equal(canApproveRequests(null), false);
});

check('array menu_access also grants approval', () => {
  assert.equal(canApproveRequests({ id: 7, role_slug: 'x', menu_access: ['/admin/approvals'] }), true);
});

check('nobody approves own request except admin', () => {
  assert.equal(canReviewRequest(approver, approver.id), false);
  assert.equal(canReviewRequest(approver, manager.id), true);
  assert.equal(canReviewRequest(admin, admin.id), true);
  assert.equal(canReviewRequest(manager, approver.id), false);
});

check('legacy rows count as approved', () => {
  assert.equal(effectiveApprovalStatus(null), 'approved');
  assert.equal(effectiveApprovalStatus({}), 'approved');
  assert.equal(effectiveApprovalStatus({ approval_status: null }), 'approved');
  assert.equal(effectiveApprovalStatus({ approval_status: 'pending' }), 'pending');
  assert.equal(effectiveApprovalStatus({ approval_status: 'rejected' }), 'rejected');
  assert.equal(isApprovedRow({ approval_status: 'pending' }), false);
  assert.equal(isApprovedRow({}), true);
});

const purchaseApprover = { id: 8, role_slug: 'buyer', menu_access: JSON.stringify(['/admin/approvals/purchase']) };
const transferApprover = { id: 9, role_slug: 'warehouse', menu_access: ['/admin/approvals/transfer'] };

check('split sections: tick grants only its own section', () => {
  assert.equal(canApproveSection(purchaseApprover, 'purchase'), true);
  assert.equal(canApproveSection(purchaseApprover, 'transfer'), false);
  assert.equal(canApproveSection(transferApprover, 'transfer'), true);
  assert.equal(canApproveSection(transferApprover, 'purchase'), false);
  assert.equal(canApproveRequests(purchaseApprover), true);
  assert.equal(canApproveRequests(purchaseApprover, 'transfer'), false);
  assert.equal(canApproveSection(admin, 'purchase'), true);
  assert.equal(canApproveSection(admin, 'transfer'), true);
  assert.equal(canApproveSection(manager, 'purchase'), false);
});

check('legacy combined Approvals tick grants both sections', () => {
  assert.equal(canApproveSection(approver, 'purchase'), true);
  assert.equal(canApproveSection(approver, 'transfer'), true);
});

check('kind maps to section; review respects section + own request', () => {
  assert.equal(approvalSectionForKind('partner_purchase'), 'purchase');
  assert.equal(approvalSectionForKind('purchase_order'), 'purchase');
  assert.equal(approvalSectionForKind('purchase_order_receive'), 'purchase');
  assert.equal(approvalSectionForKind('stock_transfer'), 'transfer');
  assert.equal(canReviewRequest(purchaseApprover, manager.id, 'partner_purchase'), true);
  assert.equal(canReviewRequest(purchaseApprover, manager.id, 'stock_transfer'), false);
  assert.equal(canReviewRequest(transferApprover, manager.id, 'stock_transfer'), true);
  assert.equal(canReviewRequest(transferApprover, transferApprover.id, 'stock_transfer'), false);
});

console.log(`\n${passed}/${passed} approval tests passed`);
