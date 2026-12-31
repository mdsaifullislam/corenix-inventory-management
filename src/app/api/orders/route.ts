import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getCurrentCustomer, getCartIdentity } from '@/lib/auth';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { ensureInventorySyncColumn } from '@/lib/inventory-sync';
import { isInventorySynced } from '@/lib/inventory-sync-shared';
import {
  validateCheckoutInput,
  priceOrder,
  shippingFeesFromSettings,
  DEFAULT_SHIPPING_FEES,
  type ShippingFees,
} from '@/lib/checkout';
import { createHash } from 'crypto';
import { markCartConverted } from '@/lib/cart-tracking';
import { isValidCartSessionKey } from '@/lib/cart-tracking-shared';
import { resolveVariant, variantRowsQuery } from '@/lib/variant-line-shared';
import { ensureProductOptionsTables } from '@/lib/product-options';

/**
 * Online checkout.
 *
 * The browser sends only product ids, selected option value ids,
 * quantities and customer details.
 * Prices, subtotal, shipping, discount, branch and profit are all
 * computed here from database rows (see src/lib/checkout.ts); any
 * numbers the client sends are ignored. Stock is validated and
 * reserved inside one transaction with the inventory rows locked, so
 * two checkouts racing for the last unit cannot both succeed.
 *
 * Double-submit idempotency without a schema migration: a fingerprint
 * of the checkout (or the client's Idempotency-Key header / body
 * idempotencyKey when sent) is tagged into orders.notes, an advisory
 * transaction lock serializes identical submissions, and a matching
 * order inside the window is returned instead of creating a second
 * one (no second reservation). Explicit keys dedupe for 24h; the
 * fingerprint fallback only merges identical checkouts within
 * 5 minutes (double-click / retry-after-timeout).
 *
 * Guest orders are stored with customer_id NULL and the typed
 * name/phone/email/address in shipping_address_json. A guest order is
 * never attached to an existing customer account just because the
 * typed email/phone matches one, and no placeholder account is
 * created. Only a logged-in customer's order is linked to their
 * account.
 */

/**
 * Shipping fees from site_settings (Admin → Site Settings:
 * shipping_inside_dhaka / shipping_outside_dhaka), read directly here
 * so the charged fee never comes from the browser. Missing table/keys
 * fall back to the seed defaults (70/130), which are also seeded
 * best-effort so the keys exist for editing.
 */
