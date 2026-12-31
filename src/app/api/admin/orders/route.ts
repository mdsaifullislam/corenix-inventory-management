import { NextRequest, NextResponse } from 'next/server';
import { requireStaff, hasMenuAccess, MENU_ACCESS_GROUPS } from '@/lib/auth';
import { query, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import {
  ORDER_STATUSES, PAYMENT_STATUSES, ORDER_TRANSITIONS, isOrderTransitionAllowed,
  stockTransition, planPayment, dueAmountFor, type PaymentStatus,
} from '@/lib/checkout';
import { expandSerialField, markPartnerSerialsSold, restorePartnerSerials } from '@/lib/partner-invoices';
import { applyInventoryDelta, inventoryAvailable, lockInventoryRows } from '@/lib/inventory-rows';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  // Explicit RBAC menu selection without Customer Orders ticked = no API.
  if (!hasMenuAccess(user, MENU_ACCESS_GROUPS.orders)) {
    return NextResponse.json({ success: false, error: 'Forbidden: your role has no Customer Orders menu access.' }, { status: 403 });
  }
  return null;
}

export async function GET(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status');

    let sql = `
      SELECT o.*,
             b.name as branch_name, b.code as branch_code,
             c.name as customer_name, c.email as customer_email, c.phone as customer_phone,
             (SELECT COUNT(*) FROM order_items WHERE order_id = o.id) as item_count
      FROM orders o
      LEFT JOIN branches b ON o.branch_id = b.id
      LEFT JOIN customers c ON o.customer_id = c.id
    `;
    const params: any[] = [];

    if (status && status !== 'all') {
      sql += ` WHERE o.order_status = ?`;
      params.push(status);
    }

    sql += ` ORDER BY o.created_at DESC`;

    const orders = await query<any[]>(sql, params);

    // Also get order line items for all orders
    const orderItems = await query<any[]>(
      `SELECT oi.*, p.name as product_name, p.sku
       FROM order_items oi
       LEFT JOIN products p ON oi.product_id = p.id`
    );

    const itemsByOrder: Record<number, any[]> = {};
    for (const item of orderItems) {
      if (!itemsByOrder[item.order_id]) itemsByOrder[item.order_id] = [];
      itemsByOrder[item.order_id].push(item);
    }

    const enhanced = orders.map((o) => ({
      ...o,
      items: itemsByOrder[o.id] || [],
    }));

    return NextResponse.json({ success: true, orders: enhanced });
  } catch (error: any) {
    console.error('Fetch admin orders error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch orders' }, { status: 500 });
  }
}

/**
 * Update an online order's status / payment status with stock, serial
 * and money coupling (rules in src/lib/checkout.ts):
 *
 * - Order moves follow ORDER_TRANSITIONS only (forward flow, one-step
 *   corrections, delivered->cancelled/returned, cancelled->pending,
 *   returned->delivered). Same-status is an idempotent no-op.
 * - Stock follows stockTransition under row locks in one transaction:
 *   cancel releases the reservation, deliver deducts, and every
 *   reversal restores exactly. Re-claiming stock checks availability.
 * - Delivering assigns available product_serials at the branch (up to
 *   the ordered qty; non-serialized products simply have none) and
 *   stamps order_items.serial_number. Leaving delivered frees those
 *   serials again (reserved when stepping back to shipped, available
 *   on cancel/return). Cancelling/returning from ANY status also
 *   releases serials still reserved for the order (e.g. the
 *   delivered -> shipped -> cancelled path), so they never stay stuck
 *   'reserved' against a terminal order.
 * - Payment moves rewrite paid_amount/due_amount and write a
 *   `payments` ledger row for the actual delta (completed/refunded).
 *   Cancelling/returning an order that holds money auto-refunds it;
 *   a cancelled/returned order cannot be marked paid/partial.
 * - POS orders are read-only here: they were deducted/paid at the
 *   counter (incl. other-house units this route must not restock), so
 *   changing them here would desync stock and money. Voiding a POS
 *   sale belongs to the POS flow.
 */
