import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi, isFeatureEnabled } from '@/lib/feature-guard';
import { createHash, randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import { query, queryOne, withTransaction } from '@/lib/db';
import { getCurrentUser, isSuperAdmin , hasMenuAccess, MENU_ACCESS_GROUPS } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { effectivePrice } from '@/lib/pricing';
import { formatDate, formatConfigFromSettings, setActiveFormat } from '@/lib/format';
import { getSiteSettings } from '@/lib/site-settings';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { ensureOtherHouseLineInventory, expandSerialField, linkOtherHouseLine, markPartnerSerialsSold, purchaseInventoryCountedQty, registerPurchaseSerials } from '@/lib/partner-invoices';
import { clip, describePosDbError, posPlaceholderEmail, serialSaleProblem } from '@/lib/pos-sale-shared';
import { APPROVAL_SCRIPT_COMMAND, ensureApprovalSchema, hasApprovalColumns, logApprovalEvent, needsApproval } from '@/lib/approvals';

/**
 * POS counter sale.
 *
 * The browser sends only product/other-house ids, quantities, serial
 * numbers and customer details. Prices (live scheduled special price
 * first — priority 0 wins, only when below selling price — then
 * discount price, same rule as the storefront), costs, subtotal,
 * discount cap, tax and profit are all computed here from database
 * rows; any unit price the client sends is ignored.
 *
 * Stock, serial and other-house rows are locked (SELECT ... FOR
 * UPDATE, in a fixed order) and re-checked inside the same
 * transaction that writes the order, so two tills racing for the
 * last unit / same serial cannot both succeed, and duplicate cart
 * lines are aggregated before the stock check. Decrements carry an
 * availability guard and their affected-row count is verified —
 * oversell fails the whole sale instead of being clamped to zero.
 *
 * Idempotency: when the client sends an idempotencyKey, the order
 * number is derived from it (orders.order_number is UNIQUE), so a
 * retry after a lost response returns the original receipt instead
 * of selling twice.
 */

class PosError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const PAYMENT_METHODS = new Set(['cash_pos', 'card', 'bkash', 'nagad', 'bank_transfer']);
const PLACEHOLDER_PHONE = '01700000000';

interface CartLine {
  isOtherHouse: boolean;
  productId: number | null;
  ohId: number | null;
  quantity: number;
  serialNumber: string | null;
}

function parseCart(items: any): CartLine[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new PosError('Cannot checkout with an empty sale ticket');
  }
  if (items.length > 200) throw new PosError('Sale ticket has too many lines');

  const lines: CartLine[] = [];
  const seenSerials = new Set<string>();
  const seenOhIds = new Set<number>();

  for (const item of items) {
    const quantity = Number(item?.qty ?? item?.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
      throw new PosError('Each line quantity must be a whole number of at least 1');
    }
    const serialNumber =
      typeof item?.serialNumber === 'string' && item.serialNumber.trim()
        ? item.serialNumber.trim()
        : null;
    if (serialNumber) {
      const key = serialNumber.toUpperCase();
      if (seenSerials.has(key)) {
        throw new PosError(
          `Duplicate serial number in cart: ${serialNumber}. Each serial number can only be sold once.`
        );
      }
      seenSerials.add(key);
      if (quantity !== 1) {
        throw new PosError(
          `Serial "${serialNumber}" is a single unit — its line quantity must be 1. Add each serial as its own line.`
        );
      }
    }

    const isOtherHouse = Boolean(
      item?.isOtherHouse || (typeof item?.id === 'string' && item.id.startsWith('oh-')) ||
        (typeof item?.productId === 'string' && item.productId.startsWith('oh-'))
    );
    if (isOtherHouse) {
      const rawId = item.originalOhId ?? item.productId ?? item.id;
      const ohId = Number(typeof rawId === 'string' ? rawId.replace(/^oh-/, '') : rawId);
      if (!Number.isInteger(ohId) || ohId < 1) throw new PosError('Invalid other-house item in cart');
      if (quantity !== 1) throw new PosError('Other-house units are single items — quantity must be 1');
      if (seenOhIds.has(ohId)) {
        throw new PosError('The same other-house unit is in the cart twice; it can only be sold once.');
      }
      seenOhIds.add(ohId);
      lines.push({ isOtherHouse: true, productId: null, ohId, quantity, serialNumber });
    } else {
      const productId = Number(item?.productId ?? item?.id);
      if (!Number.isInteger(productId) || productId < 1) {
        throw new PosError('Invalid product in cart');
      }
      lines.push({ isOtherHouse: false, productId, ohId: null, quantity, serialNumber });
    }
  }
  return lines;
}

