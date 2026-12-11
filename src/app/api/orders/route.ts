import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { query, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getCurrentCustomer } from '@/lib/auth';

/**
 * Public checkout. Prices, discounts, shipping and totals are computed
 * server-side from the database — client-sent money values are ignored.
 * Stock is reserved transactionally with an availability check, and a
 * guest order is never attached to an existing customer account just
 * because the email/phone matches (that requires being signed in).
 */

class CheckoutError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function shippingFeeFor(deliveryType: unknown): number {
  // Mirrors the storefront rule: shop pickup free, inside Dhaka 70, else 130.
  if (deliveryType === 'shop1' || deliveryType === 'shop2') return 0;
  if (deliveryType === 'inside_dhaka') return 70;
  return 130;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      customerName,
      customerPhone,
      customerEmail,
      deliveryType,
      shippingAddress,
      paymentMethod,
      items,
    } = body ?? {};
    const branchId = Number(body?.branchId) || 2;

    if (!Array.isArray(items) || items.length === 0) {
      throw new CheckoutError('Your cart is empty.');
    }
    // Validate + merge duplicate lines; only id + quantity are taken
    // from the client.
    const wanted = new Map<number, number>();
    for (const item of items) {
      const id = Number(item?.id);
      const quantity = Number(item?.quantity);
      if (!Number.isInteger(id) || id <= 0) {
        throw new CheckoutError('Invalid item in cart.');
      }
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > 100) {
        throw new CheckoutError('Invalid quantity in cart.');
      }
      wanted.set(id, (wanted.get(id) ?? 0) + quantity);
    }
    const lines = [...wanted.entries()]
      .map(([id, quantity]) => ({ id, quantity }))
      .sort((a, b) => a.id - b.id);

    // Customer: signed-in session wins. Guests get a fresh guest record;
    // an email/phone matching an existing account does NOT attach the
    // order to that account.
    let customerId: number | null = null;
    try {
      const authCustomer = await getCurrentCustomer();
      if (authCustomer?.id) customerId = authCustomer.id;
    } catch {
      // guest checkout
    }
    if (!customerId && (customerEmail || customerPhone)) {
      try {
        const custRes = await query<any>(
          `INSERT INTO customers (name, email, phone, password_hash) VALUES (?, ?, ?, ?)`,
          [
            customerName || 'Customer',
            customerEmail || `guest_${Date.now()}_${randomBytes(4).toString('hex')}@corenix.com`,
            customerPhone || null,
            // Unusable password marker: guest records cannot sign in.
            `!guest-${randomBytes(16).toString('hex')}`,
          ]
        );
        customerId = (custRes as any).insertId || null;
      } catch {
        // Email/phone already belongs to an account (or invalid): place the
        // order as a pure guest with contact details on the order itself.
        customerId = null;
      }
    }

    const shippingFee = shippingFeeFor(deliveryType);
    // No promo/discount system exists server-side; client-sent
    // discountAmount is ignored rather than trusted.
    const discountAmount = 0;
    const orderNumber = `CRX-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;

    const result = await withTransaction(async (conn) => {
      const [branchRows] = await conn.query<any[]>(
        `SELECT id FROM branches WHERE id = ? AND is_active = 1`,
        [branchId]
      );
      if (!branchRows?.length) throw new CheckoutError('Invalid branch.');

      // Load + lock products and this branch's inventory rows, price from DB.
      let subtotal = 0;
      let cogsTotal = 0;
      const priced: Array<{
        id: number; name: string; sku: string; unitPrice: number;
        unitCost: number; quantity: number; warranty: string;
      }> = [];
      for (const line of lines) {
        const [products] = await conn.query<any[]>(
          `SELECT id, name, sku, selling_price, discount_price, purchase_cost,
                  avg_cost, warranty_period, warranty_info, status
             FROM products WHERE id = ? FOR UPDATE`,
          [line.id]
        );
        const product = products?.[0];
        if (!product || product.status !== 'published') {
          throw new CheckoutError('One of the items in your cart is no longer available.');
        }
        const [invRows] = await conn.query<any[]>(
          `SELECT quantity, reserved_qty FROM inventory
            WHERE product_id = ? AND branch_id = ? FOR UPDATE`,
          [line.id, branchId]
        );
        const inv = invRows?.[0];
        const available = inv ? Number(inv.quantity) - Number(inv.reserved_qty || 0) : 0;
        if (available < line.quantity) {
          throw new CheckoutError(`Insufficient stock for ${product.name}.`);
        }
        const selling = Number(product.selling_price) || 0;
        const discount = Number(product.discount_price) || 0;
        const unitPrice = discount > 0 && discount < selling ? discount : selling;
        const unitCost = Number(product.avg_cost) || Number(product.purchase_cost) || 0;
        subtotal += unitPrice * line.quantity;
        cogsTotal += unitCost * line.quantity;
        priced.push({
          id: product.id,
          name: product.name,
          sku: product.sku || `SKU-${product.id}`,
          unitPrice,
          unitCost,
          quantity: line.quantity,
          warranty: product.warranty_info || product.warranty_period || 'Official Warranty',
        });
      }

      const totalAmount = subtotal + shippingFee - discountAmount;
      const grossProfit = subtotal - discountAmount - cogsTotal;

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
          branchId,
          paymentMethod || 'cod',
          subtotal,
          shippingFee,
          discountAmount,
          totalAmount,
          totalAmount,
          cogsTotal,
          grossProfit,
          JSON.stringify({
            address: shippingAddress,
            deliveryType,
            phone: customerPhone,
            name: customerName,
            email: customerEmail,
          }),
          `Online order placed via CORENIX portal. Delivery: ${deliveryType}`,
        ]
      );
      const orderId = (orderRes as any).insertId;

      for (const line of priced) {
        await conn.query(
          `INSERT INTO order_items (
            order_id, product_id, product_name, sku, unit_price, unit_cost, quantity, total_price, total_cost, warranty_details
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orderId,
            line.id,
            line.name,
            line.sku,
            line.unitPrice,
            line.unitCost,
            line.quantity,
            line.unitPrice * line.quantity,
            line.unitCost * line.quantity,
            line.warranty,
          ]
        );
        const [reserveRes] = await conn.query<any>(
          `UPDATE inventory
              SET reserved_qty = reserved_qty + ?
            WHERE product_id = ? AND branch_id = ?
              AND quantity - COALESCE(reserved_qty, 0) >= ?`,
          [line.quantity, line.id, branchId, line.quantity]
        );
        if (!reserveRes?.affectedRows) {
          throw new CheckoutError(`Insufficient stock for ${line.name}.`, 409);
        }
        await conn.query(
          `INSERT INTO inventory_transactions (
            product_id, branch_id, transaction_type, quantity, reference_type, reference_id, notes
          ) VALUES (?, ?, 'sale', ?, 'order', ?, 'Online Order Reservation')`,
          [line.id, branchId, line.quantity, orderId]
        );
      }

      return { orderId, totalAmount, subtotal };
    });

    await logAudit({
      module: 'Orders',
      action: 'Create Online Order',
      recordId: result.orderId,
      newData: { orderNumber, totalAmount: result.totalAmount, paymentMethod, branchId },
    });

    return NextResponse.json({
      success: true,
      orderNumber,
      orderId: result.orderId,
      totalAmount: result.totalAmount,
      subtotal: result.subtotal,
      shippingFee,
      discountAmount,
      message: 'Order created successfully!',
    });
  } catch (error: any) {
    if (error instanceof CheckoutError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Order creation error:', error);
    return NextResponse.json({ success: false, error: 'Server error' }, { status: 500 });
  }
}
