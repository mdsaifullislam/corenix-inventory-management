import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import pool from '@/lib/db';
import { ensureRmaStatusConstraint } from '@/lib/rma-db';

export const dynamic = 'force-dynamic';

/**
 * Public RMA tracking + ticket submission, backed by the real
 * rma_cases / rma_status_history tables (Dec-3 dump). No fabricated
 * statuses: unknown IDs 404, DB failure 503 (tracking unavailable),
 * and a ticket is only created when the serial exists in
 * product_serials (rma_cases.product_id is NOT NULL).
 * Tracking requires the exact RMA number or exact serial — not a
 * phone number alone, which would expose other customers' cases.
 * A submitted warranty request starts as 'requested' (product not yet
 * received, serial untouched); staff approve/receive or reject it
 * from Admin -> RMA.
 */

const unavailable = () =>
  NextResponse.json(
    { success: false, error: 'RMA tracking is temporarily unavailable. Please contact the shop for your service status.' },
    { status: 503 }
  );

export async function GET(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('rma');
  if (featureBlocked) return featureBlocked;
  const q = (req.nextUrl.searchParams.get('q') || '').trim();
  if (q.length < 4 || q.length > 100) {
    return NextResponse.json(
      { success: false, error: 'Enter your exact RMA number or product serial number.' },
      { status: 400 }
    );
  }
  try {
    const res = await pool.query(
      `SELECT r.rma_number, r.status, r.serial_number, r.problem_description,
              r.resolution_notes, r.received_at, r.closed_at, r.created_at,
              p.name AS product_name
         FROM rma_cases r
         JOIN products p ON p.id = r.product_id
        WHERE UPPER(r.rma_number) = UPPER($1) OR r.serial_number = $1
        ORDER BY r.id DESC
        LIMIT 1`,
      [q]
    );
    if (!res.rows.length) {
      return NextResponse.json(
        { success: false, error: 'No RMA record found for that number. Please verify it from your service receipt, or contact the shop.' },
        { status: 404 }
      );
    }
    const c = res.rows[0];
    const history = await pool.query(
      `SELECT h.status, h.notes, h.created_at
         FROM rma_status_history h
         JOIN rma_cases r ON r.id = h.rma_id
        WHERE UPPER(r.rma_number) = UPPER($1)
        ORDER BY h.created_at ASC, h.id ASC`,
      [c.rma_number]
    );
    return NextResponse.json({
      success: true,
      case: {
        rma_number: c.rma_number,
        status: c.status,
        product_name: c.product_name,
        serial_number: c.serial_number,
        problem_description: c.problem_description,
        notes: c.resolution_notes || null,
        received_at: c.received_at,
        created_at: c.created_at,
        closed_at: c.closed_at,
        history: history.rows,
      },
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    console.error('RMA tracking error:', error?.message || error);
    return unavailable();
  }
}

export async function POST(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('rma');
  if (featureBlocked) return featureBlocked;
  const body = await req.json().catch(() => ({}));
  const customerName = String(body.customerName || '').trim().slice(0, 100);
  const phone = String(body.phone || '').trim().slice(0, 50);
  const serialNumber = String(body.serialNumber || '').trim().slice(0, 100);
  const problem = String(body.problem || '').trim().slice(0, 2000);
  if (!customerName || !/^\+?[\d\s-]{7,20}$/.test(phone) || !serialNumber || problem.length < 5) {
    return NextResponse.json(
      { success: false, error: 'Please fill in your name, a valid phone number, the product serial, and the problem.' },
      { status: 400 }
    );
  }
  try {
    const serial = await pool.query(
      `SELECT product_id FROM product_serials WHERE serial_number = $1 LIMIT 1`,
      [serialNumber]
    );
    if (!serial.rows.length) {
      return NextResponse.json(
        {
          success: false,
          error:
            'That serial number was not found in our records, so no ticket was created. Please re-check the serial on the box/product, or contact the shop to open a service case.',
        },
        { status: 422 }
      );
    }
    // One open case per serial: return the existing ticket instead of
    // creating duplicates on resubmit.
    const open = await pool.query(
      `SELECT rma_number FROM rma_cases
        WHERE serial_number = $1 AND status NOT IN ('delivered', 'closed', 'rejected')
        ORDER BY id DESC LIMIT 1`,
      [serialNumber]
    );
    if (open.rows.length) {
      return NextResponse.json({
        success: true,
        existing: true,
        rmaNumber: open.rows[0].rma_number,
        message: 'An open service case already exists for this serial.',
      });
    }
    await ensureRmaStatusConstraint();
    const year = new Date().getFullYear();
    for (let attempt = 0; attempt < 5; attempt++) {
      const rmaNumber = `RMA-${year}-${Math.floor(100000 + Math.random() * 900000)}`;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const inserted = await client.query(
          `INSERT INTO rma_cases
             (rma_number, customer_name, customer_phone, product_id, serial_number, problem_description, status, received_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'requested', NULL)
           RETURNING id`,
          [rmaNumber, customerName, phone, serial.rows[0].product_id, serialNumber, problem]
        );
        await client.query(
          `INSERT INTO rma_status_history (rma_id, status, notes) VALUES ($1, 'requested', 'Warranty requested online; awaiting approval. Product not yet received.')`,
          [inserted.rows[0].id]
        );
        await client.query('COMMIT');
        return NextResponse.json({ success: true, rmaNumber, status: 'requested' });
      } catch (e: any) {
        await client.query('ROLLBACK').catch(() => {});
        if (e?.code === '23505') continue; // rma_number collision: retry
        if (e?.code === '23514') {
          // Status constraint not widened yet and app user could not ALTER.
          console.error('RMA create blocked by status constraint; run scripts/add-rma-requested-status.sql as postgres.');
          return NextResponse.json(
            { success: false, error: 'Warranty requests are temporarily unavailable (database status update pending). Please contact the shop to open your service case.' },
            { status: 503 }
          );
        }
        throw e;
      } finally {
        client.release();
      }
    }
    return unavailable();
  } catch (error: any) {
    console.error('RMA create error:', error?.message || error);
    return unavailable();
  }
}