/** Receipt payload rebuilt from stored rows (idempotent replay). */
async function receiptFromDb(orderNumber: string) {
  setActiveFormat(formatConfigFromSettings(await getSiteSettings()));
  const order = await queryOne<any>(
    `SELECT o.*, b.name AS branch_name, b.code AS branch_code,
            b.address AS branch_address, b.phone AS branch_phone, b.email AS branch_email,
            u.name AS cashier_name, r.name AS cashier_role
     FROM orders o
     LEFT JOIN branches b ON o.branch_id = b.id
     LEFT JOIN users u ON o.created_by = u.id
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE o.order_number = ? AND o.order_type = 'pos'`,
    [orderNumber]
  );
  if (!order) return null;
  const items = await query<any[]>(
    `SELECT id, product_id, product_name, sku, unit_price, unit_cost, quantity,
            total_price, total_cost, warranty_details, serial_number, barcode
     FROM order_items WHERE order_id = ? ORDER BY id ASC`,
    [order.id]
  );
  let customer = { name: 'Walk-in Customer', phone: PLACEHOLDER_PHONE, email: '', address: '' };
  try {
    const parsed =
      typeof order.shipping_address_json === 'string'
        ? JSON.parse(order.shipping_address_json)
        : order.shipping_address_json;
    if (parsed) {
      customer = {
        name: parsed.full_name || parsed.name || customer.name,
        phone: parsed.phone || customer.phone,
        email: parsed.email || '',
        address: parsed.address || '',
      };
    }
  } catch {}
  const ts = new Date(order.created_at);
  return {
    id: order.id,
    orderNumber: order.order_number,
    date: ts.toISOString(),
    formattedDate: formatDate(ts, { dateStyle: 'medium', timeStyle: 'short' }),
    branch: {
      id: order.branch_id,
      name: order.branch_name,
      code: order.branch_code,
      address: order.branch_address,
      phone: order.branch_phone,
      email: order.branch_email,
    },
    cashier: { id: order.created_by, name: order.cashier_name || 'Store Manager', role: order.cashier_role || 'Staff' },
    customer,
    items: (items || []).map((i: any) => ({
      id: i.id,
      productId: i.product_id,
      productName: i.product_name,
      name: i.product_name,
      sku: i.sku,
      barcode: i.barcode,
      serialNumber: i.serial_number,
      unitPrice: Number(i.unit_price),
      unitCost: Number(i.unit_cost),
      quantity: Number(i.quantity),
      totalPrice: Number(i.total_price),
      totalCost: Number(i.total_cost),
      warrantyDetails: i.warranty_details,
    })),
    subtotal: Number(order.subtotal),
    discount: Number(order.discount_amount),
    tax: Number(order.tax_amount),
    grandTotal: Number(order.total_amount),
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    approvalStatus: order.approval_status || 'approved',
    warrantyPolicy: '1-3 Years Official Brand Warranty on Hardware components as indicated on invoice lines.',
    returnPolicy: 'Physical goods once sold can be claimed for warranty or RMA within 7 days with original invoice & serial numbers intact.',
  };
}

