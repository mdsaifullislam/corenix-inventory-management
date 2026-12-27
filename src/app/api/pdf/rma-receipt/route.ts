import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import pool from '@/lib/db';
import { requireStaff } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { ensureRmaReceiptColumns } from '@/lib/rma-db';
import { isRmaInHub, rmaStatusLabel } from '@/lib/rma-status';
import { rmaReceiptPdfResponse, fmtPdfDate } from '@/lib/pdf/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * RMA Product Received Receipt PDF (staff only). The case is loaded
 * from the DB by id — client-sent product/customer data is never
 * trusted. The written fields staff type in the print modal
 * (condition, accessories, customer note, estimated delivery date,
 * receiving branch) are saved onto the case first, then printed.
 * Empty written fields print as blank ruled lines for handwriting.
 * Client opens the blob in the browser viewer (openPdfInBrowser).
 */

const text = (v: unknown, max = 2000) =>
  typeof v === 'string' ? v.trim().slice(0, max) || null : null;

function requestOrigin(req: NextRequest): string {
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  if (host) {
    const proto =
      req.headers.get('x-forwarded-proto') || new URL(req.url).protocol.replace(':', '');
    return `${proto}://${host}`;
  }
  return new URL(req.url).origin;
}

const fmtDateTime = (v: Date | string | null) =>
  v
    ? new Date(v).toLocaleString('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Dhaka',
      })
    : '—';

