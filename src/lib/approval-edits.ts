import bcrypt from 'bcryptjs';
import { validateNewPassword } from '@/lib/password';
import { getCategoryBrandSeparation, withTrueCategory } from '@/lib/category-brand-separation';
import { query, queryOne, withTransaction, type DbConnection } from '@/lib/db';
import { ensureApprovalSchema, logApprovalEvent, parseApprovalPayload, ApprovalError } from '@/lib/approvals';
import { isApprovalExemptAdmin } from '@/lib/approvals-shared';
import {
  deriveStatus, normName, expandSerialField, lockPartnerStock,
  purchaseInventoryCountedQty, markPartnerSerialsSold, hasPaymentDateColumn,
  ensureCatalogueProduct,
} from '@/lib/partner-invoices';
import { serialStatusAtBranch, transferableSerialStatuses } from '@/lib/branch-stock';
import {
  roundMoney, moneyEq, normalizeApprovalStatus, isValidApprovalStatus,
  derivePartnerPaymentStatus, partnerTotals, posTotals, allocatePaidAcrossLines,
  planPaymentLogReconcile, serialKey, serialDiff, serialSetsEqual,
  serialQuantityError, partnerEffect, posEffect, transferEffect,
  isPartnerLineExcluded,
  isSuperAdminRole, userEditGuard, isValidDateOnly, dateOnlyOf,
  type ApprovalStatus,
} from '@/lib/full-edit-shared';

// ---------------------------------------------------------------------------
// Admin edit for purchase / sale / transfer / user records.
//
// Only Admin / Super Admin can edit; the edit applies immediately.
// Non-admins see no edit button and the edit API returns 403 — no
// edit-approval request is created.
//
// Two shapes are accepted by requestOrApplyEdit:
// 1. FULL edit (wanted.full = { header, lines }): every header field
//    and every line (product, quantity, serials, prices, status) is
//    editable, lines can be added/removed, approval/order/transfer
//    status can move in any direction. The edit runs in ONE
//    transaction that reverses the old stock/money effects and
//    applies the new ones:
//    - partner purchase: inventory marker quantity + serial registry
//      reversed/re-applied; units already sold downstream block
//      removing/changing their serial/product/quantity/branch (and
//      un-approving), while price/house/date/payment edits on the
//      same invoice still go through — stock-identical lines are
//      never touched, so a price-only edit cannot disturb stock.
//    - partner sale: old sale reversed (serials back to
//      available/reserved, inventory restored per marker rows,
//      source purchase status restored), new sale validated and
//      applied; payment log reconciled to the header paid amount.
//    - POS sale: inventory transactions (reference pos_order),
//      serial sold/order links and partner source status reversed
//      and re-applied; payments rows reconciled to paidAmount;
//      totals/COGS/profit recomputed from the lines.
//    - transfer: reversed according to the old status (received:
//      destination -qty, source +qty, serials back to source;
//      in_transit: source +qty, serials resting at source), then
//      applied according to the new status/approval.
//    - user: name/email/phone/role/branch/status/approval/avatar,
//      optional newPassword (bcrypt-hashed; the stored hash is
//      never loaded or editable). Self-demote/deactivate and
//      last-Super-Admin demote/deactivate are blocked; only a Super
//      Admin assigns the Super Admin role or changes a Super Admin
//      account's sensitive fields.
//    Pending/rejected records hold no stock effects, so editing
//    them only rewrites header/lines; moving approval
//    pending->approved applies effects, approved->pending/rejected
//    reverses them (blocked when units already sold downstream).
//    Dates rewrite created_at (header, lines, payment log, stock
//    markers), so ledger sequence follows the edited date.
//    Invoice/order/transfer numbers are editable with uniqueness
//    checks; payment-log references follow a renumbered invoice.
// 2. LEGACY flat edit (wanted = { houseName, linePrice:<id>, ... }):
//    the original limited fields, kept so the old modal and edit
//    requests saved before full edit keep working via applyEdit.
// ---------------------------------------------------------------------------

export type EditKind = 'edit_purchase' | 'edit_sale' | 'edit_transfer' | 'edit_user';

export interface EditChange { from: any; to: any }
export type EditChanges = Record<string, EditChange>;

export interface FullEditPayload {
  header: Record<string, any>;
  lines?: any[];
  /** Optional optimistic-concurrency guard from loadEditable. */
  baseUpdatedAt?: string | null;
}

const money = roundMoney;

function diffOf(current: Record<string, any>, wanted: Record<string, any>): EditChanges {
  const changes: EditChanges = {};
  for (const [key, to] of Object.entries(wanted)) {
    if (to === undefined) continue;
    const from = current[key] ?? null;
    const norm = (v: any) => (v === '' ? null : v);
    if (String(norm(from) ?? '') !== String(norm(to) ?? '')) {
      changes[key] = { from: norm(from), to: norm(to) };
    }
  }
  return changes;
}

async function branchName(conn: DbConnection | null, id: any): Promise<string | null> {
  if (!id) return null;
  const rows = conn
    ? (await conn.query<any[]>(`SELECT name FROM branches WHERE id = ?`, [id]))[0]
    : await query<any[]>(`SELECT name FROM branches WHERE id = ?`, [id]);
  return rows?.[0]?.name || `Branch ${id}`;
}

// ---------------------------------------------------------------------------
// Small shared helpers for the full-edit engine.
// ---------------------------------------------------------------------------

type Actor = {
  id: number;
  name?: string;
  role_slug?: string;
  role_name?: string;
  role_id?: number;
  menu_access?: any;
};

async function rows(conn: DbConnection, sql: string, params: any[] = []): Promise<any[]> {
  const [r] = await conn.query<any[]>(sql, params);
  return r || [];
}

async function one(conn: DbConnection, sql: string, params: any[] = []): Promise<any | null> {
  const r = await rows(conn, sql, params);
  return r[0] || null;
}

async function exec(conn: DbConnection, sql: string, params: any[] = []): Promise<any> {
  const [r] = await conn.query<any>(sql, params);
  return r;
}

const clip = (v: any, max: number) => String(v ?? '').slice(0, max);

function strOrNull(v: any, max = 500): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? clip(s, max) : null;
}

function reqStr(v: any, label: string, max = 255): string {
  const s = strOrNull(v, max);
  if (!s) throw new ApprovalError(400, `${label} is required.`);
  return s;
}

