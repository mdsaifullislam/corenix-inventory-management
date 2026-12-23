-- reconcile-legacy-online-order-stock.sql
--
-- ONE-TIME cleanup for online orders placed BEFORE the checkout-truth
-- fix. Back then, placing an order only did reserved_qty += qty and
-- nothing ever released or converted it, so today:
--   * cancelled online orders still hold reserved_qty forever
--     (that stock looks unsellable), and
--   * delivered online orders never deducted quantity or reserved_qty
--     (available stock is understated, and the units look resellable).
--
-- Orders placed after the fix are handled by the app itself
-- (Admin -> Orders status change moves the stock) and carry a
-- '[checkout-v2]' marker in their notes, so this script skips them
-- whenever you run it. It also stamps '[stock-reconciled]' on the
-- orders it fixes — running it twice does nothing the second time.
--
-- HOW TO RUN (Saiful, on your laptop, database corenix_db):
--   1. Run it as-is first. The UPDATEs are inside a transaction that
--      ends with ROLLBACK, so you only see the preview counts.
--   2. Check the preview numbers look right (compare with Admin ->
--      Orders: cancelled / delivered online orders).
--   3. Change the final ROLLBACK to COMMIT and run it once more.
--
--   & "C:\Program Files\PostgreSQL\19\bin\psql.exe" -U postgres -d corenix_db -f scripts\reconcile-legacy-online-order-stock.sql
--
-- WARNING: if you already fixed some of these counters by hand in
-- the database, this script would adjust them a second time. The
-- preview shows exactly which product/branch rows will change and
-- by how much — eyeball it before committing.

BEGIN;

-- Preview 1: reserved_qty stuck on cancelled/returned online orders.
SELECT 'release reserved (cancelled/returned)' AS action,
       o.branch_id, oi.product_id, p.name, SUM(oi.quantity) AS units
FROM orders o
JOIN order_items oi ON oi.order_id = o.id
LEFT JOIN products p ON p.id = oi.product_id
WHERE o.order_type = 'online'
  AND o.order_status IN ('cancelled', 'returned')
  AND COALESCE(o.notes, '') NOT LIKE '%[stock-reconciled]%'
  AND COALESCE(o.notes, '') NOT LIKE '%[checkout-v2]%'
GROUP BY o.branch_id, oi.product_id, p.name
ORDER BY o.branch_id, oi.product_id;

-- Preview 2: quantity + reserved_qty never deducted on delivered
-- online orders.
SELECT 'deduct quantity+reserved (delivered)' AS action,
       o.branch_id, oi.product_id, p.name, SUM(oi.quantity) AS units
FROM orders o
JOIN order_items oi ON oi.order_id = o.id
LEFT JOIN products p ON p.id = oi.product_id
WHERE o.order_type = 'online'
  AND o.order_status = 'delivered'
  AND COALESCE(o.notes, '') NOT LIKE '%[stock-reconciled]%'
  AND COALESCE(o.notes, '') NOT LIKE '%[checkout-v2]%'
GROUP BY o.branch_id, oi.product_id, p.name
ORDER BY o.branch_id, oi.product_id;

-- Apply 1: release the stuck reservations.
UPDATE inventory inv
SET reserved_qty = GREATEST(0, inv.reserved_qty - agg.units)
FROM (
  SELECT o.branch_id, oi.product_id, SUM(oi.quantity) AS units
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.order_type = 'online'
    AND o.order_status IN ('cancelled', 'returned')
    AND COALESCE(o.notes, '') NOT LIKE '%[stock-reconciled]%'
  AND COALESCE(o.notes, '') NOT LIKE '%[checkout-v2]%'
  GROUP BY o.branch_id, oi.product_id
) agg
WHERE inv.branch_id = agg.branch_id
  AND inv.product_id = agg.product_id;

-- Apply 2: deduct delivered units from quantity and reserved_qty.
UPDATE inventory inv
SET quantity = GREATEST(0, inv.quantity - agg.units),
    reserved_qty = GREATEST(0, inv.reserved_qty - agg.units)
FROM (
  SELECT o.branch_id, oi.product_id, SUM(oi.quantity) AS units
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.order_type = 'online'
    AND o.order_status = 'delivered'
    AND COALESCE(o.notes, '') NOT LIKE '%[stock-reconciled]%'
  AND COALESCE(o.notes, '') NOT LIKE '%[checkout-v2]%'
  GROUP BY o.branch_id, oi.product_id
) agg
WHERE inv.branch_id = agg.branch_id
  AND inv.product_id = agg.product_id;

-- Stamp the marker so a second run is a no-op, and so these orders
-- are recognisable in Admin -> Orders.
UPDATE orders
SET notes = COALESCE(notes, '') || ' [stock-reconciled]'
WHERE order_type = 'online'
  AND order_status IN ('cancelled', 'returned', 'delivered')
  AND COALESCE(notes, '') NOT LIKE '%[stock-reconciled]%'
  AND COALESCE(notes, '') NOT LIKE '%[checkout-v2]%';

-- Preview run: leave as ROLLBACK. Change to COMMIT to apply.
ROLLBACK;