export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('pos');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }
    // Explicit RBAC menu selection without POS ticked = no POS API.
    if (!hasMenuAccess(user, MENU_ACCESS_GROUPS.pos)) {
      return NextResponse.json({ success: false, error: 'Forbidden: your role has no POS menu access.' }, { status: 403 });
    }

    setActiveFormat(formatConfigFromSettings(await getSiteSettings()));
    const body = await req.json().catch(() => null);
    if (!body) {
      return NextResponse.json({ success: false, error: 'Invalid sale request.' }, { status: 400 });
    }
    const {
      branchId: requestedBranchId,
      items,
      customerName = 'Walk-in Customer',
      customerPhone = PLACEHOLDER_PHONE,
      customerEmail = '',
      customerAddress = '',
      paymentMethod = 'cash_pos',
      discountAmount = 0,
      taxAmount = 0,
      notes = '',
      idempotencyKey,
    } = body;

    if (!PAYMENT_METHODS.has(String(paymentMethod))) {
      return NextResponse.json({ success: false, error: 'Invalid payment method' }, { status: 400 });
    }
    const requestedDiscount = Number(discountAmount || 0);
    const cleanTaxRaw = Number(taxAmount || 0);
    if (!Number.isFinite(requestedDiscount) || requestedDiscount < 0 ||
        !Number.isFinite(cleanTaxRaw) || cleanTaxRaw < 0) {
      return NextResponse.json({ success: false, error: 'Discount and tax must be zero or more' }, { status: 400 });
    }
    const cleanTax = round2(cleanTaxRaw);

    let lines: CartLine[];
    try {
      lines = parseCart(items);
    } catch (e: any) {
      return NextResponse.json({ success: false, error: e.message }, { status: e.status || 400 });
    }

    // Branch authorization: staff are pinned to their own branch.
    let branchId = requestedBranchId ? Number(requestedBranchId) : null;
    if (!isSuperAdmin(user) && user.branch_id) branchId = user.branch_id;
    if (!branchId || !Number.isInteger(branchId)) branchId = 2; // Shop 1 default

    const branch = await queryOne<any>(
      `SELECT id, name, code, address, phone, email FROM branches WHERE id = ? AND is_active = 1`,
      [branchId]
    );
    if (!branch) {
      return NextResponse.json({ success: false, error: 'Invalid or inactive branch selected' }, { status: 400 });
    }

    await ensureSpecialPriceTable();
    // Non-admin sale waits for Sales approval: invoice saved pending,
    // stock/serials/payment move only on approval. Admin sells as before.
    const pendingApproval = needsApproval(user) && (await isFeatureEnabled('approvals')); // approvals toggle off: apply immediately
    await ensureApprovalSchema();
    // If the app DB user could not ALTER orders (postgres-owned table),
    // approval columns may still be absent. Admin sale degrades to the
    // pre-approval insert shape; a non-admin pending sale cannot be
    // recorded safely without them, so stop with the exact fix.
    const approvalColumnsReady = await hasApprovalColumns('orders', [
      'approval_status', 'approval_kind', 'approval_requested_by', 'approval_payload',
    ]);
    if (pendingApproval && !approvalColumnsReady) {
      return NextResponse.json(
        {
          success: false,
          error: `Sale could not be saved: the approval columns are missing, so a non-admin sale cannot wait for approval. Run ${APPROVAL_SCRIPT_COMMAND} then restart the server and retry. Nothing was sold.`,
        },
        { status: 503 }
      );
    }

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const idemSuffix =
      typeof idempotencyKey === 'string' && idempotencyKey.trim()
        ? createHash('sha256').update(`${branchId}:${user.id}:${idempotencyKey.trim()}`).digest('hex').slice(0, 12).toUpperCase()
        : null;
    if (idemSuffix) {
      const existing = await receiptFromDb(`POS-${branch.code}-${idemSuffix}`);
      if (existing) {
        return NextResponse.json({
          success: true,
          duplicate: true,
          message: 'This sale was already completed; showing the original receipt.',
          order: existing,
        });
      }
    }

    const cleanName = String(customerName || '').trim() || 'Walk-in Customer';
    const cleanPhone = String(customerPhone || '').trim();
    const cleanEmail = String(customerEmail || '').trim() || null;
    const cleanAddress = String(customerAddress || '').trim() || null;

    // Aggregate regular quantities per product (duplicate lines, e.g. a
    // serialized line plus a plain line, must not each pass against the
    // same stock) and count serial lines per product.
    const qtyByProduct = new Map<number, number>();
    const serialLinesByProduct = new Map<number, number>();
    for (const l of lines) {
      if (l.isOtherHouse) continue;
      qtyByProduct.set(l.productId!, (qtyByProduct.get(l.productId!) || 0) + l.quantity);
      if (l.serialNumber) {
        serialLinesByProduct.set(l.productId!, (serialLinesByProduct.get(l.productId!) || 0) + 1);
      }
    }
    const productIds = [...qtyByProduct.keys()].sort((a, b) => a - b);
    const ohIds = lines.filter((l) => l.isOtherHouse).map((l) => l.ohId!).sort((a, b) => a - b);
    const serialNumbers = lines.filter((l) => l.serialNumber && !l.isOtherHouse).map((l) => l.serialNumber!);

    let result: any = null;
    let lastError: any = null;
    for (let attempt = 0; attempt < 3 && !result; attempt++) {
      const suffix = idemSuffix || `${dateStr}-${Math.floor(100000 + Math.random() * 900000)}`;
      const orderNumber = `POS-${branch.code}-${suffix}`;
      const paymentNumber = `PAY-POS-${suffix}`;
      try {
        result = await withTransaction(async (conn) => {
          // --- Lock inventory rows first (product-id order) ---
          const inventoryByProduct = new Map<number, any>();
          if (productIds.length) {
            const ph = productIds.map(() => '?').join(',');
            const [invRows] = await conn.query<any[]>(
              `SELECT product_id, quantity, reserved_qty FROM inventory
               WHERE branch_id = ? AND product_id IN (${ph})
               ORDER BY product_id FOR UPDATE`,
              [branchId, ...productIds]
            );
            for (const r of invRows) inventoryByProduct.set(Number(r.product_id), r);
          }

          // --- Products with winning live special price ---
          const productById = new Map<number, any>();
          if (productIds.length) {
            const ph = productIds.map(() => '?').join(',');
            const [prodRows] = await conn.query<any[]>(
              `SELECT p.id, p.name, p.sku, p.barcode, p.status, p.warranty_period,
                      p.selling_price, p.discount_price, p.purchase_cost, p.avg_cost,
                      p.is_pc_builder, p.pc_builder_component, sp.special_price
               FROM products p
               ${LIVE_SPECIAL_PRICE_JOIN}
               WHERE p.id IN (${ph})`,
              productIds
            );
            for (const r of prodRows) productById.set(Number(r.id), r);
          }

          for (const pid of productIds) {
            const product = productById.get(pid);
            if (!product || product.status !== 'published') {
              throw new PosError(`Product ID #${pid} not found or is unpublished.`, 404);
            }
            const inv = inventoryByProduct.get(pid);
            const available = inv ? Number(inv.quantity) - Number(inv.reserved_qty || 0) : 0;
            const wanted = qtyByProduct.get(pid)!;
            if (available < wanted) {
              throw new PosError(
                `Insufficient stock for "${product.name}". Available at ${branch.name}: ${Math.max(0, available)}, requested: ${wanted}.`,
                409
              );
            }
          }

          // --- Lock + verify serial rows ---
          const serialByUpper = new Map<string, any>();
          if (serialNumbers.length) {
            const ph = serialNumbers.map(() => '?').join(',');
            const [serialRows] = await conn.query<any[]>(
              `SELECT ps.id, ps.product_id, ps.branch_id, ps.serial_number, ps.barcode, ps.status,
                      b.name AS branch_name, p.name AS product_name
               FROM product_serials ps
               LEFT JOIN branches b ON b.id = ps.branch_id
               LEFT JOIN products p ON p.id = ps.product_id
               WHERE UPPER(ps.serial_number) IN (${ph})
               ORDER BY ps.id FOR UPDATE OF ps`,
              serialNumbers.map((s) => s.toUpperCase())
            );
            for (const r of serialRows) serialByUpper.set(String(r.serial_number).toUpperCase(), r);
          }
          for (const l of lines) {
            if (l.isOtherHouse || !l.serialNumber) continue;
            const rec = serialByUpper.get(l.serialNumber.toUpperCase());
            const product = productById.get(l.productId!);
            const problem = serialSaleProblem(rec, {
              serialNumber: l.serialNumber,
              productId: l.productId!,
              productName: product?.name,
              branchId,
              branchName: branch.name,
            });
            if (problem) {
              throw new PosError(problem, rec && rec.status !== 'available' ? 409 : 400);
            }
          }

          // A product with available serials at this branch is serialized
          // stock: every unit sold must carry its serial, otherwise the
          // serial pool drifts above physical stock and later serial
          // sales fail (or double-sell). The POS page already forces
          // serial selection for such products.
          if (productIds.length) {
            const ph = productIds.map(() => '?').join(',');
            const [counts] = await conn.query<any[]>(
              `SELECT product_id, COUNT(*) AS available_serials FROM product_serials
               WHERE branch_id = ? AND status = 'available' AND product_id IN (${ph})
               GROUP BY product_id`,
              [branchId, ...productIds]
            );
            for (const c of counts) {
              const pid = Number(c.product_id);
              if (Number(c.available_serials) > 0 &&
                  (serialLinesByProduct.get(pid) || 0) !== qtyByProduct.get(pid)) {
                throw new PosError(
                  `"${productById.get(pid)?.name}" is serialized stock at ${branch.name} — select a serial number for every unit sold.`
                );
              }
            }
          }

          // --- Lock + verify other-house rows ---
          const ohById = new Map<number, any>();
          if (ohIds.length) {
            const ph = ohIds.map(() => '?').join(',');
            const [ohRows] = await conn.query<any[]>(
              `SELECT * FROM other_house_purchases
               WHERE branch_id = ? AND id IN (${ph})
               ORDER BY id FOR UPDATE`,
              [branchId, ...ohIds]
            );
            for (const r of ohRows) ohById.set(Number(r.id), r);
          }
          for (const l of lines) {
            if (!l.isOtherHouse) continue;
            const oh = ohById.get(l.ohId!);
            if (!oh) throw new PosError('Other-house item not found in this branch.', 404);
            if (oh.status !== 'in_stock') {
              throw new PosError(
                `Other-house item "${oh.product_name}" (SN: ${oh.serial_number}) is already sold or unavailable.`,
                409
              );
            }
            const ohSerials = expandSerialField(oh.serial_number, Number(oh.quantity || 1));
            if (l.serialNumber && !ohSerials.some((x) => x.toUpperCase() === l.serialNumber!.toUpperCase())) {
              throw new PosError(`Serial number does not match other-house item "${oh.product_name}".`);
            }
            const wasUnlinked = !oh.product_id;
            if (wasUnlinked) {
              // Never block the till on a missing catalogue link:
              // auto-link by exact name, or create the product from the
              // purchase line. The house payable stays owed until settled.
              await linkOtherHouseLine(conn, oh, {
                createdBy: user.id,
                stockStatus: 'Out of Stock',
                // Record-only product from the till; admin publishes it
                // from Edit Products if it should list on the website.
                status: 'draft',
              });
            }
            const chosen = l.serialNumber
              ? ohSerials.find((x) => x.toUpperCase() === l.serialNumber!.toUpperCase()) || ohSerials[0]
              : ohSerials[0];
            if (pendingApproval) {
              // Stock moves only on Sales approval (which registers any
              // not-yet-counted inventory first, then deducts). Reserve
              // the chosen serial of a just-linked line so the approval
              // flip has a registry row to land on.
              if (wasUnlinked && chosen) {
                const [reg] = await conn.query<any[]>(
                  `SELECT id, status FROM product_serials
                   WHERE lower(serial_number) = lower(?) FOR UPDATE`,
                  [chosen]
                );
                if (!reg?.length) {
                  await registerPurchaseSerials(Number(oh.product_id), branchId, [chosen], conn, 'reserved');
                } else if (reg[0].status === 'available' || reg[0].status === 'reserved') {
                  await conn.query(
                    `UPDATE product_serials SET product_id = ?, branch_id = ?, updated_at = NOW()
                     WHERE id = ?`,
                    [Number(oh.product_id), branchId, reg[0].id]
                  );
                }
              }
            } else {
              // Sale depends on branch inventory: a legacy unlinked /
              // not-counted line registers its remaining units into
              // this branch's inventory first, then the guarded
              // deduction below takes the sold unit out. No available
              // branch stock = no sale (whole ticket rolls back).
              await ensureOtherHouseLineInventory(conn, oh, {
                userId: user.id,
                chosenSerial: chosen || null,
              });
            }
          }

          // --- Price every line from DB rows ---
          const validatedItems = lines.map((l) => {
            if (l.isOtherHouse) {
              const oh = ohById.get(l.ohId!);
              const unitPrice = round2(
                Number(oh.selling_price) > 0
                  ? Number(oh.selling_price)
                  : Math.round(Number(oh.unit_cost) * 1.08)
              );
              const unitCost = round2(Number(oh.unit_cost) || 0);
              const ohSerials = expandSerialField(oh.serial_number, Number(oh.quantity || 1));
              const chosenSerial = l.serialNumber
                ? ohSerials.find((x) => x.toUpperCase() === l.serialNumber!.toUpperCase()) || ohSerials[0]
                : ohSerials[0];
              return {
                isOtherHouse: true,
                ohId: oh.id,
                productId: Number(oh.product_id),
                productName: oh.product_name,
                sku: oh.tracking_number,
                barcode: chosenSerial,
                serialNumber: chosenSerial,
                unitPrice,
                unitCost,
                quantity: 1,
                totalPrice: unitPrice,
                totalCost: unitCost,
                warrantyDetails: oh.warranty_period || '1 Year Official Warranty',
                houseName: oh.house_name,
              };
            }
            const product = productById.get(l.productId!);
            const serialRec = l.serialNumber ? serialByUpper.get(l.serialNumber.toUpperCase()) : null;
            const unitPrice = round2(
              effectivePrice(product.selling_price, product.discount_price, product.special_price)
            );
            const unitCost = round2(Number(product.purchase_cost) || Number(product.avg_cost) || 0);
            return {
              isOtherHouse: false,
              ohId: null as number | null,
              serialId: serialRec ? Number(serialRec.id) : null,
              productId: product.id,
              productName: product.name,
              sku: product.sku,
              barcode: serialRec?.barcode || product.barcode || null,
              // Canonical serial as stored, so the receipt/RMA match the DB.
              serialNumber: serialRec ? serialRec.serial_number : null,
              unitPrice,
              unitCost,
              quantity: l.quantity,
              totalPrice: round2(unitPrice * l.quantity),
              totalCost: round2(unitCost * l.quantity),
              warrantyDetails: product.warranty_period || '1 Year Official Warranty',
              isPcBuilder: Boolean(product.is_pc_builder),
              componentType: product.pc_builder_component,
            };
          });

          const subtotal = round2(validatedItems.reduce((s, i) => s + i.totalPrice, 0));
          const cogsTotal = round2(validatedItems.reduce((s, i) => s + i.totalCost, 0));
          // Discount can never exceed the goods total; the receipt shows
          // the capped figure actually applied.
          const discount = round2(Math.min(requestedDiscount, subtotal));
          const grandTotal = round2(subtotal - discount + cleanTax);
          // Tax collected for the state is not profit.
          const grossProfit = round2(subtotal - discount - cogsTotal);

          // --- Customer (real phone only; placeholder stays anonymous) ---
          let customerId: number | null = null;
          if (cleanPhone && cleanPhone !== PLACEHOLDER_PHONE) {
            // Serialize concurrent sales for the same phone; customers.phone
            // and customers.email are both UNIQUE in the Dec-3 schema.
            await conn.query(`SELECT pg_advisory_xact_lock(hashtext(?))`, [`pos-customer:${cleanPhone}`]);
            const [existing] = await conn.query<any[]>(
              `SELECT id FROM customers WHERE phone = ? ORDER BY id LIMIT 1 FOR UPDATE`,
              [cleanPhone]
            );
            // An email already owned by a different customer must not
            // crash the sale on the unique index — just don't store it.
            let emailToStore = cleanEmail;
            if (emailToStore) {
              const [emailOwner] = await conn.query<any[]>(
                `SELECT id FROM customers WHERE email = ? LIMIT 1`,
                [emailToStore]
              );
              if (emailOwner.length && (!existing.length || Number(emailOwner[0].id) !== Number(existing[0].id))) {
                emailToStore = null;
              }
            }
            if (existing.length) {
              customerId = existing[0].id;
              // Only overwrite with real values — a blank/walk-in name on
              // this ticket must not erase the saved customer's name.
              await conn.query(
                `UPDATE customers SET
                   name = CASE WHEN ? <> 'Walk-in Customer' THEN ? ELSE name END,
                   email = COALESCE(?, email),
                   address = COALESCE(?, address),
                   updated_at = NOW()
                 WHERE id = ?`,
                [cleanName, cleanName, emailToStore, cleanAddress, customerId]
              );
            } else {
              // customers.email and customers.password_hash are NOT NULL
              // (and email is UNIQUE) in the Dec-3 schema. A counter
              // customer usually has no email/password: store a unique
              // placeholder email (blanked in customer lists) and an
              // unusable random password hash. This is a counter record,
              // not a login account — is_verified stays 0.
              const unusableHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
              const [ins] = await conn.query<any>(
                `INSERT INTO customers (name, phone, email, address, password_hash, status, is_verified, reward_points, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, 'active', 0, 0, NOW(), NOW())`,
                [
                  clip(cleanName, 100),
                  clip(cleanPhone, 30),
                  clip(emailToStore || posPlaceholderEmail(cleanPhone, randomBytes(4).toString('hex')), 100),
                  cleanAddress ? clip(cleanAddress, 255) : null,
                  unusableHash,
                ]
              );
              customerId = ins.insertId;
            }
            if (cleanAddress && customerId) {
              const [addr] = await conn.query<any[]>(
                `SELECT id FROM customer_addresses WHERE customer_id = ? AND is_default = 1 ORDER BY id LIMIT 1`,
                [customerId]
              );
              if (addr.length) {
                await conn.query(
                  `UPDATE customer_addresses SET address_line1 = ?, full_name = ?, phone = ? WHERE id = ?`,
                  [cleanAddress, clip(cleanName, 100), clip(cleanPhone, 30), addr[0].id]
                );
              } else {
                await conn.query(
                  `INSERT INTO customer_addresses (customer_id, title, full_name, phone, address_line1, city, is_default)
                   VALUES (?, 'Counter Sale Address', ?, ?, ?, 'Dhaka', 1)`,
                  [customerId, clip(cleanName, 100), clip(cleanPhone, 30), cleanAddress]
                );
              }
            }
          }

          // --- Order + payment ---
          // Approval columns included when present; an admin sale on a
          // DB where ensure was refused inserts without them instead of
          // failing on a missing column.
          const [orderRes] = await conn.query<any>(
            `INSERT INTO orders (
              order_number, customer_id, branch_id, order_type, order_status,
              payment_status, payment_method, subtotal, discount_amount, tax_amount,
              total_amount, paid_amount, due_amount, cogs_total, gross_profit,
              shipping_address_json, notes, created_by, created_at, updated_at
              ${approvalColumnsReady ? ', approval_status, approval_kind, approval_requested_by, approval_payload' : ''}
            ) VALUES (?, ?, ?, 'pos', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW()${approvalColumnsReady ? ', ?, ?, ?, ?' : ''})`,
            [
              orderNumber, customerId, branchId,
              // 'pending' is DB-allowed (orders_order_status_check);
              // approval_status='pending' marks it awaiting approval.
              pendingApproval ? 'pending' : 'delivered',
              pendingApproval ? 'unpaid' : 'paid',
              paymentMethod,
              subtotal, discount, cleanTax, grandTotal,
              pendingApproval ? 0 : grandTotal,
              pendingApproval ? grandTotal : 0,
              cogsTotal, grossProfit,
              JSON.stringify({
                full_name: cleanName,
                phone: cleanPhone || PLACEHOLDER_PHONE,
                email: cleanEmail || '',
                address: cleanAddress || 'Counter Walk-in / Direct POS Sale',
                branch_name: branch.name,
                cashier_name: user.name,
              }),
              String(notes || '').trim() || 'POS Retail Counter Sale',
              user.id,
              ...(approvalColumnsReady
                ? [
                    pendingApproval ? 'pending' : 'approved',
                    pendingApproval ? 'pos_sale' : null,
                    pendingApproval ? user.id : null,
                    pendingApproval ? JSON.stringify({
                      paymentNumber, transactionRef: `POS-TX-${suffix}`,
                      items: validatedItems.map((i: any) => ({
                        isOtherHouse: i.isOtherHouse, ohId: i.ohId, serialId: i.serialId || null,
                        productId: i.productId, serialNumber: i.serialNumber, quantity: i.quantity,
                      })),
                    }) : null,
                  ]
                : []),
            ]
          );
          const orderId = orderRes.insertId;

          if (!pendingApproval) {
            await conn.query(
              `INSERT INTO payments (order_id, payment_number, method, amount, status, transaction_ref, created_at)
               VALUES (?, ?, ?, ?, 'completed', ?, NOW())`,
              [orderId, paymentNumber, paymentMethod, grandTotal, `POS-TX-${suffix}`]
            );
          }

          // --- Lines, stock, serials, other-house status ---
          const savedItems: any[] = [];
          for (const item of validatedItems) {
            const [itemRes] = await conn.query<any>(
              `INSERT INTO order_items (
                order_id, product_id, product_name, sku, unit_price, unit_cost,
                quantity, total_price, total_cost, warranty_details, serial_number, barcode
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                // order_items.sku/product_name are NOT NULL with varchar
                // limits; never let a missing/long catalogue value fail
                // an otherwise valid sale.
                orderId, item.productId, clip(item.productName, 255),
                clip(item.sku || item.barcode || `ID-${item.productId}`, 100),
                item.unitPrice,
                item.unitCost, item.quantity, item.totalPrice, item.totalCost,
                item.warrantyDetails ? clip(item.warrantyDetails, 100) : null,
                item.serialNumber ? clip(item.serialNumber, 255) : null,
                item.barcode ? clip(item.barcode, 100) : null,
              ]
            );
            const orderItemId = itemRes.insertId;
            savedItems.push({ ...item, id: orderItemId, orderId });

            if (pendingApproval) {
              // Stock/serials move only on Sales approval.
            } else if (item.isOtherHouse) {
              // Other-house unit sold from branch inventory, exactly
              // like a regular sale: the line was counted at purchase
              // time, or registered into this branch just above
              // (legacy unlinked), and the guarded deduction decides —
              // no available branch stock, no sale. paid_at records
              // paying the house, which has not happened at the till,
              // so it is never touched here.
              const countedQty = await purchaseInventoryCountedQty(conn, item.ohId);
              if (countedQty < 1) {
                throw new PosError(
                  `Insufficient stock for "${item.productName}" at ${branch.name} — the unit is not in branch inventory.`,
                  409
                );
              }
              const [invUpd] = await conn.query<any>(
                `UPDATE inventory SET quantity = quantity - 1, updated_at = NOW()
                 WHERE product_id = ? AND branch_id = ? AND quantity - reserved_qty >= 1`,
                [item.productId, branchId]
              );
              if (!invUpd.affectedRows) {
                throw new PosError(`Insufficient stock for "${item.productName}" at ${branch.name}.`, 409);
              }
              await conn.query(
                `INSERT INTO inventory_transactions (product_id, branch_id, transaction_type, quantity, reference_type, reference_id, unit_cost, notes, created_by, created_at)
                 VALUES (?, ?, 'sale', -1, 'pos_order', ?, ?, ?, ?, NOW())`,
                [item.productId, branchId, orderId, item.unitCost, clip(`POS Sale #${orderNumber} (partner unit SN: ${item.serialNumber})`, 255), user.id]
              );
              if (item.serialNumber) {
                const [flip] = await conn.query<any>(
                  `UPDATE product_serials SET status = 'sold', order_id = ?, order_item_id = ?, sold_at = NOW(), updated_at = NOW()
                   WHERE lower(serial_number) = lower(?) AND product_id = ? AND branch_id = ? AND status IN ('available', 'reserved')`,
                  [orderId, orderItemId, item.serialNumber, item.productId, branchId]
                );
                if (!flip.affectedRows) {
                  throw new PosError(`Serial "${item.serialNumber}" was just sold.`, 409);
                }
                await markPartnerSerialsSold(conn, [item.serialNumber]);
              }
            } else {
              if (item.serialId) {
                const [upd] = await conn.query<any>(
                  `UPDATE product_serials
                   SET status = 'sold', order_id = ?, order_item_id = ?, sold_at = NOW(), updated_at = NOW()
                   WHERE id = ? AND status = 'available'`,
                  [orderId, orderItemId, item.serialId]
                );
                if (!upd.affectedRows) {
                  throw new PosError(`Serial "${item.serialNumber}" was just sold.`, 409);
                }
                // Partner-purchased unit sold as regular stock: flip its
                // purchase line to 'sold' when the last unit goes. The
                // house payable (purchase due) is unchanged.
                await markPartnerSerialsSold(conn, [item.serialNumber]);
              }
            }
          }

          // One guarded decrement per product, aggregated quantity.
          for (const pid of pendingApproval ? [] : productIds) {
            const wanted = qtyByProduct.get(pid)!;
            const [upd] = await conn.query<any>(
              `UPDATE inventory SET quantity = quantity - ?, updated_at = NOW()
               WHERE product_id = ? AND branch_id = ? AND quantity - reserved_qty >= ?`,
              [wanted, pid, branchId, wanted]
            );
            if (!upd.affectedRows) {
              throw new PosError(
                `Insufficient stock for "${productById.get(pid)?.name}" at ${branch.name}.`,
                409
              );
            }
            const unitCost = validatedItems.find((i) => !i.isOtherHouse && i.productId === pid)?.unitCost ?? 0;
            await conn.query(
              `INSERT INTO inventory_transactions (
                product_id, branch_id, transaction_type, quantity, reference_type,
                reference_id, unit_cost, notes, created_by, created_at
              ) VALUES (?, ?, 'sale', ?, 'pos_order', ?, ?, ?, ?, NOW())`,
              [pid, branchId, -wanted, orderId, unitCost, clip(`POS Sale #${orderNumber} to ${cleanName}`, 255), user.id]
            );
          }

          return { orderId, orderNumber, paymentNumber, savedItems, subtotal, discount, grandTotal };
        });
      } catch (e: any) {
        lastError = e;
        // Unique order/payment number: with an idempotency key this is a
        // concurrent retry of the same sale — return its receipt.
        if (e?.code === '23505' && idemSuffix) {
          const existing = await receiptFromDb(orderNumber);
          if (existing) {
            return NextResponse.json({
              success: true,
              duplicate: true,
              message: 'This sale was already completed; showing the original receipt.',
              order: existing,
            });
          }
        }
        if (e?.code !== '23505' || idemSuffix) throw e;
        // else: random suffix collision — retry with a fresh number.
      }
    }
    if (!result) throw lastError || new Error('Failed to process POS sale');

    const timestamp = new Date();
    if (pendingApproval) {
      await logApprovalEvent(null, {
        kind: 'pos_sale', recordId: result.orderId, reference: result.orderNumber,
        action: 'requested', actorId: user.id, actorName: user.name,
        note: `POS sale at ${branch.name}`,
      });
    }
    await logAudit({
      userId: user.id,
      userName: user.name,
      roleName: user.role_name || 'Staff',
      module: 'pos',
      action: pendingApproval ? 'pos_sale_approval_requested' : 'create_pos_sale',
      recordId: result.orderId,
      newData: {
        orderNumber: result.orderNumber,
        branchId,
        branchName: branch.name,
        customerName: cleanName,
        customerPhone: cleanPhone,
        totalAmount: result.grandTotal,
        paymentMethod,
        itemCount: result.savedItems.length,
        items: result.savedItems.map((i: any) => ({
          name: i.productName, sku: i.sku, sn: i.serialNumber, qty: i.quantity, price: i.unitPrice,
        })),
      },
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      pendingApproval,
      approvalStatus: pendingApproval ? 'pending' : 'approved',
      message: pendingApproval
        ? `Sale ${result.orderNumber} saved — waiting for Sales approval. Stock will deduct after approval.`
        : 'POS Counter sale completed successfully.',
      order: {
        id: result.orderId,
        orderNumber: result.orderNumber,
        date: timestamp.toISOString(),
        formattedDate: formatDate(timestamp, { dateStyle: 'medium', timeStyle: 'short' }),
        branch: { id: branch.id, name: branch.name, code: branch.code, address: branch.address, phone: branch.phone, email: branch.email },
        cashier: { id: user.id, name: user.name, role: user.role_name || 'Store Manager' },
        customer: { name: cleanName, phone: cleanPhone || PLACEHOLDER_PHONE, email: cleanEmail || '', address: cleanAddress || '' },
        items: result.savedItems,
        subtotal: result.subtotal,
        discount: result.discount,
        tax: cleanTax,
        grandTotal: result.grandTotal,
        paymentMethod,
        paymentStatus: pendingApproval ? 'unpaid' : 'paid',
        approvalStatus: pendingApproval ? 'pending' : 'approved',
        warrantyPolicy: '1-3 Years Official Brand Warranty on Hardware components as indicated on invoice lines.',
        returnPolicy: 'Physical goods once sold can be claimed for warranty or RMA within 7 days with original invoice & serial numbers intact.',
      },
    });
  } catch (error: any) {
    if (error instanceof PosError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('POS Sale checkout error:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          describePosDbError(error) ||
          'Failed to process POS sale transaction. Nothing was sold — check the server terminal for the database error, then retry.',
      },
      { status: 500 }
    );
  }
}