function numField(v: any, label: string, fallback = 0): number {
  if (v == null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new ApprovalError(400, `${label} must be a number.`);
  return n;
}

function moneyField(v: any, label: string, fallback = 0): number {
  const n = numField(v, label, fallback);
  if (n < 0) throw new ApprovalError(400, `${label} cannot be negative.`);
  return money(n);
}

function intField(v: any, label: string, fallback: number | null = null): number | null {
  if (v == null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new ApprovalError(400, `${label} must be a whole number.`);
  return n;
}

function qtyField(v: any, label: string): number {
  const n = intField(v, label, null);
  if (n == null || n < 1 || n > 10000) {
    throw new ApprovalError(400, `${label} quantity must be a whole number between 1 and 10000.`);
  }
  return n;
}

function boolField(v: any, fallback: boolean): boolean {
  if (v == null || v === '') return fallback;
  if (typeof v === 'string') return !['false', '0', 'no', ''].includes(v.trim().toLowerCase());
  return Boolean(v);
}

function dateField(v: any, label: string, fallback: string | null): string {
  const s = v == null || v === '' ? fallback : String(v).trim().slice(0, 10);
  if (!s || !isValidDateOnly(s)) {
    throw new ApprovalError(400, `${label} must be a valid date (YYYY-MM-DD).`);
  }
  return s;
}

function approvalField(v: any, fallback: ApprovalStatus): ApprovalStatus {
  if (v == null || v === '') return fallback;
  if (!isValidApprovalStatus(v)) {
    throw new ApprovalError(400, 'Approval status must be pending, approved or rejected.');
  }
  return normalizeApprovalStatus(v);
}

/** Header datetime for an edited date: new calendar day, old time-of-day. */
function dateTimeFor(dateOnly: string, oldValue: any): Date {
  const [y, m, d] = dateOnly.split('-').map(Number);
  const old = oldValue ? new Date(oldValue) : new Date();
  const base = Number.isNaN(old.getTime()) ? new Date() : old;
  return new Date(y, m - 1, d, base.getHours(), base.getMinutes(), base.getSeconds());
}

/** Format a Date as a naive wall-clock timestamp string for the
 *  TIMESTAMP (no tz) columns, avoiding pg session-tz shifting. */
function tsParam(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function serialListInput(v: any): string[] {
  if (Array.isArray(v)) return v.map((s) => String(s ?? '').trim());
  if (typeof v === 'string') {
    return v.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

function checkNoDuplicateSerials(allSerials: string[], scope: string) {
  const seen = new Map<string, string>();
  for (const s of allSerials) {
    const key = serialKey(s);
    if (seen.has(key)) {
      throw new ApprovalError(400, `Serial number ${s} appears more than once on this ${scope}.`);
    }
    seen.set(key, s);
  }
}

/** Advisory-lock inventory (product, branch) keys, sorted to avoid deadlock. */
async function lockInventoryKeys(
  conn: DbConnection,
  keys: { productId: number; branchId: number }[]
) {
  const sorted = [...keys].sort((a, b) => a.productId - b.productId || a.branchId - b.branchId);
  const seen = new Set<string>();
  for (const k of sorted) {
    if (!k.productId || !k.branchId) continue;
    const id = `${k.productId}:${k.branchId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    await conn.query(`SELECT pg_advisory_xact_lock(?, ?)`, [k.productId, k.branchId]);
  }
}

/** Lock serial-registry rows for the given serials (case-insensitive). */
async function lockSerialRows(conn: DbConnection, serials: string[]): Promise<any[]> {
  const list = [...new Set((serials || []).map((s) => String(s || '').trim()).filter(Boolean))];
  if (!list.length) return [];
  return rows(
    conn,
    `SELECT * FROM product_serials
     WHERE lower(serial_number) IN (${list.map(() => 'lower(?)').join(',')})
     ORDER BY id FOR UPDATE`,
    list
  );
}

/**
 * Adjust branch inventory by a signed delta across however many rows
 * exist for the product+branch (no unique index in the Dec-3
 * schema). Deductions respect reserved_qty and never clamp: if the
 * unreserved quantity is not there, the whole edit fails with a
 * clear message instead of silently corrupting stock.
 */
async function adjustInventory(
  conn: DbConnection,
  productId: number,
  branchId: number,
  delta: number,
  label: string
) {
  if (!delta) return;
  await lockInventoryKeys(conn, [{ productId, branchId }]);
  const invRows = await rows(
    conn,
    `SELECT id, quantity, reserved_qty FROM inventory
     WHERE product_id = ? AND branch_id = ? ORDER BY id FOR UPDATE`,
    [productId, branchId]
  );
  if (delta > 0) {
    if (invRows.length) {
      await exec(conn, `UPDATE inventory SET quantity = quantity + ?, updated_at = NOW() WHERE id = ?`,
        [delta, invRows[0].id]);
    } else {
      await exec(
        conn,
        `INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level)
         VALUES (?, ?, ?, 0, 5)`,
        [productId, branchId, delta]
      );
    }
    return;
  }
  let remaining = -delta;
  const available = invRows.reduce(
    (s, r) => s + Math.max(0, Number(r.quantity || 0) - Number(r.reserved_qty || 0)), 0
  );
  if (available < remaining) {
    throw new ApprovalError(
      409,
      `Insufficient stock for "${label}" at this branch: ${Math.max(0, available)} unreserved unit(s) available, ${remaining} needed. Edit cannot apply — resolve the stock first.`
    );
  }
  for (const row of invRows) {
    if (remaining <= 0) break;
    const take = Math.min(
      Math.max(0, Number(row.quantity || 0) - Number(row.reserved_qty || 0)), remaining
    );
    if (take <= 0) continue;
    const res = await exec(
      conn,
      `UPDATE inventory SET quantity = quantity - ?, updated_at = NOW()
       WHERE id = ? AND quantity - COALESCE(reserved_qty, 0) >= ?`,
      [take, row.id, take]
    );
    if (!res?.affectedRows) {
      throw new ApprovalError(409, `Stock for "${label}" changed during the edit; please retry.`);
    }
    remaining -= take;
  }
  if (remaining > 0) {
    throw new ApprovalError(409, `Insufficient stock for "${label}" at this branch. Edit cannot apply.`);
  }
}

async function writeInventoryTx(
  conn: DbConnection,
  opts: {
    productId: number;
    branchId: number;
    type: string;
    quantity: number;
    referenceType: string;
    referenceId: number;
    unitCost?: number;
    notes: string;
    actorId: number;
    createdAt?: Date | null;
  }
) {
  await exec(
    conn,
    `INSERT INTO inventory_transactions
       (product_id, branch_id, transaction_type, quantity, reference_type, reference_id,
        unit_cost, notes, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?::timestamp, NOW()))`,
    [
      opts.productId, opts.branchId, opts.type, opts.quantity, opts.referenceType,
      opts.referenceId, opts.unitCost ?? 0, clip(opts.notes, 255), opts.actorId,
      tsParam(opts.createdAt),
    ]
  );
}

/** Lock inventory rows for product/branch combos (before serials,
 *  matching POS/transfer lock order to avoid deadlocks). */
async function lockInventoryRowsFor(
  conn: DbConnection,
  keys: { productId: number; branchId: number }[]
) {
  const productIds = [...new Set(keys.map((k) => k.productId).filter(Boolean))];
  const branchIds = [...new Set(keys.map((k) => k.branchId).filter(Boolean))];
  if (!productIds.length || !branchIds.length) return;
  await lockInventoryKeys(conn, keys);
  await rows(
    conn,
    `SELECT id FROM inventory
     WHERE product_id IN (${productIds.map(() => '?').join(',')})
       AND branch_id IN (${branchIds.map(() => '?').join(',')})
     ORDER BY product_id, branch_id, id FOR UPDATE`,
    [...productIds, ...branchIds]
  );
}

async function requireBranch(conn: DbConnection, branchId: number, label = 'Branch') {
  const branch = await one(conn, `SELECT id, name, code, type, is_active FROM branches WHERE id = ?`, [branchId]);
  if (!branch) throw new ApprovalError(400, `${label} does not exist.`);
  return branch;
}

async function requireActiveBranchIfChanged(
  conn: DbConnection,
  branchId: number,
  oldBranchId: number,
  label = 'Branch'
) {
  const branch = await requireBranch(conn, branchId, label);
  if (Number(branchId) !== Number(oldBranchId) && Number(branch.is_active) === 0) {
    throw new ApprovalError(400, `${label} "${branch.name}" is inactive.`);
  }
  return branch;
}

/** Catalogue rows for line defaults/validation, keyed by product id. */
async function loadProducts(conn: DbConnection, productIds: (number | null)[]) {
  const ids = [...new Set(productIds.filter((x): x is number => !!x))];
  const byId = new Map<number, any>();
  if (!ids.length) return byId;
  const found = await rows(
    conn,
    `SELECT p.id, p.name, p.sku, p.barcode, p.model, p.category_id, p.warranty_period,
            p.selling_price, p.purchase_cost, p.avg_cost,
            b.name AS brand_name, c.name AS category_name
     FROM products p
     LEFT JOIN brands b ON b.id = p.brand_id
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  for (const p of withTrueCategory(await getCategoryBrandSeparation().catch(() => null), found)) byId.set(Number(p.id), p);
  for (const id of ids) {
    if (!byId.has(id)) {
      throw new ApprovalError(400, `Product #${id} no longer exists. Pick the product again.`);
    }
  }
  return byId;
}

async function loadEditOptions() {
  const [branches, houses, roles] = await Promise.all([
    query<any[]>(`SELECT id, name, code, type, is_active FROM branches ORDER BY id`),
    query<any[]>(
      `SELECT id, name, contact_person, phone, address FROM partner_houses ORDER BY name`
    ).catch(() => []),
    query<any[]>(`SELECT id, name, slug FROM roles ORDER BY id`),
  ]);
  return {
    branches: (branches || []).map((b: any) => ({
      id: Number(b.id), name: b.name, code: b.code, type: b.type,
      isActive: Number(b.is_active) !== 0,
    })),
    houses: (houses || []).map((h: any) => ({
      id: Number(h.id), name: h.name, contactPerson: h.contact_person,
      phone: h.phone, address: h.address,
    })),
    roles: (roles || []).map((r: any) => ({ id: Number(r.id), name: r.name, slug: r.slug })),
  };
}

/** Load current editable values + reference/title for one record. */
export type EditSource = 'partner' | 'pos';

/** source disambiguates edit_sale: partner invoice id vs POS order id
 *  (the two tables' ids can collide). Omitted = legacy partner-first.
 *  Returns the legacy current/meta PLUS full { header, lines, options }
 *  for the full-edit modal. */
export async function loadEditable(kind: EditKind, recordId: number, source?: EditSource) {
  await ensureApprovalSchema();
  const options = await loadEditOptions();
  if (kind === 'edit_purchase' || kind === 'edit_sale') {
    // recordId may be a partner invoice (purchase / sell-to-house) or,
    // for edit_sale, a POS order id prefixed by payload.posOrder.
    const inv = source === 'pos' ? null : await queryOne<any>(`SELECT * FROM partner_invoices WHERE id = ?`, [recordId]);
    if (inv) {
      const isPurchase = inv.type === 'purchase';
      const lineTable = isPurchase ? 'other_house_purchases' : 'other_house_sales';
      const rawLines = await query<any[]>(
        `SELECT * FROM ${lineTable} WHERE invoice_id = ? ORDER BY id`, [recordId]
      );
      const legacyLines = (rawLines || []).map((l: any) => ({
        id: l.id,
        product_name: l.product_name,
        quantity: l.quantity,
        price: Number(isPurchase ? l.unit_cost : l.unit_price) || 0,
      }));
      const current: Record<string, any> = {
        houseName: inv.house_name,
        branchId: inv.branch_id,
        notes: inv.notes,
      };
      for (const l of legacyLines) current[`linePrice:${l.id}`] = Number(l.price || 0);
      const payload = parseApprovalPayload(inv.approval_payload);
      const approvalStatus = normalizeApprovalStatus(inv.approval_status);
      const total = money(Number(inv.total_amount || 0));
      const paid = money(Number(inv.paid_amount || 0));
      // Inventory-counted quantity per purchase line (marker sum), so
      // the modal can show which lines actually hold branch stock.
      const countedByLine = new Map<number, number>();
      if (isPurchase && (rawLines || []).length) {
        const markers = await query<any[]>(
          `SELECT reference_id, COALESCE(SUM(quantity), 0) AS qty
           FROM inventory_transactions
           WHERE reference_type = 'other_house_purchase'
             AND reference_id IN (${(rawLines || []).map(() => '?').join(',')})
           GROUP BY reference_id`,
          (rawLines || []).map((l: any) => l.id)
        );
        for (const m of markers || []) countedByLine.set(Number(m.reference_id), Number(m.qty || 0));
      }
      const fullLines = (rawLines || []).map((l: any) => {
        const price = money(Number(isPurchase ? l.unit_cost : l.unit_price) || 0);
        return {
          id: Number(l.id),
          productId: l.product_id ? Number(l.product_id) : null,
          productName: l.product_name,
          brand: l.product_brand || null,
          category: l.product_category || null,
          model: l.product_model || null,
          quantity: Number(l.quantity || 1),
          price,
          unitCost: isPurchase ? price : money(Number(l.cost_price || 0)),
          unitPrice: isPurchase
            ? (l.selling_price == null ? null : money(Number(l.selling_price)))
            : price,
          costPrice: isPurchase ? price : money(Number(l.cost_price || 0)),
          sellingPrice: isPurchase
            ? (l.selling_price == null ? null : money(Number(l.selling_price)))
            : price,
          serials: expandSerialField(l.serial_number, Number(l.quantity || 1)),
          warranty: l.warranty_period || null,
          status: l.status,
          totalAmount: money(Number(isPurchase ? l.total_cost : l.total_amount) || 0),
          paidAmount: money(Number(l.paid_amount || 0)),
          dueAmount: money(Number(l.due_amount || 0)),
          inventoryCountedQty: isPurchase ? (countedByLine.get(Number(l.id)) || 0) : 0,
        };
      });
      return {
        reference: inv.invoice_no,
        title: `Edit ${isPurchase ? 'purchase' : 'sale'} ${inv.invoice_no} (${inv.house_name})`,
        current,
        meta: {
          partnerInvoice: true,
          type: inv.type,
          recordType: isPurchase ? 'partner_purchase' : 'partner_sale',
          approvalStatus: inv.approval_status,
          lines: legacyLines,
        },
        full: {
          header: {
            type: inv.type,
            invoiceNo: inv.invoice_no,
            houseName: inv.house_name,
            houseContact: inv.house_contact || null,
            housePhone: inv.house_phone || null,
            houseAddress: inv.house_address || null,
            branchId: Number(inv.branch_id),
            date: dateOnlyOf(inv.created_at),
            createdAt: inv.created_at ? new Date(inv.created_at).toISOString() : null,
            updatedAt: inv.updated_at ? new Date(inv.updated_at).toISOString() : null,
            totalAmount: total,
            paidAmount: paid,
            dueAmount: money(Math.max(0, total - paid)),
            paymentMethod: inv.payment_method || null,
            paymentReference: inv.payment_reference || null,
            notes: inv.notes || null,
            approvalStatus,
            paymentStatus: derivePartnerPaymentStatus(paid, total),
            isLend: Number(inv.is_lend ?? 1) !== 0,
            // No addToInventory toggle: a house purchase always adds
            // branch stock (sync toggle = website display only).
            paymentNotes: payload.paymentNotes || null,
          },
          lines: fullLines,
          options,
        },
      };
    }
    if (kind === 'edit_sale' && source !== 'partner') {
      const order = await queryOne<any>(`SELECT * FROM orders WHERE id = ? AND order_type = 'pos'`, [recordId]);
      if (order) {
        let customer: any = {};
        try {
          customer = typeof order.shipping_address_json === 'string'
            ? JSON.parse(order.shipping_address_json) : order.shipping_address_json || {};
        } catch { /* ignore */ }
        const items = await query<any[]>(
          `SELECT * FROM order_items WHERE order_id = ? ORDER BY id`, [recordId]
        );
        const payload = parseApprovalPayload(order.approval_payload);
        const metaItems: any[] = Array.isArray(payload.items) ? payload.items : [];
        const metaFor = (item: any, idx: number) =>
          metaItems.find((m: any) => Number(m.orderItemId) === Number(item.id)) || metaItems[idx] || {};
        const total = money(Number(order.total_amount || 0));
        const paid = money(Number(order.paid_amount || 0));
        return {
          reference: order.order_number,
          title: `Edit POS sale ${order.order_number}`,
          current: {
            customerName: customer.full_name || customer.name || null,
            customerPhone: customer.phone || null,
            customerAddress: customer.address || null,
            notes: order.notes,
            discountAmount: Number(order.discount_amount || 0),
          },
          meta: {
            posOrder: true,
            recordType: 'pos',
            approvalStatus: order.approval_status,
            lines: (items || []).map((i: any) => ({
              id: i.id, product_name: i.product_name, quantity: i.quantity,
              price: Number(i.unit_price || 0),
            })),
          },
          full: {
            header: {
              orderNumber: order.order_number,
              branchId: Number(order.branch_id),
              date: dateOnlyOf(order.created_at),
              createdAt: order.created_at ? new Date(order.created_at).toISOString() : null,
              updatedAt: order.updated_at ? new Date(order.updated_at).toISOString() : null,
              customerName: customer.full_name || customer.name || null,
              customerPhone: customer.phone || null,
              customerEmail: customer.email || null,
              customerAddress: customer.address || null,
              subtotal: money(Number(order.subtotal || 0)),
              discount: money(Number(order.discount_amount || 0)),
              discountAmount: money(Number(order.discount_amount || 0)),
              shippingFee: money(Number(order.shipping_fee || 0)),
              tax: money(Number(order.tax_amount || 0)),
              taxAmount: money(Number(order.tax_amount || 0)),
              totalAmount: total,
              paidAmount: paid,
              dueAmount: money(Math.max(0, total - paid)),
              cogsTotal: money(Number(order.cogs_total || 0)),
              grossProfit: money(Number(order.gross_profit || 0)),
              paymentMethod: order.payment_method || null,
              orderStatus: order.order_status,
              paymentStatus: order.payment_status,
              notes: order.notes || null,
              approvalStatus: normalizeApprovalStatus(order.approval_status),
            },
            lines: (items || []).map((i: any, idx: number) => {
              const m = metaFor(i, idx);
              return {
                id: Number(i.id),
                productId: i.product_id ? Number(i.product_id) : null,
                name: i.product_name,
                productName: i.product_name,
                sku: i.sku || null,
                quantity: Number(i.quantity || 1),
                unitPrice: money(Number(i.unit_price || 0)),
                price: money(Number(i.unit_price || 0)),
                unitCost: money(Number(i.unit_cost || 0)),
                costPrice: money(Number(i.unit_cost || 0)),
                serial: i.serial_number || null,
                serialNumber: i.serial_number || null,
                serials: i.serial_number ? [i.serial_number] : [],
                barcode: i.barcode || null,
                warranty: i.warranty_details || null,
                otherHouseId: m.isOtherHouse && m.ohId ? Number(m.ohId) : null,
                isOtherHouse: Boolean(m.isOtherHouse && m.ohId),
                totalPrice: money(Number(i.total_price || 0)),
                totalCost: money(Number(i.total_cost || 0)),
              };
            }),
            options,
          },
        };
      }
    }
    throw new ApprovalError(404, 'Invoice not found.');
  }
  if (kind === 'edit_transfer') {
    const tr = await queryOne<any>(`SELECT * FROM stock_transfers WHERE id = ?`, [recordId]);
    if (!tr) throw new ApprovalError(404, 'Transfer not found.');
    const items = await query<any[]>(
      `SELECT sti.*, p.name AS product_name, p.sku AS product_sku
       FROM stock_transfer_items sti LEFT JOIN products p ON p.id = sti.product_id
       WHERE sti.transfer_id = ? ORDER BY sti.id`, [recordId]
    );
    const current: Record<string, any> = {
      fromBranchId: tr.from_branch_id,
      toBranchId: tr.to_branch_id,
      notes: tr.notes,
    };
    for (const it of items || []) current[`itemQty:${it.id}`] = Number(it.quantity || 0);
    const parseSerials = (raw: any): string[] => {
      if (!raw) return [];
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return Array.isArray(parsed) ? parsed.map((s: any) => String(s)) : [];
      } catch { return []; }
    };
    return {
      reference: tr.transfer_number,
      title: `Edit transfer ${tr.transfer_number}`,
      current,
      meta: {
        recordType: 'transfer',
        approvalStatus: tr.approval_status,
        status: tr.status,
        lines: (items || []).map((i: any) => ({
          id: i.id, product_id: i.product_id, quantity: i.quantity,
          product_name: i.product_name,
        })),
      },
      full: {
        header: {
          transferNumber: tr.transfer_number,
          fromBranchId: Number(tr.from_branch_id),
          toBranchId: Number(tr.to_branch_id),
          date: dateOnlyOf(tr.created_at),
          createdAt: tr.created_at ? new Date(tr.created_at).toISOString() : null,
          updatedAt: tr.updated_at ? new Date(tr.updated_at).toISOString() : null,
          receivedDate: dateOnlyOf(tr.received_at),
          status: tr.status,
          approvalStatus: normalizeApprovalStatus(tr.approval_status),
          notes: tr.notes || null,
        },
        lines: (items || []).map((i: any) => ({
          id: Number(i.id),
          productId: Number(i.product_id),
          name: i.product_name || null,
          productName: i.product_name || null,
          sku: i.product_sku || null,
          quantity: Number(i.quantity || 0),
          receivedQty: Number(i.received_qty || 0),
          serials: parseSerials(i.serials_json),
        })),
        options,
      },
    };
  }
  const user = await queryOne<any>(
    `SELECT u.*, r.name AS role_name, r.slug AS role_slug
     FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
    [recordId]
  );
  if (!user) throw new ApprovalError(404, 'User not found.');
  return {
    reference: user.email,
    title: `Edit user ${user.name} (${user.email})`,
    current: { name: user.name, phone: user.phone, roleId: user.role_id, branchId: user.branch_id },
    meta: { recordType: 'user', approvalStatus: user.approval_status, lines: [] },
    full: {
      header: {
        name: user.name,
        email: user.email,
        phone: user.phone || null,
        roleId: user.role_id ? Number(user.role_id) : null,
        roleName: user.role_name || null,
        branchId: user.branch_id ? Number(user.branch_id) : null,
        status: user.status,
        isActive: user.status === 'active',
        approvalStatus: normalizeApprovalStatus(user.approval_status),
        avatar: user.avatar || null,
        date: dateOnlyOf(user.created_at),
        createdAt: user.created_at ? new Date(user.created_at).toISOString() : null,
        updatedAt: user.updated_at ? new Date(user.updated_at).toISOString() : null,
        newPassword: '',
      },
      lines: [],
      options,
    },
  };
}

// ---------------------------------------------------------------------------
// FULL EDIT — partner purchase / partner sale.
// ---------------------------------------------------------------------------

interface PartnerLineInput {
  id: number | null;
  productId: number | null;
  productName: string;
  brand: string | null;
  category: string | null;
  model: string | null;
  quantity: number;
  price: number;
  costPrice: number;
  sellingPrice: number | null;
  serials: string[];
  warranty: string;
  status: string | null;
}

function normalizePartnerLines(rawLines: any, isPurchase: boolean): PartnerLineInput[] {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new ApprovalError(400, 'At least one product line is required. Delete the invoice instead of removing every line.');
  }
  if (rawLines.length > 200) throw new ApprovalError(400, 'Too many lines on one invoice.');
  const seenIds = new Set<number>();
  const lines = rawLines.map((raw: any, idx: number) => {
    if (!raw || typeof raw !== 'object') {
      throw new ApprovalError(400, `Line ${idx + 1} is not valid.`);
    }
    const id = raw.id != null && raw.id !== '' && Number(raw.id) > 0 ? Number(raw.id) : null;
    if (id != null) {
      if (!Number.isInteger(id)) throw new ApprovalError(400, `Line ${idx + 1} has an invalid id.`);
      if (seenIds.has(id)) throw new ApprovalError(400, 'The same line appears more than once.');
      seenIds.add(id);
    }
    const productName = reqStr(raw.productName ?? raw.name, `Line ${idx + 1} product name`);
    const quantity = qtyField(raw.quantity, `"${productName}"`);
    const price = moneyField(
      raw.price ?? (isPurchase ? raw.unitCost : raw.unitPrice),
      `"${productName}" ${isPurchase ? 'unit cost' : 'sale price'}`
    );
    const costPrice = isPurchase
      ? price
      : moneyField(raw.costPrice ?? raw.unitCost, `"${productName}" cost price`);
    const sellingRaw = raw.sellingPrice ?? (isPurchase ? raw.unitPrice : raw.price);
    const sellingPrice = isPurchase
      ? (sellingRaw == null || sellingRaw === '' ? null : moneyField(sellingRaw, `"${productName}" selling price`))
      : price;
    const serials = serialListInput(raw.serials ?? raw.serialNumber);
    const serialError = serialQuantityError(serials, quantity, { required: true, label: productName });
    if (serialError) throw new ApprovalError(400, serialError);
    if (serials.join(', ').length > 255) {
      throw new ApprovalError(400, `"${productName}": too many/long serials for one invoice line — split this product across multiple lines.`);
    }
    const productId = intField(raw.productId, `"${productName}" product`, null);
    if (productId != null && productId <= 0) {
      throw new ApprovalError(400, `"${productName}": invalid product.`);
    }
    return {
      id,
      productId,
      productName,
      brand: strOrNull(raw.brand ?? raw.productBrand, 100),
      category: strOrNull(raw.category ?? raw.productCategory, 100),
      model: strOrNull(raw.model ?? raw.productModel, 100),
      quantity,
      price,
      costPrice,
      sellingPrice,
      serials,
      warranty: strOrNull(raw.warranty ?? raw.warrantyPeriod, 100) || '1 Year Official Warranty',
      status: strOrNull(raw.status, 30),
    } as PartnerLineInput;
  });
  checkNoDuplicateSerials(lines.flatMap((l) => l.serials), 'invoice');
  return lines;
}

/** Latest completed partner-sale time per serial, optionally excluding one invoice. */
async function completedSaleSerialTimes(
  conn: DbConnection,
  excludeInvoiceId?: number
): Promise<Map<string, number>> {
  const saleRows = excludeInvoiceId
    ? await rows(
        conn,
        `SELECT serial_number, quantity, created_at FROM other_house_sales
         WHERE status IN ('completed', 'delivered') AND (invoice_id IS NULL OR invoice_id <> ?)`,
        [excludeInvoiceId]
      )
    : await rows(
        conn,
        `SELECT serial_number, quantity, created_at FROM other_house_sales
         WHERE status IN ('completed', 'delivered')`
      );
  const sold = new Map<string, number>();
  for (const r of saleRows) {
    const at = new Date(r.created_at).getTime() || 0;
    for (const s of expandSerialField(r.serial_number, Number(r.quantity || 1))) {
      const key = serialKey(s);
      if (at > (sold.get(key) || 0)) sold.set(key, at);
    }
  }
  return sold;
}

/**
 * Which units of a purchase line have already been sold downstream
 * (partner sale, POS/online order, or registry marked sold), and the
 * earliest downstream sale time. Sales predating the purchase line
 * are a previous life of a bought-back unit and do not count.
 */
async function soldUnitsOfPurchaseLine(
  conn: DbConnection,
  line: any
): Promise<{ soldKeys: Set<string>; earliestDownstream: number | null }> {
  const serials = expandSerialField(line.serial_number, Number(line.quantity || 1));
  const soldKeys = new Set<string>();
  let earliest: number | null = null;
  if (!serials.length) return { soldKeys, earliestDownstream: earliest };
  const lineCreated = new Date(line.created_at).getTime() || 0;
  const registry = await rows(
    conn,
    `SELECT serial_number FROM product_serials
     WHERE status = 'sold' AND lower(serial_number) IN (${serials.map(() => 'lower(?)').join(',')})`,
    serials
  );
  for (const r of registry) soldKeys.add(serialKey(r.serial_number));
  const saleRows = await rows(
    conn,
    `SELECT serial_number, quantity, created_at FROM other_house_sales
     WHERE status IN ('completed', 'delivered') AND created_at > ?`,
    [line.created_at]
  );
  const wanted = new Set(serials.map(serialKey));
  for (const r of saleRows) {
    for (const s of expandSerialField(r.serial_number, Number(r.quantity || 1))) {
      if (wanted.has(serialKey(s))) {
        soldKeys.add(serialKey(s));
        const at = new Date(r.created_at).getTime() || 0;
        if (at > lineCreated && (earliest == null || at < earliest)) earliest = at;
      }
    }
  }
  const orderRows = await rows(
    conn,
    `SELECT oi.serial_number, o.created_at FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE lower(oi.serial_number) IN (${serials.map(() => 'lower(?)').join(',')})
       AND o.order_status NOT IN ('cancelled', 'returned')
       AND COALESCE(o.approval_status, 'approved') = 'approved'
       AND o.created_at > ?`,
    [...serials, line.created_at]
  );
  for (const r of orderRows) {
    soldKeys.add(serialKey(r.serial_number));
    const at = new Date(r.created_at).getTime() || 0;
    if (at > lineCreated && (earliest == null || at < earliest)) earliest = at;
  }
  if (line.status === 'sold' && soldKeys.size === 0) {
    // Legacy line flipped sold without a traceable downstream record:
    // treat every unit as sold so stock edits stay blocked.
    for (const s of serials) soldKeys.add(serialKey(s));
  }
  return { soldKeys, earliestDownstream: earliest };
}

/** Latest partner purchase line (in stock or sold) holding a serial. */
async function sourceLineForSerial(conn: DbConnection, serial: string): Promise<any | null> {
  const candidates = await rows(
    conn,
    `SELECT * FROM other_house_purchases
     WHERE status IN ('in_stock', 'sold') ORDER BY id DESC FOR UPDATE`
  );
  return (
    candidates.find((l: any) =>
      expandSerialField(l.serial_number, Number(l.quantity || 1)).some(
        (s) => serialKey(s) === serialKey(serial)
      )
    ) || null
  );
}

/**
 * Recompute a source purchase line's in_stock/sold status from what
 * is still claimed by OTHER completed sales and the serial registry.
 * The invoice being edited is excluded, so this is safe to call
 * mid-edit after reversing or applying that invoice's sale.
 */
async function recomputeSourceStatus(
  conn: DbConnection,
  source: any,
  excludeInvoiceId: number | undefined,
  otherSoldAt: Map<string, number>
) {
  const serials = expandSerialField(source.serial_number, Number(source.quantity || 1));
  if (!serials.length) return;
  const registry = await rows(
    conn,
    `SELECT serial_number FROM product_serials
     WHERE status = 'sold' AND lower(serial_number) IN (${serials.map(() => 'lower(?)').join(',')})`,
    serials
  );
  const registrySold = new Set(registry.map((r: any) => serialKey(r.serial_number)));
  const created = new Date(source.created_at).getTime() || 0;
  const remaining = serials.filter(
    (s) => !registrySold.has(serialKey(s)) && (otherSoldAt.get(serialKey(s)) || 0) <= created
  );
  const next = remaining.length === 0 ? 'sold' : 'in_stock';
  if (source.status !== next && (source.status === 'in_stock' || source.status === 'sold')) {
    await exec(
      conn,
      `UPDATE other_house_purchases SET status = ?, updated_at = NOW() WHERE id = ?`,
      [next, source.id]
    );
    source.status = next;
  }
  void excludeInvoiceId;
}

/**
 * Make partner_house_payments for one invoice sum to the header paid
 * amount (planPaymentLogReconcile), adopting legacy rows that only
 * carry the invoice number, and syncing house/branch/reference on
 * every surviving row. Runs for pending/rejected invoices too: the
 * ledger excludes them by approval status, and re-approval then
 * finds the log already correct instead of double-writing it.
 */
async function reconcilePartnerPayments(
  conn: DbConnection,
  opts: {
    invoiceId: number;
    oldInvoiceNo: string;
    invoiceNo: string;
    type: 'purchase' | 'sale';
    houseName: string;
    branchId: number;
    paidAmount: number;
    paymentMethod: string | null;
    paymentReference: string | null;
    paymentNotes: string | null;
    firstLineId: number | null;
    remainingLineIds: number[];
    firstProductName: string | null;
    lineCount: number;
    firstSerial: string | null;
    headerDateTime: Date;
    dateChanged: boolean;
    actor: Actor;
  }
) {
  const kind = opts.type === 'purchase' ? 'purchase_payment' : 'sale_collection';
  // Adopt legacy payment rows tied only by reference number.
  await exec(
    conn,
    `UPDATE partner_house_payments SET invoice_id = ?
     WHERE invoice_id IS NULL AND reference_no = ? AND type = ?`,
    [opts.invoiceId, opts.oldInvoiceNo, kind]
  );
  const payRows = await rows(
    conn,
    `SELECT * FROM partner_house_payments WHERE invoice_id = ? ORDER BY created_at ASC, id ASC FOR UPDATE`,
    [opts.invoiceId]
  );
  const withPaymentDate = await hasPaymentDateColumn(conn);
  const ops = planPaymentLogReconcile(
    payRows.map((r: any) => Number(r.amount || 0)),
    opts.paidAmount
  );
  for (const op of ops) {
    if (op.type === 'delete') {
      await exec(conn, `DELETE FROM partner_house_payments WHERE id = ?`, [payRows[op.index].id]);
    } else if (op.type === 'update') {
      await exec(conn, `UPDATE partner_house_payments SET amount = ? WHERE id = ?`,
        [op.amount, payRows[op.index].id]);
      payRows[op.index].amount = op.amount;
    } else {
      const productName = opts.firstProductName
        ? (opts.lineCount > 1
            ? `${opts.firstProductName} +${opts.lineCount - 1} more items`
            : opts.firstProductName)
        : null;
      await exec(
        conn,
        `INSERT INTO partner_house_payments
           (house_name, branch_id, type, purchase_id, sale_id, invoice_id, reference_no,
            product_name, serial_number, amount, payment_method, payment_reference,
            notes, received_by_name, recorded_by${withPaymentDate ? ', payment_date' : ''}, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${withPaymentDate ? ', ?::date' : ''}, ?)`,
        [
          opts.houseName, opts.branchId, kind,
          opts.type === 'purchase' ? opts.firstLineId : null,
          opts.type === 'sale' ? opts.firstLineId : null,
          opts.invoiceId, opts.invoiceNo, productName, opts.firstSerial,
          op.amount, opts.paymentMethod || 'Cash', opts.paymentReference,
          opts.paymentNotes, opts.actor.name || 'Admin', opts.actor.id,
          ...(withPaymentDate ? [dateOnlyOf(opts.headerDateTime)] : []),
          tsParam(opts.headerDateTime),
        ]
      );
    }
  }
  // Sync identity fields on every surviving row; the earliest row is
  // the initial payment, so it also follows header method/reference
  // and the product summary. A date edit shifts every row's calendar
  // day (time preserved) so ledger sequence follows the invoice.
  const deleted = new Set(ops.filter((o) => o.type === 'delete').map((o: any) => o.index));
  const survivors = payRows.filter((_: any, i: number) => !deleted.has(i));
  const remaining = new Set(opts.remainingLineIds);
  for (let i = 0; i < survivors.length; i++) {
    const row = survivors[i];
    const isFirst = i === 0;
    const linkedLineId = opts.type === 'purchase' ? row.purchase_id : row.sale_id;
    const nextLineId = linkedLineId && remaining.has(Number(linkedLineId))
      ? Number(linkedLineId)
      : opts.firstLineId;
    const createdAt = opts.dateChanged
      ? tsParam(dateTimeFor(dateOnlyOf(opts.headerDateTime)!, row.created_at))
      : row.created_at;
    await exec(
      conn,
      `UPDATE partner_house_payments
       SET house_name = ?, branch_id = ?, reference_no = ?,
           purchase_id = CASE WHEN ? = 'purchase' THEN ? ELSE purchase_id END,
           sale_id = CASE WHEN ? = 'sale' THEN ? ELSE sale_id END,
           product_name = CASE WHEN ? = 1 THEN ? ELSE product_name END,
           serial_number = CASE WHEN ? = 1 THEN ? ELSE serial_number END,
           payment_method = CASE WHEN ? = 1 THEN COALESCE(?, payment_method) ELSE payment_method END,
           payment_reference = CASE WHEN ? = 1 THEN ? ELSE payment_reference END,
           created_at = ?${withPaymentDate && opts.dateChanged ? ', payment_date = ?::date' : ''}
       WHERE id = ?`,
      [
        opts.houseName, opts.branchId, opts.invoiceNo,
        opts.type, nextLineId, opts.type, nextLineId,
        isFirst, opts.firstProductName
          ? (opts.lineCount > 1
              ? `${opts.firstProductName} +${opts.lineCount - 1} more items`
              : opts.firstProductName)
          : null,
        isFirst, opts.firstSerial,
        isFirst, opts.paymentMethod, isFirst, opts.paymentReference,
        createdAt,
        ...(withPaymentDate && opts.dateChanged ? [dateOnlyOf(opts.headerDateTime)] : []),
        row.id,
      ]
    );
  }
}

async function applyFullPartnerEdit(
  conn: DbConnection,
  kind: EditKind,
  recordId: number,
  full: FullEditPayload,
  actor: Actor
): Promise<{ reference: string; summary: string }> {
  const header = full.header || {};
  const inv = await one(conn, `SELECT * FROM partner_invoices WHERE id = ? FOR UPDATE`, [recordId]);
  if (!inv) throw new ApprovalError(404, 'Invoice not found.');
  const isPurchase = inv.type === 'purchase';
  if (kind === 'edit_purchase' && !isPurchase) {
    throw new ApprovalError(400, 'This invoice is a sale, not a purchase.');
  }
  const lineTable = isPurchase ? 'other_house_purchases' : 'other_house_sales';
  const oldLines = await rows(
    conn, `SELECT * FROM ${lineTable} WHERE invoice_id = ? ORDER BY id FOR UPDATE`, [recordId]
  );
  const oldById = new Map<number, any>(oldLines.map((l: any) => [Number(l.id), l]));
  const payload = parseApprovalPayload(inv.approval_payload);

  // ---- Normalize + validate header -------------------------------------
  const invoiceNo = reqStr(header.invoiceNo ?? inv.invoice_no, 'Invoice number', 50);
  const houseNameRaw = normName(header.houseName ?? inv.house_name);
  if (!houseNameRaw) throw new ApprovalError(400, 'Partner house is required.');
  const houseRow = await one(
    conn,
    `SELECT name, contact_person, phone, address FROM partner_houses
     WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = lower(?) ORDER BY id LIMIT 1`,
    [houseNameRaw]
  );
  if (!houseRow) {
    throw new ApprovalError(400, `Partner house "${houseNameRaw}" is not registered. Add it under Partner Houses first.`);
  }
  const houseName = houseRow.name;
  const houseContact = header.houseContact !== undefined
    ? strOrNull(header.houseContact, 100) : inv.house_contact;
  const housePhone = header.housePhone !== undefined
    ? strOrNull(header.housePhone, 50) : inv.house_phone;
  const houseAddress = header.houseAddress !== undefined
    ? strOrNull(header.houseAddress, 1000) : inv.house_address;
  const branchId = intField(header.branchId, 'Branch', Number(inv.branch_id))!;
  if (branchId <= 0) throw new ApprovalError(400, 'A valid branch is required.');
  await requireActiveBranchIfChanged(conn, branchId, Number(inv.branch_id));
  const date = dateField(header.date, 'Date', dateOnlyOf(inv.created_at));
  const headerDateTime = dateTimeFor(date, inv.created_at);
  const dateChanged = date !== dateOnlyOf(inv.created_at);
  const notes = header.notes !== undefined ? strOrNull(header.notes, 2000) : inv.notes;
  const paymentMethod = header.paymentMethod !== undefined
    ? strOrNull(header.paymentMethod, 50) : inv.payment_method;
  const paymentReference = header.paymentReference !== undefined
    ? strOrNull(header.paymentReference, 100) : inv.payment_reference;
  const paymentNotes = header.paymentNotes !== undefined
    ? strOrNull(header.paymentNotes, 2000) : (payload.paymentNotes || null);
  const isLend = boolField(header.isLend, Number(inv.is_lend ?? 1) !== 0);
  const oldApproval = normalizeApprovalStatus(inv.approval_status);
  const approvalStatus = approvalField(header.approvalStatus, oldApproval);
  const oldEffect = partnerEffect(oldApproval);
  const newEffect = partnerEffect(approvalStatus);
  // House purchase ALWAYS adds branch stock; a header/payload
  // addToInventory: false (legacy toggle) is ignored. oldAddToInventory
  // is kept only so a legacy not-counted line is not "kept" untouched
  // — editing it counts it into branch inventory like a new purchase.
  const addToInventory = isPurchase;
  const oldAddToInventory = payload.addToInventory !== false;

  if (invoiceNo !== inv.invoice_no) {
    const clash = await one(
      conn, `SELECT id FROM partner_invoices WHERE invoice_no = ? AND id <> ?`,
      [invoiceNo, recordId]
    );
    if (clash) throw new ApprovalError(409, `Invoice number ${invoiceNo} is already used by another invoice.`);
  }

  // ---- Normalize + validate lines --------------------------------------
  const lines = normalizePartnerLines(full.lines, isPurchase);
  for (const line of lines) {
    if (line.id != null && !oldById.has(line.id)) {
      throw new ApprovalError(400, `Line #${line.id} does not belong to this invoice. Reload and try again.`);
    }
  }
  const products = await loadProducts(conn, lines.map((l) => l.productId));
  for (const line of lines) {
    const product = line.productId ? products.get(line.productId) : null;
    if (product) {
      if (!line.brand) line.brand = product.brand_name || null;
      if (!line.category) line.category = product.category_name || null;
      if (!line.model) line.model = product.model || null;
    }
  }
  // Line status rules. Approval pending/rejected forces the parked
  // status creation/rejection uses; approved lines keep an explicit
  // returned/cancelled status (units left stock / came back), which
  // reverses that line's effect without touching the others.
  const allowedStatuses = isPurchase
    ? ['in_stock', 'sold', 'returned_to_house', 'cancelled']
    : ['completed', 'delivered', 'returned_by_house', 'cancelled'];
  for (const line of lines) {
    if (line.status && !allowedStatuses.includes(line.status)) {
      throw new ApprovalError(400, `"${line.productName}": invalid status "${line.status}".`);
    }
    if (approvalStatus === 'pending') {
      line.status = 'cancelled';
    } else if (approvalStatus === 'rejected') {
      line.status = 'cancelled';
    } else if (!line.status || line.status === 'pending_approval' || line.status === 'rejected') {
      line.status = isPurchase ? 'in_stock' : 'completed';
    } else if (line.status === 'cancelled' && oldApproval !== 'approved') {
      // Approving a parked purchase/sale: lines were stored cancelled
      // (the only DB-allowed parked status in the Dec-3 schema).
      line.status = isPurchase ? 'in_stock' : 'completed';
    }
  }
  const lineEffectActive = (status: string | null) =>
    newEffect === 'applied' &&
    (isPurchase
      ? status === 'in_stock' || status === 'sold'
      : status === 'completed' || status === 'delivered');
  const oldLineEffectActive = (status: string | null) =>
    oldEffect === 'applied' &&
    (isPurchase
      ? status === 'in_stock' || status === 'sold'
      : status === 'completed' || status === 'delivered');

  // Money totals after status normalization: on an APPROVED invoice a
  // returned/cancelled line carries no money (header total, ledger
  // and FIFO dues exclude it; paid above the active total is an
  // advance/refund owed back). Pending/rejected lines are parked as
  // 'cancelled' in the DB but are not returns — they still count, so
  // the amount awaiting approval is the full invoice.
  const moneyStatus = (status: string | null) =>
    approvalStatus === 'approved' ? status : null;
  const totals = partnerTotals(
    lines.map((l) => ({ quantity: l.quantity, price: l.price, status: moneyStatus(l.status) })),
    moneyField(header.paidAmount, 'Paid amount', Number(inv.paid_amount || 0)),
    isLend
  );
  if (totals.paid > totals.grossTotal + 0.005) {
    throw new ApprovalError(
      409,
      `Paid amount ৳${totals.paid.toLocaleString('en-IN')} is above the invoice total ৳${totals.grossTotal.toLocaleString('en-IN')}. Lower the paid amount or raise a line price.`
    );
  }
  const allocations = allocatePaidAcrossLines(
    totals.lineTotals, totals.paid, lines.map((l) => moneyStatus(l.status))
  );

  // A purchase line with no catalogue product would bypass branch
  // stock entirely: auto-link by exact name or create the product
  // (draft while pending, like purchase creation) so the units count
  // into inventory on approval/edit. Returned/cancelled lines on an
  // approved invoice hold no stock and need no product.
  const autoCreatedProductIds: number[] = [];
  if (isPurchase) {
    for (const line of lines) {
      if (line.productId) continue;
      if (approvalStatus === 'approved' && isPartnerLineExcluded(line.status)) continue;
      if (approvalStatus === 'rejected') continue;
      const linked = await ensureCatalogueProduct(conn, {
        productName: line.productName,
        productBrand: line.brand,
        productCategory: line.category,
        productModel: line.model,
        unitCost: line.price,
        sellingPrice: line.sellingPrice,
        warrantyPeriod: line.warranty,
        status: approvalStatus === 'pending' ? 'draft' : 'published',
        createdBy: actor.id,
      });
      line.productId = linked.productId;
      if (linked.created) autoCreatedProductIds.push(linked.productId);
    }
  }

  // Which existing lines are stock-identical (same product, quantity,
  // serials, branch, inventory model, effect) and can be left
  // completely untouched in stock/serial terms?
  const keptLineIds = new Set<number>();
  for (const line of lines) {
    if (line.id == null) continue;
    const old = oldById.get(line.id)!;
    const oldSerials = expandSerialField(old.serial_number, Number(old.quantity || 1));
    const sameStock =
      Number(old.product_id || 0) === Number(line.productId || 0) &&
      Number(old.quantity || 1) === line.quantity &&
      serialSetsEqual(oldSerials, line.serials) &&
      Number(inv.branch_id) === branchId &&
      (!isPurchase || addToInventory === oldAddToInventory) &&
      oldLineEffectActive(old.status) === lineEffectActive(line.status) &&
      // A purchase line flipping in_stock<->sold is a stock claim
      // change, not a label edit; handle it in the guard below.
      (!isPurchase || old.status === line.status ||
        (old.status === 'in_stock' && line.status === 'in_stock'));
    if (sameStock) keptLineIds.add(line.id);
  }

  // Lock every serial involved before mutating anything.
  const allSerials = [
    ...oldLines.flatMap((l: any) => expandSerialField(l.serial_number, Number(l.quantity || 1))),
    ...lines.flatMap((l) => l.serials),
  ];
  await lockInventoryRowsFor(
    conn,
    [...oldLines, ...lines]
      .filter((l: any) => l.product_id || l.productId)
      .flatMap((l: any) => [
        { productId: Number(l.product_id || l.productId), branchId: Number(inv.branch_id) },
        { productId: Number(l.product_id || l.productId), branchId },
      ])
  );
  await lockSerialRows(conn, allSerials);

  const applyNewStock = isPurchase
    ? await applyFullPurchaseStock(conn, {
      inv, oldLines, oldById, lines, keptLineIds, branchId, addToInventory,
      oldAddToInventory, oldEffect, newEffect, approvalStatus, headerDateTime,
      dateChanged, invoiceNo, houseName, actor, lineEffectActive, oldLineEffectActive,
      })
    : await applyFullPartnerSaleStock(conn, {
        inv, oldLines, oldById, lines, keptLineIds, branchId,
        oldEffect, newEffect, headerDateTime, invoiceNo, houseName, actor,
        lineEffectActive, oldLineEffectActive,
      });

  // ---- Replace lines in the DB (money + descriptive fields) ------------
  const finalLineIds: number[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const alloc = allocations[idx];
    const lineDateTime = new Date(headerDateTime.getTime() + idx * 1000);
    const linePaidAt = alloc.paid > 0 ? lineDateTime : null;
    if (line.id != null) {
      const old = oldById.get(line.id)!;
      if (isPurchase) {
        let tracking = old.tracking_number;
        if (invoiceNo !== inv.invoice_no && tracking) {
          if (tracking === inv.invoice_no) tracking = invoiceNo;
          else if (tracking.startsWith(`${inv.invoice_no}-`)) {
            tracking = invoiceNo + tracking.slice(inv.invoice_no.length);
          }
        }
        await exec(
          conn,
          `UPDATE other_house_purchases SET
             tracking_number = ?, invoice_no = ?, house_name = ?, house_contact = ?,
             house_phone = ?, house_address = ?, branch_id = ?, product_id = ?,
             product_name = ?, product_brand = ?, product_category = ?, product_model = ?,
             serial_number = ?, quantity = ?, unit_cost = ?, total_cost = ?,
             selling_price = ?, warranty_period = ?, is_lend = ?, payment_status = ?,
             paid_amount = ?, due_amount = ?, payment_method = ?, payment_reference = ?,
             paid_at = ?, payment_notes = ?, status = ?, notes = ?,
             created_at = ?, updated_at = NOW()
           WHERE id = ?`,
          [
            tracking, invoiceNo, houseName, houseContact, housePhone, houseAddress,
            branchId, line.productId, line.productName, line.brand, line.category,
            line.model, line.serials.join(', '), line.quantity, line.price,
            totals.lineTotals[idx], line.sellingPrice, line.warranty, isLend ? 1 : 0,
            alloc.paymentStatus, alloc.paid, alloc.due,
            alloc.paid > 0 ? paymentMethod : null, paymentReference,
            alloc.paid > 0 ? (old.paid_at || tsParam(linePaidAt)) : null, paymentNotes,
            line.status, notes, tsParam(lineDateTime), line.id,
          ]
        );
      } else {
        let lineInvoiceNo = old.invoice_no;
        if (invoiceNo !== inv.invoice_no && lineInvoiceNo) {
          if (lineInvoiceNo === inv.invoice_no) lineInvoiceNo = invoiceNo;
          else if (lineInvoiceNo.startsWith(`${inv.invoice_no}-`)) {
            lineInvoiceNo = invoiceNo + lineInvoiceNo.slice(inv.invoice_no.length);
          }
        }
        await exec(
          conn,
          `UPDATE other_house_sales SET
             invoice_no = ?, house_name = ?, house_contact = ?, house_phone = ?,
             house_address = ?, branch_id = ?, product_id = ?, product_name = ?,
             product_brand = ?, product_category = ?, product_model = ?,
             serial_number = ?, quantity = ?, cost_price = ?, unit_price = ?,
             total_amount = ?, warranty_period = ?, is_lend = ?, payment_status = ?,
             paid_amount = ?, due_amount = ?, payment_method = ?, payment_reference = ?,
             paid_at = ?, payment_notes = ?, status = ?, notes = ?,
             created_at = ?, updated_at = NOW()
           WHERE id = ?`,
          [
            lineInvoiceNo, houseName, houseContact, housePhone, houseAddress,
            branchId, line.productId, line.productName, line.brand, line.category,
            line.model, line.serials.join(', '), line.quantity, line.costPrice,
            line.price, totals.lineTotals[idx], line.warranty, isLend ? 1 : 0,
            alloc.paymentStatus, alloc.paid, alloc.due,
            alloc.paid > 0 ? paymentMethod : null, paymentReference,
            alloc.paid > 0 ? (old.paid_at || tsParam(linePaidAt)) : null, paymentNotes,
            line.status, notes, tsParam(lineDateTime), line.id,
          ]
        );
      }
      finalLineIds.push(line.id);
    } else if (isPurchase) {
      const tracking = lines.length > 1 ? `${invoiceNo}-${idx + 1}` : invoiceNo;
      const clash = await one(
        conn, `SELECT id FROM other_house_purchases WHERE tracking_number = ?`, [tracking]
      );
      const trackingNumber = clash ? `${invoiceNo}-${Date.now() % 100000}-${idx + 1}` : tracking;
      const inserted = await exec(
        conn,
        `INSERT INTO other_house_purchases (
           tracking_number, invoice_no, invoice_id, house_name, house_contact, house_phone,
           house_address, branch_id, product_id, product_name, product_brand,
           product_category, product_model, serial_number, quantity, unit_cost,
           total_cost, selling_price, warranty_period, is_lend, payment_status,
           paid_amount, due_amount, payment_method, payment_reference, paid_at,
           paid_by_name, payment_notes, status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          trackingNumber, invoiceNo, recordId, houseName, houseContact, housePhone,
          houseAddress, branchId, line.productId, line.productName, line.brand,
          line.category, line.model, line.serials.join(', '), line.quantity, line.price,
          totals.lineTotals[idx], line.sellingPrice, line.warranty, isLend ? 1 : 0,
          alloc.paymentStatus, alloc.paid, alloc.due,
          alloc.paid > 0 ? paymentMethod : null, paymentReference, tsParam(linePaidAt),
          alloc.paid > 0 ? (actor.name || 'Admin') : null, paymentNotes,
          line.status, notes, actor.id, tsParam(lineDateTime),
        ]
      );
      line.id = Number(inserted.insertId);
      finalLineIds.push(line.id);
    } else {
      const lineInvoiceNo = lines.length > 1 ? `${invoiceNo}-${idx + 1}` : invoiceNo;
      const clash = await one(
        conn, `SELECT id FROM other_house_sales WHERE invoice_no = ?`, [lineInvoiceNo]
      );
      const finalNo = clash ? `${invoiceNo}-${Date.now() % 100000}-${idx + 1}` : lineInvoiceNo;
      const inserted = await exec(
        conn,
        `INSERT INTO other_house_sales (
           invoice_no, invoice_id, house_name, house_contact, house_phone, house_address,
           branch_id, product_id, product_name, product_brand, product_category,
           product_model, serial_number, quantity, cost_price, unit_price, total_amount,
           warranty_period, is_lend, payment_status, paid_amount, due_amount,
           payment_method, payment_reference, paid_at, received_by_name, payment_notes,
           status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          finalNo, recordId, houseName, houseContact, housePhone, houseAddress,
          branchId, line.productId, line.productName, line.brand, line.category,
          line.model, line.serials.join(', '), line.quantity, line.costPrice, line.price,
          totals.lineTotals[idx], line.warranty, isLend ? 1 : 0, alloc.paymentStatus,
          alloc.paid, alloc.due, alloc.paid > 0 ? paymentMethod : null, paymentReference,
          tsParam(linePaidAt), actor.name || 'Admin', paymentNotes, line.status, notes,
          actor.id, tsParam(lineDateTime),
        ]
      );
      line.id = Number(inserted.insertId);
      finalLineIds.push(line.id);
    }
  }
  // Removed lines were already stock-reversed by the stock phase.
  const removedIds = oldLines
    .map((l: any) => Number(l.id))
    .filter((id: number) => !finalLineIds.includes(id));
  if (removedIds.length) {
    await exec(
      conn,
      `DELETE FROM ${lineTable} WHERE invoice_id = ? AND id IN (${removedIds.map(() => '?').join(',')})`,
      [recordId, ...removedIds]
    );
  }

  // Stock phase ran before line replacement so reversals could read
  // the old rows; applying NEW effects needs final line ids for the
  // marker transactions, so it runs now via the returned callback.
  await applyNewStock(finalLineIds);

  // ---- Header + payment log --------------------------------------------
  const nextPayload = isPurchase
    ? {
        ...payload, addToInventory, paymentNotes,
        autoCreatedProductIds: [
          ...new Set([
            ...((payload.autoCreatedProductIds || []) as any[]).map(Number),
            ...autoCreatedProductIds,
          ]),
        ],
      }
    : { ...payload, paymentNotes };
  await exec(
    conn,
    `UPDATE partner_invoices SET
       invoice_no = ?, house_name = ?, house_contact = ?, house_phone = ?,
       house_address = ?, branch_id = ?, total_amount = ?, paid_amount = ?,
       due_amount = ?, is_lend = ?, payment_status = ?, payment_method = ?,
       payment_reference = ?, notes = ?, approval_status = ?,
       approval_kind = ?, approval_reviewed_by = ?, approval_reviewed_at = ?,
       approval_payload = ?, created_at = ?, updated_at = NOW()
     WHERE id = ?`,
    [
      invoiceNo, houseName, houseContact, housePhone, houseAddress, branchId,
      totals.total, totals.paid, totals.due, isLend ? 1 : 0, totals.paymentStatus,
      paymentMethod, paymentReference, notes, approvalStatus,
      approvalStatus === 'pending'
        ? (isPurchase ? 'partner_purchase' : 'partner_sale')
        : inv.approval_kind,
      approvalStatus !== oldApproval ? actor.id : inv.approval_reviewed_by,
      approvalStatus !== oldApproval ? tsParam(new Date()) : inv.approval_reviewed_at,
      JSON.stringify(nextPayload), tsParam(headerDateTime), recordId,
    ]
  );
  await reconcilePartnerPayments(conn, {
    invoiceId: recordId,
    oldInvoiceNo: inv.invoice_no,
    invoiceNo,
    type: isPurchase ? 'purchase' : 'sale',
    houseName,
    branchId,
    paidAmount: totals.paid,
    paymentMethod,
    paymentReference,
    paymentNotes,
    firstLineId: finalLineIds[0] || null,
    remainingLineIds: finalLineIds,
    firstProductName: lines[0]?.productName || null,
    lineCount: lines.length,
    firstSerial: lines[0]?.serials[0] || null,
    headerDateTime,
    dateChanged,
    actor,
  });

  return {
    reference: invoiceNo,
    summary: `Full edit ${isPurchase ? 'purchase' : 'sale'} ${invoiceNo} (${houseName}): ${lines.length} line(s), total ৳${totals.total.toLocaleString('en-IN')}, paid ৳${totals.paid.toLocaleString('en-IN')}, approval ${approvalStatus}`,
  };
}

interface PartnerStockCtx {
  inv: any;
  oldLines: any[];
  oldById: Map<number, any>;
  lines: PartnerLineInput[];
  keptLineIds: Set<number>;
  branchId: number;
  oldEffect: 'applied' | 'none';
  newEffect: 'applied' | 'none';
  headerDateTime: Date;
  invoiceNo: string;
  houseName: string;
  actor: Actor;
  lineEffectActive: (status: string | null) => boolean;
  oldLineEffectActive: (status: string | null) => boolean;
}

/**
 * Partner PURCHASE stock phase: guards + reversal of every old line
 * that is not stock-identical. Returns the apply callback to run
 * after line replacement (new lines need their ids for markers).
 */
async function applyFullPurchaseStock(
  conn: DbConnection,
  ctx: PartnerStockCtx & {
    addToInventory: boolean;
    oldAddToInventory: boolean;
    approvalStatus: ApprovalStatus;
    dateChanged: boolean;
  }
): Promise<(finalLineIds: number[]) => Promise<void>> {
  const { inv, oldLines, lines, keptLineIds } = ctx;
  const oldBranchId = Number(inv.branch_id);
  const newById = new Map<number, PartnerLineInput>(
    lines.filter((l) => l.id != null).map((l) => [l.id!, l])
  );

  // ---- Downstream-sold guards (before any mutation) --------------------
  const soldByLine = new Map<number, { soldKeys: Set<string>; earliestDownstream: number | null }>();
  let anySold = false;
  for (const old of oldLines) {
    if (!ctx.oldLineEffectActive(old.status)) continue;
    const info = await soldUnitsOfPurchaseLine(conn, old);
    soldByLine.set(Number(old.id), info);
    if (info.soldKeys.size > 0) anySold = true;
  }
  if (anySold) {
    if (ctx.branchId !== oldBranchId) {
      throw new ApprovalError(409, 'Units from this purchase are already sold, so the branch cannot be changed. Reverse the sale first, or keep the branch and edit price/house/date/payment only.');
    }
    // addToInventory is always true now; a legacy false payload on a
    // partly-sold line must not block price/house/date/payment edits
    // (the sold-keep exception below leaves its stock untouched).
    if (ctx.oldEffect === 'applied' && ctx.newEffect === 'none') {
      throw new ApprovalError(409, 'Units from this purchase are already sold, so it cannot be moved back to pending/rejected. Reverse the sale first.');
    }
  }
  for (const old of oldLines) {
    const info = soldByLine.get(Number(old.id));
    const soldCount = info?.soldKeys.size || 0;
    const wanted = newById.get(Number(old.id));
    if (soldCount > 0 && wanted && !keptLineIds.has(Number(old.id)) &&
        old.status === 'in_stock' && wanted.status === 'sold' &&
        soldCount >= Number(old.quantity || 1) &&
        Number(old.product_id || 0) === Number(wanted.productId || 0) &&
        Number(old.quantity || 1) === wanted.quantity &&
        serialSetsEqual(
          expandSerialField(old.serial_number, Number(old.quantity || 1)), wanted.serials) &&
        ctx.branchId === oldBranchId &&
        ctx.oldEffect === 'applied' && ctx.newEffect === 'applied') {
      keptLineIds.add(Number(old.id));
    }
    if (soldCount > 0) {
      if (!wanted) {
        throw new ApprovalError(409, `"${old.product_name}" has ${soldCount} unit(s) already sold and cannot be removed from this purchase. Reverse the sale first.`);
      }
      if (!keptLineIds.has(Number(old.id))) {
        throw new ApprovalError(409, `"${old.product_name}" has ${soldCount} unit(s) already sold, so its product, quantity, serials or status cannot be changed. Price, house, date and payment edits are still allowed. Reverse the sale first for stock changes.`);
      }
      if (ctx.dateChanged && info?.earliestDownstream != null &&
          ctx.headerDateTime.getTime() >= info.earliestDownstream) {
        throw new ApprovalError(409, `The purchase date cannot be moved to on/after the downstream sale of "${old.product_name}" (${dateOnlyOf(new Date(info.earliestDownstream))}). Pick an earlier date.`);
      }
    }
    // Manual sold/in_stock flips must match reality.
    if (wanted && ctx.newEffect === 'applied') {
      const qty = Number(old.quantity || 1);
      if (wanted.status === 'sold' && soldCount < qty) {
        throw new ApprovalError(409, `"${old.product_name}" cannot be marked sold: only ${soldCount} of ${qty} unit(s) have actually been sold.`);
      }
      if (wanted.status === 'in_stock' && soldCount >= qty && qty > 0) {
        throw new ApprovalError(409, `"${old.product_name}" is fully sold and cannot be marked in stock. Reverse the sale first.`);
      }
    }
  }
  for (const line of lines) {
    if (line.id == null && line.status === 'sold') {
      throw new ApprovalError(400, `"${line.productName}": a new purchase line cannot start as sold.`);
    }
  }

  // ---- Reverse old lines that are not kept ------------------------------
  for (const old of oldLines) {
    if (keptLineIds.has(Number(old.id))) {
      // Stock untouched; only the marker's date/notes follow the edit.
      await exec(
        conn,
        `UPDATE inventory_transactions
         SET notes = ?, created_at = CASE WHEN ? = 1 THEN ?::timestamp ELSE created_at END
         WHERE reference_type = 'other_house_purchase' AND reference_id = ?`,
        [
          clip(`Partner purchase ${ctx.invoiceNo} from ${ctx.houseName}`, 255),
          ctx.dateChanged, tsParam(ctx.headerDateTime), old.id,
        ]
      );
      continue;
    }
    if (!ctx.oldLineEffectActive(old.status)) continue;
    const serials = expandSerialField(old.serial_number, Number(old.quantity || 1));
    // Registry state must match what this purchase registered;
    // anything else (sold handled above, RMA, damaged, moved branch,
    // another product's serial) blocks the stock change.
    if (old.product_id && serials.length) {
      const registry = await rows(
        conn,
        `SELECT * FROM product_serials
         WHERE lower(serial_number) IN (${serials.map(() => 'lower(?)').join(',')}) FOR UPDATE`,
        serials
      );
      for (const reg of registry) {
        if (Number(reg.product_id) !== Number(old.product_id)) {
          throw new ApprovalError(409, `Serial number ${reg.serial_number} is registered to a different product; resolve that collision before editing this purchase's stock.`);
        }
        if (reg.status === 'sold') {
          throw new ApprovalError(409, `Serial number ${reg.serial_number} is already sold and cannot be changed or removed. Reverse the sale first.`);
        }
        if (reg.status !== 'available' && reg.status !== 'reserved') {
          throw new ApprovalError(409, `Serial number ${reg.serial_number} is ${reg.status} and cannot be changed or removed from this purchase until that is resolved.`);
        }
        const countedQty = await purchaseInventoryCountedQty(conn, Number(old.id));
        const expectedStatus = countedQty > 0 ? 'available' : 'reserved';
        if (reg.status !== expectedStatus) {
          throw new ApprovalError(409, `Serial number ${reg.serial_number} is ${reg.status} (expected ${expectedStatus} for this purchase) — it may be in transit or held for an order. Resolve that before changing this purchase's stock.`);
        }
        if (Number(reg.branch_id) !== oldBranchId) {
          throw new ApprovalError(409, `Serial number ${reg.serial_number} is now at a different branch (transferred?). Move it back before changing this purchase's stock.`);
        }
      }
    }
    const counted = old.product_id
      ? await purchaseInventoryCountedQty(conn, Number(old.id))
      : 0;
    if (counted > 0 && old.product_id) {
      await adjustInventory(conn, Number(old.product_id), oldBranchId, -counted, old.product_name);
      await writeInventoryTx(conn, {
        productId: Number(old.product_id),
        branchId: oldBranchId,
        type: 'adjustment',
        quantity: -counted,
        referenceType: 'other_house_purchase_edit',
        referenceId: Number(old.id),
        unitCost: Number(old.unit_cost || 0),
        notes: `Full edit reversal of purchase ${inv.invoice_no} (${old.product_name})`,
        actorId: ctx.actor.id,
      });
      await exec(
        conn,
        `DELETE FROM inventory_transactions
         WHERE reference_type = 'other_house_purchase' AND reference_id = ?`,
        [old.id]
      );
    }
    if (old.product_id) {
      for (const s of serials) {
        await exec(
          conn,
          `DELETE FROM product_serials
           WHERE lower(serial_number) = lower(?) AND product_id = ? AND branch_id = ?
             AND status IN ('available', 'reserved')`,
          [s, old.product_id, oldBranchId]
        );
      }
    }
  }

  // ---- Apply new lines (after line replacement) -------------------------
  return async (finalLineIds: number[]) => {
    if (ctx.newEffect !== 'applied') return;
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineId = finalLineIds[idx];
      if (line.id != null && keptLineIds.has(line.id)) continue;
      if (!ctx.lineEffectActive(line.status)) continue;
      // Serials must be free: not live in the registry, not sitting
      // on another in-stock / pending partner purchase line.
      const registry = await rows(
        conn,
        `SELECT serial_number, status FROM product_serials
         WHERE lower(serial_number) IN (${line.serials.map(() => 'lower(?)').join(',')}) FOR UPDATE`,
        line.serials
      );
      const live = registry.filter((r: any) => r.status !== 'sold');
      if (live.length) {
        throw new ApprovalError(409, `Serial number ${live[0].serial_number} is already in stock (${live[0].status}) and cannot be purchased again.`);
      }
      const otherLines = await rows(
        conn,
        `SELECT oh.serial_number, oh.quantity FROM other_house_purchases oh
         LEFT JOIN partner_invoices pi ON pi.id = oh.invoice_id
         WHERE (oh.status = 'in_stock' OR pi.approval_status = 'pending')
           AND (oh.invoice_id IS NULL OR oh.invoice_id <> ?)`,
        [inv.id]
      );
      const claimed = new Set<string>();
      for (const l of otherLines) {
        for (const s of expandSerialField(l.serial_number, Number(l.quantity || 1))) {
          claimed.add(serialKey(s));
        }
      }
      const clash = line.serials.find((s) => claimed.has(serialKey(s)));
      if (clash) {
        throw new ApprovalError(409, `Serial number ${clash} is already in partner stock and cannot be purchased again.`);
      }
      if (line.productId) {
        for (const s of line.serials) {
          const res = await exec(
            conn,
            `INSERT INTO product_serials (product_id, branch_id, serial_number, status)
             VALUES (?, ?, ?, 'available')
             ON CONFLICT (serial_number) DO UPDATE
               SET product_id = EXCLUDED.product_id, branch_id = EXCLUDED.branch_id,
                   status = 'available', order_id = NULL, order_item_id = NULL,
                   sold_at = NULL, updated_at = NOW()
               WHERE product_serials.status = 'sold'`,
            [line.productId, ctx.branchId, s]
          );
          if (!res?.affectedRows) {
            throw new ApprovalError(409, `Serial number ${s} is already registered in stock and cannot be purchased again.`);
          }
        }
        await adjustInventory(conn, line.productId, ctx.branchId, line.quantity, line.productName);
        await writeInventoryTx(conn, {
          productId: line.productId,
          branchId: ctx.branchId,
          type: 'purchase_receipt',
          quantity: line.quantity,
          referenceType: 'other_house_purchase',
          referenceId: lineId,
          unitCost: line.price,
          notes: `Partner purchase ${ctx.invoiceNo} from ${ctx.houseName}`,
          actorId: ctx.actor.id,
          createdAt: ctx.headerDateTime,
        });
      }
    }
  };
}

/**
 * Partner SALE stock phase: reverse the old sale (serials back to
 * available/reserved by source, inventory restored per marker rows,
 * source purchase status restored), return the apply callback that
 * validates + applies the new sale after line replacement.
 */
async function applyFullPartnerSaleStock(
  conn: DbConnection,
  ctx: PartnerStockCtx
): Promise<(finalLineIds: number[]) => Promise<void>> {
  const { inv, oldLines, lines, keptLineIds } = ctx;
  const oldBranchId = Number(inv.branch_id);
  const otherSoldAt = await completedSaleSerialTimes(conn, Number(inv.id));
  const touchedSources = new Map<number, any>();

  // ---- Reverse old lines that are not kept ------------------------------
  for (const old of oldLines) {
    if (keptLineIds.has(Number(old.id))) {
      await exec(
        conn,
        `UPDATE inventory_transactions SET created_at = ?
         WHERE reference_type = 'other_house_sale' AND reference_id = ?`,
        [tsParam(ctx.headerDateTime), old.id]
      );
      continue;
    }
    if (!ctx.oldLineEffectActive(old.status)) continue;
    const serials = expandSerialField(old.serial_number, Number(old.quantity || 1));

    // A serial also claimed by another completed sale / POS order
    // (legacy double-sell) cannot be cleanly reversed here.
    for (const serial of serials) {
      const source = await sourceLineForSerial(conn, serial);
      const claimedAt = otherSoldAt.get(serialKey(serial)) || 0;
      if (claimedAt && (!source || claimedAt > (new Date(source.created_at).getTime() || 0))) {
        throw new ApprovalError(409, `Serial number ${serial} is also claimed by another partner sale; resolve that duplicate before editing this sale's stock.`);
      }
      const posClaim = await one(
        conn,
        `SELECT oi.id FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE lower(oi.serial_number) = lower(?)
           AND o.order_status NOT IN ('cancelled', 'returned')
           AND COALESCE(o.approval_status, 'approved') = 'approved'
           AND o.created_at > ? LIMIT 1`,
        [serial, source?.created_at || new Date(0)]
      );
      if (posClaim) {
        throw new ApprovalError(409, `Serial number ${serial} is also claimed by a POS/online order; resolve that duplicate before editing this sale's stock.`);
      }
      if (source) touchedSources.set(Number(source.id), source);
    }

    // Restore inventory this sale deducted, per its marker rows.
    const txRows = await rows(
      conn,
      `SELECT product_id, branch_id, quantity FROM inventory_transactions
       WHERE reference_type = 'other_house_sale' AND reference_id = ? FOR UPDATE`,
      [old.id]
    );
    const deducted = new Map<string, { productId: number; branchId: number; qty: number }>();
    for (const t of txRows) {
      const k = `${t.product_id}:${t.branch_id}`;
      const cur = deducted.get(k) || {
        productId: Number(t.product_id), branchId: Number(t.branch_id), qty: 0,
      };
      cur.qty += Math.abs(Number(t.quantity || 0));
      deducted.set(k, cur);
    }
    for (const d of deducted.values()) {
      if (d.qty <= 0) continue;
      await adjustInventory(conn, d.productId, d.branchId, d.qty, old.product_name);
      await writeInventoryTx(conn, {
        productId: d.productId,
        branchId: d.branchId,
        type: 'adjustment',
        quantity: d.qty,
        referenceType: 'other_house_sale_edit',
        referenceId: Number(old.id),
        unitCost: Number(old.cost_price || 0),
        notes: `Full edit reversal of sale ${inv.invoice_no} (${old.product_name})`,
        actorId: ctx.actor.id,
      });
    }
    if (txRows.length) {
      await exec(
        conn,
        `DELETE FROM inventory_transactions
         WHERE reference_type = 'other_house_sale' AND reference_id = ?`,
        [old.id]
      );
    }

    // Flip serials back: available for counted/own stock, reserved
    // for an uncounted partner unit. Legacy sales without marker
    // rows deducted own/counted stock without writing a marker;
    // restore that unit too (mirrors sale deletion).
    for (const serial of serials) {
      const source = [...touchedSources.values()].find((l: any) =>
        expandSerialField(l.serial_number, Number(l.quantity || 1)).some(
          (s) => serialKey(s) === serialKey(serial)
        )
      ) || null;
      const counted = source?.product_id
        ? (await purchaseInventoryCountedQty(conn, Number(source.id))) > 0
        : false;
      const restoreStatus = source && !counted && txRows.length === 0 ? 'reserved' : 'available';
      const reg = await one(
        conn,
        `SELECT * FROM product_serials WHERE lower(serial_number) = lower(?) FOR UPDATE`,
        [serial]
      );
      if (reg && reg.status === 'sold') {
        await exec(
          conn,
          `UPDATE product_serials SET status = ?, branch_id = ?, sold_at = NULL,
             order_id = NULL, order_item_id = NULL, updated_at = NOW() WHERE id = ?`,
          [restoreStatus, oldBranchId, reg.id]
        );
      } else if (!reg && source?.product_id) {
        await exec(
          conn,
          `INSERT INTO product_serials (product_id, branch_id, serial_number, status)
           VALUES (?, ?, ?, ?) ON CONFLICT (serial_number) DO NOTHING`,
          [source.product_id, oldBranchId, serial, restoreStatus]
        );
      }
      const deductedWithoutMarker = txRows.length === 0 && (!source || counted);
      if (deductedWithoutMarker) {
        const productId = reg?.product_id || source?.product_id || old.product_id;
        if (productId) {
          await adjustInventory(conn, Number(productId), oldBranchId, 1, old.product_name);
          await writeInventoryTx(conn, {
            productId: Number(productId),
            branchId: oldBranchId,
            type: 'adjustment',
            quantity: 1,
            referenceType: 'other_house_sale_edit',
            referenceId: Number(old.id),
            unitCost: Number(old.cost_price || 0),
            notes: `Full edit reversal of legacy sale ${inv.invoice_no} (SN: ${serial})`,
            actorId: ctx.actor.id,
          });
        }
      }
    }
  }
  // Source lines regain in_stock where this sale was their last claim.
  // (Registry flips above already exclude this invoice's claim; the
  // sale lines themselves are excluded via otherSoldAt.)
  for (const source of touchedSources.values()) {
    await recomputeSourceStatus(conn, source, Number(inv.id), otherSoldAt);
  }

  // ---- Apply new lines (after line replacement) -------------------------
  return async (finalLineIds: number[]) => {
    if (ctx.newEffect !== 'applied') return;
    const applySources = new Map<number, any>();
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineId = finalLineIds[idx];
      if (line.id != null && keptLineIds.has(line.id)) continue;
      if (!ctx.lineEffectActive(line.status)) continue;

      // Resolve + validate every unit before flipping any of them.
      type Unit = {
        serial: string;
        source: any | null;
        registryRow: any | null;
        deductProductId: number | null;
      };
      const units: Unit[] = [];
      for (const serial of line.serials) {
        const source = await sourceLineForSerial(conn, serial);
        const reg = await one(
          conn,
          `SELECT * FROM product_serials WHERE lower(serial_number) = lower(?) FOR UPDATE`,
          [serial]
        );
        const claimedAt = otherSoldAt.get(serialKey(serial)) || 0;
        if (claimedAt && ((source && claimedAt > (new Date(source.created_at).getTime() || 0)) ||
            (!source && reg?.status !== 'available'))) {
          throw new ApprovalError(409, `Serial number ${serial} has already been sold to a partner house.`);
        }
        if (source && source.status !== 'in_stock') {
          throw new ApprovalError(409, `Serial number ${serial} is not in partner stock (source line is ${source.status}).`);
        }
        if (source) {
          if (Number(source.branch_id) !== ctx.branchId) {
            throw new ApprovalError(409, `Serial number ${serial} is in partner stock at a different branch. Sell it from that branch, or edit that purchase's branch first.`);
          }
          if (line.productId && source.product_id &&
              Number(source.product_id) !== line.productId) {
            throw new ApprovalError(400, `Serial number ${serial} belongs to a different product than "${line.productName}".`);
          }
          const ownReg = reg && (!source.product_id ||
            Number(reg.product_id) === Number(source.product_id)) ? reg : null;
          if (ownReg && ownReg.status !== 'reserved' && ownReg.status !== 'available') {
            throw new ApprovalError(409, `Serial number ${serial} is ${ownReg.status} and cannot be sold.`);
          }
          if (ownReg && Number(ownReg.branch_id) !== ctx.branchId) {
            throw new ApprovalError(409, `Serial number ${serial} is in stock at a different branch.`);
          }
          const counted = source.product_id
            ? (await purchaseInventoryCountedQty(conn, Number(source.id))) > 0
            : false;
          units.push({
            serial, source, registryRow: ownReg,
            deductProductId: counted ? Number(source.product_id) : null,
          });
          applySources.set(Number(source.id), source);
        } else if (reg) {
          if (reg.status !== 'available') {
            throw new ApprovalError(409, `Serial number ${serial} is ${reg.status} and cannot be sold.`);
          }
          if (Number(reg.branch_id) !== ctx.branchId) {
            throw new ApprovalError(409, `Serial number ${serial} is in stock at a different branch. Sell it from that branch.`);
          }
          if (line.productId && Number(reg.product_id) !== line.productId) {
            throw new ApprovalError(400, `Serial number ${serial} belongs to a different product than "${line.productName}".`);
          }
          units.push({
            serial, source: null, registryRow: reg,
            deductProductId: Number(reg.product_id),
          });
        } else {
          throw new ApprovalError(400, `Serial number ${serial} was not found in partner stock or regular stock at this branch.`);
        }
      }
      const productIds = new Set(
        units.map((u) => u.source?.product_id || u.registryRow?.product_id).filter(Boolean)
      );
      if (productIds.size > 1) {
        throw new ApprovalError(400, `"${line.productName}" mixes serials from different products — split it into separate lines.`);
      }
      if (!line.productId && productIds.size === 1) {
        line.productId = Number([...productIds][0]);
        await exec(conn, `UPDATE other_house_sales SET product_id = ? WHERE id = ?`,
          [line.productId, lineId]);
      }

      for (const unit of units) {
        if (unit.registryRow) {
          const flip = await exec(
            conn,
            `UPDATE product_serials SET status = 'sold', sold_at = NOW(), updated_at = NOW()
             WHERE id = ? AND status IN ('reserved', 'available')`,
            [unit.registryRow.id]
          );
          if (!flip?.affectedRows) {
            throw new ApprovalError(409, `Serial number ${unit.serial} is no longer available to sell.`);
          }
        }
        if (unit.deductProductId) {
          await adjustInventory(conn, unit.deductProductId, ctx.branchId, -1, line.productName);
          await writeInventoryTx(conn, {
            productId: unit.deductProductId,
            branchId: ctx.branchId,
            type: 'sale',
            quantity: -1,
            referenceType: 'other_house_sale',
            referenceId: lineId,
            unitCost: line.costPrice,
            notes: `Sold to partner house - SN: ${unit.serial}`,
            actorId: ctx.actor.id,
            createdAt: ctx.headerDateTime,
          });
        }
      }
    }
    // Flip source purchase lines whose last unit just went. This
    // invoice's lines are already stored completed, and the registry
    // now marks the serials sold, so recompute sees the full claim.
    const soldAtNow = await completedSaleSerialTimes(conn);
    for (const source of applySources.values()) {
      await recomputeSourceStatus(conn, source, undefined, soldAtNow);
    }
  };
}