export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('rma');
  if (featureBlocked) return featureBlocked;
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: staff sign-in required.' },
      { status: 401 }
    );
  }
  const body = await req.json().catch(() => null);
  const caseId = Number(body?.caseId);
  if (!Number.isInteger(caseId) || caseId <= 0) {
    return NextResponse.json({ success: false, error: 'Invalid RMA case.' }, { status: 400 });
  }

  const receivedCondition = text(body?.receivedCondition);
  const accessoriesReceived = text(body?.accessoriesReceived);
  const customerNote = text(body?.customerNote);
  let estimatedDeliveryDate: string | null = null;
  if (body?.estimatedDeliveryDate) {
    const raw = String(body.estimatedDeliveryDate).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) {
      return NextResponse.json(
        { success: false, error: 'Estimated delivery date must be a valid date.' },
        { status: 400 }
      );
    }
    estimatedDeliveryDate = raw;
  }
  let branchId: number | null = null;
  if (body?.branchId !== undefined && body?.branchId !== null && body?.branchId !== '') {
    branchId = Number(body.branchId);
    if (!Number.isInteger(branchId) || branchId <= 0) {
      return NextResponse.json({ success: false, error: 'Invalid branch.' }, { status: 400 });
    }
  }

  try {
    const hasColumns = await ensureRmaReceiptColumns();
    const receiptCols = hasColumns
      ? `r.received_condition, r.accessories_received, r.customer_note,
         r.estimated_delivery_date, r.received_branch_id, r.received_by,`
      : `NULL AS received_condition, NULL AS accessories_received,
         NULL AS customer_note, NULL AS estimated_delivery_date,
         NULL AS received_branch_id, NULL AS received_by,`;

    const found = await pool.query(
      `SELECT r.id, r.rma_number, r.customer_name, r.customer_phone,
              r.serial_number, r.problem_description, r.warranty_status,
              r.status, r.received_at, r.created_at, ${receiptCols}
              p.name AS product_name, p.sku AS product_sku
         FROM rma_cases r
         JOIN products p ON p.id = r.product_id
        WHERE r.id = $1`,
      [caseId]
    );
    if (!found.rows.length) {
      return NextResponse.json({ success: false, error: 'RMA case not found.' }, { status: 404 });
    }
    const rma = found.rows[0];

    // Receipt exists only once the product is actually received
    // (in-hub, or later delivered/closed for a reprint).
    if (!isRmaInHub(rma.status) && rma.status !== 'delivered' && rma.status !== 'closed') {
      return NextResponse.json(
        {
          success: false,
          error:
            rma.status === 'requested'
              ? 'Approve / Receive the product first — the received receipt prints after receiving.'
              : 'No received receipt for a rejected warranty request.',
        },
        { status: 400 }
      );
    }

    if (branchId !== null) {
      const branch = await pool.query(
        `SELECT id FROM branches WHERE id = $1 AND is_active = 1`,
        [branchId]
      );
      if (!branch.rows.length) {
        return NextResponse.json({ success: false, error: 'Branch not found.' }, { status: 400 });
      }
    }

    // Save the written fields first so a reprint shows the same text.
    // Fields omitted from the body keep their saved value.
    const written = {
      receivedCondition: body?.receivedCondition !== undefined ? receivedCondition : rma.received_condition,
      accessoriesReceived:
        body?.accessoriesReceived !== undefined ? accessoriesReceived : rma.accessories_received,
      customerNote: body?.customerNote !== undefined ? customerNote : rma.customer_note,
      estimatedDeliveryDate:
        body?.estimatedDeliveryDate !== undefined
          ? estimatedDeliveryDate
          : rma.estimated_delivery_date
            ? new Date(rma.estimated_delivery_date).toISOString().slice(0, 10)
            : null,
      branchId: branchId ?? rma.received_branch_id ?? (user as any).branch_id ?? null,
    };
    if (hasColumns) {
      await pool.query(
        `UPDATE rma_cases SET
           received_condition = $2,
           accessories_received = $3,
           customer_note = $4,
           estimated_delivery_date = $5,
           received_branch_id = $6,
           received_by = COALESCE(received_by, $7),
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [
          caseId,
          written.receivedCondition,
          written.accessoriesReceived,
          written.customerNote,
          written.estimatedDeliveryDate,
          written.branchId,
          user.id,
        ]
      );
    } else if (
      body?.receivedCondition || body?.accessoriesReceived || body?.customerNote ||
      body?.estimatedDeliveryDate
    ) {
      // Typed text would be lost on reprint — say so plainly instead of
      // silently dropping it. (Blank-fields print still works: the
      // receipt's ruled lines are for handwriting.)
      return NextResponse.json(
        {
          success: false,
          error:
            'Receipt fields cannot be saved yet. Run scripts/add-rma-receipt-fields.sql as postgres (run-sql.ps1), then retry.',
        },
        { status: 503 }
      );
    }

    // Receiving branch + who received it (saved receiver, else the
    // staff member who first moved it in-hub, else the printer).
    let branchName: string | null = null;
    let branchAddress: string | null = null;
    if (written.branchId) {
      const branch = await pool.query(
        `SELECT name, address FROM branches WHERE id = $1`,
        [written.branchId]
      );
      branchName = branch.rows[0]?.name ?? null;
      branchAddress = branch.rows[0]?.address ?? null;
    }
    let receivedByName: string | null = null;
    const receiverId = rma.received_by ?? null;
    if (receiverId) {
      const receiver = await pool.query(`SELECT name FROM users WHERE id = $1`, [receiverId]);
      receivedByName = receiver.rows[0]?.name ?? null;
    }
    if (!receivedByName) {
      const history = await pool.query(
        `SELECT u.name FROM rma_status_history h
           JOIN users u ON u.id = h.updated_by
          WHERE h.rma_id = $1
            AND h.status IN ('received','inspection','diagnosis','repair','vendor',
                             'waiting_vendor','replacement','refund','ready_for_customer')
          ORDER BY h.created_at ASC, h.id ASC
          LIMIT 1`,
        [caseId]
      );
      receivedByName = history.rows[0]?.name ?? user.name;
    }

    await logAudit({
      userId: user.id,
      userName: user.name,
      roleName: (user as any).role_name,
      module: 'rma',
      action: 'rma_received_receipt_print',
      recordId: caseId,
      newData: { rmaNumber: rma.rma_number, branchId: written.branchId },
    }).catch(() => {});

    return await rmaReceiptPdfResponse({
      rmaNumber: rma.rma_number,
      receivedAt: fmtDateTime(rma.received_at || rma.created_at),
      customerName: rma.customer_name,
      customerPhone: rma.customer_phone,
      productName: rma.product_name,
      productSku: rma.product_sku,
      serialNumber: rma.serial_number,
      problemDescription: rma.problem_description,
      warrantyStatus: (rma.warranty_status || '—').replace(/_/g, ' '),
      statusLabel: rmaStatusLabel(rma.status),
      branchName,
      branchAddress,
      receivedByName,
      receivedCondition: written.receivedCondition,
      accessoriesReceived: written.accessoriesReceived,
      customerNote: written.customerNote,
      estimatedDeliveryDate: written.estimatedDeliveryDate
        ? fmtPdfDate(`${written.estimatedDeliveryDate}T00:00:00`)
        : null,
      trackingUrl: `${requestOrigin(req)}/rma`,
    });
  } catch (error: any) {
    console.error('RMA received receipt error:', error?.message || error);
    return NextResponse.json(
      { success: false, error: 'Could not generate the received receipt.' },
      { status: 500 }
    );
  }
}
