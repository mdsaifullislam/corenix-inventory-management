import pool, { ensureSchema } from '@/lib/db';
import { RMA_STATUSES } from '@/lib/rma-status';

/**
 * Widen rma_cases_status_check to allow 'requested'/'rejected' (the
 * Dec-3 dump constraint has only the original 11 values), make
 * 'requested' the column default, and drop received_at's DEFAULT
 * CURRENT_TIMESTAMP (a requested case has not been received yet;
 * received_at is stamped on approve/receive).
 *
 * Runs as the app user: ALTER TABLE needs table ownership, so on a
 * postgres-owned table this fails with 42501. The catalog is checked
 * first (already-migrated = no DDL attempted); a refusal warns once,
 * is cached for the process, and is reported via the boolean return.
 * The fix is
 * scripts/add-rma-requested-status.sql run as postgres
 * (.\scripts\run-sql.ps1 scripts\add-rma-requested-status.sql).
 * After running the script, restart. Transient failures (DB down)
 * retry on the next call.
 */

let ensurePromise: Promise<boolean> | null = null;
let constraintWarned = false;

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
        if (!constraintWarned) {
          constraintWarned = true;
          console.warn(
            'ensureRmaStatusConstraint skipped — rma_cases may still reject requested/rejected. ' +
              'Run as postgres: .\\scripts\\run-sql.ps1 scripts\\add-rma-requested-status.sql, then restart —',
            err?.message || err
          );
        }
        // 42501 (not table owner) will not heal in this process; keep
        // the cached false instead of re-running DDL + re-logging on
        // every RMA request. Anything else may heal: retry next call.
        if (err?.code !== '42501') ensurePromise = null;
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
      await ensureSchema(
        'rma-receipt-columns',
        [
          `ALTER TABLE public.rma_cases
             ADD COLUMN IF NOT EXISTS received_condition TEXT,
             ADD COLUMN IF NOT EXISTS accessories_received TEXT,
             ADD COLUMN IF NOT EXISTS customer_note TEXT,
             ADD COLUMN IF NOT EXISTS estimated_delivery_date DATE,
             ADD COLUMN IF NOT EXISTS received_branch_id INTEGER,
             ADD COLUMN IF NOT EXISTS received_by INTEGER`,
        ],
        {
          scriptHint:
            'run .\scripts\run-sql.ps1 scripts\add-rma-receipt-fields.sql as postgres, then restart',
        }
      );
      try {
        const existing = await pool.query(
          `SELECT column_name FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'rma_cases'
              AND column_name = ANY($1::text[])`,
          [[...RMA_RECEIPT_COLUMNS]]
        );
        return existing.rows.length === RMA_RECEIPT_COLUMNS.length;
      } catch {
        return false;
      }
    })();
  }
  return receiptEnsurePromise;
}