async function loadShippingFees(): Promise<ShippingFees> {
  try {
    await query(
      `INSERT INTO site_settings (key, value) VALUES
         ('shipping_inside_dhaka', ?), ('shipping_outside_dhaka', ?)
       ON CONFLICT (key) DO NOTHING`,
      [String(DEFAULT_SHIPPING_FEES.inside_dhaka), String(DEFAULT_SHIPPING_FEES.outside_dhaka)]
    ).catch(() => undefined);
    const rows = await query<any[]>(
      `SELECT key, value FROM site_settings
       WHERE key IN ('shipping_inside_dhaka', 'shipping_outside_dhaka')`
    );
    const map: Record<string, string> = {};
    for (const r of rows || []) map[String(r.key)] = String(r.value ?? '');
    return shippingFeesFromSettings(map);
  } catch {
    return { ...DEFAULT_SHIPPING_FEES };
  }
}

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

    const [, , shippingFees] = await Promise.all([
      ensureSpecialPriceTable(),
      ensureInventorySyncColumn(),
      loadShippingFees(),
    ]);
    // Variant lines resolve their adjustment from product_option_values.
    if (input.lines.some((l) => l.variantValueIds.length)) {
      await ensureProductOptionsTables();
    }

    const explicitKey =
      req.headers.get('idempotency-key') ||
      (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '');
    const fingerprint = createHash('sha256')
      .update(
        explicitKey
          ? `key:${explicitKey.slice(0, 200)}`
          : JSON.stringify({
              phone: input.customerPhone.replace(/\D/g, ''),
              email: input.customerEmail.toLowerCase(),
              name: input.customerName.toLowerCase(),
              deliveryType: input.deliveryType,
              address: input.shippingAddress.toLowerCase(),
              paymentMethod: input.paymentMethod,
              lines: input.lines,
            })
      )
      .digest('hex')
      .slice(0, 32);
    const idemTag = `[idem:${fingerprint}]`;
    const dedupeWindow = explicitKey ? '24 hours' : '5 minutes';

    // order_number is UNIQUE; on the rare random collision, retry the
    // whole transaction with a fresh number.
    let result: { orderId: number; orderNumber: string; totalAmount: number; duplicate?: boolean } | null = null;
    for (let attempt = 0; attempt < 3 && !result; attempt++) {
      const orderNumber = `CRX-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
      try {
        result = await withTransaction(async (conn) => {
          // Serialize identical submissions; the second one then sees
          // the first one's committed order below and returns it.
          await conn.query(`SELECT pg_advisory_xact_lock(hashtextextended(?, 0))`, [idemTag]);
          const [dupes] = await conn.query<any[]>(
            `SELECT id, order_number, total_amount FROM orders
             WHERE order_type = 'online' AND notes LIKE ?
               AND created_at > NOW() - ?::interval
               AND order_status NOT IN ('cancelled', 'returned')
             ORDER BY id DESC LIMIT 1`,
            [`%${idemTag}%`, dedupeWindow]
          );
          if (dupes.length) {
            return {
              orderId: dupes[0].id,
              orderNumber: dupes[0].order_number,
              totalAmount: Number(dupes[0].total_amount),
              duplicate: true,
            };
          }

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
          // Variant lines share their product's inventory row, so the
          // product list is de-duplicated and quantities aggregated.
          const productIds = [...new Set(input.lines.map((l) => l.productId))];
          const qtyByProduct = new Map<number, number>();
          for (const l of input.lines) {
            qtyByProduct.set(l.productId, (qtyByProduct.get(l.productId) || 0) + l.quantity);
          }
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
                    p.stock_status, p.sync_with_inventory,
                    p.selling_price, p.discount_price, p.purchase_cost, p.avg_cost,
                    sp.special_price
             FROM products p
             ${LIVE_SPECIAL_PRICE_JOIN}
             WHERE p.id IN (${placeholders})`,
            productIds
          );
          const productById = new Map<number, any>(products.map((p) => [Number(p.id), p]));

          const reserveQtyByProduct = new Map<number, number>();
          for (const productId of productIds) {
            const product = productById.get(productId);
            if (!product || product.status !== 'published') {
              throw new CheckoutError(
                'One of the items in your cart is no longer available. Please remove it and try again.'
              );
            }
            const wanted = qtyByProduct.get(productId) || 0;
            const inv = inventoryByProduct.get(productId);
            const available = inv
              ? Number(inv.quantity) - Number(inv.reserved_qty || 0)
              : 0;
            if (isInventorySynced(product.sync_with_inventory)) {
              // Synced: inventory governs — branch stock must cover
              // every variant line of the product combined.
              if (available < wanted) {
                throw new CheckoutError(
                  available > 0
                    ? `Only ${available} unit${available === 1 ? '' : 's'} of "${product.name}" left at ${branchName}. Please reduce the quantity.`
                    : `"${product.name}" is out of stock at ${branchName} right now.`,
                  409
                );
              }
              reserveQtyByProduct.set(productId, wanted);
            } else {
              // Not synced (default): manual status governs, even at
              // 0 inventory. Reserve only what physically exists.
              const manual = String(product.stock_status || 'In Stock').toLowerCase();
              if (manual.includes('out') || manual.includes('call') || manual.includes('coming')) {
                throw new CheckoutError(
                  `"${product.name}" is not available to order right now (${product.stock_status}). Please remove it and try again.`,
                  409
                );
              }
              reserveQtyByProduct.set(
                productId,
                Math.max(0, Math.min(available, wanted))
              );
            }
          }

          // Variant adjustments come from product_option_values, never
          // from the browser: resolve + validate each line's picks
          // (belongs to this product, one per option group, not
          // marked out of stock) before pricing.
          const variantQuery = variantRowsQuery(input.lines);
          const variantRows = variantQuery
            ? (await conn.query<any[]>(variantQuery.sql, variantQuery.params))[0]
            : [];
          const priced = priceOrder(
            input.lines.map((line) => {
              const product = productById.get(line.productId);
              let variant;
              try {
                variant = resolveVariant(line, variantRows, product.name);
              } catch (e: any) {
                throw new CheckoutError(e.message, 409);
              }
              return {
                product,
                quantity: line.quantity,
                variantValueIds: variant.variantValueIds,
                variantAdjustment: variant.adjustment,
                variantLabel: variant.label,
                variantSkuSuffix: variant.skuSuffix,
              };
            }),
            input.deliveryType,
            shippingFees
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
              `Online order placed via the online store. Delivery: ${input.deliveryType} [checkout-v2] ${idemTag}`,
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
                // Variant label rides in the stored name; clip to the
                // column limits so a long name + options cannot fail
                // the whole order.
                line.productName.slice(0, 255),
                line.sku ? String(line.sku).slice(0, 100) : line.sku,
                line.unitPrice,
                line.unitCost,
                line.quantity,
                line.totalPrice,
                line.totalCost,
                line.warrantyDetails,
              ]
            );
          }

          // Reserve once per product (variant lines combined), with an
          // atomic availability guard as a second line of defence
          // behind the row lock + check above. Not-synced products
          // reserve only physical units that exist (possibly 0); the
          // rest is a manual-status sale.
          for (const productId of productIds) {
            const reserveQty = reserveQtyByProduct.get(productId) ?? 0;
            if (reserveQty <= 0) continue;
            const [reserveRes] = await conn.query<any>(
              `UPDATE inventory
               SET reserved_qty = reserved_qty + ?
               WHERE product_id = ? AND branch_id = ?
                 AND quantity - reserved_qty >= ?`,
              [reserveQty, productId, input.branchId, reserveQty]
            );
            if (!reserveRes.affectedRows) {
              throw new CheckoutError(
                `"${productById.get(productId)?.name}" just sold out at ${branchName}. Please review your cart.`,
                409
              );
            }
            await conn.query(
              `INSERT INTO inventory_transactions (
                product_id, branch_id, transaction_type, quantity, reference_type, reference_id, notes
              ) VALUES (?, ?, 'sale', ?, 'order', ?, 'Online Order Reservation')`,
              [productId, input.branchId, reserveQty, orderId]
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

    // Abandoned-cart tracking: link this order to the cart session it
    // came from. Best-effort — never fail a placed order over tracking.
    if (isValidCartSessionKey(body.cartSessionKey)) {
      try {
        const identity = await getCartIdentity().catch(() => null);
        await markCartConverted(
          body.cartSessionKey,
          result!.orderId,
          customerId ?? identity?.customerId ?? null,
          identity?.staffUserId ?? null
        );
      } catch (e) {
        console.error('Cart conversion mark failed:', e);
      }
    }

    if (!result!.duplicate) await logAudit({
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
      duplicate: !!result!.duplicate,
      message: result!.duplicate
        ? 'This order was already placed — showing your existing order.'
        : 'Order created successfully!',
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
