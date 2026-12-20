-- Bytex: fill missing specifications for 24 products (researched 2026-12-20)
-- Sources: Star Tech / Skyland / Revolution Technology BD / solitine.com (see specs.json)
BEGIN;
-- new attributes
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30899, NULL, 'Brand', 'brand', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30900, NULL, 'MPN', 'mpn', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30901, NULL, 'Fan', 'fan', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30902, NULL, 'Lock', 'lock', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30903, NULL, 'Door', 'door', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30904, NULL, 'Power Distribution Unit (PDU)', 'power_distribution_unit_pdu', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30905, NULL, 'Universal Sockets', 'universal_sockets', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30906, NULL, 'Feature', 'feature', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30907, NULL, 'Front Door', 'front_door', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30908, NULL, 'Panel Mount', 'panel_mount', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30909, NULL, 'Rack Type', 'rack_type', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30910, NULL, 'Rack Size (U)', 'rack_size_u', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30911, NULL, 'Rack Standard', 'rack_standard', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30912, NULL, 'Mounting Type', 'mounting_type', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30913, NULL, 'Door Material', 'door_material', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30914, NULL, 'Cooling Fan Support', 'cooling_fan_support', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30915, NULL, 'Cable Management', 'cable_management', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30916, NULL, 'Lockable Door', 'lockable_door', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30917, NULL, 'Removable Side Panel', 'removable_side_panel', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30918, NULL, 'Package Content', 'package_content', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30919, NULL, 'PDU', 'pdu', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30920, NULL, 'Glass Door', 'glass_door', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30921, NULL, 'Glass Door, Round Lock', 'glass_door_round_lock', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30922, NULL, 'Bay Type', 'bay_type', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30923, NULL, 'Minimum input voltage', 'minimum_input_voltage', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
INSERT INTO attributes (id, group_id, name, code, input_type, is_filterable, is_required, order_index) VALUES (30924, NULL, 'Server Compatibility', 'server_compatibility', 'text', 0, 0, 0) ON CONFLICT (id) DO NOTHING;
-- 31942 Toten 12U 600 x 450mm Server Rack  (https://www.skyland.com.bd/toten-el265-12-12u-server-rack)
DELETE FROM product_specifications WHERE product_id = 31942;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49956, 31942, 30899, 'Toten', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49957, 31942, 30022, '12U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49958, 31942, 30900, 'W2.6412.9001', 'MPN', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49959, 31942, 30152, '600 x 450mm', 'Size', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49960, 31942, 30901, '2 Fans (Low noise)', 'Fan', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49961, 31942, 30902, 'Round, DU: 6 ports', 'Lock', 5);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49962, 31942, 30903, 'Glass Door', 'Door', 6);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49963, 31942, 30897, '2 Fans', 'Fans', 7);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49964, 31942, 30173, '2 fans and 1 power supply unit (UNIVERSAL 6PORT) +2 L-style pieces+removable side Panel assortment of (25 cages, 25 nuts, 25 screws, 25 washers) 1.2 mm thickness.', 'Others', 8);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49965, 31942, 30107, 'No Warranty', 'Warranty', 9);
-- 31943 DateUp 8 Port PDU for Server Rack  (https://www.startech.com.bd/dateup-8-port-pdu)
DELETE FROM product_specifications WHERE product_id = 31943;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49966, 31943, 30022, '8 Port PDU', 'Model', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49967, 31943, 30904, '8 Port', 'Power Distribution Unit (PDU)', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49968, 31943, 30150, 'Black', 'Color', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49969, 31943, 30905, 'UK Plug', 'Universal Sockets', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49970, 31943, 30906, 'Metal', 'Feature', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49971, 31943, 30107, 'No warranty', 'Warranty', 5);
-- 31948 Nexakey NX-9U Wall Mount Server Rack  (https://www.startech.com.bd/nexakey-nx-9u-server-rack)
DELETE FROM product_specifications WHERE product_id = 31948;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49972, 31948, 30022, 'NX-9U', 'Model', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49973, 31948, 30907, 'Tempered Glass with Cam Lock', 'Front Door', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49974, 31948, 30901, '2x120mm Fan (Low Noise) on Vented Top Flush Panel', 'Fan', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49975, 31948, 30908, '4 x Panel Mount with Unit Indication', 'Panel Mount', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49976, 31948, 30042, '600mm (H) x 450mm (W) x 500mm (D)', 'Dimensions', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49977, 31948, 30107, 'No warranty', 'Warranty', 5);
-- 31949 Solitine SOL-265-6U 6U Server Rack  (https://www.solitine.com/products/solitine-networking-rack-sol-265-6u)
DELETE FROM product_specifications WHERE product_id = 31949;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49978, 31949, 30909, '6U Wall Mount / Floor Standing Compact Networking Rack', 'Rack Type', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49979, 31949, 30910, '6U', 'Rack Size (U)', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49980, 31949, 30911, '19-inch EIA-310-D Compliant', 'Rack Standard', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49981, 31949, 30429, '250 kg (Static Load)', 'Load Capacity', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49982, 31949, 30912, 'Wall Mount / Floor Standing', 'Mounting Type', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49983, 31949, 30913, 'Tempered Glass (Front), Perforated Steel (Rear)', 'Door Material', 5);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49984, 31949, 30042, '600×450mm', 'Dimensions', 6);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49985, 31949, 30105, '≈ 28 kg', 'Weight', 7);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49986, 31949, 30831, 'Front – Tempered Glass Door, Rear – Perforated Mesh Door', 'Door Type', 8);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49987, 31949, 30914, 'Yes (Top mount ready)', 'Cooling Fan Support', 9);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49988, 31949, 30915, 'Yes (Vertical Cable Managers)', 'Cable Management', 10);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49989, 31949, 30916, 'Yes (Front & Rear)', 'Lockable Door', 11);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49990, 31949, 30917, 'Yes (With Locks)', 'Removable Side Panel', 12);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49991, 31949, 30273, '-10°C ~ 55°C', 'Operating Temperature', 13);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49992, 31949, 30918, '1 × SOL-265-6U Server Rack (Assembled), 1 × 6-Port PDU (UK Type), Fixed Tray / Shelf, Castor Wheels + Leveling Feet, Wall Mounting Kit, Keys & User Manual', 'Package Content', 14);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49993, 31949, 30107, '1 Year Official Warranty', 'Warranty', 15);
-- 31950 Toten 6U 600 x 450mm Server Rack  (https://www.skyland.com.bd/toten-el265-6-6u-server-rack)
DELETE FROM product_specifications WHERE product_id = 31950;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49994, 31950, 30899, 'Toten', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49995, 31950, 30022, '6U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49996, 31950, 30900, 'W2.6406.9001', 'MPN', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49997, 31950, 30152, '600 x 450mm', 'Size', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49998, 31950, 30901, '2 Fans (Low noise)', 'Fan', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (49999, 31950, 30919, '6 ports', 'PDU', 5);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50000, 31950, 30903, 'Glass Door', 'Door', 6);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50001, 31950, 30897, '2', 'Fans', 7);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50002, 31950, 30173, '600x450mm Wall Mount, single Section, tempered Dark Blue glass door with Push lock, Plus 2 Fan, 1 PDU (UNIVERSAL 6PORT) +2 pcs L style,+removable side Panel set of: (25 cages, 25 nuts, 25 screws, 25 washers) 1.2 mm in thickness.', 'Others', 8);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50003, 31950, 30107, 'No Warranty', 'Warranty', 9);
-- 31951 Solitine SOL-265-9U 9U Server Rack  (https://www.startech.com.bd/solitine-sol-265-9u-wall-mount-server-rack)
DELETE FROM product_specifications WHERE product_id = 31951;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50004, 31951, 30022, 'SOL-265-9U', 'Model', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50005, 31951, 30209, '600×600 mm', 'Dimension', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50006, 31951, 30107, 'No warranty', 'Warranty', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50007, 31951, 30173, '9U Compact Rack 300 kg load capacity; Tempered Glass Front Door with excellent airflow; Top mount ready cooling fan support', 'Others', 3);
-- 31952 Toten 9U 600 x 450mm Server Rack  (https://www.skyland.com.bd/toten-el265-9-9u-server-rack)
DELETE FROM product_specifications WHERE product_id = 31952;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50008, 31952, 30899, 'Toten', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50009, 31952, 30022, '9U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50010, 31952, 30900, 'W2.6409.9001', 'MPN', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50011, 31952, 30152, '600 x 450mm', 'Size', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50012, 31952, 30901, '2 Fans (Low noise)', 'Fan', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50013, 31952, 30902, 'Round, DU: 6 ports', 'Lock', 5);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50014, 31952, 30920, 'Yes', 'Glass Door', 6);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50015, 31952, 30897, '2 Fans', 'Fans', 7);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50016, 31952, 30173, '600x450, Wall Mount, single Section, the front door is a tempered Dark Blue glass door with a Push-lock, + 2 fans, 2 fans will aid in temperature regulation within the rack. 1 x PDU (UNIVERSAL 6 PORT)+2 x L style+removable side Panel assortment of: (25 cages, 25 nuts, 25 screws, 25 washers) 1.2 mm thickness.', 'Others', 8);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50017, 31952, 30107, 'No Warranty', 'Warranty', 9);
-- 31953 DATEUP 9U Server Rack (600x450x501)  (https://www.startech.com.bd/dateup-9u-server-rack)
DELETE FROM product_specifications WHERE product_id = 31953;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50018, 31953, 30022, '9U', 'Model', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50019, 31953, 30152, '600x450x501', 'Size', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50020, 31953, 30901, '2 Fans (Low noise)', 'Fan', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50021, 31953, 30919, '6-port universal socket', 'PDU', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50022, 31953, 30921, 'Yes', 'Glass Door, Round Lock', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50023, 31953, 30107, 'No warranty', 'Warranty', 5);
-- 31954 Solitine SOL-266-9U 9U Server Rack  (https://www.startech.com.bd/solitine-sol-266-9u-wall-mount-server-rack)
DELETE FROM product_specifications WHERE product_id = 31954;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50024, 31954, 30022, 'SOL-266-9U', 'Model', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50025, 31954, 30209, '600×600 mm', 'Dimension', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50026, 31954, 30107, 'No warranty', 'Warranty', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50027, 31954, 30173, '9U Compact Rack 300 kg load capacity; Tempered Glass Front Door with excellent airflow; Top mount ready cooling fan support', 'Others', 3);
-- 31955 Safenet 6U Wall Mount Network Cabinet with PDU  (https://www.startech.com.bd/safenet-6u-wall-mount-network-cabinet)
DELETE FROM product_specifications WHERE product_id = 31955;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50028, 31955, 30899, 'Safenet', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50029, 31955, 30900, 'SNW6406', 'MPN', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50030, 31955, 30022, '6U', 'Model', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50031, 31955, 30209, '600 x 450 x 380 mm', 'Dimension', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50032, 31955, 30173, 'Tempered Glass side with Advanced Swivel Lock; Adjustable Front and Rear Vertical Rails; Preinstalled 2-Fans on top and Brush Panel', 'Others', 4);
-- 31956 Solitine SOL-265-12U 12U Server Rack  (https://www.startech.com.bd/solitine-sol-265-12u-server-rack)
DELETE FROM product_specifications WHERE product_id = 31956;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50033, 31956, 30022, 'SOL-265-12U', 'Model', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50034, 31956, 30209, '600 x 450mm', 'Dimension', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50035, 31956, 30107, 'No warranty', 'Warranty', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50036, 31956, 30173, '12U Compact Rack 350 kg load capacity; Tempered Glass Front Door with excellent airflow; 6-Port PDU, 2 cooling fan support Top mount', 'Others', 3);
-- 31995 Toten 6U 600 x 600mm Server Rack  (https://www.skyland.com.bd/toten-6u-600-x-600-server-rack)
DELETE FROM product_specifications WHERE product_id = 31995;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50037, 31995, 30899, 'Toten', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50038, 31995, 30022, '6U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50039, 31995, 30900, 'W2.6606.9001', 'MPN', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50040, 31995, 30897, '2', 'Fans', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50041, 31995, 30173, 'Wall mounted server cabinet and toughened glass front door with 1 x Fixed Shelf, 1 x 6port PDU, 1 x 2 Fan', 'Others', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50042, 31995, 30107, 'No Warranty', 'Warranty', 5);
-- 31996 Toten 9U 600 x 600mm Server Rack  (https://www.skyland.com.bd/toten-el266-9-9u-server-rack)
DELETE FROM product_specifications WHERE product_id = 31996;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50043, 31996, 30899, 'Toten', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50044, 31996, 30022, '9U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50045, 31996, 30900, 'P2.6609.9001', 'MPN', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50046, 31996, 30897, '2 Fans', 'Fans', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50047, 31996, 30173, '600x600, Wall Mount, single Section, the front door is a tempered Dark Blue glass door with a Push-lock, + 2 fans, 2 fans will aid in temperature regulation within the rack. 1 x PDU (UNIVERSAL 6 PORT)+2 x L style+removable side Panel assortment of: (25 cages, 25 nuts, 25 screws, 25 washers) 1.2 mm thickness.', 'Others', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50048, 31996, 30107, 'No Warranty', 'Warranty', 5);
-- 31997 Safenet 9U Wall Mount Network Cabinet with PDU  (https://www.revolutiontech.com.bd/product/safenet-9u-wall-mount-network-cabinet-with-pdu)
DELETE FROM product_specifications WHERE product_id = 31997;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50049, 31997, 30900, 'SNW6409', 'MPN', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50050, 31997, 30022, '9U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50051, 31997, 30209, '600 x 450 x 500 mm', 'Dimension', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50052, 31997, 30173, 'Tempered Glass side with Advanced Swivel Lock; Adjustable Front and Rear Vertical Rails; Preinstalled 2-Fans on top and Brush Panel', 'Others', 3);
-- 32000 Toten 12U 600 x 600mm Server Rack  (https://www.skyland.com.bd/toten-el266-12-12u-server-rack)
DELETE FROM product_specifications WHERE product_id = 32000;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50053, 32000, 30899, 'Toten', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50054, 32000, 30022, '12U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50055, 32000, 30900, 'P2.6612.9001', 'MPN', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50056, 32000, 30897, '2 Fans (Low noise)', 'Fans', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50057, 32000, 30173, '600x600mm, Wall Mount, single Section, and has a tempered front door. Dark blue glass door with push lock, including 2 fans and 1 power supply unit (UNIVERSAL 6PORT) +2 L-style pieces+removable side Panel assortment of (25 cages, 25 nuts, 25 screws, 25 washers) 1.2 mm thickness.', 'Others', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50058, 32000, 30107, 'No Warranty', 'Warranty', 5);
-- 32001 Solitine SOL-266-12U 12U Server Rack  (https://www.solitine.com/products/solitine-networking-rack-sol-266-12u)
DELETE FROM product_specifications WHERE product_id = 32001;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50059, 32001, 30909, '12U Floor Standing / Wall Mountable Networking Server Rack', 'Rack Type', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50060, 32001, 30150, 'Black', 'Color', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50061, 32001, 30910, '12U', 'Rack Size (U)', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50062, 32001, 30911, '19-inch EIA-310-D Compliant', 'Rack Standard', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50063, 32001, 30429, '350 kg (Static Load)', 'Load Capacity', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50064, 32001, 30912, 'Floor Standing / Wall Mount', 'Mounting Type', 5);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50065, 32001, 30913, 'Tempered Glass (Front), Perforated Steel (Rear)', 'Door Material', 6);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50066, 32001, 30042, '600 × 600 × 635 mm (approx.)', 'Dimensions', 7);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50067, 32001, 30105, '≈ 38 kg', 'Weight', 8);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50068, 32001, 30831, 'Front – Tempered Glass Door, Rear – Perforated Mesh Door', 'Door Type', 9);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50069, 32001, 30914, 'Yes (Top mount ready)', 'Cooling Fan Support', 10);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50070, 32001, 30915, 'Yes (Vertical Cable Managers)', 'Cable Management', 11);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50071, 32001, 30916, 'Yes (Front & Rear)', 'Lockable Door', 12);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50072, 32001, 30917, 'Yes (With Locks)', 'Removable Side Panel', 13);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50073, 32001, 30273, '-10°C ~ 55°C', 'Operating Temperature', 14);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50074, 32001, 30918, '1 × SOL-266-12U Server Rack (Assembled), 1 × 6-Port PDU (UK Type), Fixed Tray / Shelf, Castor Wheels + Leveling Feet, Mounting Hardware Kit, Keys & User Manual', 'Package Content', 15);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50075, 32001, 30107, '1 Year Official Warranty', 'Warranty', 16);
-- 32004 Safenet 12U Wall Mount Network Cabinet with PDU  (https://revolutiontech.com.bd/product/safenet-12u-wall-mount-network-cabinet-with-pdu)
DELETE FROM product_specifications WHERE product_id = 32004;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50076, 32004, 30900, 'SNW6612', 'MPN', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50077, 32004, 30022, '12U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50078, 32004, 30209, '600 x 600 x 635 mm', 'Dimension', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50079, 32004, 30173, 'Tempered Glass side with Advanced Swivel Lock; Adjustable Front and Rear Vertical Rails; Preinstalled 2-Fans on top and Brush Panel', 'Others', 3);
-- 32006 Toten 15U 600 x 600mm Server Rack  (https://www.startech.com.bd/toten-el266-15-15u-server-rack)
DELETE FROM product_specifications WHERE product_id = 32006;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50080, 32006, 30899, 'Toten', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50081, 32006, 30900, 'P2.6615.9001', 'MPN', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50082, 32006, 30022, '15U', 'Model', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50083, 32006, 30152, '600 x 600mm', 'Size', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50084, 32006, 30901, '2 Fans (Low noise)', 'Fan', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50085, 32006, 30902, 'Round, DU: 6 ports', 'Lock', 5);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50086, 32006, 30906, 'Glass Door', 'Feature', 6);
-- 32007 Safenet 15U Wall Mount Network Cabinet with PDU  (https://www.startech.com.bd/safenet-15u-wall-mount-network-cabinet)
DELETE FROM product_specifications WHERE product_id = 32007;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50087, 32007, 30899, 'Safenet', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50088, 32007, 30900, 'SNW6615', 'MPN', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50089, 32007, 30022, '15U', 'Model', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50090, 32007, 30209, '600 x 600 x 770 mm', 'Dimension', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50091, 32007, 30173, 'Tempered Glass side with Advanced Swivel Lock; Adjustable Front and Rear Vertical Rails; Preinstalled 2-Fans on top and Brush Panel', 'Others', 4);
-- 32008 Safenet 18U Wall Mount Network Cabinet with PDU  (https://www.startech.com.bd/safenet-18u-network-cabinet)
DELETE FROM product_specifications WHERE product_id = 32008;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50092, 32008, 30899, 'Safenet', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50093, 32008, 30900, 'SNW6618', 'MPN', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50094, 32008, 30022, '18U', 'Model', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50095, 32008, 30906, 'Tempered Glass side with Advanced Swivel Lock', 'Feature', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50096, 32008, 30906, 'Adjustable Front and Rear Vertical Rails', 'Feature', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50097, 32008, 30906, 'Preinstalled 2-Fans on top and Brush Panel', 'Feature', 5);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50098, 32008, 30209, '600 x 600 x 1800 mm', 'Dimension', 6);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50099, 32008, 30107, 'No Warranty', 'Warranty', 7);
-- 32009 Toten 22U 600 x 600mm Server Rack  (https://www.startech.com.bd/toten-22u-600-600mm-server-rack)
DELETE FROM product_specifications WHERE product_id = 32009;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50100, 32009, 30899, 'Toten', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50101, 32009, 30022, '22U', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50102, 32009, 30152, '600 x 600mm', 'Size', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50103, 32009, 30901, '2 Fans (Low noise)', 'Fan', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50104, 32009, 30919, '6 ports', 'PDU', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50105, 32009, 30906, 'Glass front door With Push Lock', 'Feature', 5);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50106, 32009, 30107, 'No Warranty', 'Warranty', 6);
-- 32025 Dell Server 2.5" HDD Bay  (https://www.startech.com.bd/dell-server-2-point-5-inch-bay)
DELETE FROM product_specifications WHERE product_id = 32025;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50107, 32025, 30899, 'Dell', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50108, 32025, 30022, 'Dell Server 2.5" HDD Bay', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50109, 32025, 30922, '2.5" Hot Swap bay', 'Bay Type', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50110, 32025, 30221, '3.5-inch Hybrid Carrier', 'Form Factor', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50111, 32025, 43, 'SATA, SAS, SAS NL', 'Interface', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50112, 32025, 30412, 'Dell Server', 'Compatibility', 5);
-- 32026 Dell Server 3.5" HDD Bay  (https://www.startech.com.bd/dell-server-3-point-5-inch-hdd-bay)
DELETE FROM product_specifications WHERE product_id = 32026;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50113, 32026, 30899, 'Dell', 'Brand', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50114, 32026, 30022, 'Dell Server 3.5" HDD Bay', 'Model', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50115, 32026, 30906, 'For Dell R&T Series with 3.5" drive configuration', 'Feature', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50116, 32026, 30906, 'Supports 3.5" and 2.5" drives', 'Feature', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50117, 32026, 30906, 'Works with PowerEdge servers', 'Feature', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50118, 32026, 30042, '9.45 x 5.51 x 1.57 inches', 'Dimensions', 5);
-- 32036 Dell 550-Watt Hot-Plug Server Power Supply  (https://www.startech.com.bd/dell-550-watt-server-power-supply)
DELETE FROM product_specifications WHERE product_id = 32036;
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50119, 32036, 30022, 'Dell 550-Watt', 'Model', 0);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50120, 32036, 30482, '550 Watts', 'Output Power', 1);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50121, 32036, 30427, '100-240V AC', 'Input Voltage', 2);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50122, 32036, 30923, '100 volts', 'Minimum input voltage', 3);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50123, 32036, 30924, 'R330, R340, R430, R440, R6415, R6515, XR2', 'Server Compatibility', 4);
INSERT INTO product_specifications (id, product_id, attribute_id, attribute_value, custom_label, order_index) VALUES (50124, 32036, 30107, '1 years', 'Warranty', 5);
COMMIT;
-- 169 specification rows for 24 products; 26 new attributes