// ---------------------------------------------------------------------------
// FULL EDIT — POS sale.
// ---------------------------------------------------------------------------

interface PosLineInput {
  id: number | null;
  productId: number;
  productName: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  serial: string | null;
  barcode: string | null;
  warranty: string | null;
  otherHouseId: number | null;
}

function normalizePosLines(rawLines: any): PosLineInput[] {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new ApprovalError(400, 'At least one item line is required. Cancel the sale instead of removing every line.');
  }
  if (rawLines.length > 200) throw new ApprovalError(400, 'Too many lines on one sale.');
  const seenIds = new Set<number>();
  const lines = rawLines.map((raw: any, idx: number) => {
    if (!raw || typeof raw !== 'object') {
      throw new ApprovalError(400, `Line ${idx + 1} is not valid.`);
    }
    const id = raw.id != null && raw.id !== '' && Number(raw.id) > 0 ? Number(raw.id) : null;
    if (id != null) {
      if (!Number.isInteger(id)) throw new ApprovalError(400, `Line ${idx + 1} has an invalid id.`);
      if (seenIds.has(id)) throw new ApprovalError(400, 'The same line appears more than once.');
      seenIds.add(id);
    }
    const productId = intField(raw.productId, `Line ${idx + 1} product`, null);
    if (!productId || productId <= 0) {
      throw new ApprovalError(400, `Line ${idx + 1}: a catalogue product is required for every POS line.`);
    }
    const productName = strOrNull(raw.productName ?? raw.name, 255) || '';
    const quantity = qtyField(raw.quantity, productName || `Line ${idx + 1}`);
    const serialRaw = raw.serial ?? raw.serialNumber ??
      (Array.isArray(raw.serials) ? raw.serials[0] : null);
    const serial = strOrNull(serialRaw, 255);
    if (Array.isArray(raw.serials) && raw.serials.filter(Boolean).length > 1) {
      throw new ApprovalError(400, `"${productName || `Line ${idx + 1}`}": a POS line carries one serial — add each serial as its own line.`);
    }
    if (serial && quantity !== 1) {
      throw new ApprovalError(400, `Serial "${serial}" is a single unit — its line quantity must be 1. Add each serial as its own line.`);
    }
    const otherHouseId = intField(raw.otherHouseId ?? raw.ohId, 'Other-house item', null);
    if (otherHouseId != null && otherHouseId <= 0) {
      throw new ApprovalError(400, `Line ${idx + 1}: invalid other-house item.`);
    }
    if (otherHouseId && quantity !== 1) {
      throw new ApprovalError(400, 'Other-house units are single items — quantity must be 1.');
    }
    return {
      id,
      productId,
      productName,
      sku: strOrNull(raw.sku, 100) || '',
      quantity,
      unitPrice: moneyField(raw.unitPrice ?? raw.price, `"${productName || `Line ${idx + 1}`}" unit price`),
      unitCost: moneyField(raw.unitCost ?? raw.costPrice, `"${productName || `Line ${idx + 1}`}" unit cost`),
      serial,
      barcode: strOrNull(raw.barcode, 100),
      warranty: strOrNull(raw.warranty ?? raw.warrantyDetails, 100),
      otherHouseId,
    } as PosLineInput;
  });
  checkNoDuplicateSerials(
    lines.map((l) => l.serial).filter((s): s is string => !!s), 'sale'
  );
  const seenOh = new Set<number>();
  for (const l of lines) {
    if (!l.otherHouseId) continue;
    if (seenOh.has(l.otherHouseId)) {
      throw new ApprovalError(400, 'The same other-house unit is on the sale twice; it can only be sold once.');
    }
    seenOh.add(l.otherHouseId);
  }
  return lines;
}

