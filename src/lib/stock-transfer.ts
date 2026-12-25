import { withTransaction, type DbConnection } from '@/lib/db';
import {
  availableQty,
  isRmaBranch,
  serialStatusAtBranch,
  transferableSerialStatuses,
} from '@/lib/branch-stock';

/**
 * Transactional stock-transfer core (create / receive / cancel).
 *
 * Stock-conservation rules enforced here:
 * - Duplicate lines for one product are AGGREGATED before any check,
 *   so two lines can never each pass against the same source units.
 * - Source + destination inventory rows are locked (FOR UPDATE, in
 *   product/branch order) inside ONE transaction; availability is
 *   re-checked against the locked rows and deduction never clamps
 *   with GREATEST(0, ...) — insufficient source stock rejects the
 *   whole transfer and creates nothing.
 * - Destination credit happens in the same transaction as the source
 *   deduction (immediate 'received'), or only on receive for
 *   'in_transit' — never both, never neither. Receive/cancel lock
 *   the transfer row first, so a double-click / concurrent receive
 *   cannot credit the destination twice.
 * - Serials are locked and validated (product, source branch, status)
 *   in the same transaction. In transit a serial stays at the source
 *   branch with status 'reserved' (the schema has no 'in_transit'
 *   serial status); on receive it moves to the destination branch
 *   with that branch's resting status ('rma' at the RMA hub, else
 *   'available'); on cancel it returns to the source resting status.
 * - inventory has no UNIQUE(product_id, branch_id) in the Dec-3
 *   schema, so an advisory xact lock per (product, branch) serialises
 *   row creation and totals always SUM over rows.
 */

export class TransferError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface TransferLine {
  productId: number;
  quantity: number;
  serials: string[];
}

/** Aggregate raw request/item lines by product; merge + dedupe-check serials. */
export function aggregateTransferLines(rawItems: any[]): TransferLine[] {
  const byProduct = new Map<number, TransferLine>();
  const seenSerials = new Map<string, number>();
  for (const item of rawItems || []) {
    const productId = Number(item?.product_id);
    const quantity = Number(item?.quantity);
    if (!Number.isInteger(productId) || productId <= 0) {
      throw new TransferError('Each transfer item must have a valid product.');
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new TransferError('Each transfer item must have a whole-number quantity > 0.');
    }
    const rawSerials = item?.serial_numbers ?? item?.serials ?? [];
    if (!Array.isArray(rawSerials)) {
      throw new TransferError('Serial numbers must be a list.');
    }
    const serials = rawSerials.map((s: any) => String(s).trim()).filter(Boolean);
    for (const sn of serials) {
      if (seenSerials.has(sn)) {
        throw new TransferError(`Serial number ${sn} is listed more than once in this transfer.`);
      }
      seenSerials.set(sn, productId);
    }
    const existing = byProduct.get(productId);
    if (existing) {
      existing.quantity += quantity;
      existing.serials.push(...serials);
    } else {
      byProduct.set(productId, { productId, quantity, serials: [...serials] });
    }
  }
  const lines = [...byProduct.values()].sort((a, b) => a.productId - b.productId);
  for (const line of lines) {
    if (line.serials.length > 0 && line.serials.length !== line.quantity) {
      throw new TransferError(
        `Item quantity (${line.quantity}) must match the number of selected serial numbers (${line.serials.length}).`
      );
    }
  }
  return lines;
}

