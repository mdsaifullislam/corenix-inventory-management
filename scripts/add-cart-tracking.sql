-- Abandoned-cart tracking tables.
-- Run:  .\scripts\run-sql.ps1 scripts\add-cart-tracking.sql
--
-- Why: Admin -> Abandoned Carts shows customers who added products
-- to the cart but never placed an order. The storefront cart lives
-- in the browser; it syncs a snapshot into these two tables on every
-- add/remove/quantity change, and checkout marks the session
-- converted with the order id. The app tries to create the tables
-- itself (ensureCartTables in src/lib/cart-tracking.ts) but CREATE
-- TABLE needs ownership; run this as postgres if the app user cannot,
-- so the grants below are in place. Safe to re-run.

BEGIN;

CREATE TABLE IF NOT EXISTS public.cart_sessions (
  id SERIAL PRIMARY KEY,
  session_key VARCHAR(64) NOT NULL UNIQUE,
  customer_id INTEGER,
  staff_user_id INTEGER,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  converted_order_id INTEGER,
  item_count INTEGER NOT NULL DEFAULT 0,
  total_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  first_seen_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_activity_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  converted_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.cart_session_items (
  id SERIAL PRIMARY KEY,
  cart_session_id INTEGER NOT NULL REFERENCES public.cart_sessions(id) ON DELETE CASCADE,
  item_key VARCHAR(120) NOT NULL,
  product_id INTEGER,
  product_name TEXT NOT NULL,
  sku VARCHAR(80),
  slug VARCHAR(200),
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  added_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (cart_session_id, item_key)
);

-- Existing installs: staff/admin identity on carts (added later).
ALTER TABLE public.cart_sessions
  ADD COLUMN IF NOT EXISTS staff_user_id INTEGER;

CREATE INDEX IF NOT EXISTS idx_cart_sessions_activity
  ON public.cart_sessions (last_activity_at DESC);
CREATE INDEX IF NOT EXISTS idx_cart_sessions_status_activity
  ON public.cart_sessions (status, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS idx_cart_session_items_session
  ON public.cart_session_items (cart_session_id);

-- App user access (tables created as postgres are not automatically
-- usable by the app's DATABASE_URL user).
DO $$
DECLARE
  t TEXT;
  seq TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['cart_sessions', 'cart_session_items']
  LOOP
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO PUBLIC', t
    );
    seq := pg_get_serial_sequence('public.' || t, 'id');
    IF seq IS NOT NULL THEN
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO PUBLIC', seq);
    END IF;
    RAISE NOTICE 'Granted app access on %', t;
  END LOOP;
END $$;

COMMIT;

-- Verify: both tables should be listed.
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('cart_sessions', 'cart_session_items')
ORDER BY table_name;
