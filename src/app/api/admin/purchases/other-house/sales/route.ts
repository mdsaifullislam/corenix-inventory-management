import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi, isFeatureEnabled } from '@/lib/feature-guard';
import { query, withTransaction, type DbConnection } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getCurrentUser, canManagePurchases, canPurchaseProducts } from '@/lib/auth';
import {
  normName, deriveStatus, getInvoiceByNo, nextSaleInvoiceNo, applyInvoicePayment,
  expandSerialField, validateUnitSerials, ensurePartnerInvoiceTables, lockPartnerStock,
  PartnerStockError, PartnerPaymentError, roundMoney, validateInitialPaid,
} from '@/lib/partner-invoices';
import { ensureApprovalSchema, logApprovalEvent, needsApproval } from '@/lib/approvals';

// Always read fresh DB state (invoices change outside the app too, e.g. SQL scripts).
export const dynamic = 'force-dynamic';

// Partner-house SALES on the invoice-header model:
// partner_invoices (type='sale') is the money record; other_house_sales rows
// are its line items (invoice_id). Collections go through applyInvoicePayment.
//
// Stock model (see partner-invoices.ts): a partner purchase ALWAYS
// sits in regular branch inventory (quantity + 'available' serial,
// marker transaction), synced with the website or not — sync controls
// website display only, and a legacy addToInventory: false is ignored.
// Selling it here flips the serial to 'sold', deducts the inventory
// exactly once (marker row, so deleting the sale restores it), and
// flips the purchase line to 'sold' once every unit is gone. Only a
// legacy not-counted line (no catalogue product / pre-fix purchase)
// flips status only until it is counted.

const serialKey = (s: string) => s.trim().toLowerCase();

/**
 * Latest completed partner-sale time per serial (optionally excluding one
 * invoice). Times matter for buy-backs: a serial sold, then re-purchased on a
 * newer purchase line, is legitimately back in stock — only sales AFTER that
 * purchase line was created count against it.
 */
async function completedSaleSerialTimes(conn: DbConnection, excludeInvoiceId?: number): Promise<Map<string, number>> {
  const [rows] = excludeInvoiceId
    ? await conn.query<any[]>(
        `SELECT serial_number, quantity, created_at FROM other_house_sales
         WHERE status = 'completed' AND (invoice_id IS NULL OR invoice_id <> ?)`,
        [excludeInvoiceId]
      )
    : await conn.query<any[]>(
        `SELECT serial_number, quantity, created_at FROM other_house_sales WHERE status = 'completed'`
      );
  const sold = new Map<string, number>();
  for (const r of rows) {
    const at = new Date(r.created_at).getTime() || 0;
    for (const s of expandSerialField(r.serial_number, Number(r.quantity || 1))) {
      const key = serialKey(s);
      if (at > (sold.get(key) || 0)) sold.set(key, at);
    }
  }
  return sold;
}

/** Did this purchase line add regular inventory quantity (marker row)? */
async function inventoryCounted(conn: DbConnection, purchaseLineId: number): Promise<boolean> {
  const [rows] = await conn.query<any[]>(
    `SELECT id FROM inventory_transactions
     WHERE reference_type = 'other_house_purchase' AND reference_id = ? LIMIT 1`,
    [purchaseLineId]
  );
  return rows.length > 0;
}

async function deductInventory(
  conn: DbConnection,
  productId: number,
  branchId: number,
  qty: number,
  saleLineId: number,
  unitCost: number,
  userId: number,
  serial: string
) {
  const [invRows] = await conn.query<any[]>(
    `SELECT quantity, reserved_qty FROM inventory WHERE product_id = ? AND branch_id = ? FOR UPDATE`,
    [productId, branchId]
  );
  const available = invRows.length ? Number(invRows[0].quantity) - Number(invRows[0].reserved_qty || 0) : 0;
  if (available < qty) {
    throw new PartnerStockError(409, `Serial number ${serial}: only ${Math.max(0, available)} unit(s) in regular inventory at this branch, cannot deduct ${qty}.`);
  }
  await conn.query(
    `UPDATE inventory SET quantity = quantity - ?, updated_at = NOW() WHERE product_id = ? AND branch_id = ?`,
    [qty, productId, branchId]
  );
  await conn.query(
    `INSERT INTO inventory_transactions (product_id, branch_id, transaction_type, quantity, reference_type, reference_id, unit_cost, notes, created_by)
     VALUES (?, ?, 'sale', ?, 'other_house_sale', ?, ?, ?, ?)`,
    [productId, branchId, -qty, saleLineId, unitCost, `Sold to partner house - SN: ${serial}`, userId]
  );
}

