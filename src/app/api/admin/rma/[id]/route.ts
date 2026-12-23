import { NextRequest, NextResponse } from 'next/server';
import pool from '@/lib/db';
import { requireStaff } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { isRmaStatus, isRmaTerminal, RMA_STATUSES, rmaStatusLabel } from '@/lib/rma-status';

export const dynamic = 'force-dynamic';

/**
 * Update an RMA case from the admin dashboard (staff only):
 * status (any of the 11 constraint values — forward or backward, so
 * staff can correct mistakes), technician assignment, resolution
 * notes (shown to the customer as Service Notes on tracking), and an
 * optional status note recorded in rma_status_history.
 * closed_at is stamped on delivered/closed and cleared on reopen.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized: staff sign-in required.' }, { status: 401 });
  }
  const { id: idParam } = await params;
  const id = Number(idParam);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ success: false, error: 'Invalid RMA case id.' }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const hasStatus = body.status !== undefined;
  const hasTechnician = body.technicianId !== undefined;
  const hasResolution = body.resolutionNotes !== undefined;
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : '';

  if (hasStatus && !isRmaStatus(body.status)) {
    return NextResponse.json(
      { success: false, error: `Invalid status. Allowed: ${RMA_STATUSES.join(', ')}.` },
      { status: 400 }
    );
  }
  let technicianId: number | null = null;
  if (hasTechnician && body.technicianId !== null && body.technicianId !== '') {
    technicianId = Number(body.technicianId);
    if (!Number.isInteger(technicianId) || technicianId <= 0) {
      return NextResponse.json({ success: false, error: 'Invalid technician.' }, { status: 400 });
    }
  }
  const resolutionNotes = hasResolution
    ? String(body.resolutionNotes ?? '').trim().slice(0, 5000) || null
    : undefined;

  if (!hasStatus && !hasTechnician && !hasResolution && !note) {
    return NextResponse.json({ success: false, error: 'Nothing to update.' }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query(
      `SELECT id, rma_number, status, technician_id, resolution_notes, closed_at
         FROM rma_cases WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (!current.rows.length) {
      await client.query('ROLLBACK');
      return NextResponse.json({ success: false, error: 'RMA case not found.' }, { status: 404 });
    }
    const before = current.rows[0];

    if (hasTechnician && technicianId !== null) {
      const tech = await client.query(
        `SELECT id FROM technicians WHERE id = $1 AND is_active = 1`,
        [technicianId]
      );
      if (!tech.rows.length) {
        await client.query('ROLLBACK');
        return NextResponse.json({ success: false, error: 'Technician not found or inactive.' }, { status: 400 });
      }
    }

    const nextStatus = hasStatus ? body.status : before.status;
    const statusChanged = nextStatus !== before.status;

    const updated = await client.query(
      `UPDATE rma_cases SET
         status = $2,
         technician_id = CASE WHEN $3 THEN $4 ELSE technician_id END,
         resolution_notes = CASE WHEN $5 THEN $6 ELSE resolution_notes END,
         closed_at = CASE
           WHEN $7 AND closed_at IS NULL THEN CURRENT_TIMESTAMP
           WHEN NOT $7 THEN NULL
           ELSE closed_at
         END,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING id, rma_number, status, technician_id, resolution_notes, closed_at, updated_at`,
      [
        id,
        nextStatus,
        hasTechnician,
        technicianId,
        hasResolution,
        resolutionNotes ?? null,
        isRmaTerminal(nextStatus),
      ]
    );

    if (statusChanged || note) {
      await client.query(
        `INSERT INTO rma_status_history (rma_id, status, notes, updated_by) VALUES ($1, $2, $3, $4)`,
        [
          id,
          nextStatus,
          note || `Status changed from ${rmaStatusLabel(before.status)} to ${rmaStatusLabel(nextStatus)} by ${user.name}.`,
          user.id,
        ]
      );
    }
    await client.query('COMMIT');

    await logAudit({
      userId: user.id,
      userName: user.name,
      roleName: (user as any).role_name,
      module: 'rma',
      action: statusChanged ? 'rma_status_change' : 'rma_update',
      recordId: id,
      oldData: { rmaNumber: before.rma_number, status: before.status, technicianId: before.technician_id },
      newData: {
        rmaNumber: before.rma_number,
        status: nextStatus,
        technicianId: updated.rows[0].technician_id,
        note: note || undefined,
      },
    });

    return NextResponse.json(
      { success: true, case: updated.rows[0] },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Admin RMA update error:', error?.message || error);
    return NextResponse.json({ success: false, error: 'Failed to update RMA case.' }, { status: 500 });
  } finally {
    client.release();
  }
}
