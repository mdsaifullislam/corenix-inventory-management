-- Colour swatch hex per option value (Admin → Product Options + product edit).
-- Run once if the app DB user cannot ALTER tables, then restart:
--   .\scripts\run-sql.ps1 scripts\add-option-color-hex.sql
ALTER TABLE product_option_values ADD COLUMN IF NOT EXISTS color_hex VARCHAR(7);
ALTER TABLE option_library_values ADD COLUMN IF NOT EXISTS color_hex VARCHAR(7);