async function applyFullPosEdit(
  conn: DbConnection,
  recordId: number,
  full: FullEditPayload,
  actor: Actor
): Promise<{ reference: string; summary: string }> {
  const header = full.header || {};
  const order = await one(conn, `SELECT * FROM orders WHERE id = ? FOR UPDATE`, [recordId]);
  if (!order || order.order_type !== 'pos') throw new ApprovalError(404, 'POS sale not found.');
  const oldItems = await rows(
    conn, `SELECT * FROM order_items WHERE order_id = ? ORDER BY id FOR UPDATE`, [recordId]
  );
  const oldById = new Map<number, any>(oldItems.map((i: any) => [Number(i.id), i]));
  const payload = parseApprovalPayload(order.approval_payload);
  const metaItems: any[] = Array.isArray(payload.items) ? payload.items : [];
  const oldMetaFor = (item: any, idx: number) =>
    metaItems.find((m: any) => Number(m.orderItemId) === Number(item.id)) || metaItems[idx] || {};
  const oldOtherHouseByItem = new Map<number, number | null>(
    oldItems.map((item: any, idx: number) => {
      const m = oldMetaFor(item, idx);
      return [Number(item.id), m.isOtherHouse && m.ohId ? Number(m.ohId) : null];
    })
  );

  // ---- Header -----------------------------------------------------------
  const orderNumber = reqStr(header.orderNumber ?? order.order_number, 'Order number', 50);
  if (orderNumber !== order.order_number) {
    const clash = await one(
      conn, `SELECT id FROM orders WHERE order_number = ? AND id <> ?`, [orderNumber, recordId]
    );
    if (clash) throw new ApprovalError(409, `Order number ${orderNumber} is already used by another order.`);
  }
  const branchId = intField(header.branchId, 'Branch', Number(order.branch_id))!;
  if (branchId <= 0) throw new ApprovalError(400, 'A valid branch is required.');
  await requireActiveBranchIfChanged(conn, branchId, Number(order.branch_id));
  const date = dateField(header.date, 'Date', dateOnlyOf(order.created_at));
  const headerDateTime = dateTimeFor(date, order.created_at);
  const dateChanged = date !== dateOnlyOf(order.created_at);
  const oldApproval = normalizeApprovalStatus(order.approval_status);
  const approvalStatus = approvalField(header.approvalStatus, oldApproval);
  let orderStatus = String(header.orderStatus ?? order.order_status).toLowerCase().trim();
  const allowedOrderStatuses = [
    'pending', 'confirmed', 'processing', 'shipped',
    'delivered', 'cancelled', 'returned',
  ];
  if (!allowedOrderStatuses.includes(orderStatus)) {
    throw new ApprovalError(400, `Invalid order status "${orderStatus}".`);
  }
  // Approval/status consistency, mirroring create/approve/reject:
  // pending approval parks the order, rejection cancels it, and
  // approving a parked sale delivers it.
  if (approvalStatus === 'pending') orderStatus = 'pending';
  else if (approvalStatus === 'rejected') orderStatus = 'cancelled';
  else if (orderStatus === 'pending' || orderStatus === 'pending_approval') orderStatus = 'delivered';
  const oldEffect = posEffect(oldApproval, order.order_status);
  const newEffect = posEffect(approvalStatus, orderStatus);

  let customer: any = {};
  try {
    customer = typeof order.shipping_address_json === 'string'
      ? JSON.parse(order.shipping_address_json) : order.shipping_address_json || {};
  } catch { customer = {}; }
  const customerName = header.customerName !== undefined
    ? strOrNull(header.customerName, 150) : (customer.full_name || customer.name || null);
  const customerPhone = header.customerPhone !== undefined
    ? strOrNull(header.customerPhone, 30) : (customer.phone || null);
  const customerEmail = header.customerEmail !== undefined
    ? strOrNull(header.customerEmail, 150) : (customer.email || null);
  const customerAddress = header.customerAddress !== undefined
    ? strOrNull(header.customerAddress, 500) : (customer.address || null);
  const notes = header.notes !== undefined ? strOrNull(header.notes, 2000) : order.notes;
  const paymentMethod = header.paymentMethod !== undefined
    ? strOrNull(header.paymentMethod, 50) : order.payment_method;
  if (!paymentMethod) throw new ApprovalError(400, 'Payment method is required.');

  // ---- Lines + totals ----------------------------------------------------
  const lines = normalizePosLines(full.lines);
  for (const line of lines) {
    if (line.id != null && !oldById.has(line.id)) {
      throw new ApprovalError(400, `Line #${line.id} does not belong to this sale. Reload and try again.`);
    }
  }
  const products = await loadProducts(conn, lines.map((l) => l.productId));
  for (const line of lines) {
    const product = products.get(line.productId)!;
    if (!line.productName) line.productName = product.name;
    if (!line.sku) line.sku = product.sku || line.barcode || `ID-${line.productId}`;
    if (!line.barcode) line.barcode = product.barcode || null;
    if (!line.warranty) line.warranty = product.warranty_period || '1 Year Official Warranty';
  }
  const discount = moneyField(header.discount ?? header.discountAmount, 'Discount',
    Number(order.discount_amount || 0));
  const shippingFee = moneyField(header.shippingFee, 'Shipping fee',
    Number(order.shipping_fee || 0));
  const tax = moneyField(header.tax ?? header.taxAmount, 'Tax', Number(order.tax_amount || 0));
  const priced = lines.map((l) => ({ quantity: l.quantity, price: l.unitPrice, cost: l.unitCost }));
  const subtotalCheck = posTotals(priced, { discount: 0, shippingFee, tax, paid: 0 });
  if (discount > subtotalCheck.subtotal + 0.005) {
    throw new ApprovalError(400, `Discount ৳${discount.toLocaleString('en-IN')} is above the subtotal ৳${subtotalCheck.subtotal.toLocaleString('en-IN')}.`);
  }
  // Paid amount is the money truth; a payment-status-only change
  // (paid untouched) is honoured as intent: paid -> full total,
  // unpaid -> 0. Approving a parked sale with nothing paid settles
  // it in full, exactly like POS approval.
  let paidAmount = moneyField(header.paidAmount, 'Paid amount', Number(order.paid_amount || 0));
  const wantedPaymentStatus = header.paymentStatus !== undefined
    ? String(header.paymentStatus).toLowerCase().trim() : null;
  const totalsForPaid = posTotals(priced, { discount, shippingFee, tax, paid: paidAmount });
  if (wantedPaymentStatus && wantedPaymentStatus !== String(order.payment_status || '') &&
      moneyEq(paidAmount, Number(order.paid_amount || 0))) {
    if (wantedPaymentStatus === 'paid') paidAmount = totalsForPaid.total;
    else if (wantedPaymentStatus === 'unpaid') paidAmount = 0;
    else if (wantedPaymentStatus === 'partially_paid' &&
             (paidAmount <= 0.005 || paidAmount >= totalsForPaid.total - 0.005)) {
      throw new ApprovalError(400, 'Set a paid amount between 0 and the total for a partially paid sale.');
    }
  }
  if (oldApproval === 'pending' && approvalStatus === 'approved' && paidAmount <= 0.005) {
    paidAmount = totalsForPaid.total;
  }
  const totals = posTotals(priced, { discount, shippingFee, tax, paid: paidAmount });
  if (paidAmount > totals.total + 0.005) {
    throw new ApprovalError(409, `Paid amount ৳${paidAmount.toLocaleString('en-IN')} is above the sale total ৳${totals.total.toLocaleString('en-IN')}.`);
  }
  let paymentStatus = totals.paymentStatus;
  if (approvalStatus === 'pending' || approvalStatus === 'rejected') paymentStatus = 'unpaid';
  else if (wantedPaymentStatus === 'refunded') paymentStatus = 'refunded';

  // Stock-identical lines are left untouched (price-only edits on a
  // delivered sale never disturb inventory or serials).
  const keptLineIds = new Set<number>();
  for (const line of lines) {
    if (line.id == null) continue;
    const old = oldById.get(line.id)!;
    const sameStock =
      Number(old.product_id) === line.productId &&
      Number(old.quantity || 1) === line.quantity &&
      serialKey(old.serial_number || '') === serialKey(line.serial || '') &&
      Number(oldOtherHouseByItem.get(line.id) || 0) === Number(line.otherHouseId || 0) &&
      Number(order.branch_id) === branchId &&
      oldEffect === newEffect;
    if (sameStock) keptLineIds.add(line.id);
  }

  await lockInventoryRowsFor(
    conn,
    [...oldItems.map((i: any) => Number(i.product_id)), ...lines.map((l) => l.productId)]
      .flatMap((pid) => [
        { productId: pid, branchId: Number(order.branch_id) },
        { productId: pid, branchId },
      ])
  );
  await lockSerialRows(conn, [
    ...oldItems.map((i: any) => i.serial_number).filter(Boolean),
    ...lines.map((l) => l.serial).filter((s): s is string => !!s),
  ]);

  // ---- Reverse old effect ------------------------------------------------
  const touchedSources = new Set<string>();
  let posStockAlreadyApplied = false;
  if (oldEffect === 'applied') {
    const txRows = await rows(
      conn,
      `SELECT * FROM inventory_transactions
       WHERE reference_type = 'pos_order' AND reference_id = ? FOR UPDATE`,
      [recordId]
    );
    // Kept lines keep their share of the deduction. Markers are
    // per-product aggregates (plus per-unit other-house rows), so
    // when anything stock-relevant changed we reverse the markers
    // in full and re-apply every non-kept line; kept lines are
    // re-deducted as part of the aggregate below via keptQty.
    const keptQtyByProduct = new Map<number, number>();
    for (const line of lines) {
      if (line.id != null && keptLineIds.has(line.id) && !line.otherHouseId) {
        keptQtyByProduct.set(line.productId,
          (keptQtyByProduct.get(line.productId) || 0) + line.quantity);
      }
    }
    const anyStockChange = lines.some((l) => l.id == null || !keptLineIds.has(l.id)) ||
      oldItems.some((i: any) => !lines.some((l) => l.id === Number(i.id))) ||
      oldEffect !== newEffect || branchId !== Number(order.branch_id);
    if (!anyStockChange) {
      posStockAlreadyApplied = true;
      if (dateChanged) {
        await exec(
          conn,
          `UPDATE inventory_transactions SET created_at = ?
           WHERE reference_type = 'pos_order' AND reference_id = ?`,
          [tsParam(headerDateTime), recordId]
        );
      }
    } else {
      for (const t of txRows) {
        const qty = Math.abs(Number(t.quantity || 0));
        if (qty <= 0) continue;
        await adjustInventory(conn, Number(t.product_id), Number(t.branch_id), qty,
          oldItems.find((i: any) => Number(i.product_id) === Number(t.product_id))?.product_name || 'Product');
        await writeInventoryTx(conn, {
          productId: Number(t.product_id),
          branchId: Number(t.branch_id),
          type: 'adjustment',
          quantity: qty,
          referenceType: 'pos_order_edit',
          referenceId: recordId,
          unitCost: Number(t.unit_cost || 0),
          notes: `Full edit reversal of POS sale ${order.order_number}`,
          actorId: actor.id,
        });
      }
      if (txRows.length) {
        await exec(
          conn,
          `DELETE FROM inventory_transactions
           WHERE reference_type = 'pos_order' AND reference_id = ?`,
          [recordId]
        );
      }
      // Serials sold by this order go back to available, except
      // kept lines whose serial stays sold under this order.
      const keptSerials = new Set(
        lines.filter((l) => l.id != null && keptLineIds.has(l.id) && l.serial && !l.otherHouseId)
          .map((l) => serialKey(l.serial!))
      );
      for (const item of oldItems) {
        if (!item.serial_number) continue;
        touchedSources.add(item.serial_number);
        if (keptSerials.has(serialKey(item.serial_number))) continue;
        const reg = await one(
          conn,
          `SELECT * FROM product_serials WHERE lower(serial_number) = lower(?) FOR UPDATE`,
          [item.serial_number]
        );
        if (reg && reg.status === 'sold' &&
            (Number(reg.order_id || 0) === recordId || Number(reg.order_item_id || 0) === Number(item.id) ||
             (!reg.order_id && Number(reg.product_id) === Number(item.product_id)))) {
          // Partner uncounted units rest as reserved; everything
          // else available. The apply phase re-validates either way.
          const ohId = oldOtherHouseByItem.get(Number(item.id));
          let restoreStatus = 'available';
          if (ohId) {
            const counted = await purchaseInventoryCountedQty(conn, ohId);
            if (counted <= 0) restoreStatus = 'reserved';
          }
          await exec(
            conn,
            `UPDATE product_serials SET status = ?, order_id = NULL, order_item_id = NULL,
               sold_at = NULL, updated_at = NOW() WHERE id = ?`,
            [restoreStatus, reg.id]
          );
        } else if (reg && reg.status === 'sold' && Number(reg.order_id || 0) !== recordId) {
          throw new ApprovalError(409, `Serial number ${item.serial_number} is now sold under a different order; resolve that before editing this sale's stock.`);
        }
      }
      // Partner source lines regain in_stock where this order was
      // their last claim (registry flips above already landed).
      const otherSoldAt = await completedSaleSerialTimes(conn);
      for (const serial of touchedSources) {
        const source = await sourceLineForSerial(conn, serial);
        if (source) await recomputeSourceStatus(conn, source, undefined, otherSoldAt);
      }
      // Kept regular lines were reversed with the aggregate markers;
      // re-deduct their quantity now so apply only handles the rest.
      // (Kept other-house units were per-unit markers, also reversed;
      // they are re-applied below like changed lines.)
      for (const [pid, qty] of keptQtyByProduct) {
        const sample = lines.find((l) => l.productId === pid)!;
        await adjustInventory(conn, pid, branchId, -qty, sample.productName);
        await writeInventoryTx(conn, {
          productId: pid,
          branchId,
          type: 'sale',
          quantity: -qty,
          referenceType: 'pos_order',
          referenceId: recordId,
          unitCost: sample.unitCost,
          notes: `POS Sale #${orderNumber} to ${customerName || 'Walk-in Customer'}`,
          actorId: actor.id,
          createdAt: headerDateTime,
        });
      }
    }
  }

  // ---- Replace lines ------------------------------------------------------
  const finalLineIds: number[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (line.id != null) {
      await exec(
        conn,
        `UPDATE order_items SET product_id = ?, product_name = ?, sku = ?,
           unit_price = ?, unit_cost = ?, quantity = ?, total_price = ?,
           total_cost = ?, warranty_details = ?, serial_number = ?, barcode = ?
         WHERE id = ?`,
        [
          line.productId, clip(line.productName, 255), clip(line.sku, 100),
          line.unitPrice, line.unitCost, line.quantity,
          totals.lineTotals[idx], totals.lineCosts[idx],
          line.warranty ? clip(line.warranty, 100) : null,
          line.serial ? clip(line.serial, 255) : null,
          line.barcode ? clip(line.barcode, 100) : null,
          line.id,
        ]
      );
      finalLineIds.push(line.id);
    } else {
      const inserted = await exec(
        conn,
        `INSERT INTO order_items (
           order_id, product_id, product_name, sku, unit_price, unit_cost,
           quantity, total_price, total_cost, warranty_details, serial_number, barcode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          recordId, line.productId, clip(line.productName, 255), clip(line.sku, 100),
          line.unitPrice, line.unitCost, line.quantity,
          totals.lineTotals[idx], totals.lineCosts[idx],
          line.warranty ? clip(line.warranty, 100) : null,
          line.serial ? clip(line.serial, 255) : null,
          line.barcode ? clip(line.barcode, 100) : null,
        ]
      );
      line.id = Number(inserted.insertId);
      finalLineIds.push(line.id);
    }
  }
  const removedIds = oldItems
    .map((i: any) => Number(i.id))
    .filter((id: number) => !finalLineIds.includes(id));
  if (removedIds.length) {
    await exec(
      conn,
      `DELETE FROM order_items WHERE order_id = ? AND id IN (${removedIds.map(() => '?').join(',')})`,
      [recordId, ...removedIds]
    );
  }

  // ---- Apply new effect ---------------------------------------------------
  if (newEffect === 'applied' && !posStockAlreadyApplied) {
    // Validate other-house units + serials first, aggregate the
    // inventory deduction per product (regular + counted
    // other-house), then deduct once per product.
    const deductByProduct = new Map<number, { qty: number; unitCost: number; name: string }>();
    const addDeduct = (pid: number, qty: number, unitCost: number, name: string) => {
      const cur = deductByProduct.get(pid) || { qty: 0, unitCost, name };
      cur.qty += qty;
      deductByProduct.set(pid, cur);
    };
    interface PreparedLine {
      line: PosLineInput;
      lineId: number;
      registryRow: any | null;
      otherHouseCounted: boolean;
    }
    const prepared: PreparedLine[] = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const lineId = finalLineIds[idx];
      const isKept = line.id != null && keptLineIds.has(line.id);
      if (isKept && !line.otherHouseId) {
        // Already re-deducted with the kept aggregate (or never
        // reversed when nothing stock-relevant changed).
        prepared.push({ line, lineId, registryRow: null, otherHouseCounted: false });
        continue;
      }
      let otherHouseCounted = false;
      if (line.otherHouseId) {
        const oh = await one(
          conn, `SELECT * FROM other_house_purchases WHERE id = ? FOR UPDATE`, [line.otherHouseId]
        );
        if (!oh) throw new ApprovalError(404, `Other-house item for "${line.productName}" was not found.`);
        if (oh.status !== 'in_stock') {
          throw new ApprovalError(409, `Other-house item "${oh.product_name}" is already sold or unavailable.`);
        }
        if (Number(oh.branch_id) !== branchId) {
          throw new ApprovalError(409, `Other-house item "${oh.product_name}" belongs to a different branch. Sell it from that branch, or edit that purchase's branch first.`);
        }
        if (!oh.product_id) {
          // Auto-link to this line's catalogue product instead of
          // blocking the edit/sale on a missing link.
          await exec(conn,
            `UPDATE other_house_purchases SET product_id = ?, updated_at = NOW() WHERE id = ?`,
            [line.productId, oh.id]);
          oh.product_id = line.productId;
        }
        if (Number(oh.product_id) !== line.productId) {
          throw new ApprovalError(400, `Other-house item "${oh.product_name}" belongs to a different product than this line.`);
        }
        const ohSerials = expandSerialField(oh.serial_number, Number(oh.quantity || 1));
        if (!line.serial) {
          // Pick the first unit not already claimed by another sale.
          const soldAt = await completedSaleSerialTimes(conn);
          const created = new Date(oh.created_at).getTime() || 0;
          line.serial = ohSerials.find((s) => (soldAt.get(serialKey(s)) || 0) <= created) || ohSerials[0] || null;
          if (line.serial) {
            await exec(conn, `UPDATE order_items SET serial_number = ? WHERE id = ?`,
              [line.serial, lineId]);
          }
        } else if (!ohSerials.some((s) => serialKey(s) === serialKey(line.serial!))) {
          throw new ApprovalError(400, `Serial number ${line.serial} does not match other-house item "${oh.product_name}".`);
        }
        otherHouseCounted = (await purchaseInventoryCountedQty(conn, line.otherHouseId)) > 0;
        if (otherHouseCounted) addDeduct(line.productId, 1, line.unitCost, line.productName);
      } else if (!isKept) {
        addDeduct(line.productId, line.quantity, line.unitCost, line.productName);
      }
      let registryRow: any = null;
      if (line.serial) {
        registryRow = await one(
          conn,
          `SELECT * FROM product_serials WHERE lower(serial_number) = lower(?) FOR UPDATE`,
          [line.serial]
        );
        if (isKept && line.otherHouseId) {
          // Kept other-house unit: serial was restored above and is
          // re-flipped below; it must be resting, not sold elsewhere.
          if (registryRow && registryRow.status === 'sold' &&
              Number(registryRow.order_id || 0) !== recordId) {
            throw new ApprovalError(409, `Serial "${line.serial}" is sold under a different order.`);
          }
        } else if (!line.otherHouseId) {
          if (!registryRow) {
            throw new ApprovalError(400, `Serial "${line.serial}" was not found in stock.`);
          }
          if (Number(registryRow.product_id) !== line.productId) {
            throw new ApprovalError(400, `Serial "${line.serial}" belongs to a different product than "${line.productName}".`);
          }
          if (registryRow.status === 'reserved') {
            throw new ApprovalError(409, `Serial "${line.serial}" is reserved (partner/other-house unit?). Set the line's other-house item, or pick an available serial.`);
          }
          if (registryRow.status !== 'available') {
            throw new ApprovalError(409, `Serial "${line.serial}" is ${registryRow.status} and cannot be sold.`);
          }
          if (Number(registryRow.branch_id) !== branchId &&
              !(oldEffect === 'applied' && Number(registryRow.branch_id) === Number(order.branch_id))) {
            throw new ApprovalError(409, `Serial "${line.serial}" is in stock at a different branch.`);
          }
        } else if (registryRow) {
          if (Number(registryRow.product_id) !== line.productId) {
            throw new ApprovalError(400, `Serial "${line.serial}" belongs to a different product than "${line.productName}".`);
          }
          if (registryRow.status !== 'available' && registryRow.status !== 'reserved') {
            throw new ApprovalError(409, `Serial "${line.serial}" is ${registryRow.status} and cannot be sold.`);
          }
        }
      }
      prepared.push({ line, lineId, registryRow, otherHouseCounted });
    }
    for (const [pid, d] of deductByProduct) {
      await adjustInventory(conn, pid, branchId, -d.qty, d.name);
      await writeInventoryTx(conn, {
        productId: pid,
        branchId,
        type: 'sale',
        quantity: -d.qty,
        referenceType: 'pos_order',
        referenceId: recordId,
        unitCost: d.unitCost,
        notes: `POS Sale #${orderNumber} to ${customerName || 'Walk-in Customer'}`,
        actorId: actor.id,
        createdAt: headerDateTime,
      });
    }
    for (const p of prepared) {
      if (!p.line.serial) continue;
      const isKept = p.line.id != null && keptLineIds.has(p.line.id);
      if (isKept && !p.line.otherHouseId) continue; // serial never un-flipped
      if (p.registryRow) {
        const flip = await exec(
          conn,
          `UPDATE product_serials SET status = 'sold', branch_id = ?, order_id = ?,
             order_item_id = ?, sold_at = NOW(), updated_at = NOW()
           WHERE id = ? AND status IN ('available', 'reserved')`,
          [branchId, recordId, p.lineId, p.registryRow.id]
        );
        if (!flip?.affectedRows && p.otherHouseCounted) {
          throw new ApprovalError(409, `Serial "${p.line.serial}" was just sold.`);
        }
      }
      await markPartnerSerialsSold(conn, [p.line.serial]);
    }
  }

  // ---- Customer link, header, payments ------------------------------------
  let customerId = order.customer_id;
  const phoneChanged = (customerPhone || null) !== (customer.phone || null);
  if (phoneChanged) {
    customerId = null;
    if (customerPhone && customerPhone !== '01700000000') {
      const existingCustomer = await one(
        conn, `SELECT id FROM customers WHERE phone = ? ORDER BY id LIMIT 1`, [customerPhone]
      );
      if (existingCustomer) customerId = existingCustomer.id;
    }
  }
  const nextCustomer = {
    ...customer,
    full_name: customerName || 'Walk-in Customer',
    phone: customerPhone || '01700000000',
    email: customerEmail || '',
    address: customerAddress || '',
  };
  const nextPayload = {
    ...payload,
    items: lines.map((line, idx) => ({
      orderItemId: finalLineIds[idx],
      isOtherHouse: Boolean(line.otherHouseId),
      ohId: line.otherHouseId,
      productId: line.productId,
      serialNumber: line.serial,
      quantity: line.quantity,
    })),
  };
  await exec(
    conn,
    `UPDATE orders SET
       order_number = ?, customer_id = ?, branch_id = ?, order_status = ?,
       payment_status = ?, payment_method = ?, subtotal = ?, discount_amount = ?,
       shipping_fee = ?, tax_amount = ?, total_amount = ?, paid_amount = ?,
       due_amount = ?, cogs_total = ?, gross_profit = ?, shipping_address_json = ?,
       notes = ?, approval_status = ?, approval_kind = ?,
       approval_reviewed_by = ?, approval_reviewed_at = ?, approval_payload = ?,
       created_at = ?, updated_at = NOW()
     WHERE id = ?`,
    [
      orderNumber, customerId, branchId, orderStatus, paymentStatus, paymentMethod,
      totals.subtotal, totals.discount, totals.shippingFee, totals.tax, totals.total,
      totals.paid, totals.due, totals.cogs, totals.profit,
      JSON.stringify(nextCustomer), notes, approvalStatus,
      approvalStatus === 'pending' ? 'pos_sale' : order.approval_kind,
      approvalStatus !== oldApproval ? actor.id : order.approval_reviewed_by,
      approvalStatus !== oldApproval ? tsParam(new Date()) : order.approval_reviewed_at,
      JSON.stringify(nextPayload), tsParam(headerDateTime), recordId,
    ]
  );

  // Payments rows sum to paidAmount; method/status follow the header.
  const payRows = await rows(
    conn, `SELECT * FROM payments WHERE order_id = ? ORDER BY created_at ASC, id ASC FOR UPDATE`,
    [recordId]
  );
  const payStatus = paymentStatus === 'refunded'
    ? 'refunded'
    : approvalStatus === 'pending' || totals.paid <= 0.005
      ? 'pending'
      : 'completed';
  const ops = planPaymentLogReconcile(payRows.map((r: any) => Number(r.amount || 0)), totals.paid);
  for (const op of ops) {
    if (op.type === 'delete') {
      await exec(conn, `DELETE FROM payments WHERE id = ?`, [payRows[op.index].id]);
    } else if (op.type === 'update') {
      await exec(conn, `UPDATE payments SET amount = ? WHERE id = ?`,
        [op.amount, payRows[op.index].id]);
    } else {
      let paymentNumber = payload.paymentNumber || `PAY-${orderNumber}`;
      const clash = await one(
        conn, `SELECT id FROM payments WHERE payment_number = ?`, [paymentNumber]
      );
      if (clash) paymentNumber = `PAY-${orderNumber}-${Date.now() % 100000}`;
      await exec(
        conn,
        `INSERT INTO payments (order_id, payment_number, method, amount, status, transaction_ref, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          recordId, paymentNumber, paymentMethod, op.amount, payStatus,
          payload.transactionRef || `POS-TX-${orderNumber}`, tsParam(headerDateTime),
        ]
      );
    }
  }
  const deletedPay = new Set(ops.filter((o) => o.type === 'delete').map((o: any) => o.index));
  for (let i = 0; i < payRows.length; i++) {
    if (deletedPay.has(i)) continue;
    const createdAt = dateChanged
      ? tsParam(dateTimeFor(date, payRows[i].created_at))
      : payRows[i].created_at;
    await exec(
      conn,
      `UPDATE payments SET method = ?, status = ?, created_at = ? WHERE id = ?`,
      [paymentMethod, payStatus, createdAt, payRows[i].id]
    );
  }

  return {
    reference: orderNumber,
    summary: `Full edit POS sale ${orderNumber}: ${lines.length} line(s), total ৳${totals.total.toLocaleString('en-IN')}, paid ৳${totals.paid.toLocaleString('en-IN')}, status ${orderStatus}/${approvalStatus}`,
  };
}

// ---------------------------------------------------------------------------
// FULL EDIT — stock transfer.
// ---------------------------------------------------------------------------

interface TransferLineInput {
  id: number | null;
  productId: number;
  productName: string;
  quantity: number;
  receivedQty: number | null;
  serials: string[];
}

function normalizeTransferLines(rawLines: any): TransferLineInput[] {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new ApprovalError(400, 'At least one product line is required. Cancel the transfer instead of removing every line.');
  }
  if (rawLines.length > 200) throw new ApprovalError(400, 'Too many lines on one transfer.');
  const seenIds = new Set<number>();
  const lines = rawLines.map((raw: any, idx: number) => {
    if (!raw || typeof raw !== 'object') {
      throw new ApprovalError(400, `Line ${idx + 1} is not valid.`);
    }
    const id = raw.id != null && raw.id !== '' && Number(raw.id) > 0 ? Number(raw.id) : null;
    if (id != null) {
      if (!Number.isInteger(id)) throw new ApprovalError(400, `Line ${idx + 1} has an invalid id.`);
      if (seenIds.has(id)) throw new ApprovalError(400, 'The same line appears more than once.');
      seenIds.add(id);
    }
    const productId = intField(raw.productId, `Line ${idx + 1} product`, null);
    if (!productId || productId <= 0) {
      throw new ApprovalError(400, `Line ${idx + 1}: a catalogue product is required for every transfer line.`);
    }
    const productName = strOrNull(raw.productName ?? raw.name, 255) || `Product #${productId}`;
    const quantity = qtyField(raw.quantity, `"${productName}"`);
    const serials = serialListInput(raw.serials ?? raw.serialNumbers)
      .filter((s) => s !== '');
    const serialError = serialQuantityError(serials, quantity, {
      required: false, label: productName,
    });
    if (serialError) throw new ApprovalError(400, serialError);
    const receivedQty = raw.receivedQty == null || raw.receivedQty === ''
      ? null
      : intField(raw.receivedQty, `"${productName}" received quantity`, null);
    if (receivedQty != null && (receivedQty < 0 || receivedQty > quantity)) {
      throw new ApprovalError(400, `"${productName}": received quantity must be between 0 and ${quantity}.`);
    }
    return { id, productId, productName, quantity, receivedQty, serials } as TransferLineInput;
  });
  checkNoDuplicateSerials(lines.flatMap((l) => l.serials), 'transfer');
  return lines;
}