export async function GET(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canPurchaseProducts(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    await ensurePartnerInvoiceTables();
    // Own-stock serial picker: available registry serials for one product
    // at one branch (selling our own inventory to a house).
    const productIdParam = Number(new URL(req.url).searchParams.get('product_id'));
    const branchIdParam = Number(new URL(req.url).searchParams.get('branch_id'));
    if (productIdParam > 0) {
      const serials = await query<any[]>(
        `SELECT serial_number, branch_id FROM product_serials
         WHERE product_id = ? AND status = 'available' ${branchIdParam > 0 ? 'AND branch_id = ?' : ''}
         ORDER BY serial_number LIMIT 500`,
        branchIdParam > 0 ? [productIdParam, branchIdParam] : [productIdParam]
      );
      return NextResponse.json({ success: true, serials: serials || [] });
    }
    const invoices = await query<any[]>(
      `SELECT * FROM partner_invoices WHERE type = 'sale' ORDER BY created_at DESC, id DESC`
    );
    const lines = await query<any[]>(
      `SELECT * FROM other_house_sales WHERE invoice_id IS NOT NULL ORDER BY id ASC`
    );
    const byInvoice = new Map<number, any[]>();
    for (const l of lines || []) {
      if (!byInvoice.has(l.invoice_id)) byInvoice.set(l.invoice_id, []);
      byInvoice.get(l.invoice_id)!.push(l);
    }
    const withLines = (invoices || []).map((inv: any) => ({
      ...inv,
      lines: byInvoice.get(inv.id) || [],
      line_count: (byInvoice.get(inv.id) || []).length,
    }));

    // Stock available to sell, ONE ENTRY PER REMAINING UNIT: a purchase line
    // holds quantity + a serial list, and units already sold (partner sale,
    // or a registry serial flipped to 'sold' by POS) must not be offered
    // again. Previously the whole line was one picker entry whose
    // serial_number was the comma-joined list, so picking it sold every unit
    // on the line for one unit's price.
    const stockLines = await query<any[]>(
      `SELECT id, invoice_no, product_id, product_name, product_brand, product_category, product_model,
              serial_number, quantity, unit_cost, selling_price, branch_id, house_name, created_at
       FROM other_house_purchases WHERE status = 'in_stock' ORDER BY created_at DESC`
    );
    const soldRows = await query<any[]>(
      `SELECT serial_number, quantity, created_at FROM other_house_sales WHERE status = 'completed'`
    );
    // Latest partner-sale time per serial; a sale predating the purchase line
    // is a previous life of a bought-back unit, not a claim on this one.
    const soldAt = new Map<string, number>();
    for (const r of soldRows || []) {
      const at = new Date(r.created_at).getTime() || 0;
      for (const s of expandSerialField(r.serial_number, Number(r.quantity || 1))) {
        const key = serialKey(s);
        if (at > (soldAt.get(key) || 0)) soldAt.set(key, at);
      }
    }
    const registrySoldSerials = new Set<string>();
    const lineSerials = (stockLines || []).flatMap((l: any) =>
      expandSerialField(l.serial_number, Number(l.quantity || 1))
    );
    if (lineSerials.length) {
      const registrySold = await query<any[]>(
        `SELECT serial_number FROM product_serials
         WHERE status = 'sold' AND lower(serial_number) IN (${lineSerials.map(() => 'lower(?)').join(',')})`,
        lineSerials
      );
      for (const r of registrySold || []) registrySoldSerials.add(serialKey(r.serial_number));
    }
    const stock: any[] = [];
    for (const l of stockLines || []) {
      const lineCreated = new Date(l.created_at).getTime() || 0;
      for (const s of expandSerialField(l.serial_number, Number(l.quantity || 1))) {
        if (registrySoldSerials.has(serialKey(s))) continue;
        if ((soldAt.get(serialKey(s)) || 0) > lineCreated) continue;
        stock.push({
          ...l,
          id: `${l.id}:${s}`,
          purchase_line_id: l.id,
          serial_number: s,
          quantity: 1,
        });
      }
    }
    const branches = await query<any[]>(`SELECT id, name, code FROM branches WHERE is_active = 1 ORDER BY id`);
    return NextResponse.json({ success: true, invoices: withLines, stock, branches: branches || [] });
  } catch (error: any) {
    console.error('Fetch other house sales error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch sales' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canPurchaseProducts(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const body = await req.json();
    const houseName = normName(body.houseName);
    const branchId = Number(body.branchId);
    const rawItems = Array.isArray(body.items) && body.items.length > 0 ? body.items : [body];
    const items = rawItems.map((it: any) => ({
      productId: it.productId != null && it.productId !== '' ? Number(it.productId) : null,
      productName: String(it.productName || '').trim(),
      productBrand: it.productBrand?.trim() || null,
      productCategory: it.productCategory?.trim() || null,
      productModel: it.productModel?.trim() || null,
      serialNumber: String(it.serialNumber || '').trim(),
      serialNumbers: Array.isArray(it.serialNumbers) ? it.serialNumbers.map((s: any) => String(s ?? '')) : [],
      quantity: Number(it.quantity ?? 1),
      costPrice: roundMoney(Number(it.costPrice ?? 0)),
      unitPrice: roundMoney(Number(it.unitPrice ?? 0)),
      warrantyPeriod: it.warrantyPeriod?.trim() || '1 Year Official Warranty',
      serials: [] as string[],
    }));

    if (!houseName) return NextResponse.json({ success: false, error: 'Partner house is required.' }, { status: 400 });
    if (!Number.isInteger(branchId) || branchId <= 0) {
      return NextResponse.json({ success: false, error: 'A valid branch is required.' }, { status: 400 });
    }
    const seenSerials = new Set<string>();
    for (const it of items) {
      if (!it.productName) return NextResponse.json({ success: false, error: 'Every product needs a name.' }, { status: 400 });
      if (it.productId != null && (!Number.isInteger(it.productId) || it.productId <= 0)) {
        return NextResponse.json({ success: false, error: `Invalid product for "${it.productName}".` }, { status: 400 });
      }
      if (!Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 500) {
        return NextResponse.json({ success: false, error: `Quantity for "${it.productName}" must be a whole number between 1 and 500.` }, { status: 400 });
      }
      if (!Number.isFinite(it.unitPrice) || it.unitPrice < 0) {
        return NextResponse.json({ success: false, error: `Sale price for "${it.productName}" cannot be negative.` }, { status: 400 });
      }
      if (!Number.isFinite(it.costPrice) || it.costPrice < 0) {
        return NextResponse.json({ success: false, error: `Cost price for "${it.productName}" cannot be negative.` }, { status: 400 });
      }
      const checked = validateUnitSerials(it.serialNumber, it.serialNumbers, it.quantity);
      if ('error' in checked) {
        return NextResponse.json({ success: false, error: `"${it.productName}": ${checked.error}` }, { status: 400 });
      }
      it.serials = checked.serials;
      for (const s of it.serials) {
        if (seenSerials.has(serialKey(s))) {
          return NextResponse.json({ success: false, error: `Serial number ${s} appears more than once on this invoice.` }, { status: 400 });
        }
        seenSerials.add(serialKey(s));
      }
    }
    const paidInput = body.paidAmount != null && body.paidAmount !== '' ? Number(body.paidAmount) : 0;
    if (!Number.isFinite(paidInput) || paidInput < 0) {
      return NextResponse.json({ success: false, error: 'Collected amount cannot be negative.' }, { status: 400 });
    }

    const isLend = body.isLend !== false;
    // Header total = sum of rounded line totals, so header, lines and the
    // initial collection log foot to the paisa. Collected above the total
    // is rejected (validateInitialPaid), never silently capped.
    const invoiceTotal = roundMoney(
      items.reduce((s: number, it: any) => s + roundMoney(it.unitPrice * it.quantity), 0)
    );
    const initialMoney = validateInitialPaid(invoiceTotal, paidInput, { isLend, label: 'Collected amount' });
    const initialPaid = initialMoney.paid_amount;

    await ensurePartnerInvoiceTables();
    await ensureApprovalSchema();
    // Non-admin sell-to-house waits for Sales approval: invoice + lines
    // saved pending, no serial flip / inventory deduct / ledger entry.
    const pendingApproval = needsApproval(user) && (await isFeatureEnabled('approvals')); // approvals toggle off: apply immediately
    const result = await withTransaction(async (conn) => {
      // Serialise stock mutations; a double-submit then finds its serials
      // already sold and is rejected instead of selling them twice.
      await lockPartnerStock(conn);

      const [branchRows] = await conn.query<any[]>(
        `SELECT id FROM branches WHERE id = ? AND is_active = 1`, [branchId]
      );
      if (!branchRows.length) throw new PartnerStockError(400, 'Selected branch does not exist or is inactive.');

      const [houseRows] = await conn.query<any[]>(
        `SELECT name FROM partner_houses
         WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = lower(?) ORDER BY id LIMIT 1`,
        [houseName]
      );
      if (!houseRows.length) {
        throw new PartnerStockError(400, `Partner house "${houseName}" is not registered. Add it under Partner Houses first.`);
      }
      const canonicalHouse = houseRows[0].name;

      // Resolve every unit to its source: an in-stock partner purchase line,
      // or own regular stock (available registry serial). Unknown or
      // already-sold serials are rejected — no phantom sales.
      const [inStockLines] = await conn.query<any[]>(
        `SELECT * FROM other_house_purchases WHERE status = 'in_stock' ORDER BY id FOR UPDATE`
      );
      const sourceBySerial = new Map<string, any>();
      for (const l of inStockLines) {
        for (const s of expandSerialField(l.serial_number, Number(l.quantity || 1))) {
          const key = serialKey(s);
          if (sourceBySerial.has(key) && sourceBySerial.get(key).id !== l.id) {
            throw new PartnerStockError(409, `Serial number ${s} exists on more than one in-stock partner line. Resolve the duplicate before selling it.`);
          }
          sourceBySerial.set(key, l);
        }
      }
      const alreadySoldAt = await completedSaleSerialTimes(conn);
      const allSerials = items.flatMap((it: any) => it.serials);
      const [registry] = await conn.query<any[]>(
        `SELECT * FROM product_serials
         WHERE lower(serial_number) IN (${allSerials.map(() => 'lower(?)').join(',')}) FOR UPDATE`,
        allSerials
      );
      const registryBySerial = new Map<string, any>(registry.map((r: any) => [serialKey(r.serial_number), r]));

      type Unit = { serial: string; source: any | null; registryRow: any | null; productId: number | null; deductProductId: number | null };
      const unitsByItem: Unit[][] = [];
      for (const it of items) {
        const units: Unit[] = [];
        for (const serial of it.serials) {
          const key = serialKey(serial);
          const source = sourceBySerial.get(key) || null;
          const reg = registryBySerial.get(key) || null;
          // A completed partner sale after the source purchase line was
          // created means this unit already went. An older sale is a
          // previous life of a bought-back unit; an 'available' registry
          // serial is likewise back in own stock.
          const soldAt = alreadySoldAt.get(key) || 0;
          if (soldAt && ((source && soldAt > (new Date(source.created_at).getTime() || 0)) || (!source && reg?.status !== 'available'))) {
            throw new PartnerStockError(409, `Serial number ${serial} has already been sold to a partner house.`);
          }
          if (source) {
            if (Number(source.branch_id) !== branchId) {
              throw new PartnerStockError(409, `Serial number ${serial} is in partner stock at a different branch. Sell it from that branch.`);
            }
            if (it.productId && source.product_id && Number(source.product_id) !== it.productId) {
              throw new PartnerStockError(400, `Serial number ${serial} belongs to a different product than "${it.productName}".`);
            }
            // A registry row for a different product is a collision;
            // never flip/deduct against another product's serial.
            const ownReg = reg && (!source.product_id || Number(reg.product_id) === Number(source.product_id)) ? reg : null;
            if (ownReg && ownReg.status === 'sold') {
              throw new PartnerStockError(409, `Serial number ${serial} is already marked sold.`);
            }
            if (ownReg && ownReg.status !== 'reserved' && ownReg.status !== 'available') {
              throw new PartnerStockError(409, `Serial number ${serial} is ${ownReg.status} and cannot be sold.`);
            }
            const counted = source.product_id ? await inventoryCounted(conn, source.id) : false;
            units.push({
              serial,
              source,
              registryRow: ownReg,
              productId: it.productId || source.product_id || null,
              deductProductId: counted ? Number(source.product_id) : null,
            });
          } else if (reg) {
            // Own regular stock being sold to the house.
            if (reg.status !== 'available') {
              throw new PartnerStockError(409, `Serial number ${serial} is ${reg.status} and cannot be sold.`);
            }
            if (Number(reg.branch_id) !== branchId) {
              throw new PartnerStockError(409, `Serial number ${serial} is in stock at a different branch. Sell it from that branch.`);
            }
            if (it.productId && Number(reg.product_id) !== it.productId) {
              throw new PartnerStockError(400, `Serial number ${serial} belongs to a different product than "${it.productName}".`);
            }
            units.push({ serial, source: null, registryRow: reg, productId: it.productId || reg.product_id, deductProductId: Number(reg.product_id) });
          } else {
            throw new PartnerStockError(400, `Serial number ${serial} was not found in partner stock or regular stock at this branch.`);
          }
        }
        const productIds = new Set(units.map((u) => u.productId).filter(Boolean));
        if (productIds.size > 1) {
          throw new PartnerStockError(400, `"${it.productName}" mixes serials from different products — split it into separate lines.`);
        }
        if (!it.productId && productIds.size === 1) it.productId = [...productIds][0] as number;
        if (!it.costPrice && units.every((u) => u.source) && new Set(units.map((u) => u.source.id)).size === 1) {
          it.costPrice = roundMoney(Number(units[0].source.unit_cost || 0));
        }
        unitsByItem.push(units);
      }

      const invoiceNo = await nextSaleInvoiceNo();
      const [headerResult] = await conn.query<any>(
        `INSERT INTO partner_invoices (invoice_no, type, house_name, house_contact, house_phone, house_address, branch_id, total_amount, paid_amount, due_amount, is_lend, payment_status, payment_method, payment_reference, notes, created_by, approval_status, approval_kind, approval_requested_by, approval_payload)
         VALUES (?, 'sale', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          invoiceNo, canonicalHouse,
          body.houseContact?.trim() || null, body.housePhone?.trim() || null, body.houseAddress?.trim() || null,
          branchId, invoiceTotal, initialPaid, initialMoney.due_amount,
          isLend ? 1 : 0, initialMoney.payment_status,
          initialPaid > 0 ? (body.paymentMethod || 'Cash') : null,
          body.paymentReference?.trim() || null,
          body.notes?.trim() || null, user.id,
          pendingApproval ? 'pending' : 'approved',
          pendingApproval ? 'partner_sale' : null,
          pendingApproval ? user.id : null,
          pendingApproval ? JSON.stringify({ paymentNotes: body.paymentNotes?.trim() || null, receivedByName: body.receivedByName?.trim() || null }) : null,
        ]
      );
      const invoiceId = headerResult?.insertId;
      if (!invoiceId) throw new PartnerStockError(500, 'Failed to create the invoice. Please try again.');

      let remainingPaid = initialPaid;
      const insertedIds: number[] = [];
      const touchedSources = new Map<number, any>();
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        const lineTotal = roundMoney(it.unitPrice * it.quantity);
        const linePaid = roundMoney(Math.min(remainingPaid, lineTotal));
        remainingPaid = roundMoney(remainingPaid - linePaid);
        const lineDue = roundMoney(lineTotal - linePaid);
        // other_house_sales.invoice_no carries a unique index from the old
        // one-line-per-invoice schema; suffix multi-line invoices per line.
        const lineInvoiceNo = items.length > 1 ? `${invoiceNo}-${idx + 1}` : invoiceNo;
        const [insertResult] = await conn.query<any>(
          `INSERT INTO other_house_sales (
            invoice_no, invoice_id, house_name, house_contact, house_phone, house_address,
            branch_id, product_id, product_name, product_brand, product_category, product_model,
            serial_number, quantity, cost_price, unit_price, total_amount, warranty_period,
            is_lend, payment_status, paid_amount, due_amount,
            payment_method, payment_reference, paid_at, received_by_name, payment_notes,
            status, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            lineInvoiceNo, invoiceId, canonicalHouse,
            body.houseContact?.trim() || null, body.housePhone?.trim() || null, body.houseAddress?.trim() || null,
            branchId, it.productId, it.productName, it.productBrand, it.productCategory, it.productModel,
            it.serials.join(', '), it.quantity, it.costPrice, it.unitPrice, lineTotal, it.warrantyPeriod,
            isLend ? 1 : 0, deriveStatus(linePaid, lineDue), linePaid, lineDue,
            linePaid > 0 ? (body.paymentMethod || 'Cash') : null,
            body.paymentReference?.trim() || null,
            linePaid > 0 ? new Date() : null,
            body.receivedByName?.trim() || user.name || 'Manager',
            body.paymentNotes?.trim() || null,
            pendingApproval ? 'cancelled' : 'completed',
            body.notes?.trim() || null, user.id,
          ]
        );
        if (!insertResult?.insertId) {
          throw new PartnerStockError(500, 'Failed to save every product on this invoice — nothing was recorded. Please try again.');
        }
        const saleLineId = insertResult.insertId;
        insertedIds.push(saleLineId);

        for (const unit of pendingApproval ? [] : unitsByItem[idx]) {
          if (unit.registryRow) {
            const [flip] = await conn.query<any>(
              `UPDATE product_serials SET status = 'sold', sold_at = NOW(), updated_at = NOW()
               WHERE id = ? AND status IN ('reserved', 'available')`,
              [unit.registryRow.id]
            );
            if (!flip?.affectedRows) {
              throw new PartnerStockError(409, `Serial number ${unit.serial} is no longer available to sell.`);
            }
          }
          if (unit.deductProductId) {
            await deductInventory(conn, unit.deductProductId, branchId, 1, saleLineId, it.costPrice, user.id, unit.serial);
          }
          if (unit.source) touchedSources.set(unit.source.id, unit.source);
        }
      }

      // Flip a purchase line to 'sold' only when its last remaining unit
      // goes; partial sales keep it 'in_stock' with the picker offering
      // just the units left.
      const soldInThisSale = new Set<string>(allSerials.map(serialKey));
      for (const source of pendingApproval ? [] : touchedSources.values()) {
        const sourceCreated = new Date(source.created_at).getTime() || 0;
        const remaining = expandSerialField(source.serial_number, Number(source.quantity || 1))
          .filter((s) => !soldInThisSale.has(serialKey(s)) && (alreadySoldAt.get(serialKey(s)) || 0) <= sourceCreated);
        if (remaining.length === 0) {
          await conn.query(
            `UPDATE other_house_purchases SET status = 'sold', updated_at = NOW() WHERE id = ? AND status = 'in_stock'`,
            [source.id]
          );
        }
      }

      if (initialPaid > 0 && !pendingApproval) {
        await conn.query(
          `INSERT INTO partner_house_payments (house_name, branch_id, type, sale_id, invoice_id, reference_no, product_name, serial_number, amount, payment_method, payment_reference, notes, received_by_name, recorded_by, created_at)
           VALUES (?, ?, 'sale_collection', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          [
            canonicalHouse, branchId, insertedIds[0], invoiceId, invoiceNo,
            items.length > 1 ? `${items[0].productName} +${items.length - 1} more items` : items[0].productName,
            items[0].serials[0], initialPaid, body.paymentMethod || 'Cash',
            body.paymentReference?.trim() || null, body.paymentNotes?.trim() || null,
            body.receivedByName?.trim() || user.name || 'Manager', user.id,
          ]
        );
      }
      return { invoiceId, invoiceNo, canonicalHouse };
    });

    if (pendingApproval) {
      await logApprovalEvent(null, {
        kind: 'partner_sale', recordId: result.invoiceId, reference: result.invoiceNo,
        action: 'requested', actorId: user.id, actorName: user.name,
        note: `Sell to ${result.canonicalHouse}`,
      });
    }
    await logAudit({ module: 'purchases', action: pendingApproval ? 'other_house_sale_approval_requested' : 'other_house_sale_created', recordId: result.invoiceId, newData: { invoiceNo: result.invoiceNo, houseName: result.canonicalHouse, items: items.length, totalAmount: invoiceTotal, summary: `${pendingApproval ? 'Sale waiting approval' : 'Sold'} ${items.map((it: any) => `${it.productName} ×${it.quantity}`).join(', ')} to ${result.canonicalHouse} (${result.invoiceNo})` } });
    return NextResponse.json({
      success: true,
      pendingApproval,
      approvalStatus: pendingApproval ? 'pending' : 'approved',
      message: pendingApproval
        ? `Sale ${result.invoiceNo} saved — waiting for Sales approval. Stock and ledger update after approval.`
        : items.length > 1 ? `Sale invoice ${result.invoiceNo} recorded with ${items.length} products` : 'Sale recorded successfully',
      id: result.invoiceId, invoiceNo: result.invoiceNo,
    });
  } catch (error: any) {
    if (error instanceof PartnerStockError || error instanceof PartnerPaymentError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Create other house sale error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to record sale' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canManagePurchases(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const body = await req.json();
    if (body.action !== 'collect_payment') {
      return NextResponse.json({ success: false, error: 'Invalid action specified.' }, { status: 400 });
    }
    const invoiceNo = body.invoiceNo;
    if (!invoiceNo) return NextResponse.json({ success: false, error: 'Invoice number is required.' }, { status: 400 });
    const invoice = await getInvoiceByNo(invoiceNo);
    if (!invoice || invoice.type !== 'sale') return NextResponse.json({ success: false, error: 'Sale invoice not found.' }, { status: 404 });

    const amount = Number(body.amount) || 0;
    if (amount <= 0) return NextResponse.json({ success: false, error: 'Collection amount must be greater than zero.' }, { status: 400 });
    // Derived due (total - paid); applyInvoicePayment re-checks under lock.
    const dueNow = Math.max(0, Number(invoice.total_amount) - Number(invoice.paid_amount));
    if (amount > dueNow + 0.005) {
      return NextResponse.json({ success: false, error: `Amount exceeds the invoice due of ${dueNow.toFixed(2)}.` }, { status: 400 });
    }

    const result = await applyInvoicePayment({
      invoice, amount, kind: 'sale_collection',
      paymentMethod: body.paymentMethod || 'Cash',
      paymentReference: body.paymentReference?.trim() || null,
      notes: body.notes?.trim() || null,
      actorName: body.receivedByName?.trim() || user.name || 'Manager', actorId: user.id,
    });
    await logAudit({ module: 'purchases', action: 'other_house_sale_collected', recordId: invoice.id, newData: { invoiceNo, amount } });
    return NextResponse.json({ success: true, message: 'Collection recorded', ...result });
  } catch (error: any) {
    if (error instanceof PartnerPaymentError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Collect other house sale error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to collect payment' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canManagePurchases(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    const invoiceNo = new URL(req.url).searchParams.get('invoice_no') || '';
    if (!invoiceNo) return NextResponse.json({ success: false, error: 'Invoice number is required.' }, { status: 400 });

    await ensurePartnerInvoiceTables();
    const outcome = await withTransaction(async (conn) => {
      await lockPartnerStock(conn);
      const [invRows] = await conn.query<any[]>(
        `SELECT * FROM partner_invoices WHERE invoice_no = ? FOR UPDATE`, [invoiceNo]
      );
      const invoice = invRows[0];
      if (!invoice || invoice.type !== 'sale') throw new PartnerStockError(404, 'Sale invoice not found.');

      const [lines] = await conn.query<any[]>(
        `SELECT * FROM other_house_sales WHERE invoice_id = ? ORDER BY id FOR UPDATE`, [invoice.id]
      );
      const otherSoldAt = await completedSaleSerialTimes(conn, invoice.id);
      let skipped = 0;

      for (const line of lines) {
        if (line.status !== 'completed') continue;
        const serials = expandSerialField(line.serial_number, Number(line.quantity || 1));

        // Inventory this sale deducted, per its marker rows (new model).
        const [txRows] = await conn.query<any[]>(
          `SELECT product_id, branch_id, quantity FROM inventory_transactions
           WHERE reference_type = 'other_house_sale' AND reference_id = ? FOR UPDATE`,
          [line.id]
        );
        const deductedByProduct = new Map<string, { productId: number; branchId: number; qty: number }>();
        for (const t of txRows) {
          const k = `${t.product_id}:${t.branch_id}`;
          const cur = deductedByProduct.get(k) || { productId: t.product_id, branchId: t.branch_id, qty: 0 };
          cur.qty += Math.abs(Number(t.quantity || 0));
          deductedByProduct.set(k, cur);
        }

        let restoredUnits = 0;
        for (const serial of serials) {
          // Latest purchase line holding this serial (buy-backs create a
          // newer one; older sales against it don't claim this unit).
          const [sourceRows] = await conn.query<any[]>(
            `SELECT * FROM other_house_purchases
             WHERE branch_id = ? AND status IN ('in_stock', 'sold') ORDER BY id DESC FOR UPDATE`,
            [line.branch_id]
          );
          const source = sourceRows.find((l: any) =>
            expandSerialField(l.serial_number, Number(l.quantity || 1)).some((s) => serialKey(s) === serialKey(serial))
          );
          // Another completed partner sale (after that purchase) or a POS
          // order also claims this unit (legacy double-sell): deleting this
          // invoice must not resurrect it into stock.
          const [posRows] = await conn.query<any[]>(
            `SELECT oi.id FROM order_items oi JOIN orders o ON o.id = oi.order_id
             WHERE lower(oi.serial_number) = lower(?) AND o.order_status <> 'cancelled'
               AND o.created_at > ? LIMIT 1`,
            [serial, source?.created_at || new Date(0)]
          );
          const otherSold = otherSoldAt.get(serialKey(serial)) || 0;
          const claimedByOtherSale = otherSold > 0 && (!source || otherSold > (new Date(source.created_at).getTime() || 0));
          if (claimedByOtherSale || posRows.length) {
            skipped++;
            continue;
          }
          restoredUnits++;
          const [regRows] = await conn.query<any[]>(
            `SELECT * FROM product_serials WHERE lower(serial_number) = lower(?) FOR UPDATE`, [serial]
          );
          const reg = regRows[0] || null;
          const counted = source?.product_id ? await inventoryCounted(conn, source.id) : false;
          // Inventory was deducted for this unit if: marker rows exist
          // (handled per line below), or it was an own-stock / counted
          // partner unit sold under code that wrote no sale marker.
          const deductedWithoutMarker = txRows.length === 0 && (!source || counted);

          if (reg && reg.status === 'sold') {
            const restoreStatus = source && !counted && txRows.length === 0 ? 'reserved' : 'available';
            await conn.query(
              `UPDATE product_serials SET status = ?, sold_at = NULL, updated_at = NOW() WHERE id = ? AND status = 'sold'`,
              [restoreStatus, reg.id]
            );
          } else if (!reg && source?.product_id) {
            await conn.query(
              `INSERT INTO product_serials (product_id, branch_id, serial_number, status)
               VALUES (?, ?, ?, 'reserved') ON CONFLICT (serial_number) DO NOTHING`,
              [source.product_id, line.branch_id, serial]
            );
          }
          if (deductedWithoutMarker) {
            const productId = reg?.product_id || source?.product_id || line.product_id;
            if (productId) {
              await conn.query(
                `INSERT INTO inventory (product_id, branch_id, quantity) VALUES (?, ?, 1)
                 ON CONFLICT (product_id, branch_id) DO UPDATE SET quantity = inventory.quantity + 1, updated_at = NOW()`,
                [productId, line.branch_id]
              );
            }
          }
          if (source && source.status === 'sold') {
            await conn.query(
              `UPDATE other_house_purchases SET status = 'in_stock', updated_at = NOW() WHERE id = ? AND status = 'sold'`,
              [source.id]
            );
          }
        }

        // Restore marker-row deductions in proportion to units restored.
        if (txRows.length && restoredUnits > 0) {
          const fraction = serials.length ? restoredUnits / serials.length : 0;
          for (const d of deductedByProduct.values()) {
            const qty = Math.round(d.qty * fraction);
            if (qty > 0) {
              await conn.query(
                `INSERT INTO inventory (product_id, branch_id, quantity) VALUES (?, ?, ?)
                 ON CONFLICT (product_id, branch_id) DO UPDATE SET quantity = inventory.quantity + EXCLUDED.quantity, updated_at = NOW()`,
                [d.productId, d.branchId, qty]
              );
            }
          }
          await conn.query(
            `DELETE FROM inventory_transactions WHERE reference_type = 'other_house_sale' AND reference_id = ?`,
            [line.id]
          );
        }
      }

      await conn.query(`DELETE FROM partner_house_payments WHERE invoice_id = ?`, [invoice.id]);
      await conn.query(`DELETE FROM other_house_sales WHERE invoice_id = ?`, [invoice.id]);
      await conn.query(`DELETE FROM partner_invoices WHERE id = ?`, [invoice.id]);
      return { invoiceId: invoice.id, skipped };
    });

    await logAudit({ module: 'purchases', action: 'other_house_sale_deleted', recordId: outcome.invoiceId, oldData: { invoiceNo } });
    return NextResponse.json({
      success: true,
      message: outcome.skipped
        ? `Sale invoice ${invoiceNo} deleted. ${outcome.skipped} serial(s) were also claimed by another sale/order and were not restored to stock.`
        : `Sale invoice ${invoiceNo} deleted. Serial numbers restored to stock.`,
    });
  } catch (error: any) {
    if (error instanceof PartnerStockError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Delete other house sale error:', error);
    return NextResponse.json({ success: false, error: 'Failed to delete sale invoice' }, { status: 500 });
  }
}
