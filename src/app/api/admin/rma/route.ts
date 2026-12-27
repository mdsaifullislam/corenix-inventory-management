import { NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import pool from '@/lib/db';
import { requireStaff } from '@/lib/auth';
import { ensureRmaReceiptColumns } from '@/lib/rma-db';

export const dynamic = 'force-dynamic';

// Admin RMA list (staff only). Raw pool queries so DB failures surface
// as 500 instead of the query() helper's swallowed empty list.
export async function GET() {
  const featureBlocked = await guardFeatureApi('rma');
  if (featureBlocked) return featureBlocked;
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized: staff sign-in required.' }, { status: 401 });
  }
  try {
    const hasReceiptColumns = await ensureRmaReceiptColumns();
    const receiptCols = hasReceiptColumns
      ? `r.received_condition, r.accessories_received, r.customer_note,
              r.estimated_delivery_date, r.received_branch_id, r.received_by,`
      : `NULL AS received_condition, NULL AS accessories_received,
              NULL AS customer_note, NULL AS estimated_delivery_date,
              NULL AS received_branch_id, NULL AS received_by,`;
    const cases = await pool.query(
      `SELECT r.id, r.rma_number, r.customer_name, r.customer_phone,
              r.product_id, r.serial_number, r.problem_description,
              r.warranty_status, r.status, r.technician_id, r.vendor_id,
              r.parts_cost, r.labor_cost, r.transport_cost, r.vendor_cost,
              r.other_cost, r.refund_cost, r.replacement_cost, r.total_rma_cost,
              r.resolution_notes, r.received_at, r.closed_at, ${receiptCols}
              r.created_at, r.updated_at,
              p.name AS product_name, p.sku AS product_sku,
              t.name AS technician_name, sv.name AS vendor_name,
              COALESCE(
                (SELECT json_agg(
                          json_build_object(
                            'id', h.id, 'status', h.status, 'notes', h.notes,
                            'updated_by', h.updated_by, 'created_at', h.created_at
                          ) ORDER BY h.created_at ASC, h.id ASC)
                   FROM rma_status_history h WHERE h.rma_id = r.id),
                '[]'::json
              ) AS history
         FROM rma_cases r
         JOIN products p ON p.id = r.product_id
         LEFT JOIN technicians t ON t.id = r.technician_id
         LEFT JOIN service_vendors sv ON sv.id = r.vendor_id
        ORDER BY r.id DESC
        LIMIT 500`
    );
    const technicians = await pool.query(
      `SELECT id, name, specialization FROM technicians WHERE is_active = 1 ORDER BY name ASC`
    );
    const branches = await pool.query(
      `SELECT id, name, code, type FROM branches WHERE is_active = 1 ORDER BY id ASC`
    );
    return NextResponse.json(
      {
        success: true,
        cases: cases.rows,
        technicians: technicians.rows,
        branches: branches.rows,
        currentUserBranchId: (user as any).branch_id ?? null,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error: any) {
    console.error('Admin RMA list error:', error?.message || error);
    return NextResponse.json({ success: false, error: 'Failed to load RMA cases.' }, { status: 500 });
  }
}
