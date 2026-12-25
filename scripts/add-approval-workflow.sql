-- Purchase / transfer approval workflow schema.
-- Run as postgres if the app DB user cannot ALTER these tables:
--   .\scripts\run-sql.ps1 scripts\add-approval-workflow.sql
-- then restart the app. Idempotent; existing rows default to
-- approval_status='approved' (legacy behaviour unchanged).
BEGIN;

ALTER TABLE partner_invoices ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE partner_invoices ADD COLUMN IF NOT EXISTS approval_kind VARCHAR(40);
ALTER TABLE partner_invoices ADD COLUMN IF NOT EXISTS approval_requested_by INTEGER;
ALTER TABLE partner_invoices ADD COLUMN IF NOT EXISTS approval_reviewed_by INTEGER;
ALTER TABLE partner_invoices ADD COLUMN IF NOT EXISTS approval_reviewed_at TIMESTAMP;
ALTER TABLE partner_invoices ADD COLUMN IF NOT EXISTS approval_note TEXT;
ALTER TABLE partner_invoices ADD COLUMN IF NOT EXISTS approval_payload TEXT;

ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS approval_kind VARCHAR(40);
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS approval_requested_by INTEGER;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS approval_reviewed_by INTEGER;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS approval_reviewed_at TIMESTAMP;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS approval_note TEXT;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS approval_payload TEXT;

ALTER TABLE stock_transfers ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE stock_transfers ADD COLUMN IF NOT EXISTS approval_kind VARCHAR(40);
ALTER TABLE stock_transfers ADD COLUMN IF NOT EXISTS approval_requested_by INTEGER;
ALTER TABLE stock_transfers ADD COLUMN IF NOT EXISTS approval_reviewed_by INTEGER;
ALTER TABLE stock_transfers ADD COLUMN IF NOT EXISTS approval_reviewed_at TIMESTAMP;
ALTER TABLE stock_transfers ADD COLUMN IF NOT EXISTS approval_note TEXT;
ALTER TABLE stock_transfers ADD COLUMN IF NOT EXISTS approval_payload TEXT;

CREATE TABLE IF NOT EXISTS approval_events (
  id SERIAL PRIMARY KEY,
  kind VARCHAR(40) NOT NULL,
  record_id INTEGER NOT NULL,
  reference VARCHAR(100),
  action VARCHAR(30) NOT NULL,
  actor_id INTEGER,
  actor_name VARCHAR(150),
  note TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_approval_events_created ON approval_events (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_partner_invoices_approval ON partner_invoices (approval_status);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_approval ON purchase_orders (approval_status);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_approval ON stock_transfers (approval_status);

-- Grants for the app user (tables may be postgres-owned). Adjust the
-- role name if your DATABASE_URL user is not the one running the app;
-- PUBLIC grant keeps the local single-laptop setup working either way.
GRANT SELECT, INSERT, UPDATE, DELETE ON approval_events TO PUBLIC;
GRANT USAGE, SELECT ON SEQUENCE approval_events_id_seq TO PUBLIC;

COMMIT;

SELECT 'partner_invoices pending' AS check_name, COUNT(*) AS pending
FROM partner_invoices WHERE approval_status = 'pending'
UNION ALL
SELECT 'purchase_orders pending', COUNT(*) FROM purchase_orders WHERE approval_status = 'pending'
UNION ALL
SELECT 'stock_transfers pending', COUNT(*) FROM stock_transfers WHERE approval_status = 'pending';
