import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi, isFeatureEnabled } from '@/lib/feature-guard';
import { createHash } from 'crypto';
import { query, queryOne, withTransaction } from '@/lib/db';
import { getCurrentUser, isSuperAdmin , hasMenuAccess, MENU_ACCESS_GROUPS } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { effectivePrice } from '@/lib/pricing';
import { formatDate, formatConfigFromSettings, setActiveFormat } from '@/lib/format';
import { getSiteSettings } from '@/lib/site-settings';
import { ensureSpecialPriceTable, LIVE_SPECIAL_PRICE_JOIN } from '@/lib/special-prices';
import { ensureOtherHouseLineInventory, expandSerialField, linkOtherHouseLine, markPartnerSerialsSold, purchaseInventoryCountedQty } from '@/lib/partner-invoices';
import { clip, describePosDbError, serialSaleProblem } from '@/lib/pos-sale-shared';
import { deductInventoryRows, inventoryAvailable, lockInventoryRows } from '@/lib/inventory-rows';
import { APPROVAL_SCRIPT_COMMAND, ensureApprovalSchema, ensurePosCustomer, hasApprovalColumns, logApprovalEvent, needsApproval } from '@/lib/approvals';
import { parseVariantLine, resolveVariant, variantRowsQuery } from '@/lib/variant-line-shared';
import { ensureProductOptionsTables } from '@/lib/product-options';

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
  /** Selected product_option_values ids ([] = plain line). */
  variantValueIds: number[];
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
      lines.push({ isOtherHouse: true, productId: null, ohId, quantity, serialNumber, variantValueIds: [] });
    } else {
      // A variant line keys as "<productId>-<valueId>-…" (or carries
      // productId + variantValueIds): Number() of that key is NaN, so
      // parse it properly instead of rejecting / dropping the option.
      const ref = parseVariantLine(item);
      if (!ref) {
        throw new PosError('Invalid product in cart');
      }
      lines.push({
        isOtherHouse: false,
        productId: ref.productId,
        ohId: null,
        quantity,
        serialNumber,
        variantValueIds: ref.variantValueIds,
      });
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
    if (lines.some((l) => l.variantValueIds.length)) await ensureProductOptionsTables();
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
          // Duplicate rows per product/branch are one pool: keeping
          // only one row here reported false out-of-stock against
          // the POS grid (which SUMs), and the old product/branch
          // UPDATE deducted from every duplicate row.
          const inventoryByProduct = await lockInventoryRows(conn, branchId, productIds);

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
            const available = inventoryAvailable(inventoryByProduct.get(pid));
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

          // --- Pending-approval reservation uniqueness ---
          // A pending POS sale is a logical reservation: its serials,
          // other-house units and quantities are claimed until it is
          // approved or rejected, even though stock/serial rows do not
          // move yet. Without this, the same serial/unit (or the last
          // unit of a product) could be saved into many pending sales
          // and every approval after the first would be stuck. The
          // claim binds immediate admin sales too — reject the pending
          // sale first to free the unit. Serial advisory locks (sorted,
          // taken after the inventory/serial/other-house row locks
          // every till takes in the same order) serialize tills
          // claiming the same serial across regular/other-house lines,
          // where no single row lock covers both.
          const claimedSerials = new Map<string, string>(); // lower -> as entered
          for (const l of lines) {
            if (!l.isOtherHouse && l.serialNumber) {
              claimedSerials.set(l.serialNumber.toLowerCase(), l.serialNumber);
            } else if (l.isOtherHouse) {
              const oh = ohById.get(l.ohId!);
              if (!oh) continue; // the loop below reports it
              const ohSerials = expandSerialField(oh.serial_number, Number(oh.quantity || 1));
              const chosen = l.serialNumber
                ? ohSerials.find((x) => x.toUpperCase() === l.serialNumber!.toUpperCase()) || ohSerials[0]
                : ohSerials[0];
              if (chosen) claimedSerials.set(chosen.toLowerCase(), chosen);
            }
          }
          for (const key of [...claimedSerials.keys()].sort()) {
            await conn.query(`SELECT pg_advisory_xact_lock(hashtext(?))`, [`pos-serial-claim:${key}`]);
          }
          if (approvalColumnsReady) {
            // This sale's own idempotent retry is not a rival claim:
            // excluding its order number lets the unique index turn a
            // concurrent retry into the original receipt, as before.
            const [pendingRows] = await conn.query<any[]>(
              `SELECT o.id, o.order_number, o.branch_id, o.approval_payload,
                      oi.id AS item_id, oi.product_id, oi.quantity, oi.serial_number
               FROM orders o
               JOIN order_items oi ON oi.order_id = o.id
               WHERE o.order_type = 'pos' AND o.approval_status = 'pending'
                 AND o.order_number <> ?
                 AND (o.branch_id = ?${
                   claimedSerials.size
                     ? ` OR lower(oi.serial_number) IN (${[...claimedSerials.keys()].map(() => '?').join(',')})`
                     : ''
                 })
               ORDER BY o.id, oi.id`,
              [orderNumber, branchId, ...claimedSerials.keys()]
            );
            const pendingQtyByProduct = new Map<number, number>();
            const itemsByOrder = new Map<number, any[]>();
            for (const r of pendingRows || []) {
              const list = itemsByOrder.get(Number(r.id)) || [];
              list.push(r);
              itemsByOrder.set(Number(r.id), list);
            }
            for (const rows of itemsByOrder.values()) {
              let payload: any = {};
              try {
                payload = typeof rows[0].approval_payload === 'string'
                  ? JSON.parse(rows[0].approval_payload)
                  : rows[0].approval_payload || {};
              } catch { payload = {}; }
              const meta: any[] = Array.isArray(payload.items) ? payload.items : [];
              rows.forEach((r: any, idx: number) => {
                const m = meta.find((x: any) => Number(x.orderItemId) === Number(r.item_id)) || meta[idx] || {};
                if (r.serial_number && claimedSerials.has(String(r.serial_number).toLowerCase())) {
                  throw new PosError(
                    `Serial "${claimedSerials.get(String(r.serial_number).toLowerCase())}" is already reserved by pending sale ${r.order_number} waiting for approval. Approve or reject that sale first — nothing was sold.`,
                    409
                  );
                }
                if (m.isOtherHouse && m.ohId && ohIds.includes(Number(m.ohId))) {
                  throw new PosError(
                    `This other-house unit is already reserved by pending sale ${r.order_number} waiting for approval. Approve or reject that sale first — nothing was sold.`,
                    409
                  );
                }
                // Quantity claim at this branch, regular lines only:
                // an other-house line deducts its own unit on
                // approval and must not also claim regular stock.
                if (!m.isOtherHouse && Number(r.branch_id) === branchId && r.product_id) {
                  const pid = Number(r.product_id);
                  pendingQtyByProduct.set(pid, (pendingQtyByProduct.get(pid) || 0) + Number(r.quantity || 1));
                }
              });
            }
            for (const pid of productIds) {
              const claimedQty = pendingQtyByProduct.get(pid) || 0;
              if (!claimedQty) continue;
              const available = inventoryAvailable(inventoryByProduct.get(pid));
              const wanted = qtyByProduct.get(pid)!;
              if (available - claimedQty < wanted) {
                throw new PosError(
                  `Insufficient stock for "${productById.get(pid)?.name}". Available at ${branch.name}: ${Math.max(0, available - claimedQty)} (${claimedQty} reserved by sale(s) waiting for approval), requested: ${wanted}.`,
                  409
                );
              }
            }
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
            // Pending approval = no side effects: do not link/create
            // the draft catalogue product, do not register/reassign a
            // 'reserved' serial row, do not touch the purchase line.
            // The line stays unlinked (order_items.product_id NULL)
            // and approval performs the link + inventory registration
            // (applyPosSaleApproval). A rejected sale then leaves
            // nothing behind. The pending order row itself is the
            // reservation (uniqueness checked above).
            if (!pendingApproval) {
              if (!oh.product_id) {
                // Never block the till on a missing catalogue link:
                // auto-link by exact name, or create the product from
                // the purchase line. The house payable stays owed
                // until settled.
                await linkOtherHouseLine(conn, oh, {
                  createdBy: user.id,
                  stockStatus: 'Out of Stock',
                  // Record-only product from the till; admin publishes
                  // it from Edit Products if it should list on the
                  // website.
                  status: 'draft',
                });
              }
              const chosen = l.serialNumber
                ? ohSerials.find((x) => x.toUpperCase() === l.serialNumber!.toUpperCase()) || ohSerials[0]
                : ohSerials[0];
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
          // Variant adjustments resolve from product_option_values,
          // never from a client-sent price/adjustment.
          const variantQuery = variantRowsQuery(
            lines
              .filter((l) => !l.isOtherHouse && l.productId)
              .map((l) => ({ productId: l.productId!, variantValueIds: l.variantValueIds }))
          );
          const variantRows = variantQuery
            ? (await conn.query<any[]>(variantQuery.sql, variantQuery.params))[0]
            : [];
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
                // NULL while pending + unlinked; approval links it.
                productId: oh.product_id ? Number(oh.product_id) : null,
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
            let variant;
            try {
              variant = resolveVariant(
                { productId: l.productId!, variantValueIds: l.variantValueIds },
                variantRows,
                product.name
              );
            } catch (e: any) {
              throw new PosError(e.message, 409);
            }
            const basePrice = effectivePrice(
              product.selling_price,
              product.discount_price,
              product.special_price
            );
            // Adjustment rides on the effective base price, as on the
            // storefront; a Call-for-Price base stays unorderable even
            // with a positive adjustment.
            if (variant.variantValueIds.length && !(basePrice > 0)) {
              throw new PosError(
                `"${product.name}" is Call for Price — it has no selling price, so it cannot be sold at the counter. Set its price in Edit Products first, then retry. Nothing was sold.`
              );
            }
            const unitPrice = round2(basePrice + variant.adjustment);
            const unitCost = round2(Number(product.purchase_cost) || Number(product.avg_cost) || 0);
            return {
              isOtherHouse: false,
              ohId: null as number | null,
              serialId: serialRec ? Number(serialRec.id) : null,
              productId: product.id,
              productName: variant.label ? `${product.name} (${variant.label})` : product.name,
              sku:
                variant.skuSuffix && product.sku
                  ? `${product.sku}-${variant.skuSuffix}`
                  : product.sku,
              variantValueIds: variant.variantValueIds,
              variantAdjustment: variant.adjustment,
              variantLabel: variant.label,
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

          // Call-for-Price (selling price 0, no usable discount/
          // special) must never sell at ৳0: the cashier cannot invent
          // a price at the till, so set the product's price first.
          // Same for an other-house unit with no selling price/cost.
          for (const item of validatedItems) {
            if (!(item.unitPrice > 0)) {
              throw new PosError(
                `"${item.productName}" is Call for Price — it has no selling price, so it cannot be sold at the counter. Set its price in Edit Products first, then retry. Nothing was sold.`
              );
            }
          }

          const subtotal = round2(validatedItems.reduce((s, i) => s + i.totalPrice, 0));
          const cogsTotal = round2(validatedItems.reduce((s, i) => s + i.totalCost, 0));
          // Discount can never exceed the goods total; the receipt shows
          // the capped figure actually applied.
          const discount = round2(Math.min(requestedDiscount, subtotal));
          const grandTotal = round2(subtotal - discount + cleanTax);
          // Tax collected for the state is not profit.
          const grossProfit = round2(subtotal - discount - cogsTotal);

          // --- Customer (real phone only; placeholder stays anonymous) ---
          // Immediate sale: create/update the counter record now.
          // Pending sale: NO customer/address side effect — details
          // ride in approval_payload and ensurePosCustomer runs at
          // approval, so a rejected sale leaves no customer behind
          // and a pending one does not overwrite the saved record.
          const customerId = pendingApproval
            ? null
            : await ensurePosCustomer(conn, {
                name: cleanName,
                phone: cleanPhone,
                email: cleanEmail,
                address: cleanAddress,
              });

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
                      customer: {
                        name: cleanName, phone: cleanPhone,
                        email: cleanEmail, address: cleanAddress,
                      },
                      items: validatedItems.map((i: any) => ({
                        isOtherHouse: i.isOtherHouse, ohId: i.ohId, serialId: i.serialId || null,
                        productId: i.productId, serialNumber: i.serialNumber, quantity: i.quantity,
                        variantValueIds: i.variantValueIds || [],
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
                clip(item.sku || item.barcode || (item.productId ? `ID-${item.productId}` : `OH-${item.ohId}`), 100),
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
              // Fresh lock: ensureOtherHouseLineInventory may have
              // just added this unit to a (possibly duplicate) row.
              const ohRows = await lockInventoryRows(conn, branchId, [Number(item.productId)]);
              if (!(await deductInventoryRows(conn, ohRows.get(Number(item.productId)), 1))) {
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

          // One guarded decrement per product, aggregated quantity,
          // waterfalling across any duplicate rows so the quantity
          // leaves the pool exactly once. Rows are re-locked fresh:
          // an other-house deduction above may have touched the
          // same product's pool.
          const freshInventory = pendingApproval
            ? new Map()
            : await lockInventoryRows(conn, branchId, productIds);
          for (const pid of pendingApproval ? [] : productIds) {
            const wanted = qtyByProduct.get(pid)!;
            if (!(await deductInventoryRows(conn, freshInventory.get(pid), wanted))) {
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
