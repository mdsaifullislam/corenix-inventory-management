import pool from '@/lib/db';
import { RMA_STATUSES } from '@/lib/rma-status';

/**
 * Widen rma_cases_status_check to allow 'requested'/'rejected' (the
 * Dec-3 dump constraint has only the original 11 values), make
 * 'requested' the column default, and drop received_at's DEFAULT
 * CURRENT_TIMESTAMP (a requested case has not been received yet;
 * received_at is stamped on approve/receive).
 *
 * Runs as the app user: ALTER TABLE needs table ownership, so on a
 * postgres-owned table this fails with permission denied. That is
 * logged clearly and reported via the boolean return — the fix is
 * scripts/add-rma-requested-status.sql run as postgres
 * (.\scripts\run-sql.ps1 scripts\add-rma-requested-status.sql).
 * Success is cached for the process; failure is retried on the next
 * call (so running the script + retrying works without a restart,
 * though a restart also clears it).
 */

let ensurePromise: Promise<boolean> | null = null;

export function ensureRmaStatusConstraint(): Promise<boolean> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      try {
        const existing = await pool.query(
          `SELECT pg_get_constraintdef(oid) AS def
             FROM pg_constraint
            WHERE conname = 'rma_cases_status_check'
              AND conrelid = 'public.rma_cases'::regclass`
        );
        const def: string = existing.rows[0]?.def || '';
        if (def.includes("'requested'") && def.includes("'rejected'")) {
          return true;
        }
        const values = RMA_STATUSES.map((s) => `'${s}'`).join(', ');
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`ALTER TABLE public.rma_cases DROP CONSTRAINT IF EXISTS rma_cases_status_check`);
          await client.query(
            `ALTER TABLE public.rma_cases ADD CONSTRAINT rma_cases_status_check CHECK (status = ANY (ARRAY[${values}]::text[]))`
          );
          await client.query(`ALTER TABLE public.rma_cases ALTER COLUMN status SET DEFAULT 'requested'`);
          await client.query(`ALTER TABLE public.rma_cases ALTER COLUMN received_at DROP DEFAULT`);
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          client.release();
        }
        console.log('ensureRmaStatusConstraint: rma_cases now allows requested/rejected.');
        return true;
      } catch (err: any) {
        console.error(
          'ensureRmaStatusConstraint FAILED — rma_cases may still reject requested/rejected. ' +
            'Run as postgres: .\\scripts\\run-sql.ps1 scripts\\add-rma-requested-status.sql —',
          err?.message || err
        );
        ensurePromise = null; // retry next call
        return false;
      }
    })();
  }
  return ensurePromise;
}

/**
 * Columns behind the "Received Product" receipt written fields
 * (Admin -> RMA -> Print Received Receipt): what staff type before
 * printing, plus which branch/staff member received the unit.
 * Same ownership caveat as ensureRmaStatusConstraint: on a
 * postgres-owned table the ALTER fails and Saiful runs
 * scripts/add-rma-receipt-fields.sql as postgres instead.
 * Returns true when the columns exist (callers then select/update
 * them; on false they fall back to NULL aliases / skip the write).
 */

export const RMA_RECEIPT_COLUMNS = [
  'received_condition',
  'accessories_received',
  'customer_note',
  'estimated_delivery_date',
  'received_branch_id',
  'received_by',
] as const;

let receiptEnsurePromise: Promise<boolean> | null = null;

export function ensureRmaReceiptColumns(): Promise<boolean> {
  if (!receiptEnsurePromise) {
    receiptEnsurePromise = (async () => {
      try {
        const existing = await pool.query(
          `SELECT column_name FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'rma_cases'
              AND column_name = ANY($1::text[])`,
          [[...RMA_RECEIPT_COLUMNS]]
        );
        if (existing.rows.length === RMA_RECEIPT_COLUMNS.length) return true;
        await pool.query(
          `ALTER TABLE public.rma_cases
             ADD COLUMN IF NOT EXISTS received_condition TEXT,
             ADD COLUMN IF NOT EXISTS accessories_received TEXT,
             ADD COLUMN IF NOT EXISTS customer_note TEXT,
             ADD COLUMN IF NOT EXISTS estimated_delivery_date DATE,
             ADD COLUMN IF NOT EXISTS received_branch_id INTEGER,
             ADD COLUMN IF NOT EXISTS received_by INTEGER`
        );
        console.log('ensureRmaReceiptColumns: rma_cases receipt columns ready.');
        return true;
      } catch (err: any) {
        console.error(
          'ensureRmaReceiptColumns FAILED — receipt written fields cannot be saved yet. ' +
            'Run as postgres: .\\scripts\\run-sql.ps1 scripts\\add-rma-receipt-fields.sql —',
          err?.message || err
        );
        receiptEnsurePromise = null; // retry next call
        return false;
      }
    })();
  }
  return receiptEnsurePromise;
}
