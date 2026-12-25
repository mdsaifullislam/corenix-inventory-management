import { query, queryOne, withTransaction, type DbConnection } from '@/lib/db';
import { ensureApprovalSchema, logApprovalEvent, parseApprovalPayload, ApprovalError } from '@/lib/approvals';
import {
  approvalSectionForKind,
  isApprovalExemptAdmin,
  type ApprovalKind,
} from '@/lib/approvals-shared';
import { deriveStatus, normName } from '@/lib/partner-invoices';

// ---------------------------------------------------------------------------
// Edit options for purchase / sale / transfer / user records.
//
// Admin edits apply immediately. A non-admin edit is saved as an
// approval_requests row (section = purchase/sales/transfer/users) with
// a field-by-field diff; nothing changes until an approver approves,
// then the same apply function runs. Quantity / serial / product
// changes are NOT editable here — stock already moved against them;
// delete + re-create (which itself goes through approval) instead.
// Editable: house/customer, branch (only while still pending, before
// stock moved), notes, line prices (totals/due recalculated, paid
// amount untouched and must stay <= new total), transfer branches /
// quantities (only while pending), user name/phone/role/branch.
// ---------------------------------------------------------------------------

export type EditKind = 'edit_purchase' | 'edit_sale' | 'edit_transfer' | 'edit_user';

export interface EditChange { from: any; to: any }
export type EditChanges = Record<string, EditChange>;

const money = (n: number) => Math.round(n * 100) / 100;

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

/** Load current editable values + reference/title for one record. */
export async function loadEditable(kind: EditKind, recordId: number) {
  await ensureApprovalSchema();
  if (kind === 'edit_purchase' || kind === 'edit_sale') {
    // recordId may be a partner invoice (purchase / sell-to-house) or,
    // for edit_sale, a POS order id prefixed by payload.posOrder.
    const inv = await queryOne<any>(`SELECT * FROM partner_invoices WHERE id = ?`, [recordId]);
    if (inv) {
      const lines = await query<any[]>(
        inv.type === 'purchase'
          ? `SELECT id, product_name, quantity, unit_cost AS price FROM other_house_purchases WHERE invoice_id = ? ORDER BY id`
          : `SELECT id, product_name, quantity, unit_price AS price FROM other_house_sales WHERE invoice_id = ? ORDER BY id`,
        [recordId]
      );
      const current: Record<string, any> = {
        houseName: inv.house_name,
        branchId: inv.branch_id,
        notes: inv.notes,
      };
      for (const l of lines || []) current[`linePrice:${l.id}`] = Number(l.price || 0);
      return {
        reference: inv.invoice_no,
        title: `Edit ${inv.type === 'purchase' ? 'purchase' : 'sale'} ${inv.invoice_no} (${inv.house_name})`,
        current,
        meta: { partnerInvoice: true, type: inv.type, approvalStatus: inv.approval_status, lines: lines || [] },
      };
    }
    if (kind === 'edit_sale') {
      const order = await queryOne<any>(`SELECT * FROM orders WHERE id = ? AND order_type = 'pos'`, [recordId]);
      if (order) {
        let customer: any = {};
        try {
          customer = typeof order.shipping_address_json === 'string'
            ? JSON.parse(order.shipping_address_json) : order.shipping_address_json || {};
        } catch { /* ignore */ }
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
          meta: { posOrder: true, approvalStatus: order.approval_status, lines: [] },
        };
      }
    }
    throw new ApprovalError(404, 'Invoice not found.');
  }
  if (kind === 'edit_transfer') {
    const tr = await queryOne<any>(`SELECT * FROM stock_transfers WHERE id = ?`, [recordId]);
    if (!tr) throw new ApprovalError(404, 'Transfer not found.');
    const items = await query<any[]>(
      `SELECT sti.id, sti.product_id, sti.quantity, p.name AS product_name
       FROM stock_transfer_items sti LEFT JOIN products p ON p.id = sti.product_id
       WHERE sti.transfer_id = ? ORDER BY sti.id`, [recordId]
    );
    const current: Record<string, any> = {
      fromBranchId: tr.from_branch_id,
      toBranchId: tr.to_branch_id,
      notes: tr.notes,
    };
    for (const it of items || []) current[`itemQty:${it.id}`] = Number(it.quantity || 0);
    return {
      reference: tr.transfer_number,
      title: `Edit transfer ${tr.transfer_number}`,
      current,
      meta: { approvalStatus: tr.approval_status, status: tr.status, lines: items || [] },
    };
  }
  const user = await queryOne<any>(
    `SELECT u.*, r.name AS role_name FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
    [recordId]
  );
  if (!user) throw new ApprovalError(404, 'User not found.');
  return {
    reference: user.email,
    title: `Edit user ${user.name} (${user.email})`,
    current: { name: user.name, phone: user.phone, roleId: user.role_id, branchId: user.branch_id },
    meta: { approvalStatus: user.approval_status, lines: [] },
  };
}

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

/** Apply an edit inside a transaction. Used for admin-direct + on approve. */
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
    const priceEdits = Object.entries(changes).filter(([k]) => k.startsWith('linePrice:'));
    if (priceEdits.length) {
      total = 0;
      for (const line of lines || []) {
        const edit = changes[`linePrice:${line.id}`];
        const price = edit ? Number(edit.to) : Number(line[priceCol] || 0);
        total += price * Number(line.quantity || 1);
        if (edit) {
          const lineTotal = money(price * Number(line.quantity || 1));
          if (inv.type === 'purchase') {
            await conn.query(
              `UPDATE other_house_purchases SET unit_cost = ?, total_amount = ?, updated_at = NOW() WHERE id = ?`,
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
      if (Number(inv.paid_amount || 0) > total + 0.005) {
        throw new ApprovalError(409, `New total ৳${total.toLocaleString('en-IN')} is below the amount already paid/collected (৳${Number(inv.paid_amount).toLocaleString('en-IN')}). Edit cannot apply.`);
      }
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
    const due = money(total - Number(inv.paid_amount || 0));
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

/**
 * Entry point from edit UI: admin applies now; non-admin saves a
 * pending approval request with the diff.
 */
export async function requestOrApplyEdit(opts: {
  kind: EditKind;
  recordId: number;
  wanted: Record<string, any>;
  user: { id: number; name?: string; role_slug?: string; role_name?: string; role_id?: number; menu_access?: any };
}) {
  const loaded = await loadEditable(opts.kind, opts.recordId);
  const changes = diffOf(loaded.current, opts.wanted);
  if (!Object.keys(changes).length) {
    throw new ApprovalError(400, 'Nothing changed.');
  }
  validateChanges(opts.kind, loaded.meta, changes);
  const section = approvalSectionForKind(opts.kind as ApprovalKind);

  if (isApprovalExemptAdmin(opts.user as any)) {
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

  const payload = { changes, meta: loaded.meta, current: loaded.current };
  const res: any = await query(
    `INSERT INTO approval_requests (section, kind, record_id, reference, title, payload, status, requested_by)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    [section, opts.kind, opts.recordId, loaded.reference, loaded.title, JSON.stringify(payload), opts.user.id]
  );
  const requestId = res?.insertId;
  await logApprovalEvent(null, {
    kind: opts.kind, recordId: opts.recordId, reference: loaded.reference,
    action: 'requested', actorId: opts.user.id, actorName: opts.user.name || null,
    note: loaded.title,
  });
  return { applied: false, pending: true, requestId, reference: loaded.reference, changes };
}

/** Human-readable diff lines for the approvals list. */
export function describeChanges(payload: any): { name: string; quantity: number; detail: string }[] {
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