function parseTransferSerials(raw: any): string[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.map((s: any) => String(s)) : [];
  } catch { return []; }
}

async function applyFullTransferEdit(
  conn: DbConnection,
  recordId: number,
  full: FullEditPayload,
  actor: Actor
): Promise<{ reference: string; summary: string }> {
  const header = full.header || {};
  const tr = await one(conn, `SELECT * FROM stock_transfers WHERE id = ? FOR UPDATE`, [recordId]);
  if (!tr) throw new ApprovalError(404, 'Transfer not found.');
  const oldItems = await rows(
    conn, `SELECT * FROM stock_transfer_items WHERE transfer_id = ? ORDER BY id FOR UPDATE`,
    [recordId]
  );
  const oldById = new Map<number, any>(oldItems.map((i: any) => [Number(i.id), i]));
  const payload = parseApprovalPayload(tr.approval_payload);

  const transferNumber = reqStr(header.transferNumber ?? tr.transfer_number, 'Transfer number', 50);
  if (transferNumber !== tr.transfer_number) {
    const clash = await one(
      conn, `SELECT id FROM stock_transfers WHERE transfer_number = ? AND id <> ?`,
      [transferNumber, recordId]
    );
    if (clash) throw new ApprovalError(409, `Transfer number ${transferNumber} is already used by another transfer.`);
  }
  const fromBranchId = intField(header.fromBranchId, 'Source branch', Number(tr.from_branch_id))!;
  const toBranchId = intField(header.toBranchId, 'Destination branch', Number(tr.to_branch_id))!;
  if (fromBranchId <= 0 || toBranchId <= 0) {
    throw new ApprovalError(400, 'Source and destination branches are required.');
  }
  if (fromBranchId === toBranchId) {
    throw new ApprovalError(400, 'Source and destination cannot be the same branch.');
  }
  const fromBranch = await requireActiveBranchIfChanged(
    conn, fromBranchId, Number(tr.from_branch_id), 'Source branch'
  );
  const toBranch = await requireActiveBranchIfChanged(
    conn, toBranchId, Number(tr.to_branch_id), 'Destination branch'
  );
  const oldFromBranch = await requireBranch(conn, Number(tr.from_branch_id), 'Source branch');
  const oldToBranch = await requireBranch(conn, Number(tr.to_branch_id), 'Destination branch');
  const date = dateField(header.date, 'Date', dateOnlyOf(tr.created_at));
  const headerDateTime = dateTimeFor(date, tr.created_at);
  const notes = header.notes !== undefined ? strOrNull(header.notes, 2000) : tr.notes;
  const oldApproval = normalizeApprovalStatus(tr.approval_status);
  const approvalStatus = approvalField(header.approvalStatus, oldApproval);
  let status = String(header.status ?? tr.status).toLowerCase().trim();
  if (!['pending', 'in_transit', 'received', 'cancelled'].includes(status)) {
    throw new ApprovalError(400, `Invalid transfer status "${status}".`);
  }
  // Approval/status consistency, mirroring create/approve/reject.
  if (approvalStatus === 'pending') status = 'pending';
  else if (approvalStatus === 'rejected') status = 'cancelled';
  else if (status === 'pending') {
    // Approving a parked transfer applies its desired status; an
    // already-approved transfer set back to pending is dispatched.
    status = oldApproval === 'pending' && payload.desiredStatus === 'in_transit'
      ? 'in_transit'
      : oldApproval === 'pending' ? 'received' : 'in_transit';
  }
  const oldEffect = transferEffect(oldApproval, tr.status);
  const newEffect = transferEffect(approvalStatus, status);
  let receivedDate: string | null = null;
  if (status === 'received') {
    receivedDate = dateField(
      header.receivedDate, 'Received date', dateOnlyOf(tr.received_at) || date
    );
    if (receivedDate < date) {
      throw new ApprovalError(400, 'Received date cannot be before the transfer date.');
    }
  }
  const receivedDateTime = receivedDate ? dateTimeFor(receivedDate, tr.received_at || headerDateTime) : null;

  const lines = normalizeTransferLines(full.lines);
  for (const line of lines) {
    if (line.id != null && !oldById.has(line.id)) {
      throw new ApprovalError(400, `Line #${line.id} does not belong to this transfer. Reload and try again.`);
    }
  }
  const products = await loadProducts(conn, lines.map((l) => l.productId));
  for (const line of lines) {
    const product = products.get(line.productId)!;
    if (!line.productName || line.productName.startsWith('Product #')) {
      line.productName = product.name;
    }
    // receivedQty sync: received -> quantity (a stale receivedQty
    // equal to the old quantity follows a quantity change; an
    // explicitly different value is a partial receipt), otherwise 0.
    if (status === 'received') {
      const old = line.id != null ? oldById.get(line.id) : null;
      if (line.receivedQty == null) line.receivedQty = line.quantity;
      else if (old && Number(old.received_qty || 0) === Number(old.quantity || 0) &&
               line.receivedQty === Number(old.received_qty || 0) &&
               line.quantity !== Number(old.quantity || 0)) {
        line.receivedQty = line.quantity;
      }
      if (line.serials.length && line.receivedQty !== line.quantity) {
        throw new ApprovalError(400, `"${line.productName}": a serialized line must be received in full (${line.quantity} unit(s)) or stay in transit.`);
      }
    } else {
      line.receivedQty = 0;
    }
  }

  // Stock-identical lines (same product/qty/serials/receivedQty,
  // same branches, same effect) are never touched.
  const keptLineIds = new Set<number>();
  for (const line of lines) {
    if (line.id == null) continue;
    const old = oldById.get(line.id)!;
    const sameStock =
      Number(old.product_id) === line.productId &&
      Number(old.quantity || 0) === line.quantity &&
      Number(old.received_qty || 0) === Number(line.receivedQty || 0) &&
      serialSetsEqual(parseTransferSerials(old.serials_json), line.serials) &&
      fromBranchId === Number(tr.from_branch_id) &&
      toBranchId === Number(tr.to_branch_id) &&
      oldEffect === newEffect;
    if (sameStock) keptLineIds.add(line.id);
  }
  const anyStockChange = lines.some((l) => l.id == null || !keptLineIds.has(l.id)) ||
    oldItems.some((i: any) => !lines.some((l) => l.id === Number(i.id)));

  await lockInventoryRowsFor(
    conn,
    [...oldItems.map((i: any) => Number(i.product_id)), ...lines.map((l) => l.productId)]
      .flatMap((pid) => [
        { productId: pid, branchId: Number(tr.from_branch_id) },
        { productId: pid, branchId: Number(tr.to_branch_id) },
        { productId: pid, branchId: fromBranchId },
        { productId: pid, branchId: toBranchId },
      ])
  );
  await lockSerialRows(conn, [
    ...oldItems.flatMap((i: any) => parseTransferSerials(i.serials_json)),
    ...lines.flatMap((l) => l.serials),
  ]);

  // Aggregate old/new quantities per product for inventory moves;
  // kept lines cancel out of both sides when nothing else changed
  // for that product, but reversing + re-applying the aggregate is
  // always net-correct, so only the no-stock-change case skips.
  const aggregate = (items: { productId: number; quantity: number; receivedQty: number; name: string }[]) => {
    const byProduct = new Map<number, { quantity: number; receivedQty: number; name: string }>();
    for (const item of items) {
      const cur = byProduct.get(item.productId) || { quantity: 0, receivedQty: 0, name: item.name };
      cur.quantity += item.quantity;
      cur.receivedQty += item.receivedQty;
      byProduct.set(item.productId, cur);
    }
    return byProduct;
  };

  if (anyStockChange && oldEffect !== 'none') {
    // Serials must still be where the old effect left them.
    for (const old of oldItems) {
      if (keptLineIds.has(Number(old.id))) continue;
      for (const sn of parseTransferSerials(old.serials_json)) {
        const reg = await one(
          conn,
          `SELECT * FROM product_serials WHERE lower(serial_number) = lower(?) FOR UPDATE`,
          [sn]
        );
        if (!reg) {
          throw new ApprovalError(409, `Serial number ${sn} cannot be located; transfer stock cannot be edited until that is resolved.`);
        }
        if (Number(reg.product_id) !== Number(old.product_id)) {
          throw new ApprovalError(409, `Serial number ${sn} belongs to a different product; resolve that before editing this transfer.`);
        }
        if (oldEffect === 'received') {
          if (Number(reg.branch_id) !== Number(tr.to_branch_id) ||
              (reg.status !== 'available' && reg.status !== 'rma')) {
            throw new ApprovalError(409, `Serial number ${sn} is no longer resting at the destination branch (status: ${reg.status}); it may already be sold or moved. Reverse that first.`);
          }
        } else if (Number(reg.branch_id) !== Number(tr.from_branch_id) ||
                   (reg.status !== 'reserved' && reg.status !== 'available' && reg.status !== 'rma')) {
          throw new ApprovalError(409, `Serial number ${sn} is no longer in transit from the source branch (status: ${reg.status}).`);
        }
      }
    }
    const oldAgg = aggregate(oldItems.map((i: any) => ({
      productId: Number(i.product_id),
      quantity: Number(i.quantity || 0),
      receivedQty: Number(i.received_qty || 0),
      name: products.get(Number(i.product_id))?.name || `Product #${i.product_id}`,
    })));
    for (const [pid, agg] of oldAgg) {
      if (oldEffect === 'received' && agg.receivedQty > 0) {
        await adjustInventory(conn, pid, Number(tr.to_branch_id), -agg.receivedQty, agg.name);
        await writeInventoryTx(conn, {
          productId: pid, branchId: Number(tr.to_branch_id), type: 'adjustment',
          quantity: -agg.receivedQty, referenceType: 'stock_transfer_edit',
          referenceId: recordId,
          notes: `Full edit reversal of transfer ${tr.transfer_number} (destination)`,
          actorId: actor.id,
        });
      }
      if (agg.quantity > 0) {
        await adjustInventory(conn, pid, Number(tr.from_branch_id), agg.quantity, agg.name);
        await writeInventoryTx(conn, {
          productId: pid, branchId: Number(tr.from_branch_id), type: 'adjustment',
          quantity: agg.quantity, referenceType: 'stock_transfer_edit',
          referenceId: recordId,
          notes: `Full edit reversal of transfer ${tr.transfer_number} (source)`,
          actorId: actor.id,
        });
      }
    }
    // Serials back to resting at the old source branch. Kept lines
    // keep their serial state only when the whole transfer is
    // stock-unchanged (handled by anyStockChange); here every old
    // serial is reset and the apply phase re-moves the new set.
    const newSerialKeys = new Set(lines.flatMap((l) => l.serials.map(serialKey)));
    for (const old of oldItems) {
      for (const sn of parseTransferSerials(old.serials_json)) {
        const staysOnTransfer = newSerialKeys.has(serialKey(sn));
        const resetBranchId = staysOnTransfer ? fromBranchId : Number(tr.from_branch_id);
        const resetBranch = staysOnTransfer ? fromBranch : oldFromBranch;
        await exec(
          conn,
          `UPDATE product_serials SET branch_id = ?, status = ?, updated_at = NOW()
           WHERE lower(serial_number) = lower(?) AND product_id = ?`,
          [resetBranchId, serialStatusAtBranch(resetBranchId, resetBranch.type), sn, old.product_id]
        );
      }
    }
  }

  // ---- Replace lines ------------------------------------------------------
  const finalLineIds: number[] = [];
  for (const line of lines) {
    const serialsJson = line.serials.length ? JSON.stringify(line.serials) : null;
    if (line.id != null) {
      await exec(
        conn,
        `UPDATE stock_transfer_items SET product_id = ?, quantity = ?,
           received_qty = ?, serials_json = ? WHERE id = ?`,
        [line.productId, line.quantity, line.receivedQty, serialsJson, line.id]
      );
      finalLineIds.push(line.id);
    } else {
      const inserted = await exec(
        conn,
        `INSERT INTO stock_transfer_items (transfer_id, product_id, quantity, received_qty, serials_json)
         VALUES (?, ?, ?, ?, ?)`,
        [recordId, line.productId, line.quantity, line.receivedQty, serialsJson]
      );
      line.id = Number(inserted.insertId);
      finalLineIds.push(line.id);
    }
  }
  const removedIds = oldItems
    .map((i: any) => Number(i.id))
    .filter((id: number) => !finalLineIds.includes(id));
  if (removedIds.length) {
    await exec(
      conn,
      `DELETE FROM stock_transfer_items WHERE transfer_id = ? AND id IN (${removedIds.map(() => '?').join(',')})`,
      [recordId, ...removedIds]
    );
  }

  // ---- Apply new effect ---------------------------------------------------
  if (anyStockChange && newEffect !== 'none') {
    const newAgg = aggregate(lines.map((l) => ({
      productId: l.productId, quantity: l.quantity,
      receivedQty: Number(l.receivedQty || 0), name: l.productName,
    })));
    // Validate serials against the post-reversal state first.
    const allowed = transferableSerialStatuses(
      fromBranchId, toBranchId, fromBranch.type, toBranch.type
    );
    for (const line of lines) {
      for (const sn of line.serials) {
        const reg = await one(
          conn,
          `SELECT * FROM product_serials WHERE lower(serial_number) = lower(?) FOR UPDATE`,
          [sn]
        );
        if (!reg) throw new ApprovalError(400, `Serial number ${sn} does not exist in the database.`);
        if (Number(reg.product_id) !== line.productId) {
          throw new ApprovalError(400, `Serial number ${sn} belongs to a different product than "${line.productName}".`);
        }
        if (Number(reg.branch_id) !== fromBranchId) {
          throw new ApprovalError(409, `Serial number ${sn} is not located at source branch ${fromBranch.name}.`);
        }
        if (!allowed.includes(reg.status)) {
          throw new ApprovalError(409, `Serial number ${sn} is not available for transfer (current status: ${reg.status}).`);
        }
      }
    }
    for (const [pid, agg] of newAgg) {
      await adjustInventory(conn, pid, fromBranchId, -agg.quantity, agg.name);
      await writeInventoryTx(conn, {
        productId: pid, branchId: fromBranchId, type: 'transfer_out',
        quantity: agg.quantity, referenceType: 'stock_transfer',
        referenceId: recordId,
        notes: newEffect === 'received'
          ? `Transferred out to ${toBranch.name} (${transferNumber})`
          : `Dispatched in-transit to ${toBranch.name} (${transferNumber})`,
        actorId: actor.id, createdAt: headerDateTime,
      });
      if (newEffect === 'received' && agg.receivedQty > 0) {
        await adjustInventory(conn, pid, toBranchId, agg.receivedQty, agg.name);
        await writeInventoryTx(conn, {
          productId: pid, branchId: toBranchId, type: 'transfer_in',
          quantity: agg.receivedQty, referenceType: 'stock_transfer',
          referenceId: recordId,
          notes: `Received from ${fromBranch.name} (${transferNumber})`,
          actorId: actor.id, createdAt: receivedDateTime || headerDateTime,
        });
      }
    }
    for (const line of lines) {
      for (const sn of line.serials) {
        if (newEffect === 'received') {
          await exec(
            conn,
            `UPDATE product_serials SET branch_id = ?, status = ?, updated_at = NOW()
             WHERE lower(serial_number) = lower(?) AND product_id = ?`,
            [toBranchId, serialStatusAtBranch(toBranchId, toBranch.type), sn, line.productId]
          );
        } else {
          await exec(
            conn,
            `UPDATE product_serials SET branch_id = ?, status = 'reserved', updated_at = NOW()
             WHERE lower(serial_number) = lower(?) AND product_id = ?`,
            [fromBranchId, sn, line.productId]
          );
        }
      }
    }
  }

  const nextPayload = approvalStatus === 'pending'
    ? {
        ...payload,
        desiredStatus:
          header.status === 'in_transit' || header.status === 'received'
            ? header.status
            : payload.desiredStatus ||
              (oldEffect === 'in_transit' ? 'in_transit' : 'received'),
      }
    : payload;
  await exec(
    conn,
    `UPDATE stock_transfers SET
       transfer_number = ?, from_branch_id = ?, to_branch_id = ?, status = ?,
       notes = ?, created_at = ?, received_at = ?, approval_status = ?,
       approval_kind = ?, approval_reviewed_by = ?, approval_reviewed_at = ?,
       approval_payload = ?
     WHERE id = ?`,
    [
      transferNumber, fromBranchId, toBranchId, status, notes, tsParam(headerDateTime),
      status === 'received' ? tsParam(receivedDateTime) : null, approvalStatus,
      approvalStatus === 'pending' ? 'stock_transfer' : tr.approval_kind,
      approvalStatus !== oldApproval ? actor.id : tr.approval_reviewed_by,
      approvalStatus !== oldApproval ? tsParam(new Date()) : tr.approval_reviewed_at,
      JSON.stringify(nextPayload), recordId,
    ]
  );
  void oldToBranch;

  return {
    reference: transferNumber,
    summary: `Full edit transfer ${transferNumber}: ${fromBranch.name} → ${toBranch.name}, ${lines.length} line(s), status ${status}/${approvalStatus}`,
  };
}

