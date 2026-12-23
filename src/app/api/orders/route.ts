import { NextRequest, NextResponse } from 'next/server';
import { withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getCurrentCustomer } from '@/lib/auth';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { validateCheckoutInput, priceOrder } from '@/lib/checkout';

/**
 * Online checkout.
 *
 * The browser sends only product ids, quantities and customer details.
 * Prices, subtotal, shipping, discount, branch and profit are all
 * computed here from database rows (see src/lib/checkout.ts); any
 * numbers the client sends are ignored. Stock is validated and
 * reserved inside one transaction with the inventory rows locked, so
 * two checkouts racing for the last unit cannot both succeed.
 *
 * Guest orders are stored with customer_id NULL and the typed
 * name/phone/email/address in shipping_address_json. A guest order is
 * never attached to an existing customer account just because the
 * typed email/phone matches one, and no placeholder account is
 * created. Only a logged-in customer's order is linked to their
 * account.
 */

class CheckoutError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export async function POST(req: NextRequest) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid checkout request.' }, { status: 400 });
    }

    const validation = validateCheckoutInput(body);
    if (!validation.ok) {
      return NextResponse.json({ success: false, error: validation.error }, { status: 400 });
    }
    const input = validation.value;

    // Logged-in customer only; guests stay unlinked (see header).
    let customerId: number | null = null;
    try {
      const authCustomer = await getCurrentCustomer();
      if (authCustomer?.id) customerId = Number(authCustomer.id);
    } catch {
      customerId = null;
    }

    await ensureSpecialPriceTable();

    // order_number is UNIQUE; on the rare random collision, retry the
    // whole transaction with a fresh number.
    let result: { orderId: number; orderNumber: string; totalAmount: number } | null = null;
    for (let attempt = 0; attempt < 3 && !result; attempt++) {
      const orderNumber = `CRX-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
      try {
        result = await withTransaction(async (conn) => {
          const [branches] = await conn.query<any[]>(
            `SELECT id, name FROM branches WHERE id = ? AND is_active = 1`,
            [input.branchId]
          );
          if (!branches.length) {
            throw new CheckoutError('The selected pickup branch is not available right now.');
          }
          const branchName = branches[0].name;

          // Lock this branch's inventory rows for the ordered products,
          // in product-id order (lines are pre-sorted) to avoid deadlocks.
          const productIds = input.lines.map((l) => l.productId);
          const placeholders = productIds.map(() => '?').join(', ');
          const [inventoryRows] = await conn.query<any[]>(
            `SELECT product_id, quantity, reserved_qty
             FROM inventory
             WHERE branch_id = ? AND product_id IN (${placeholders})
             ORDER BY product_id
             FOR UPDATE`,
            [input.branchId, ...productIds]
          );
          const inventoryByProduct = new Map<number, any>(
            inventoryRows.map((r) => [Number(r.product_id), r])
          );

          // Load the products with their winning live special price
          // (priority 0 first — same SQL the storefront uses).
          const [products] = await conn.query<any[]>(
            `SELECT p.id, p.name, p.sku, p.warranty_period, p.status,
                    p.selling_price, p.discount_price, p.purchase_cost, p.avg_cost,
                    sp.special_price
             FROM products p
             ${LIVE_SPECIAL_PRICE_JOIN}
             WHERE p.id IN (${placeholders})`,
            productIds
          );
          const productById = new Map<number, any>(products.map((p) => [Number(p.id), p]));

          for (const line of input.lines) {
            const product = productById.get(line.productId);
            if (!product || product.status !== 'published') {
              throw new CheckoutError(
                'One of the items in your cart is no longer available. Please remove it and try again.'
              );
            }
            const inv = inventoryByProduct.get(line.productId);
            const available = inv
              ? Number(inv.quantity) - Number(inv.reserved_qty || 0)
              : 0;
            if (available < line.quantity) {
              throw new CheckoutError(
                available > 0
                  ? `Only ${available} unit${available === 1 ? '' : 's'} of "${product.name}" left at ${branchName}. Please reduce the quantity.`
                  : `"${product.name}" is out of stock at ${branchName} right now.`,
                409
              );
            }
          }

          const priced = priceOrder(
            input.lines.map((line) => ({
              product: productById.get(line.productId),
              quantity: line.quantity,
            })),
            input.deliveryType
          );

          const [orderRes] = await conn.query<any>(
            `INSERT INTO orders (
              order_number, customer_id, branch_id, order_type, order_status,
              payment_status, payment_method, subtotal, shipping_fee, discount_amount,
              total_amount, paid_amount, due_amount, cogs_total, gross_profit,
              shipping_address_json, notes
            ) VALUES (?, ?, ?, 'online', 'pending', 'unpaid', ?, ?, ?, ?, ?, 0.00, ?, ?, ?, ?, ?)`,
            [
              orderNumber,
              customerId,
              input.branchId,
              input.paymentMethod,
              priced.subtotal,
              priced.shippingFee,
              priced.discountAmount,
              priced.totalAmount,
              priced.totalAmount,
              priced.cogsTotal,
              priced.grossProfit,
              JSON.stringify({
                address: input.shippingAddress,
                deliveryType: input.deliveryType,
                phone: input.customerPhone,
                name: input.customerName,
                email: input.customerEmail,
              }),
              `Online order placed via CORENIX portal. Delivery: ${input.deliveryType} [checkout-v2]`,
            ]
          );
          const orderId = orderRes.insertId;

          for (const line of priced.lines) {
            await conn.query(
              `INSERT INTO order_items (
                order_id, product_id, product_name, sku, unit_price, unit_cost, quantity, total_price, total_cost, warranty_details
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                orderId,
                line.productId,
                line.productName,
                line.sku,
                line.unitPrice,
                line.unitCost,
                line.quantity,
                line.totalPrice,
                line.totalCost,
                line.warrantyDetails,
              ]
            );

            // Reserve, with an atomic availability guard as a second
            // line of defence behind the row lock + check above.
            const [reserveRes] = await conn.query<any>(
              `UPDATE inventory
               SET reserved_qty = reserved_qty + ?
               WHERE product_id = ? AND branch_id = ?
                 AND quantity - reserved_qty >= ?`,
              [line.quantity, line.productId, input.branchId, line.quantity]
            );
            if (!reserveRes.affectedRows) {
              throw new CheckoutError(
                `"${line.productName}" just sold out at ${branchName}. Please review your cart.`,
                409
              );
            }

            await conn.query(
              `INSERT INTO inventory_transactions (
                product_id, branch_id, transaction_type, quantity, reference_type, reference_id, notes
              ) VALUES (?, ?, 'sale', ?, 'order', ?, 'Online Order Reservation')`,
              [line.productId, input.branchId, line.quantity, orderId]
            );
          }

          return { orderId, orderNumber, totalAmount: priced.totalAmount };
        });
      } catch (error: any) {
        const isOrderNumberCollision =
          error?.code === '23505' && String(error?.message || '').includes('order_number');
        if (!isOrderNumberCollision || attempt === 2) throw error;
      }
    }

    await logAudit({
      module: 'Orders',
      action: 'Create Online Order',
      recordId: result!.orderId,
      newData: {
        orderNumber: result!.orderNumber,
        totalAmount: result!.totalAmount,
        paymentMethod: input.paymentMethod,
        branchId: input.branchId,
        guest: customerId === null,
      },
    });

    return NextResponse.json({
      success: true,
      orderNumber: result!.orderNumber,
      orderId: result!.orderId,
      totalAmount: result!.totalAmount,
      message: 'Order created successfully!',
    });
  } catch (error: any) {
    if (error instanceof CheckoutError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    // priceOrder throws plain Errors with customer-facing messages.
    if (error instanceof Error && /Call for Price/.test(error.message)) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }
    console.error('Order creation error:', error);
    return NextResponse.json(
      { success: false, error: 'Could not place the order. Please try again or call the shop.' },
      { status: 500 }
    );
  }
}
