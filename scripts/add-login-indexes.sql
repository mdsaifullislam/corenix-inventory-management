-- Login lookup indexes: the app matches LOWER(email) OR phone, but the
-- restored dump only indexes plain email (and customers.phone).
-- Run once as postgres if the app DB user cannot create indexes:
--   .\scripts\run-sql.ps1 scripts\add-login-indexes.sql
-- Safe to re-run.
CREATE INDEX IF NOT EXISTS idx_users_lower_email ON public.users (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_phone ON public.users (phone);
CREATE INDEX IF NOT EXISTS idx_customers_lower_email ON public.customers (LOWER(email));
