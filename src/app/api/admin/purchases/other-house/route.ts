import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi, isFeatureEnabled } from '@/lib/feature-guard';
import { query, withTransaction } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import { getCurrentUser, canManagePurchases, canPurchaseProducts } from '@/lib/auth';
import { ensureApprovalSchema, logApprovalEvent, needsApproval } from '@/lib/approvals';
import {
  normName, deriveStatus, getInvoiceByNo, nextPurchaseInvoiceNo, applyInvoicePayment,
  expandSerialField, registerPurchaseSerials, unregisterPurchaseSerials,
  validateUnitSerials, ensurePartnerInvoiceTables, lockPartnerStock, PartnerStockError, addPurchaseInventory,
  ensureCatalogueProduct,
  PartnerPaymentError, roundMoney, validateInitialPaid,
} from '@/lib/partner-invoices';

// Always read fresh DB state (invoices change outside the app too, e.g. SQL scripts).
export const dynamic = 'force-dynamic';

// Partner-house PURCHASES on the invoice-header model:
// partner_invoices (type='purchase') is the money record; other_house_purchases
// rows are its line items (invoice_id). Payments go through applyInvoicePayment.
//
// Stock model (see partner-invoices.ts): a catalogue-linked purchase
// ALWAYS updates internal inventory — branch quantity + 'available'
// serials (marker transaction), so stock qty / stock report update
// immediately and the unit sells once as regular stock — regardless of
// the product's sync toggle, which only controls website display.
// A line with no catalogue pick auto-links by exact name or creates the
// product, so it counts the same way. Only `addToInventory: false` keeps
// the unit on the invoice line only (serials 'reserved'). Payable/ledger
// tracking is identical either way.