// ---------------------------------------------------------------------------
// FULL EDIT — user.
// ---------------------------------------------------------------------------

async function applyFullUserEdit(
  conn: DbConnection,
  recordId: number,
  full: FullEditPayload,
  actor: Actor
): Promise<{ reference: string; summary: string }> {
  const header = full.header || {};
  const target = await one(
    conn,
    `SELECT u.*, r.name AS role_name, r.slug AS role_slug
     FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ? FOR UPDATE`,
    [recordId]
  );
  if (!target) throw new ApprovalError(404, 'User not found.');

  const name = reqStr(header.name ?? target.name, 'Name', 100);
  const email = reqStr(header.email ?? target.email, 'Email', 100).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApprovalError(400, 'Email address is not valid.');
  }
  const phone = header.phone !== undefined ? strOrNull(header.phone, 30) : target.phone;
  const roleId = intField(header.roleId, 'Role', Number(target.role_id))!;
  if (!roleId || roleId <= 0) throw new ApprovalError(400, 'A valid role is required.');
  const role = await one(conn, `SELECT id, name, slug FROM roles WHERE id = ?`, [roleId]);
  if (!role) throw new ApprovalError(400, 'Selected role does not exist.');
  const branchId = header.branchId === undefined
    ? (target.branch_id ? Number(target.branch_id) : null)
    : intField(header.branchId, 'Branch', null);
  if (branchId != null) {
    if (branchId <= 0) throw new ApprovalError(400, 'Invalid branch.');
    await requireBranch(conn, branchId);
  }
  const avatar = header.avatar !== undefined ? strOrNull(header.avatar, 500) : target.avatar;
  const oldApproval = normalizeApprovalStatus(target.approval_status);
  const approvalStatus = approvalField(header.approvalStatus, oldApproval);
  let status = String(header.status ?? target.status).toLowerCase().trim();
  // isActive is an alternative spelling of status when status itself
  // was not changed.
  if (header.isActive !== undefined && status === String(target.status).toLowerCase()) {
    const wantActive = boolField(header.isActive, target.status === 'active');
    if (wantActive !== (target.status === 'active')) {
      status = wantActive ? 'active' : 'inactive';
    }
  }
  if (!['active', 'inactive', 'suspended', 'pending_approval', 'rejected'].includes(status)) {
    throw new ApprovalError(400, `Invalid user status "${status}".`);
  }
  if (approvalStatus === 'pending' || approvalStatus === 'rejected') status = 'inactive';
  else if (status === 'pending_approval' || status === 'rejected') status = 'active';
  const date = header.date !== undefined && header.date !== null && header.date !== ''
    ? dateField(header.date, 'Date', dateOnlyOf(target.created_at))
    : dateOnlyOf(target.created_at);
  const createdAt = date ? dateTimeFor(date, target.created_at) : target.created_at;

  const newPasswordRaw = header.newPassword ?? header.password;
  const newPassword = newPasswordRaw == null ? '' : String(newPasswordRaw);
  if (newPassword) {
    const passwordError = validateNewPassword(newPassword);
    if (passwordError) throw new ApprovalError(400, passwordError);
  }

  const emailClash = await one(
    conn, `SELECT id FROM users WHERE lower(email) = ? AND id <> ?`, [email, recordId]
  );
  if (emailClash) {
    throw new ApprovalError(409, 'A staff user with this email already exists.');
  }

  const actorRow = await one(
    conn,
    `SELECT u.id, u.role_id, r.name AS role_name, r.slug AS role_slug
     FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
    [actor.id]
  );
  const actorIsSuperAdmin = isSuperAdminRole({
    id: actorRow?.role_id ?? actor.role_id,
    slug: actorRow?.role_slug ?? actor.role_slug,
    name: actorRow?.role_name ?? actor.role_name,
  });
  const targetWasSuperAdmin = isSuperAdminRole({
    id: target.role_id, slug: target.role_slug, name: target.role_name,
  });
  const targetWillBeSuperAdmin = isSuperAdminRole(role);
  const sensitiveChange =
    roleId !== Number(target.role_id) ||
    status !== target.status ||
    approvalStatus !== oldApproval ||
    email !== String(target.email).toLowerCase() ||
    Boolean(newPassword);
  const otherSuperRows = await rows(
    conn,
    `SELECT u.id FROM users u LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.id <> ? AND u.status = 'active'
       AND COALESCE(u.approval_status, 'approved') = 'approved'
       AND (u.role_id = 1 OR lower(replace(COALESCE(r.slug, ''), '_', '-')) IN ('super-admin', 'superadmin')
            OR lower(trim(COALESCE(r.name, ''))) = 'super admin')`,
    [recordId]
  );
  const guardError = userEditGuard({
    actorId: actor.id,
    actorIsSuperAdmin,
    targetId: recordId,
    targetWasSuperAdmin,
    targetWillBeSuperAdmin,
    sensitiveChange,
    roleChanged: roleId !== Number(target.role_id),
    willBeInactive: status !== 'active' || approvalStatus !== 'approved',
    otherActiveSuperAdmins: otherSuperRows.length,
  });
  if (guardError) throw new ApprovalError(403, guardError);

  const passwordHash = newPassword ? await bcrypt.hash(newPassword, 10) : null;
  await exec(
    conn,
    `UPDATE users SET
       name = ?, email = ?, phone = ?, role_id = ?, branch_id = ?, status = ?,
       avatar = ?, approval_status = ?, approval_kind = ?,
       approval_reviewed_by = ?, approval_reviewed_at = ?,
       password_hash = COALESCE(?, password_hash),
       created_at = ?, updated_at = NOW()
     WHERE id = ?`,
    [
      name, email, phone, roleId, branchId, status, avatar, approvalStatus,
      approvalStatus === 'pending' ? 'new_user' : target.approval_kind,
      approvalStatus !== oldApproval ? actor.id : target.approval_reviewed_by,
      approvalStatus !== oldApproval ? tsParam(new Date()) : target.approval_reviewed_at,
      passwordHash, tsParam(createdAt), recordId,
    ]
  );
  return {
    reference: email,
    summary: `Full edit user ${name} (${email}): role ${role.name}, status ${status}/${approvalStatus}${newPassword ? ', password reset' : ''}`,
  };
}

// ---------------------------------------------------------------------------
// LEGACY limited edit (old modal + edit requests saved before full
// edit). Kept exactly as before; new UI sends wanted.full instead.
// ---------------------------------------------------------------------------

function validateChanges(kind: EditKind, meta: any, changes: EditChanges) {
  const pending = meta.approvalStatus === 'pending';
  for (const [key, { to }] of Object.entries(changes)) {
    if (key.startsWith('linePrice:')) {
      if (!Number.isFinite(Number(to)) || Number(to) < 0) {
        throw new ApprovalError(400, 'Line price cannot be negative.');
      }
    }
    if (key.startsWith('itemQty:')) {
      if (!pending) throw new ApprovalError(409, 'Quantity can only be edited while the transfer is waiting for approval (stock has not moved yet).');
      if (!Number.isInteger(Number(to)) || Number(to) < 1) throw new ApprovalError(400, 'Quantity must be a whole number of at least 1.');
    }
    if ((key === 'branchId' || key === 'fromBranchId' || key === 'toBranchId') && kind !== 'edit_user' && !pending) {
      throw new ApprovalError(409, 'Branch can only be changed while the record is waiting for approval (stock has not moved yet).');
    }
    if (key === 'discountAmount' && (!Number.isFinite(Number(to)) || Number(to) < 0)) {
      throw new ApprovalError(400, 'Discount cannot be negative.');
    }
    if (key === 'houseName' && !normName(to)) throw new ApprovalError(400, 'Partner house is required.');
    if (key === 'name' && !String(to || '').trim()) throw new ApprovalError(400, 'Name is required.');
  }
}

/** Apply a legacy edit inside a transaction. Used for admin-direct
 *  legacy edits + approving edit requests saved before full edit. */
export async function applyEdit(
  conn: DbConnection,
  kind: EditKind,
  recordId: number,
  changes: EditChanges,
  meta: any,
  actorId: number
): Promise<{ reference: string; summary: string }> {
  const get = (k: string) => (k in changes ? changes[k].to : undefined);

  if ((kind === 'edit_purchase' || kind === 'edit_sale') && meta.partnerInvoice) {
    const [rows] = await conn.query<any[]>(`SELECT * FROM partner_invoices WHERE id = ? FOR UPDATE`, [recordId]);
    const inv = rows?.[0];
    if (!inv) throw new ApprovalError(404, 'Invoice not found.');
    const lineTable = inv.type === 'purchase' ? 'other_house_purchases' : 'other_house_sales';
    const priceCol = inv.type === 'purchase' ? 'unit_cost' : 'unit_price';
    const [lines] = await conn.query<any[]>(
      `SELECT * FROM ${lineTable} WHERE invoice_id = ? ORDER BY id FOR UPDATE`, [recordId]
    );
    let total = Number(inv.total_amount || 0);
    if ((lines || []).length) {
      // Recompute from lines on every legacy edit (not only price
      // edits) so a returned/cancelled line drops out of the header
      // total, ledger and FIFO dues. Pending/rejected lines are
      // parked 'cancelled' but are not returns — they still count.
      total = 0;
      for (const line of lines || []) {
        const edit = changes[`linePrice:${line.id}`];
        const price = edit ? Number(edit.to) : Number(line[priceCol] || 0);
        const excluded =
          normalizeApprovalStatus(inv.approval_status) === 'approved' &&
          isPartnerLineExcluded(line.status);
        if (!excluded) total += price * Number(line.quantity || 1);
        if (edit) {
          const lineTotal = money(price * Number(line.quantity || 1));
          if (inv.type === 'purchase') {
            await conn.query(
              `UPDATE other_house_purchases SET unit_cost = ?, total_cost = ?, updated_at = NOW() WHERE id = ?`,
              [price, lineTotal, line.id]
            );
          } else {
            const linePaid = Math.min(Number(line.paid_amount || 0), lineTotal);
            await conn.query(
              `UPDATE other_house_sales SET unit_price = ?, total_amount = ?, paid_amount = ?,
                 due_amount = ?, payment_status = ?, updated_at = NOW() WHERE id = ?`,
              [price, lineTotal, linePaid, money(lineTotal - linePaid),
               deriveStatus(linePaid, lineTotal - linePaid), line.id]
            );
          }
        }
      }
      total = money(total);
      // Paid above the (active) total is an advance/refund owed back
      // — e.g. a line returned after payment — not an error.
    }
    const houseName = get('houseName') !== undefined ? normName(get('houseName')) : inv.house_name;
    if (houseName !== inv.house_name) {
      const [houseRows] = await conn.query<any[]>(
        `SELECT name FROM partner_houses WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = lower(?) ORDER BY id LIMIT 1`,
        [houseName]
      );
      if (!houseRows?.length) throw new ApprovalError(400, `Partner house "${houseName}" is not registered.`);
    }
    const branchId = get('branchId') !== undefined ? Number(get('branchId')) : inv.branch_id;
    if (branchId !== Number(inv.branch_id)) {
      if (inv.approval_status !== 'pending') {
        throw new ApprovalError(409, 'Branch can only be changed while waiting for approval.');
      }
      await conn.query(`UPDATE ${lineTable} SET branch_id = ? WHERE invoice_id = ?`, [branchId, recordId]);
    }
    const due = money(Math.max(0, total - Number(inv.paid_amount || 0)));
    await conn.query(
      `UPDATE partner_invoices SET house_name = ?, branch_id = ?, notes = ?,
         total_amount = ?, due_amount = ?, payment_status = ?, updated_at = NOW() WHERE id = ?`,
      [houseName, branchId, get('notes') !== undefined ? get('notes') : inv.notes,
       total, due, deriveStatus(Number(inv.paid_amount || 0), due), recordId]
    );
    if (houseName !== inv.house_name) {
      await conn.query(`UPDATE ${lineTable} SET house_name = ? WHERE invoice_id = ?`, [houseName, recordId]);
    }
    return { reference: inv.invoice_no, summary: `Edited ${inv.type} ${inv.invoice_no}: ${Object.keys(changes).join(', ')}` };
  }

  if (kind === 'edit_sale' && meta.posOrder) {
    const [rows] = await conn.query<any[]>(`SELECT * FROM orders WHERE id = ? FOR UPDATE`, [recordId]);
    const order = rows?.[0];
    if (!order) throw new ApprovalError(404, 'POS sale not found.');
    let customer: any = {};
    try {
      customer = typeof order.shipping_address_json === 'string'
        ? JSON.parse(order.shipping_address_json) : order.shipping_address_json || {};
    } catch { /* ignore */ }
    if (get('customerName') !== undefined) customer.full_name = get('customerName');
    if (get('customerPhone') !== undefined) customer.phone = get('customerPhone');
    if (get('customerAddress') !== undefined) customer.address = get('customerAddress');
    const discount = get('discountAmount') !== undefined
      ? Math.min(Number(get('discountAmount')), Number(order.subtotal || 0))
      : Number(order.discount_amount || 0);
    const total = money(Number(order.subtotal || 0) - discount + Number(order.tax_amount || 0));
    const profit = money(Number(order.subtotal || 0) - discount - Number(order.cogs_total || 0));
    const paid = order.payment_status === 'paid' ? total : Number(order.paid_amount || 0);
    await conn.query(
      `UPDATE orders SET shipping_address_json = ?, notes = ?, discount_amount = ?,
         total_amount = ?, gross_profit = ?, paid_amount = ?, due_amount = ?, updated_at = NOW()
       WHERE id = ?`,
      [JSON.stringify(customer), get('notes') !== undefined ? get('notes') : order.notes,
       discount, total, profit, paid, money(total - paid), recordId]
    );
    if (get('discountAmount') !== undefined) {
      await conn.query(`UPDATE payments SET amount = ? WHERE order_id = ?`, [total, recordId]);
    }
    return { reference: order.order_number, summary: `Edited POS sale ${order.order_number}: ${Object.keys(changes).join(', ')}` };
  }

  if (kind === 'edit_transfer') {
    const [rows] = await conn.query<any[]>(`SELECT * FROM stock_transfers WHERE id = ? FOR UPDATE`, [recordId]);
    const tr = rows?.[0];
    if (!tr) throw new ApprovalError(404, 'Transfer not found.');
    const pending = tr.approval_status === 'pending';
    const fromId = get('fromBranchId') !== undefined ? Number(get('fromBranchId')) : tr.from_branch_id;
    const toId = get('toBranchId') !== undefined ? Number(get('toBranchId')) : tr.to_branch_id;
    if ((fromId !== Number(tr.from_branch_id) || toId !== Number(tr.to_branch_id)) && !pending) {
      throw new ApprovalError(409, 'Branches can only be changed while the transfer is waiting for approval.');
    }
    if (fromId === toId) throw new ApprovalError(400, 'Source and destination cannot be the same branch.');
    for (const [key, { to }] of Object.entries(changes)) {
      if (!key.startsWith('itemQty:')) continue;
      if (!pending) throw new ApprovalError(409, 'Quantity can only be edited while waiting for approval.');
      await conn.query(
        `UPDATE stock_transfer_items SET quantity = ? WHERE id = ? AND transfer_id = ?`,
        [Number(to), Number(key.split(':')[1]), recordId]
      );
    }
    await conn.query(
      `UPDATE stock_transfers SET from_branch_id = ?, to_branch_id = ?, notes = ? WHERE id = ?`,
      [fromId, toId, get('notes') !== undefined ? get('notes') : tr.notes, recordId]
    );
    return { reference: tr.transfer_number, summary: `Edited transfer ${tr.transfer_number}: ${Object.keys(changes).join(', ')}` };
  }

  // edit_user
  const [rows] = await conn.query<any[]>(`SELECT * FROM users WHERE id = ? FOR UPDATE`, [recordId]);
  const target = rows?.[0];
  if (!target) throw new ApprovalError(404, 'User not found.');
  const roleId = get('roleId') !== undefined ? Number(get('roleId')) : target.role_id;
  if (roleId === 1 && Number(target.role_id) !== 1) {
    throw new ApprovalError(403, 'Super Admin role cannot be assigned by an edit request.');
  }
  await conn.query(
    `UPDATE users SET name = ?, phone = ?, role_id = ?, branch_id = ? WHERE id = ?`,
    [
      get('name') !== undefined ? String(get('name')).trim() : target.name,
      get('phone') !== undefined ? get('phone') : target.phone,
      roleId,
      get('branchId') !== undefined ? (get('branchId') ? Number(get('branchId')) : null) : target.branch_id,
      recordId,
    ]
  );
  return { reference: target.email, summary: `Edited user ${target.email}: ${Object.keys(changes).join(', ')}` };
}

// ---------------------------------------------------------------------------
// Entry points.
// ---------------------------------------------------------------------------

/**
 * Apply a FULL edit inside the caller's transaction. Serialises
 * against partner purchase/sale/POS/transfer stock mutations via
 * the partner-stock advisory lock (user edits need no stock lock).
 */
export async function applyFullEdit(
  conn: DbConnection,
  kind: EditKind,
  recordId: number,
  full: FullEditPayload,
  actor: Actor,
  source?: EditSource
): Promise<{ reference: string; summary: string }> {
  if (!full || typeof full !== 'object' || !full.header || typeof full.header !== 'object') {
    throw new ApprovalError(400, 'Full edit needs { header, lines }.');
  }
  if (kind === 'edit_user') return applyFullUserEdit(conn, recordId, full, actor);
  await lockPartnerStock(conn);
  if (kind === 'edit_transfer') return applyFullTransferEdit(conn, recordId, full, actor);
  if (kind === 'edit_purchase') return applyFullPartnerEdit(conn, kind, recordId, full, actor);
  // edit_sale: partner invoice vs POS order.
  if (source === 'pos') return applyFullPosEdit(conn, recordId, full, actor);
  if (source === 'partner') return applyFullPartnerEdit(conn, kind, recordId, full, actor);
  const inv = await one(conn, `SELECT id FROM partner_invoices WHERE id = ?`, [recordId]);
  return inv
    ? applyFullPartnerEdit(conn, kind, recordId, full, actor)
    : applyFullPosEdit(conn, recordId, full, actor);
}

const DERIVED_HEADER_KEYS = new Set([
  'totalAmount', 'dueAmount', 'subtotal', 'cogsTotal', 'grossProfit',
  'createdAt', 'updatedAt', 'type', 'roleName',
]);
const DERIVED_LINE_KEYS = new Set([
  'totalAmount', 'totalPrice', 'totalCost', 'paidAmount', 'dueAmount',
  'inventoryCountedQty',
]);

function valuesEqual(a: any, b: any): boolean {
  const norm = (v: any) => (v === '' || v === undefined ? null : v);
  const x = norm(a);
  const y = norm(b);
  if (x == null || y == null) return x == null && y == null;
  if (Array.isArray(x) || Array.isArray(y)) {
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
    return x.every((v, i) => valuesEqual(v, y[i]));
  }
  if (typeof x === 'number' || typeof y === 'number') {
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) return Math.abs(nx - ny) <= 0.005;
  }
  if (typeof x === 'boolean' || typeof y === 'boolean') return Boolean(x) === Boolean(y);
  return String(x) === String(y);
}

/** True when wanted.full differs from the loaded full state. */
function fullEditChanged(loadedFull: any, wantedFull: FullEditPayload): boolean {
  const header = wantedFull.header || {};
  if (header.newPassword || header.password) return true;
  for (const [key, value] of Object.entries(header)) {
    if (DERIVED_HEADER_KEYS.has(key) || value === undefined) continue;
    if (key === 'newPassword' || key === 'password') continue;
    if (!valuesEqual(value, loadedFull?.header?.[key])) return true;
  }
  const wantedLines = wantedFull.lines;
  if (wantedLines === undefined) return false;
  const loadedLines = loadedFull?.lines || [];
  if (!Array.isArray(wantedLines) || wantedLines.length !== loadedLines.length) return true;
  for (let i = 0; i < wantedLines.length; i++) {
    const wanted = wantedLines[i] || {};
    const loaded = loadedLines[i] || {};
    for (const [key, value] of Object.entries(wanted)) {
      if (DERIVED_LINE_KEYS.has(key) || value === undefined) continue;
      if (!valuesEqual(value, loaded[key])) return true;
    }
  }
  return false;
}

function fullEditChangesSummary(loadedFull: any, wantedFull: FullEditPayload): EditChanges {
  const changes: EditChanges = {};
  for (const [key, value] of Object.entries(wantedFull.header || {})) {
    if (DERIVED_HEADER_KEYS.has(key) || value === undefined) continue;
    if (key === 'newPassword' || key === 'password') {
      if (value) changes[key] = { from: '—', to: '(reset)' };
      continue;
    }
    if (!valuesEqual(value, loadedFull?.header?.[key])) {
      changes[key] = { from: loadedFull?.header?.[key] ?? null, to: value ?? null };
    }
  }
  const wantedLines = wantedFull.lines || [];
  const loadedLines = loadedFull?.lines || [];
  if (JSON.stringify(wantedLines.map((l: any) => l?.id ?? null)) !==
      JSON.stringify(loadedLines.map((l: any) => l?.id ?? null)) ||
      wantedLines.some((l: any, i: number) =>
        Object.entries(l || {}).some(([k, v]) =>
          !DERIVED_LINE_KEYS.has(k) && v !== undefined && !valuesEqual(v, loadedLines[i]?.[k])))) {
    changes.lines = {
      from: `${loadedLines.length} line(s)`,
      to: `${wantedLines.length} line(s)`,
    };
  }
  return changes;
}

/**
 * Entry point from edit UI: only Admin / Super Admin can edit, and the
 * edit applies immediately. Non-admins are refused here too (the API
 * route already 403s) — no approval request is created for an edit.
 * Accepts wanted.full { header, lines } (full edit) or the legacy
 * flat wanted fields. Edit requests saved before this rule can still
 * be decided from the Approvals pages via applyEdit.
 */
export async function requestOrApplyEdit(opts: {
  kind: EditKind;
  recordId: number;
  source?: EditSource;
  wanted: Record<string, any>;
  user: Actor;
}) {
  if (!isApprovalExemptAdmin(opts.user as any)) {
    throw new ApprovalError(403, 'Only admin can edit.');
  }
  const loaded = await loadEditable(opts.kind, opts.recordId, opts.source);

  if (opts.wanted?.full && typeof opts.wanted.full === 'object') {
    const full = opts.wanted.full as FullEditPayload;
    if (!full.header || typeof full.header !== 'object') {
      throw new ApprovalError(400, 'Full edit needs { header, lines }.');
    }
    if (opts.kind !== 'edit_user' && !Array.isArray(full.lines)) {
      throw new ApprovalError(400, 'Full edit needs a lines array (send every line, including unchanged ones).');
    }
    if (full.baseUpdatedAt && loaded.full?.header?.updatedAt &&
        String(full.baseUpdatedAt) !== String(loaded.full.header.updatedAt)) {
      throw new ApprovalError(409, 'This record changed since you opened it. Reload and try again.');
    }
    if (!fullEditChanged(loaded.full, full)) {
      throw new ApprovalError(400, 'Nothing changed.');
    }
    const changes = fullEditChangesSummary(loaded.full, full);
    let result: { reference: string; summary: string };
    try {
      result = await withTransaction(async (conn) => {
        const applied = await applyFullEdit(
          conn, opts.kind, opts.recordId, full, opts.user, opts.source
        );
        await logApprovalEvent(conn, {
          kind: opts.kind, recordId: opts.recordId, reference: applied.reference,
          action: 'auto_approved', actorId: opts.user.id, actorName: opts.user.name || null,
          note: applied.summary,
        });
        return applied;
      });
    } catch (err: any) {
      if (err instanceof ApprovalError) throw err;
      if (err?.code === '23505') {
        throw new ApprovalError(409, 'That number/email/serial is already used by another record. Edit cannot apply.');
      }
      if (err?.code === '23514' || err?.code === '22P02') {
        throw new ApprovalError(400, 'One of the edited values is not allowed for this record. Check status/method fields and try again.');
      }
      throw err;
    }
    const reloaded = await loadEditable(opts.kind, opts.recordId, opts.source).catch(() => null);
    return {
      applied: true,
      pending: false,
      reference: result.reference,
      summary: result.summary,
      changes,
      full: reloaded?.full || null,
    };
  }

  const changes = diffOf(loaded.current, opts.wanted);
  if (!Object.keys(changes).length) {
    throw new ApprovalError(400, 'Nothing changed.');
  }
  validateChanges(opts.kind, loaded.meta, changes);
  const result = await withTransaction(async (conn) => {
    const applied = await applyEdit(conn, opts.kind, opts.recordId, changes, loaded.meta, opts.user.id);
    await logApprovalEvent(conn, {
      kind: opts.kind, recordId: opts.recordId, reference: applied.reference,
      action: 'auto_approved', actorId: opts.user.id, actorName: opts.user.name || null,
      note: applied.summary,
    });
    return applied;
  });
  return { applied: true, pending: false, reference: result.reference, changes };
}

/** Human-readable diff lines for the approvals list. */
export function describeChanges(payload: any): { name: string; quantity: number; detail: string }[] {
  if (payload?.full) {
    const header = payload.full.header || {};
    const lines = payload.full.lines || [];
    const out = Object.entries(header)
      .filter(([k]) => !DERIVED_HEADER_KEYS.has(k) && k !== 'newPassword' && k !== 'password')
      .map(([key, value]) => ({
        name: key, quantity: 1, detail: `→ ${value ?? '—'}`,
      }));
    out.push({ name: 'lines', quantity: lines.length, detail: `${lines.length} line(s)` });
    return out;
  }
  const changes: EditChanges = payload?.changes || {};
  const lines = payload?.meta?.lines || [];
  const lineName = (id: string) => lines.find((l: any) => String(l.id) === id)?.product_name || `Line #${id}`;
  return Object.entries(changes).map(([key, { from, to }]) => {
    const label = key.startsWith('linePrice:')
      ? `${lineName(key.split(':')[1])} price`
      : key.startsWith('itemQty:')
        ? `${lineName(key.split(':')[1])} quantity`
        : key;
    return { name: label, quantity: 1, detail: `${from ?? '—'} → ${to ?? '—'}` };
  });
}

export { parseApprovalPayload };
export { branchName as editBranchName };
