-- Bytex: fix missing details for Fantech Shikari K515 Gaming Keyboard (product 31489)
-- Specs: Star Tech / BD retailer listings for exact model (2026-12-21)
BEGIN;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Brand', 'brand', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Model', 'model', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Type', 'type', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Connection Type', 'connection_type', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Interface', 'interface', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Number of Keys', 'number_of_keys', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Switch Type', 'switch_type', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Anti-Ghosting', 'anti_ghosting', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Backlight', 'backlight', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Material', 'material', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Color', 'color', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Dimensions', 'dimensions', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Weight', 'weight', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Warranty', 'warranty', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;
INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (NULL, 'Others', 'others', 'text', 0, 0, 0) ON CONFLICT DO NOTHING;

DELETE FROM product_specifications WHERE product_id = 31489;
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT 31489, (SELECT id FROM attributes WHERE lower(name) = lower(t.label) ORDER BY id LIMIT 1), t.val, t.label, t.ord
FROM (VALUES
  ('Brand', 'Fantech', 0),
  ('Model', 'Shikari K515', 1),
  ('Type', 'Gaming Keyboard', 2),
  ('Connection Type', 'Wired', 3),
  ('Interface', 'USB', 4),
  ('Number of Keys', '104 Keys', 5),
  ('Switch Type', 'Membrane', 6),
  ('Anti-Ghosting', '6 Keys', 7),
  ('Backlight', 'RGB, 3 Lighting Modes', 8),
  ('Material', 'ABS', 9),
  ('Color', 'Black', 10),
  ('Dimensions', '440 x 130 x 30mm', 11),
  ('Weight', '429.3g', 12),
  ('Warranty', '01 year warranty', 13),
  ('Others', 'Adjustable height, multimedia controls, transparent cover and keycaps for enhanced lighting', 14)
) AS t(label, val, ord);

-- Fill key features / overview only where empty
UPDATE product_descriptions
SET key_features_json = '["104-key full-size layout with multimedia controls","6-key anti-ghosting","RGB backlight with 3 lighting modes","Membrane switch, quiet typing","Adjustable height design","Wired USB, plug and play"]'
WHERE product_id = 31489 AND (key_features_json IS NULL OR key_features_json = '' OR key_features_json = '[]');
COMMIT;
