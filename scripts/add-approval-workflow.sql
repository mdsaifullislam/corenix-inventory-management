-- Approval workflow schema: purchase, transfer, sales (POS + sell to
-- house), new users, and edit requests.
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

-- Sales approvals: POS orders + sell-to-house (partner_invoices type='sale'
-- already has the columns above).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS approval_kind VARCHAR(40);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS approval_requested_by INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS approval_reviewed_by INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS approval_reviewed_at TIMESTAMP;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS approval_note TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS approval_payload TEXT;

-- Users approvals: pending user has status='pending_approval' (cannot log in).
ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved';
ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_kind VARCHAR(40);
ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_requested_by INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_reviewed_by INTEGER;
ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_reviewed_at TIMESTAMP;
ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_note TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_payload TEXT;

-- POS pending sales park at order_status='pending' (already allowed by
-- orders_order_status_check) with approval_status='pending'; no
-- constraint change needed. Widen anyway so older pending_approval
-- rows/edits never fail if present:
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_order_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_order_status_check
  CHECK (order_status IN ('pending','pending_approval','confirmed','processing','shipped','delivered','cancelled','returned'));

-- Edit requests (non-admin edits to purchase/sale/transfer/user).
CREATE TABLE IF NOT EXISTS approval_requests (
  id SERIAL PRIMARY KEY,
  section VARCHAR(20) NOT NULL,
  kind VARCHAR(40) NOT NULL,
  record_id INTEGER NOT NULL,
  reference VARCHAR(100),
  title VARCHAR(255),
  payload TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  requested_by INTEGER,
  reviewed_by INTEGER,
  reviewed_at TIMESTAMP,
  review_note TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_approval_requests_status ON approval_requests (section, status, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_approval ON orders (approval_status);
CREATE INDEX IF NOT EXISTS idx_users_approval ON users (approval_status);

GRANT SELECT, INSERT, UPDATE, DELETE ON approval_requests TO PUBLIC;
GRANT USAGE, SELECT ON SEQUENCE approval_requests_id_seq TO PUBLIC;

COMMIT;

SELECT 'partner_invoices pending' AS check_name, COUNT(*) AS pending
FROM partner_invoices WHERE approval_status = 'pending'
UNION ALL
SELECT 'purchase_orders pending', COUNT(*) FROM purchase_orders WHERE approval_status = 'pending'
UNION ALL
SELECT 'stock_transfers pending', COUNT(*) FROM stock_transfers WHERE approval_status = 'pending'
UNION ALL
SELECT 'orders (POS sales) pending', COUNT(*) FROM orders WHERE approval_status = 'pending'
UNION ALL
SELECT 'users pending', COUNT(*) FROM users WHERE approval_status = 'pending'
UNION ALL
SELECT 'edit requests pending', COUNT(*) FROM approval_requests WHERE status = 'pending';