class OrderUpdateError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json().catch(() => null);
    const { id, orderStatus, paymentStatus, paidAmount } = body || {};

    const orderId = Number(id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return NextResponse.json({ success: false, error: 'Order ID is required' }, { status: 400 });
    }
    if (orderStatus !== undefined && !ORDER_STATUSES.includes(orderStatus)) {
      return NextResponse.json({ success: false, error: `Invalid order status: ${orderStatus}` }, { status: 400 });
    }
    if (paymentStatus !== undefined && !PAYMENT_STATUSES.includes(paymentStatus)) {
      return NextResponse.json({ success: false, error: `Invalid payment status: ${paymentStatus}` }, { status: 400 });
    }
    if (orderStatus === undefined && paymentStatus === undefined) {
      return NextResponse.json({ success: false, error: 'Nothing to update' }, { status: 400 });
    }

    const outcome = await withTransaction(async (conn) => {
      const [orders] = await conn.query<any[]>(
        `SELECT id, order_number, order_type, order_status, payment_status, payment_method,
                branch_id, total_amount, paid_amount, due_amount
         FROM orders WHERE id = ? FOR UPDATE`,
        [orderId]
      );
      if (!orders.length) return { notFound: true as const };
      const order = orders[0];

      if (order.order_type !== 'online') {
        throw new OrderUpdateError(
          `Order ${order.order_number} is a POS sale and cannot be changed from Orders — ` +
          `its stock, serials and payment were settled at the counter.`
        );
      }

      const nextOrderStatus: string = orderStatus ?? order.order_status;
      if (!isOrderTransitionAllowed(order.order_status, nextOrderStatus)) {
        const allowed = (ORDER_TRANSITIONS[order.order_status as keyof typeof ORDER_TRANSITIONS] || [])
          .join(', ') || 'none';
        throw new OrderUpdateError(
          `Cannot move order ${order.order_number} from "${order.order_status}" to "${nextOrderStatus}". ` +
          `Allowed next step(s): ${allowed}.`
        );
      }
      const orderChanged = nextOrderStatus !== order.order_status;
      const total = Number(order.total_amount) || 0;
      const held = Number(order.paid_amount) || 0;

      // --- Money plan -------------------------------------------------
      let nextPaymentStatus: PaymentStatus = order.payment_status;
      let nextPaid = held;
      let ledger: { amount: number; status: 'completed' | 'refunded' } | null = null;
      const applyPlan = (to: PaymentStatus) => {
        const plan = planPayment({
          fromStatus: order.payment_status,
          paidAmount: held,
          totalAmount: total,
          toStatus: to,
          requestedPaidAmount: paidAmount === undefined ? null : Number(paidAmount),
        });
        if (!plan.ok) throw new OrderUpdateError(plan.error, 400);
        nextPaymentStatus = plan.paymentStatus;
        nextPaid = plan.paidAmount;
        ledger = plan.ledger;
      };

      const terminal = nextOrderStatus === 'cancelled' || nextOrderStatus === 'returned';
      if (paymentStatus !== undefined) {
        if (terminal && (paymentStatus === 'paid' || paymentStatus === 'partially_paid')) {
          throw new OrderUpdateError(
            `A ${nextOrderStatus} order cannot be marked ${paymentStatus === 'paid' ? 'Paid' : 'Partially Paid'} — ` +
            `refund it, or reactivate the order first.`
          );
        }
        applyPlan(paymentStatus);
      } else if (orderChanged && terminal && held > 0) {
        applyPlan('refunded'); // auto-refund money held for undelivered goods
      } else if (
        orderChanged &&
        (order.order_status === 'cancelled' || order.order_status === 'returned') &&
        order.payment_status === 'refunded'
      ) {
        // Reactivated after a refund: the amount is owed again.
        nextPaymentStatus = 'unpaid';
        nextPaid = 0;
      }
      const nextDue = dueAmountFor(nextOrderStatus, total, nextPaid);

      // --- Stock + serials --------------------------------------------
      let serialsAssigned = 0;
      let serialsFreed = 0;
      // Terminal same-status retry also runs: stock deltas are zero,
      // but it heals serials left reserved/sold against an already
      // cancelled/returned order by the old delivered->shipped->
      // cancelled path.
      if (orderChanged || terminal) {
        const transition = stockTransition(order.order_status, nextOrderStatus);
        const [items] = await conn.query<any[]>(
          `SELECT id, product_id, product_name, quantity FROM order_items
           WHERE order_id = ? ORDER BY product_id, id`,
          [orderId]
        );

        if (transition.reservedDelta !== 0 || transition.quantityDelta !== 0) {
          const byProduct = new Map<number, { name: string; qty: number }>();
          for (const item of items) {
            const cur = byProduct.get(item.product_id) || { name: item.product_name, qty: 0 };
            cur.qty += Number(item.quantity);
            byProduct.set(item.product_id, cur);
          }
          for (const [productId, { name, qty }] of [...byProduct.entries()].sort((a, b) => a[0] - b[0])) {
            const reservedChange = transition.reservedDelta * qty;
            const quantityChange = transition.quantityDelta * qty;
            // No ON CONFLICT upsert: the live schema has no unique
            // index on inventory(product_id, branch_id) for it to
            // target (scripts/dedupe-inventory-rows.sql adds one),
            // and duplicate rows are one pool — availability is the
            // sum, the delta applies exactly once across the rows,
            // and a missing row is created under an advisory lock.
            const invByProduct = await lockInventoryRows(
              conn, Number(order.branch_id), [productId], { forInsert: true }
            );
            const invRows = invByProduct.get(productId);
            const available = inventoryAvailable(invRows);
            if (transition.requiresAvailable && available < qty) {
              throw new OrderUpdateError(
                `Cannot move order ${order.order_number} to "${nextOrderStatus}": ` +
                `only ${Math.max(0, available)} unit(s) of "${name}" available at this branch, ` +
                `order needs ${qty}. Restock or transfer first.`
              );
            }
            await applyInventoryDelta(
              conn, Number(order.branch_id), productId, invRows, quantityChange, reservedChange
            );
            await conn.query(
              `INSERT INTO inventory_transactions (
                product_id, branch_id, transaction_type, quantity, reference_type, reference_id, notes
              ) VALUES (?, ?, ?, ?, 'order', ?, ?)`,
              [
                productId,
                order.branch_id,
                nextOrderStatus === 'delivered' ? 'sale' : 'adjustment',
                quantityChange !== 0 ? quantityChange : reservedChange,
                orderId,
                `Online order ${order.order_number}: ${order.order_status} -> ${nextOrderStatus} ` +
                  `(quantity ${quantityChange >= 0 ? '+' : ''}${quantityChange}, ` +
                  `reserved ${reservedChange >= 0 ? '+' : ''}${reservedChange})`,
              ]
            );
          }
        }

        if (nextOrderStatus === 'delivered') {
          // Assign serials: units already reserved for this order
          // (undo-delivery path) first, then available branch units.
          for (const item of items) {
            const qty = Number(item.quantity);
            const [serials] = await conn.query<any[]>(
              `SELECT id, serial_number, barcode FROM product_serials
               WHERE product_id = ? AND branch_id = ?
                 AND (status = 'available' OR (status = 'reserved' AND order_id = ?))
               ORDER BY (status = 'reserved') DESC, id
               LIMIT ? FOR UPDATE`,
              [item.product_id, order.branch_id, orderId, qty]
            );
            if (!serials.length) continue; // non-serialized product
            for (const s of serials) {
              await conn.query(
                `UPDATE product_serials
                 SET status = 'sold', order_id = ?, order_item_id = ?, sold_at = NOW(), updated_at = NOW()
                 WHERE id = ?`,
                [orderId, item.id, s.id]
              );
            }
            serialsAssigned += serials.length;
            // Partner-purchased units delivered online: flip the purchase
            // line to 'sold' when its last unit goes (payable unchanged).
            await markPartnerSerialsSold(conn, serials.map((x: any) => x.serial_number));
            await conn.query(
              `UPDATE order_items SET serial_number = ?, barcode = COALESCE(barcode, ?) WHERE id = ?`,
              [
                serials.map((s: any) => s.serial_number).join(', ').slice(0, 255),
                serials[0].barcode || null,
                item.id,
              ]
            );
          }
        } else if (order.order_status === 'delivered' || terminal) {
          // Leaving delivered, or reaching a terminal status from any
          // step: free this order's serials. The terminal arm must also
          // catch 'reserved' rows — delivered -> shipped parks the
          // serials as reserved (still tied to this order), and a
          // following shipped -> cancelled/returned move would
          // otherwise leave them reserved forever while reserved_qty
          // was already released.
          const [orderSerialRows] = await conn.query<any[]>(
            terminal
              ? `SELECT serial_number FROM product_serials
                 WHERE order_id = ? AND status IN ('sold', 'reserved')`
              : `SELECT serial_number FROM product_serials WHERE order_id = ? AND status = 'sold'`,
            [orderId]
          );
          const backToReserved = !terminal; // delivered -> shipped
          const [freed] = await conn.query<any>(
            backToReserved
              ? `UPDATE product_serials SET status = 'reserved', sold_at = NULL, updated_at = NOW()
                 WHERE order_id = ? AND status = 'sold'`
              : `UPDATE product_serials
                 SET status = 'available', order_id = NULL, order_item_id = NULL,
                     sold_at = NULL, updated_at = NOW()
                 WHERE order_id = ? AND status IN ('sold', 'reserved')`,
            [orderId]
          );
          serialsFreed = freed?.affectedRows ?? 0;
          await restorePartnerSerials(conn, (orderSerialRows || []).map((r: any) => r.serial_number));
          if (terminal) {
            await conn.query(
              `UPDATE order_items SET serial_number = NULL WHERE order_id = ?`,
              [orderId]
            );
          }
        }
      }

      // --- Ledger + order row -----------------------------------------
      if (ledger) {
        const l: { amount: number; status: string } = ledger;
        await conn.query(
          `INSERT INTO payments (order_id, payment_number, method, amount, status, transaction_ref)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            orderId,
            `PAY-${orderId}-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
            order.payment_method || 'cod',
            l.amount,
            l.status,
            `Order ${order.order_number} ${order.payment_status} -> ${nextPaymentStatus}`,
          ]
        );
      }

      await conn.query(
        `UPDATE orders
         SET order_status = ?, payment_status = ?, paid_amount = ?, due_amount = ?, updated_at = NOW()
         WHERE id = ?`,
        [nextOrderStatus, nextPaymentStatus, nextPaid, nextDue, orderId]
      );

      return {
        notFound: false as const,
        oldStatus: order.order_status,
        oldPayment: order.payment_status,
        nextOrderStatus,
        nextPaymentStatus,
        paidAmount: nextPaid,
        dueAmount: nextDue,
        ledger,
        serialsAssigned,
        serialsFreed,
      };
    });

    if (outcome.notFound) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    await logAudit({
      module: 'orders',
      action: 'update_order_status',
      recordId: orderId,
      oldData: { status: outcome.oldStatus, payment: outcome.oldPayment },
      newData: {
        orderStatus: outcome.nextOrderStatus,
        paymentStatus: outcome.nextPaymentStatus,
        paidAmount: outcome.paidAmount,
        dueAmount: outcome.dueAmount,
        ledger: outcome.ledger,
        serialsAssigned: outcome.serialsAssigned,
        serialsFreed: outcome.serialsFreed,
      },
    });

    return NextResponse.json({
      success: true,
      message: 'Order status updated successfully',
      orderStatus: outcome.nextOrderStatus,
      paymentStatus: outcome.nextPaymentStatus,
      paidAmount: outcome.paidAmount,
      dueAmount: outcome.dueAmount,
      serialsAssigned: outcome.serialsAssigned,
      serialsFreed: outcome.serialsFreed,
    });
  } catch (error: any) {
    if (error instanceof OrderUpdateError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Update order error:', error);
    return NextResponse.json({ success: false, error: 'Failed to update order' }, { status: 500 });
  }
}