export async function GET() {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canPurchaseProducts(user)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });

    await ensureApprovalSchema();
    const invoices = await query<any[]>(
      `SELECT * FROM partner_invoices WHERE type = 'purchase' ORDER BY created_at DESC, id DESC`
    );
    const lines = await query<any[]>(
      `SELECT * FROM other_house_purchases WHERE invoice_id IS NOT NULL ORDER BY id ASC`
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
    const branches = await query<any[]>(`SELECT id, name, code FROM branches WHERE is_active = 1 ORDER BY id`);
    return NextResponse.json({ success: true, invoices: withLines, branches: branches || [] });
  } catch (error: any) {
    console.error('Fetch other house purchases error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch purchases' }, { status: 500 });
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
      unitCost: roundMoney(Number(it.unitCost ?? 0)),
      sellingPrice: it.sellingPrice != null && it.sellingPrice !== '' ? roundMoney(Number(it.sellingPrice)) : null,
      warrantyPeriod: it.warrantyPeriod?.trim() || '1 Year Official Warranty',
      serials: [] as string[],
    }));

    if (!houseName) return NextResponse.json({ success: false, error: 'Partner house is required.' }, { status: 400 });
    if (!Number.isInteger(branchId) || branchId <= 0) {
      return NextResponse.json({ success: false, error: 'A valid branch is required.' }, { status: 400 });
    }
    const seenSerials = new Map<string, string>();
    for (const it of items) {
      if (!it.productName) return NextResponse.json({ success: false, error: 'Every product needs a name.' }, { status: 400 });
      if (it.productId != null && (!Number.isInteger(it.productId) || it.productId <= 0)) {
        return NextResponse.json({ success: false, error: `Invalid product for "${it.productName}".` }, { status: 400 });
      }
      if (!Number.isInteger(it.quantity) || it.quantity < 1 || it.quantity > 500) {
        return NextResponse.json({ success: false, error: `Quantity for "${it.productName}" must be a whole number between 1 and 500.` }, { status: 400 });
      }
      if (!Number.isFinite(it.unitCost) || it.unitCost < 0) {
        return NextResponse.json({ success: false, error: `Unit cost for "${it.productName}" cannot be negative.` }, { status: 400 });
      }
      if (it.sellingPrice != null && (!Number.isFinite(it.sellingPrice) || it.sellingPrice < 0)) {
        return NextResponse.json({ success: false, error: `Selling price for "${it.productName}" cannot be negative.` }, { status: 400 });
      }
      const checked = validateUnitSerials(it.serialNumber, it.serialNumbers, it.quantity);
      if ('error' in checked) {
        return NextResponse.json({ success: false, error: `"${it.productName}": ${checked.error}` }, { status: 400 });
      }
      it.serials = checked.serials;
      for (const s of it.serials) {
        const key = s.toLowerCase();
        if (seenSerials.has(key)) {
          return NextResponse.json({ success: false, error: `Serial number ${s} appears more than once on this invoice.` }, { status: 400 });
        }
        seenSerials.set(key, s);
      }
    }
    const paidInput = body.paidAmount != null && body.paidAmount !== '' ? Number(body.paidAmount) : 0;
    if (!Number.isFinite(paidInput) || paidInput < 0) {
      return NextResponse.json({ success: false, error: 'Paid amount cannot be negative.' }, { status: 400 });
    }

    const addToInventory = body.addToInventory !== false;
    const isLend = body.isLend !== false;
    // Header total = sum of rounded line totals, so header, lines and the
    // initial payment log foot to the paisa. Paid above the total is
    // rejected (validateInitialPaid), never silently capped.
    const invoiceTotal = roundMoney(
      items.reduce((s: number, it: any) => s + roundMoney(it.unitCost * it.quantity), 0)
    );
    const initialMoney = validateInitialPaid(invoiceTotal, paidInput, { isLend, label: 'Paid amount' });
    const initialPaid = initialMoney.paid_amount;

    await ensureApprovalSchema();
    const pendingApproval = needsApproval(user) && (await isFeatureEnabled('approvals')); // approvals toggle off: apply immediately
    const result = await withTransaction(async (conn) => {
      // Serialise stock mutations: invoice numbering, duplicate-serial checks
      // and inserts below cannot interleave with another purchase/sale/delete.
      // This is also the double-submit guard — a repeat submit finds its
      // serials already in stock and is rejected as a duplicate.
      await lockPartnerStock(conn);

      const [branchRows] = await conn.query<any[]>(
        `SELECT id, name FROM branches WHERE id = ? AND is_active = 1`, [branchId]
      );
      if (!branchRows.length) throw new PartnerStockError(400, 'Selected branch does not exist or is inactive.');

      // House must be registered (the form registers new houses first); the
      // registered spelling becomes canonical so ledgers don't split on case.
      const [houseRows] = await conn.query<any[]>(
        `SELECT name FROM partner_houses
         WHERE lower(regexp_replace(name, '\\s+', ' ', 'g')) = lower(?) ORDER BY id LIMIT 1`,
        [houseName]
      );
      if (!houseRows.length) {
        throw new PartnerStockError(400, `Partner house "${houseName}" is not registered. Add it under Partner Houses first.`);
      }
      const canonicalHouse = houseRows[0].name;

      // No catalogue pick is not a dead end: auto-link by exact name,
      // or create the product from the line details, so the purchase
      // counts into inventory/serials like any linked purchase (stock
      // still waits for approval on a pending purchase).
      const autoCreatedProductIds: number[] = [];
      for (const it of items) {
        if (!it.productId) {
          const linked = await ensureCatalogueProduct(conn, {
            productName: it.productName,
            productBrand: it.productBrand,
            productCategory: it.productCategory,
            productModel: it.productModel,
            unitCost: it.unitCost,
            sellingPrice: it.sellingPrice,
            warrantyPeriod: it.warrantyPeriod,
            status: pendingApproval ? 'draft' : 'published',
            createdBy: user.id,
          });
          it.productId = linked.productId;
          if (linked.created) autoCreatedProductIds.push(linked.productId);
        }
      }

      const productIds = [...new Set(items.map((it: any) => it.productId).filter(Boolean))];
      if (productIds.length) {
        const [found] = await conn.query<any[]>(
          `SELECT id FROM products WHERE id IN (${productIds.map(() => '?').join(',')})`,
          productIds
        );
        if (found.length !== productIds.length) {
          throw new PartnerStockError(400, 'One of the selected products no longer exists. Pick the product again.');
        }
      }

      // Duplicate serials against live stock: registry rows not yet sold, and
      // units still sitting on in-stock partner lines (incl. lines with no
      // catalogue product, which have no registry row).
      const allSerials = items.flatMap((it: any) => it.serials);
      const [registry] = await conn.query<any[]>(
        `SELECT serial_number, status FROM product_serials
         WHERE lower(serial_number) IN (${allSerials.map(() => 'lower(?)').join(',')}) FOR UPDATE`,
        allSerials
      );
      const live = registry.filter((r: any) => r.status !== 'sold');
      if (live.length) {
        throw new PartnerStockError(409, `Serial number ${live[0].serial_number} is already in stock (${live[0].status}) and cannot be purchased again.`);
      }
      const [inStockLines] = await conn.query<any[]>(
        `SELECT oh.serial_number, oh.quantity FROM other_house_purchases oh LEFT JOIN partner_invoices pi ON pi.id = oh.invoice_id WHERE oh.status = 'in_stock' OR pi.approval_status = 'pending'`
      );
      const inStockSerials = new Set<string>();
      for (const l of inStockLines) {
        for (const s of expandSerialField(l.serial_number, Number(l.quantity || 1))) inStockSerials.add(s.toLowerCase());
      }
      const clash = allSerials.find((s: string) => inStockSerials.has(s.toLowerCase()));
      if (clash) {
        throw new PartnerStockError(409, `Serial number ${clash} is already in partner stock and cannot be purchased again.`);
      }

      const invoiceNo = await nextPurchaseInvoiceNo();
      const [headerResult] = await conn.query<any>(
        `INSERT INTO partner_invoices (invoice_no, type, house_name, house_contact, house_phone, house_address, branch_id, total_amount, paid_amount, due_amount, is_lend, payment_status, payment_method, payment_reference, notes, created_by, approval_status, approval_kind, approval_requested_by, approval_payload)
         VALUES (?, 'purchase', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          invoiceNo, canonicalHouse,
          body.houseContact?.trim() || null, body.housePhone?.trim() || null, body.houseAddress?.trim() || null,
          branchId, invoiceTotal, initialPaid, initialMoney.due_amount,
          isLend ? 1 : 0, initialMoney.payment_status,
          initialPaid > 0 ? (body.paymentMethod || 'Cash') : null,
          body.paymentReference?.trim() || null,
          body.notes?.trim() || null, user.id,
          pendingApproval ? 'pending' : 'approved',
          pendingApproval ? 'partner_purchase' : null,
          pendingApproval ? user.id : null,
          JSON.stringify({ addToInventory, autoCreatedProductIds, paymentNotes: body.paymentNotes?.trim() || null }),
        ]
      );
      const invoiceId = headerResult?.insertId;
      if (!invoiceId) throw new PartnerStockError(500, 'Failed to create the invoice. Please try again.');

      // One line per product with its quantity; every unit's serial is stored
      // as a list on that line. tracking_number is unique per line (the bare
      // invoice number for single-line invoices, suffixed otherwise).
      let remainingPaid = initialPaid;
      const insertedIds: number[] = [];
      let inventoryAddedUnits = 0;
      for (let idx = 0; idx < items.length; idx++) {
        const it = items[idx];
        const lineTotal = roundMoney(it.unitCost * it.quantity);
        const linePaid = roundMoney(Math.min(remainingPaid, lineTotal));
        remainingPaid = roundMoney(remainingPaid - linePaid);
        const lineDue = roundMoney(lineTotal - linePaid);
        const trackingNumber = items.length > 1 ? `${invoiceNo}-${idx + 1}` : invoiceNo;
        const [insertResult] = await conn.query<any>(
          `INSERT INTO other_house_purchases (
            tracking_number, invoice_no, invoice_id, house_name, house_contact, house_phone, house_address,
            branch_id, product_id, product_name, product_brand, product_category, product_model,
            serial_number, quantity, unit_cost, total_cost, selling_price, warranty_period,
            is_lend, payment_status, paid_amount, due_amount,
            payment_method, payment_reference, paid_at, paid_by_name, payment_notes,
            status, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            trackingNumber, invoiceNo, invoiceId, canonicalHouse,
            body.houseContact?.trim() || null, body.housePhone?.trim() || null, body.houseAddress?.trim() || null,
            branchId, it.productId, it.productName, it.productBrand, it.productCategory, it.productModel,
            it.serials.join(', '), it.quantity, it.unitCost, lineTotal, it.sellingPrice, it.warrantyPeriod,
            isLend ? 1 : 0, deriveStatus(linePaid, lineDue), linePaid, lineDue,
            linePaid > 0 ? (body.paymentMethod || 'Cash') : null,
            body.paymentReference?.trim() || null,
            linePaid > 0 ? new Date() : null,
            linePaid > 0 ? (user.name || 'Manager') : null,
            body.paymentNotes?.trim() || null,
            pendingApproval ? 'cancelled' : 'in_stock',
            body.notes?.trim() || null, user.id,
          ]
        );
        if (!insertResult?.insertId) {
          throw new PartnerStockError(500, 'Failed to save every product on this invoice — nothing was recorded. Please try again.');
        }
        insertedIds.push(insertResult.insertId);

        // Catalogue-linked purchase always updates internal inventory
        // (sync toggle only controls website display): serials
        // 'available' + branch quantity with the marker transaction.
        // The POS other-house listing skips counted lines, so the unit
        // is listed once, as the regular product. Only an explicit
        // addToInventory: false keeps serials 'reserved' on the line.
        if (!pendingApproval && it.productId && addToInventory) {
          await registerPurchaseSerials(it.productId, branchId, it.serials, conn, 'available');
          await addPurchaseInventory(conn, {
            lineId: insertResult.insertId, productId: it.productId, branchId,
            quantity: it.quantity, unitCost: it.unitCost, userId: user.id,
            invoiceNo, houseName: canonicalHouse,
          });
          inventoryAddedUnits += it.quantity;
        } else if (!pendingApproval && it.productId) {
          await registerPurchaseSerials(it.productId, branchId, it.serials, conn, 'reserved');
        }
      }

      if (!pendingApproval && initialPaid > 0) {
        await conn.query(
          `INSERT INTO partner_house_payments (house_name, branch_id, type, purchase_id, invoice_id, reference_no, product_name, serial_number, amount, payment_method, payment_reference, notes, received_by_name, recorded_by, created_at)
           VALUES (?, ?, 'purchase_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          [
            canonicalHouse, branchId, insertedIds[0], invoiceId, invoiceNo,
            items.length > 1 ? `${items[0].productName} +${items.length - 1} more items` : items[0].productName,
            items[0].serials[0], initialPaid, body.paymentMethod || 'Cash',
            body.paymentReference?.trim() || null, body.paymentNotes?.trim() || null,
            user.name || 'Manager', user.id,
          ]
        );
      }
      return { invoiceId, invoiceNo, canonicalHouse, inventoryAddedUnits, branchName: branchRows[0]?.name || `Branch ${branchId}` };
    });

    await logApprovalEvent(null, {
      kind: 'partner_purchase', recordId: result.invoiceId, reference: result.invoiceNo,
      action: pendingApproval ? 'requested' : 'auto_approved', actorId: user.id, actorName: user.name,
    });
    await logAudit({
      module: 'purchases',
      action: pendingApproval ? 'other_house_purchase_approval_requested' : 'other_house_purchase_created',
      recordId: result.invoiceId,
      newData: {
        summary: `${pendingApproval ? 'Purchase waiting approval' : 'Purchased'} ${items.map((it: any) => `${it.productName} ×${it.quantity}`).join(', ')} at ${result.branchName} from ${result.canonicalHouse} (${result.invoiceNo})`,
        location: result.branchName,
        branchId,
        houseName: result.canonicalHouse,
        invoiceNo: result.invoiceNo,
        products: items.map((it: any) => ({ name: it.productName, quantity: it.quantity, serials: it.serials, unitCost: it.unitCost })),
        totalCost: invoiceTotal,
        inventoryAddedUnits: result.inventoryAddedUnits,
        approvalStatus: pendingApproval ? 'pending' : 'approved',
      },
    });
    if (!pendingApproval) revalidateStorefront();
    const stockNote = result.inventoryAddedUnits > 0
      ? `${result.inventoryAddedUnits} unit(s) added to stock` : '';
    return NextResponse.json({
      success: true,
      message: pendingApproval
        ? `Purchase ${result.invoiceNo} saved — waiting for admin approval. Product will show in stock after approval.`
        : `${items.length > 1 ? `Purchase invoice ${result.invoiceNo} recorded with ${items.length} products` : 'Purchase recorded successfully'}${stockNote ? ` — ${stockNote}` : ''}`,
      id: result.invoiceId, invoiceNo: result.invoiceNo, trackingNumber: result.invoiceNo,
      inventoryAddedUnits: result.inventoryAddedUnits,
      approvalStatus: pendingApproval ? 'pending' : 'approved',
    });
  } catch (error: any) {
    if (error instanceof PartnerStockError || error instanceof PartnerPaymentError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Create other house purchase error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to record purchase' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('partner_purchasing');
  if (featureBlocked) return featureBlocked;
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!canManagePurchases(user)) return NextResponse.json({ success: false, error: 'Forbidden: Only Accounts Manager, Admin, and HR can manage lend settlements' }, { status: 403 });

    const body = await req.json();
    if (body.action !== 'settle_payment') {
      return NextResponse.json({ success: false, error: 'Invalid action specified.' }, { status: 400 });
    }
    const invoiceNo = body.invoiceNo || body.trackingNumber;
    if (!invoiceNo) return NextResponse.json({ success: false, error: 'Invoice number is required.' }, { status: 400 });
    await ensureApprovalSchema();
    const invoice = await getInvoiceByNo(invoiceNo);
    if (!invoice || invoice.type !== 'purchase') return NextResponse.json({ success: false, error: 'Purchase invoice not found.' }, { status: 404 });
    if (invoice.approval_status === 'pending') return NextResponse.json({ success: false, error: 'This purchase is waiting for approval — payment can be recorded after approval.' }, { status: 409 });
    if (invoice.approval_status === 'rejected') return NextResponse.json({ success: false, error: 'This purchase was rejected.' }, { status: 409 });

    const amount = Number(body.amount) || 0;
    if (amount <= 0) return NextResponse.json({ success: false, error: 'Payment amount must be greater than zero.' }, { status: 400 });
    // Derived due (total - paid); applyInvoicePayment re-checks under lock.
    const dueNow = Math.max(0, Number(invoice.total_amount) - Number(invoice.paid_amount));
    if (amount > dueNow + 0.005) {
      return NextResponse.json({ success: false, error: `Amount exceeds the invoice due of ${dueNow.toFixed(2)}.` }, { status: 400 });
    }

    const result = await applyInvoicePayment({
      invoice, amount, kind: 'purchase_payment',
      paymentMethod: body.paymentMethod || 'Cash',
      paymentReference: body.paymentReference?.trim() || null,
      notes: body.notes?.trim() || null,
      actorName: user.name || 'Manager', actorId: user.id,
    });
    await logAudit({ module: 'purchases', action: 'other_house_purchase_settled', recordId: invoice.id, newData: { invoiceNo, amount } });
    return NextResponse.json({ success: true, message: 'Payment recorded', ...result });
  } catch (error: any) {
    if (error instanceof PartnerPaymentError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Settle other house purchase error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to settle payment' }, { status: 500 });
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
    const invoiceId = await withTransaction(async (conn) => {
      await lockPartnerStock(conn);
      const [invRows] = await conn.query<any[]>(
        `SELECT * FROM partner_invoices WHERE invoice_no = ? FOR UPDATE`, [invoiceNo]
      );
      const invoice = invRows[0];
      if (!invoice || invoice.type !== 'purchase') throw new PartnerStockError(404, 'Purchase invoice not found.');

      const [lines] = await conn.query<any[]>(
        `SELECT * FROM other_house_purchases WHERE invoice_id = ? ORDER BY id FOR UPDATE`, [invoice.id]
      );
      // A sold unit cannot be un-bought by deleting its purchase: the sale
      // (partner or POS) must be reversed first, otherwise stock/money would
      // silently diverge.
      if (lines.some((l: any) => l.status === 'sold')) {
        throw new PartnerStockError(409, 'This invoice has units already sold. Delete/reverse the sale first, then delete the purchase.');
      }

      for (const line of lines) {
        const serials = expandSerialField(line.serial_number, Number(line.quantity || 1));
        if (serials.length) {
          const [registry] = await conn.query<any[]>(
            `SELECT serial_number, status, product_id, branch_id FROM product_serials
             WHERE lower(serial_number) IN (${serials.map(() => 'lower(?)').join(',')}) FOR UPDATE`,
            serials
          );
          const soldSerial = registry.find(
            (r: any) => r.status === 'sold' && (!line.product_id || r.product_id === line.product_id)
          );
          if (line.status === 'in_stock' && soldSerial) {
            throw new PartnerStockError(409, `Serial number ${soldSerial.serial_number} from this invoice is already sold. Reverse that sale first, then delete the purchase.`);
          }
        }

        if (line.status === 'in_stock' && line.product_id) {
          // Inventory-counted lines added branch quantity, marked by an
          // inventory_transactions row. Reverse exactly that, atomically;
          // refuse (rather than clamp to zero) if the quantity is no longer
          // there because units left regular stock another way.
          const [txRows] = await conn.query<any[]>(
            `SELECT id, quantity FROM inventory_transactions
             WHERE reference_type = 'other_house_purchase' AND reference_id = ? FOR UPDATE`,
            [line.id]
          );
          if (txRows.length) {
            const addedQty = txRows.reduce((s: number, t: any) => s + Number(t.quantity || 0), 0);
            const [invRows] = await conn.query<any[]>(
              `SELECT quantity, reserved_qty FROM inventory WHERE product_id = ? AND branch_id = ? FOR UPDATE`,
              [line.product_id, line.branch_id]
            );
            const available = invRows.length ? Number(invRows[0].quantity) - Number(invRows[0].reserved_qty || 0) : 0;
            if (available < addedQty) {
              throw new PartnerStockError(409, `Cannot delete: ${addedQty} unit(s) of "${line.product_name}" were added to regular inventory but only ${Math.max(0, available)} remain unreserved. Resolve the stock first.`);
            }
            await conn.query(
              `UPDATE inventory SET quantity = quantity - ?, updated_at = NOW() WHERE product_id = ? AND branch_id = ?`,
              [addedQty, line.product_id, line.branch_id]
            );
            await conn.query(
              `DELETE FROM inventory_transactions WHERE reference_type = 'other_house_purchase' AND reference_id = ?`,
              [line.id]
            );
          }
          await unregisterPurchaseSerials(serials, { productId: line.product_id, branchId: line.branch_id, conn });
        } else if (line.product_id) {
          // returned_to_house / cancelled: clean any serial still reserved.
          await unregisterPurchaseSerials(serials, { productId: line.product_id, branchId: line.branch_id, conn });
        }
      }

      await conn.query(`DELETE FROM partner_house_payments WHERE invoice_id = ?`, [invoice.id]);
      await conn.query(`DELETE FROM other_house_purchases WHERE invoice_id = ?`, [invoice.id]);
      await conn.query(`DELETE FROM partner_invoices WHERE id = ?`, [invoice.id]);
      return invoice.id;
    });

    await logAudit({ module: 'purchases', action: 'other_house_purchase_deleted', recordId: invoiceId, oldData: { invoiceNo } });
    revalidateStorefront();
    return NextResponse.json({ success: true, message: `Purchase invoice ${invoiceNo} deleted` });
  } catch (error: any) {
    if (error instanceof PartnerStockError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Delete other house purchase error:', error);
    return NextResponse.json({ success: false, error: 'Failed to delete purchase invoice' }, { status: 500 });
  }
}
