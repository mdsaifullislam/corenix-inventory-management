import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { query, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { ORDER_STATUSES, PAYMENT_STATUSES, stockTransition } from '@/lib/checkout';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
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
 * Update an order's status / payment status.
 *
 * For ONLINE orders the status also drives the stock reservation
 * (see stockTransition in src/lib/checkout.ts): cancelling releases
 * reserved_qty, delivering deducts quantity + reserved_qty, and
 * reversing either move puts stock back exactly. The order row and
 * its inventory rows are locked inside one transaction, and moving
 * between statuses with the same stock effect (e.g. cancelling an
 * already-cancelled order) changes no stock, so repeats are safe.
 *
 * POS orders get no stock movement here: POS deducts quantity at
 * sale time and never reserves.
 *
 * Serial numbers are NOT touched: online orders never had a serial
 * assigned, so staff must still mark the shipped unit's serial sold
 * through the existing serial flow.
 */
export async function PATCH(req: NextRequest) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const body = await req.json().catch(() => null);
    const { id, orderStatus, paymentStatus } = body || {};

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
        `SELECT id, order_number, order_type, order_status, payment_status, branch_id
         FROM orders WHERE id = ? FOR UPDATE`,
        [orderId]
      );
      if (!orders.length) return { notFound: true as const };
      const order = orders[0];

      const nextOrderStatus = orderStatus ?? order.order_status;
      const nextPaymentStatus = paymentStatus ?? order.payment_status;

      if (order.order_type === 'online' && nextOrderStatus !== order.order_status) {
        const transition = stockTransition(order.order_status, nextOrderStatus);
        if (transition.reservedDelta !== 0 || transition.quantityDelta !== 0) {
          const [items] = await conn.query<any[]>(
            `SELECT product_id, product_name, SUM(quantity) AS quantity
             FROM order_items WHERE order_id = ?
             GROUP BY product_id, product_name
             ORDER BY product_id`,
            [orderId]
          );

          for (const item of items) {
            const qty = Number(item.quantity);
            const reservedChange = transition.reservedDelta * qty;
            const quantityChange = transition.quantityDelta * qty;

            // Lock the inventory row (creating a zero row if the
            // product was never stocked at this branch, so the
            // availability check below fails cleanly instead of
            // silently skipping).
            await conn.query(
              `INSERT INTO inventory (product_id, branch_id, quantity, reserved_qty, min_stock_level)
               VALUES (?, ?, 0, 0, 5)
               ON CONFLICT (product_id, branch_id) DO NOTHING`,
              [item.product_id, order.branch_id]
            );
            const [invRows] = await conn.query<any[]>(
              `SELECT quantity, reserved_qty FROM inventory
               WHERE product_id = ? AND branch_id = ? FOR UPDATE`,
              [item.product_id, order.branch_id]
            );
            const inv = invRows[0];
            const available = Number(inv.quantity) - Number(inv.reserved_qty || 0);
            if (transition.requiresAvailable && available < qty) {
              throw new Error(
                `Cannot move order ${order.order_number} to "${nextOrderStatus}": ` +
                `only ${Math.max(0, available)} unit(s) of "${item.product_name}" available at this branch, ` +
                `order needs ${qty}. Restock or transfer first.`
              );
            }

            // GREATEST(..., 0): legacy orders (placed before the
            // checkout-truth fix) may have inconsistent counters;
            // never drive stock negative while releasing/deducting.
            await conn.query(
              `UPDATE inventory
               SET quantity = GREATEST(0, quantity + ?),
                   reserved_qty = GREATEST(0, reserved_qty + ?)
               WHERE product_id = ? AND branch_id = ?`,
              [quantityChange, reservedChange, item.product_id, order.branch_id]
            );

            await conn.query(
              `INSERT INTO inventory_transactions (
                product_id, branch_id, transaction_type, quantity, reference_type, reference_id, notes
              ) VALUES (?, ?, ?, ?, 'order', ?, ?)`,
              [
                item.product_id,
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
      }

      await conn.query(
        `UPDATE orders SET order_status = ?, payment_status = ? WHERE id = ?`,
        [nextOrderStatus, nextPaymentStatus, orderId]
      );

      return {
        notFound: false as const,
        oldStatus: order.order_status,
        oldPayment: order.payment_status,
        nextOrderStatus,
        nextPaymentStatus,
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
      newData: { orderStatus: outcome.nextOrderStatus, paymentStatus: outcome.nextPaymentStatus },
    });

    return NextResponse.json({ success: true, message: 'Order status updated successfully' });
  } catch (error: any) {
    // Stock-availability failures carry a staff-facing message.
    if (error instanceof Error && error.message.startsWith('Cannot move order')) {
      return NextResponse.json({ success: false, error: error.message }, { status: 409 });
    }
    console.error('Update order error:', error);
    return NextResponse.json({ success: false, error: 'Failed to update order' }, { status: 500 });
  }
}