async function lockInventoryKeys(conn: DbConnection, keys: { productId: number; branchId: number }[]) {
  const sorted = [...keys].sort((a, b) => a.productId - b.productId || a.branchId - b.branchId);
  const seen = new Set<string>();
  for (const k of sorted) {
    const id = `${k.productId}:${k.branchId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    // Two-int advisory lock namespace for inventory row creation.
    await conn.query('SELECT pg_advisory_xact_lock(?, ?)', [k.productId, k.branchId]);
  }
}

async function lockInventoryRows(
  conn: DbConnection,
  productIds: number[],
  branchIds: number[]
): Promise<any[]> {
  if (!productIds.length || !branchIds.length) return [];
  const [rows] = await conn.query<any[]>(
    `SELECT id, product_id, branch_id, quantity, reserved_qty, min_stock_level
     FROM inventory
     WHERE product_id IN (${productIds.map(() => '?').join(',')})
       AND branch_id IN (${branchIds.map(() => '?').join(',')})
     ORDER BY product_id ASC, branch_id ASC, id ASC
     FOR UPDATE`,
    [...productIds, ...branchIds]
  );
  return rows;
}

/** Deduct qty from locked source rows; caller already verified availability. */
async function deductFromRows(conn: DbConnection, rows: any[], qty: number) {
  let remaining = qty;
  for (const row of rows) {
    if (remaining <= 0) break;
    const take = Math.min(Math.max(0, availableQty(row.quantity, row.reserved_qty)), remaining);
    if (take <= 0) continue;
    const [res] = await conn.query<any>(
      'UPDATE inventory SET quantity = quantity - ?, updated_at = NOW() WHERE id = ? AND quantity - COALESCE(reserved_qty, 0) >= ?',
      [take, row.id, take]
    );
    if (!res?.affectedRows) throw new TransferError('Source stock changed during transfer; please retry.', 409);
    remaining -= take;
  }
  if (remaining > 0) throw new TransferError('Insufficient source stock for transfer.');
}

/** Credit qty to a branch, creating the inventory row if needed. */
async function creditBranch(
  conn: DbConnection,
  lockedRows: any[],
  productId: number,
  branchId: number,
  qty: number
) {
  const row = lockedRows.find(
    (r) => Number(r.product_id) === productId && Number(r.branch_id) === branchId
  );
  if (row) {
    await conn.query('UPDATE inventory SET quantity = quantity + ?, updated_at = NOW() WHERE id = ?', [
      qty,
      row.id,
    ]);
  } else {
    await conn.query(
      'INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level) VALUES (?, ?, ?, 0, 5)',
      [productId, branchId, qty]
    );
  }
}

async function lockSerials(conn: DbConnection, serials: string[]): Promise<any[]> {
  if (!serials.length) return [];
  const [rows] = await conn.query<any[]>(
    `SELECT id, product_id, branch_id, serial_number, status
     FROM product_serials
     WHERE serial_number IN (${serials.map(() => '?').join(',')})
     ORDER BY id ASC
     FOR UPDATE`,
    serials
  );
  return rows;
}

async function recordTx(
  conn: DbConnection,
  productId: number,
  branchId: number,
  type: 'transfer_in' | 'transfer_out' | 'adjustment',
  qty: number,
  referenceType: string,
  transferId: number,
  notes: string,
  userId: number
) {
  await conn.query(
    `INSERT INTO inventory_transactions
       (product_id, branch_id, transaction_type, quantity, reference_type, reference_id, notes, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
    [productId, branchId, type, qty, referenceType, transferId, notes.slice(0, 255), userId]
  );
}

export interface CreateTransferResult {
  transferId: number;
  transferNumber: string;
  status: 'received' | 'in_transit' | 'pending';
  fromBranch: any;
  toBranch: any;
  itemCount: number;
}

export async function createStockTransfer(input: {
  fromBranchId: number;
  toBranchId: number;
  items: any[];
  notes?: string | null;
  status?: string;
  userId: number;
  /** Non-admin transfer: save pending approval, move nothing. */
  approvalPending?: boolean;
}): Promise<CreateTransferResult> {
  const { fromBranchId, toBranchId, userId } = input;
  if (!Number.isInteger(fromBranchId) || fromBranchId <= 0 || !Number.isInteger(toBranchId) || toBranchId <= 0) {
    throw new TransferError('Source and destination branches are required.');
  }
  if (fromBranchId === toBranchId) {
    throw new TransferError('Source and destination locations cannot be the same.');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new TransferError('At least one product item is required for transfer.');
  }
  const lines = aggregateTransferLines(input.items);
  const desiredStatus: 'received' | 'in_transit' = input.status === 'in_transit' ? 'in_transit' : 'received';
  const finalStatus: 'received' | 'in_transit' | 'pending' = input.approvalPending ? 'pending' : desiredStatus;

  return withTransaction(async (conn) => {
    const [branches] = await conn.query<any[]>(
      'SELECT id, name, code, type, is_active FROM branches WHERE id IN (?, ?) ORDER BY id ASC',
      [fromBranchId, toBranchId]
    );
    const fromBranch = branches.find((b) => Number(b.id) === fromBranchId);
    const toBranch = branches.find((b) => Number(b.id) === toBranchId);
    if (!fromBranch || !toBranch) {
      throw new TransferError('Invalid source or destination branch specified.');
    }
    if (Number(fromBranch.is_active) === 0 || Number(toBranch.is_active) === 0) {
      throw new TransferError('Source and destination branches must be active.');
    }

    const productIds = lines.map((l) => l.productId);
    const [products] = await conn.query<any[]>(
      `SELECT id, name FROM products WHERE id IN (${productIds.map(() => '?').join(',')})`,
      productIds
    );
    const productName = new Map(products.map((p) => [Number(p.id), p.name]));
    for (const line of lines) {
      if (!productName.has(line.productId)) {
        throw new TransferError(`Product ${line.productId} does not exist.`);
      }
    }

    await lockInventoryKeys(
      conn,
      lines.flatMap((l) => [
        { productId: l.productId, branchId: fromBranchId },
        { productId: l.productId, branchId: toBranchId },
      ])
    );
    const invRows = await lockInventoryRows(conn, productIds, [fromBranchId, toBranchId]);

    // Availability from the LOCKED source rows, aggregated per product.
    for (const line of lines) {
      const sourceRows = invRows.filter(
        (r) => Number(r.product_id) === line.productId && Number(r.branch_id) === fromBranchId
      );
      const available = sourceRows.reduce((a, r) => a + availableQty(r.quantity, r.reserved_qty), 0);
      if (available < line.quantity) {
        throw new TransferError(
          `Insufficient stock for "${productName.get(line.productId) || 'Product'}" at ${fromBranch.name}. Available: ${Math.max(0, available)}, requested: ${line.quantity}.`
        );
      }
    }

    // Serials: locked, exactly one DB row each, right product/branch/status.
    const allSerials = lines.flatMap((l) => l.serials);
    const serialRows = await lockSerials(conn, allSerials);
    const allowedStatuses = transferableSerialStatuses(fromBranchId, toBranchId, fromBranch.type, toBranch.type);
    for (const line of lines) {
      for (const sn of line.serials) {
        const matches = serialRows.filter((r) => r.serial_number === sn);
        if (matches.length === 0) {
          throw new TransferError(`Serial number ${sn} does not exist in the database.`);
        }
        if (matches.length > 1) {
          throw new TransferError(`Serial number ${sn} matches multiple records; resolve the duplicate before transferring.`);
        }
        const row = matches[0];
        if (Number(row.product_id) !== line.productId) {
          throw new TransferError(`Serial number ${sn} belongs to a different product.`);
        }
        if (Number(row.branch_id) !== fromBranchId) {
          throw new TransferError(`Serial number ${sn} is not located at source branch ${fromBranch.name}.`);
        }
        if (!allowedStatuses.includes(row.status)) {
          throw new TransferError(`Serial number ${sn} is not available for transfer (current status: ${row.status}).`);
        }
      }
    }

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randCode = Math.floor(1000 + Math.random() * 9000);
    const transferNumber = `TRF-${fromBranch.code || 'SRC'}-${toBranch.code || 'DST'}-${dateStr}-${randCode}`;

    const [inserted] = input.approvalPending
      ? await conn.query<any>(
          `INSERT INTO stock_transfers
             (transfer_number, from_branch_id, to_branch_id, status, notes, created_by, created_at, received_at,
              approval_status, approval_kind, approval_requested_by, approval_payload)
           VALUES (?, ?, ?, 'pending', ?, ?, NOW(), NULL, 'pending', 'stock_transfer', ?, ?)`,
          [
            transferNumber,
            fromBranchId,
            toBranchId,
            input.notes || null,
            userId,
            userId,
            JSON.stringify({ desiredStatus }),
          ]
        )
      : await conn.query<any>(
          `INSERT INTO stock_transfers
             (transfer_number, from_branch_id, to_branch_id, status, notes, created_by, created_at, received_at)
           VALUES (?, ?, ?, ?, ?, ?, NOW(), ?)`,
          [
            transferNumber,
            fromBranchId,
            toBranchId,
            finalStatus,
            input.notes || null,
            userId,
            finalStatus === 'received' ? new Date() : null,
          ]
        );
    const transferId = Number(inserted.insertId);

    for (const line of lines) {
      await conn.query(
        `INSERT INTO stock_transfer_items (transfer_id, product_id, quantity, received_qty, serials_json)
         VALUES (?, ?, ?, ?, ?)`,
        [
          transferId,
          line.productId,
          line.quantity,
          finalStatus === 'received' ? line.quantity : 0,
          line.serials.length ? JSON.stringify(line.serials) : null,
        ]
      );

      if (input.approvalPending) continue; // stock/serials move only on approval
      const sourceRows = invRows.filter(
        (r) => Number(r.product_id) === line.productId && Number(r.branch_id) === fromBranchId
      );
      await deductFromRows(conn, sourceRows, line.quantity);
      await recordTx(
        conn,
        line.productId,
        fromBranchId,
        'transfer_out',
        line.quantity,
        'stock_transfer',
        transferId,
        finalStatus === 'received'
          ? `Transferred out to ${toBranch.name} (${transferNumber})`
          : `Dispatched in-transit to ${toBranch.name} (${transferNumber})`,
        userId
      );

      if (finalStatus === 'received') {
        await creditBranch(conn, invRows, line.productId, toBranchId, line.quantity);
        await recordTx(
          conn,
          line.productId,
          toBranchId,
          'transfer_in',
          line.quantity,
          'stock_transfer',
          transferId,
          `Received from ${fromBranch.name} (${transferNumber})`,
          userId
        );
        for (const sn of line.serials) {
          await conn.query(
            'UPDATE product_serials SET branch_id = ?, status = ?, updated_at = NOW() WHERE product_id = ? AND serial_number = ?',
            [toBranchId, serialStatusAtBranch(toBranchId, toBranch.type), line.productId, sn]
          );
        }
      } else {
        // In transit: serial stays at the source branch, 'reserved' so
        // it is not sellable anywhere until received.
        for (const sn of line.serials) {
          await conn.query(
            "UPDATE product_serials SET status = 'reserved', updated_at = NOW() WHERE product_id = ? AND serial_number = ?",
            [line.productId, sn]
          );
        }
      }
    }

    return { transferId, transferNumber, status: finalStatus, fromBranch, toBranch, itemCount: lines.length };
  });
}

export async function settleStockTransfer(input: {
  transferId: number;
  action: 'receive' | 'cancel';
  userId: number;
}): Promise<{ transferNumber: string; action: 'receive' | 'cancel' }> {
  const { transferId, action, userId } = input;
  return withTransaction(async (conn) => {
    const [transfers] = await conn.query<any[]>(
      'SELECT * FROM stock_transfers WHERE id = ? FOR UPDATE',
      [transferId]
    );
    const transfer = transfers[0];
    if (!transfer) throw new TransferError('Transfer not found', 404);
    if (transfer.status === 'received') {
      throw new TransferError('This transfer has already been received and completed.');
    }
    if (transfer.status === 'cancelled') {
      throw new TransferError('This transfer was cancelled and cannot be modified.');
    }
    if (transfer.approval_status === 'pending') {
      throw new TransferError('This transfer is waiting for approval. Approve it in Admin → Approvals → Transfer Approvals first.');
    }
    if (transfer.status !== 'in_transit' && transfer.status !== 'pending') {
      throw new TransferError(`Transfer in status "${transfer.status}" cannot be ${action === 'receive' ? 'received' : 'cancelled'}.`);
    }

    const fromBranchId = Number(transfer.from_branch_id);
    const toBranchId = Number(transfer.to_branch_id);
    const [branches] = await conn.query<any[]>(
      'SELECT id, name, code, type FROM branches WHERE id IN (?, ?)',
      [fromBranchId, toBranchId]
    );
    const fromBranch = branches.find((b) => Number(b.id) === fromBranchId);
    const toBranch = branches.find((b) => Number(b.id) === toBranchId);

    const [rawItems] = await conn.query<any[]>(
      'SELECT id, product_id, quantity, serials_json FROM stock_transfer_items WHERE transfer_id = ? ORDER BY id ASC',
      [transferId]
    );
    if (!rawItems.length) throw new TransferError('Transfer has no items.');
    // Legacy transfers may hold duplicate product lines / serial lists.
    const lines = aggregateTransferLines(
      rawItems.map((it) => {
        let serials: string[] = [];
        if (it.serials_json) {
          try {
            const parsed = typeof it.serials_json === 'string' ? JSON.parse(it.serials_json) : it.serials_json;
            if (Array.isArray(parsed)) serials = parsed;
          } catch { /* malformed legacy JSON: treat as no serials */ }
        }
        return { product_id: it.product_id, quantity: it.quantity, serial_numbers: serials };
      })
    );

    const targetBranchId = action === 'receive' ? toBranchId : fromBranchId;
    await lockInventoryKeys(
      conn,
      lines.map((l) => ({ productId: l.productId, branchId: targetBranchId }))
    );
    const invRows = await lockInventoryRows(
      conn,
      lines.map((l) => l.productId),
      [targetBranchId]
    );

    // Serials must still be held at the source: 'reserved' (dispatched
    // by current code) or a resting status (legacy dispatch that never
    // marked them). Anything else (sold, already moved) blocks settling
    // instead of silently moving a unit that is no longer in transit.
    const allSerials = lines.flatMap((l) => l.serials);
    const serialRows = await lockSerials(conn, allSerials);
    const resting = serialStatusAtBranch(fromBranchId, fromBranch?.type);
    for (const line of lines) {
      for (const sn of line.serials) {
        const matches = serialRows.filter((r) => r.serial_number === sn);
        if (matches.length !== 1) {
          throw new TransferError(`Serial number ${sn} cannot be located uniquely; transfer not ${action === 'receive' ? 'received' : 'cancelled'}.`);
        }
        const row = matches[0];
        if (Number(row.product_id) !== line.productId || Number(row.branch_id) !== fromBranchId) {
          throw new TransferError(`Serial number ${sn} is no longer at the source branch; transfer not settled.`);
        }
        if (row.status !== 'reserved' && row.status !== resting && row.status !== 'available') {
          throw new TransferError(`Serial number ${sn} is not in transit (current status: ${row.status}); transfer not settled.`);
        }
      }
    }

    if (action === 'receive') {
      await conn.query(
        "UPDATE stock_transfers SET status = 'received', received_at = NOW() WHERE id = ?",
        [transferId]
      );
      for (const item of rawItems) {
        await conn.query('UPDATE stock_transfer_items SET received_qty = ? WHERE id = ?', [
          Number(item.quantity),
          item.id,
        ]);
      }
      for (const line of lines) {
        await creditBranch(conn, invRows, line.productId, toBranchId, line.quantity);
        for (const sn of line.serials) {
          await conn.query(
            'UPDATE product_serials SET branch_id = ?, status = ?, updated_at = NOW() WHERE product_id = ? AND serial_number = ?',
            [toBranchId, serialStatusAtBranch(toBranchId, toBranch?.type), line.productId, sn]
          );
        }
        await recordTx(
          conn,
          line.productId,
          toBranchId,
          'transfer_in',
          line.quantity,
          'stock_transfer',
          transferId,
          `Received in branch (${transfer.transfer_number})`,
          userId
        );
      }
    } else {
      await conn.query("UPDATE stock_transfers SET status = 'cancelled' WHERE id = ?", [transferId]);
      for (const line of lines) {
        await creditBranch(conn, invRows, line.productId, fromBranchId, line.quantity);
        for (const sn of line.serials) {
          await conn.query(
            'UPDATE product_serials SET branch_id = ?, status = ?, updated_at = NOW() WHERE product_id = ? AND serial_number = ?',
            [fromBranchId, resting, line.productId, sn]
          );
        }
        await recordTx(
          conn,
          line.productId,
          fromBranchId,
          'adjustment',
          line.quantity,
          'stock_transfer_cancel',
          transferId,
          `Reverted cancelled transfer (${transfer.transfer_number})`,
          userId
        );
      }
    }

    return { transferNumber: transfer.transfer_number, action };
  });
}

export { isRmaBranch };

/**
 * Approve a pending-approval transfer: re-validate source stock and
 * serials under lock (they may have moved while waiting), then apply
 * the movement exactly once — deduct source, credit destination for
 * 'received' or reserve serials for 'in_transit'. A failed validation
 * leaves the transfer pending.
 */
export async function approveStockTransfer(input: {
  transferId: number;
  reviewerId: number;
  note?: string | null;
}): Promise<{ transferNumber: string; status: 'received' | 'in_transit' }> {
  const { transferId, reviewerId } = input;
  return withTransaction(async (conn) => {
    const [transfers] = await conn.query<any[]>(
      'SELECT * FROM stock_transfers WHERE id = ? FOR UPDATE',
      [transferId]
    );
    const transfer = transfers[0];
    if (!transfer) throw new TransferError('Transfer not found', 404);
    if (transfer.approval_status !== 'pending') {
      throw new TransferError(`This transfer is already ${transfer.approval_status || 'approved'}.`, 409);
    }
    let desiredStatus: 'received' | 'in_transit' = 'received';
    try {
      const payload = typeof transfer.approval_payload === 'string'
        ? JSON.parse(transfer.approval_payload)
        : transfer.approval_payload;
      if (payload?.desiredStatus === 'in_transit') desiredStatus = 'in_transit';
    } catch { /* default received */ }

    const fromBranchId = Number(transfer.from_branch_id);
    const toBranchId = Number(transfer.to_branch_id);
    const [branches] = await conn.query<any[]>(
      'SELECT id, name, code, type, is_active FROM branches WHERE id IN (?, ?)',
      [fromBranchId, toBranchId]
    );
    const fromBranch = branches.find((b) => Number(b.id) === fromBranchId);
    const toBranch = branches.find((b) => Number(b.id) === toBranchId);
    if (!fromBranch || !toBranch) throw new TransferError('Invalid source or destination branch.');

    const [rawItems] = await conn.query<any[]>(
      'SELECT id, product_id, quantity, serials_json FROM stock_transfer_items WHERE transfer_id = ? ORDER BY id ASC',
      [transferId]
    );
    if (!rawItems.length) throw new TransferError('Transfer has no items.');
    const lines = aggregateTransferLines(
      rawItems.map((it) => {
        let serials: string[] = [];
        if (it.serials_json) {
          try {
            const parsed = typeof it.serials_json === 'string' ? JSON.parse(it.serials_json) : it.serials_json;
            if (Array.isArray(parsed)) serials = parsed;
          } catch { /* malformed JSON: no serials */ }
        }
        return { product_id: it.product_id, quantity: it.quantity, serial_numbers: serials };
      })
    );

    const productIds = lines.map((l) => l.productId);
    const [products] = await conn.query<any[]>(
      `SELECT id, name FROM products WHERE id IN (${productIds.map(() => '?').join(',')})`,
      productIds
    );
    const productName = new Map(products.map((x) => [Number(x.id), x.name]));

    await lockInventoryKeys(
      conn,
      lines.flatMap((l) => [
        { productId: l.productId, branchId: fromBranchId },
        { productId: l.productId, branchId: toBranchId },
      ])
    );
    const invRows = await lockInventoryRows(conn, productIds, [fromBranchId, toBranchId]);
    for (const line of lines) {
      const sourceRows = invRows.filter(
        (r) => Number(r.product_id) === line.productId && Number(r.branch_id) === fromBranchId
      );
      const available = sourceRows.reduce((a, r) => a + availableQty(r.quantity, r.reserved_qty), 0);
      if (available < line.quantity) {
        throw new TransferError(
          `Insufficient stock for "${productName.get(line.productId) || 'Product'}" at ${fromBranch.name}. Available: ${Math.max(0, available)}, requested: ${line.quantity}. Transfer stays pending.`,
          409
        );
      }
    }
    const allSerials = lines.flatMap((l) => l.serials);
    const serialRows = await lockSerials(conn, allSerials);
    const allowedStatuses = transferableSerialStatuses(fromBranchId, toBranchId, fromBranch.type, toBranch.type);
    for (const line of lines) {
      for (const sn of line.serials) {
        const matches = serialRows.filter((r) => r.serial_number === sn);
        if (matches.length !== 1) throw new TransferError(`Serial number ${sn} cannot be located uniquely; transfer stays pending.`, 409);
        const row = matches[0];
        if (Number(row.product_id) !== line.productId || Number(row.branch_id) !== fromBranchId || !allowedStatuses.includes(row.status)) {
          throw new TransferError(`Serial number ${sn} is no longer available at ${fromBranch.name} (status: ${row.status}); transfer stays pending.`, 409);
        }
      }
    }

    for (const line of lines) {
      const sourceRows = invRows.filter(
        (r) => Number(r.product_id) === line.productId && Number(r.branch_id) === fromBranchId
      );
      await deductFromRows(conn, sourceRows, line.quantity);
      await recordTx(conn, line.productId, fromBranchId, 'transfer_out', line.quantity,
        'stock_transfer', transferId,
        desiredStatus === 'received'
          ? `Transferred out to ${toBranch.name} (${transfer.transfer_number})`
          : `Dispatched in-transit to ${toBranch.name} (${transfer.transfer_number})`,
        reviewerId);
      if (desiredStatus === 'received') {
        await creditBranch(conn, invRows, line.productId, toBranchId, line.quantity);
        await recordTx(conn, line.productId, toBranchId, 'transfer_in', line.quantity,
          'stock_transfer', transferId,
          `Received from ${fromBranch.name} (${transfer.transfer_number})`, reviewerId);
        for (const sn of line.serials) {
          await conn.query(
            'UPDATE product_serials SET branch_id = ?, status = ?, updated_at = NOW() WHERE product_id = ? AND serial_number = ?',
            [toBranchId, serialStatusAtBranch(toBranchId, toBranch.type), line.productId, sn]
          );
        }
      } else {
        for (const sn of line.serials) {
          await conn.query(
            "UPDATE product_serials SET status = 'reserved', updated_at = NOW() WHERE product_id = ? AND serial_number = ?",
            [line.productId, sn]
          );
        }
      }
    }
    if (desiredStatus === 'received') {
      for (const item of rawItems) {
        await conn.query('UPDATE stock_transfer_items SET received_qty = ? WHERE id = ?', [Number(item.quantity), item.id]);
      }
    }
    await conn.query(
      `UPDATE stock_transfers
       SET status = ?, received_at = ?, approval_status = 'approved',
           approval_reviewed_by = ?, approval_reviewed_at = NOW(), approval_note = ?
       WHERE id = ?`,
      [desiredStatus, desiredStatus === 'received' ? new Date() : null, reviewerId, input.note || null, transferId]
    );
    return { transferNumber: transfer.transfer_number, status: desiredStatus };
  });
}
