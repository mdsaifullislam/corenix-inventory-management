-- Bytex: add ASUS ROG Astral GeForce RTX 5090 32GB GDDR7 OC Edition
-- Source: https://rog.asus.com/graphics-cards/graphics-cards/rog-astral/rog-astral-rtx5090-o32g-gaming/spec/
-- Safe to re-run: does nothing if the product slug already exists.
-- Price is 0 with Call for Price — set the real price in Admin > Products.
BEGIN;

DO $$
DECLARE
  v_brand_id INTEGER;
  v_category_id INTEGER;
  v_product_id INTEGER;
  v_slug TEXT := 'asus-rog-astral-geforce-rtx-5090-32gb-gddr7-oc-edition';
BEGIN
  IF EXISTS (SELECT 1 FROM products WHERE slug = v_slug) THEN
    RAISE NOTICE 'Product already exists, skipping.';
    RETURN;
  END IF;

  SELECT id INTO v_brand_id FROM brands
   WHERE lower(name) = 'asus' OR slug = 'asus' LIMIT 1;
  IF v_brand_id IS NULL THEN
    INSERT INTO brands (name, slug, is_active) VALUES ('ASUS', 'asus', 1)
    RETURNING id INTO v_brand_id;
  END IF;

  SELECT id INTO v_category_id FROM categories
   WHERE slug IN ('graphics-card', 'graphics-cards', 'gpu')
      OR lower(name) LIKE '%graphics card%'
   ORDER BY CASE WHEN slug = 'graphics-card' THEN 0 ELSE 1 END
   LIMIT 1;

  INSERT INTO products (
    name, slug, sku, model, mpn, brand_id, category_id, warranty_period,
    status, stock_status, purchase_cost, avg_cost, selling_price,
    discount_price, min_selling_price, discount_amount, discount_percent,
    is_featured, is_hot, is_new, is_pc_builder, pc_builder_component, seo_score
  ) VALUES (
    'ASUS ROG Astral GeForce RTX 5090 32GB GDDR7 OC Edition',
    v_slug,
    'ROG-ASTRAL-RTX5090-O32G',
    'ROG-ASTRAL-RTX5090-O32G-GAMING',
    'ROG-ASTRAL-RTX5090-O32G-GAMING',
    v_brand_id, v_category_id, NULL,
    'published', 'call_for_price', 0, 0, 0,
    NULL, 0, 0, 0,
    1, 1, 1, 1, 'gpu', 92
  ) RETURNING id INTO v_product_id;

  INSERT INTO product_images (product_id, image_url, alt_text, is_primary) VALUES
    (v_product_id, 'https://dlcdnwebimgs.asus.com/gain/128A96DB-DA90-4C45-A7A7-2A56F9F4F48A/w1000/fwebp',
     'ASUS ROG Astral GeForce RTX 5090 32GB GDDR7 OC Edition', 1);

  INSERT INTO product_descriptions (product_id, overview, key_features_json, what_in_box, warranty_info) VALUES (
    v_product_id,
    'The ROG Astral GeForce RTX 5090 introduces ROG''s first quad-fan graphics card, coupled with a patented vapor chamber, increased heatsink fin density, a phase-change GPU thermal pad, towering default clock speeds, and boosted power delivery with 80-amp MOSFETs. A die-cast frame and metal GPU bracket deliver absolute performance for the most demanding gaming scenarios.',
    '["Quad-fan design boosts air flow and pressure by up to 20%","Patented vapor chamber with milled heatspreader for lower GPU temperatures","Phase-change GPU thermal pad for optimal heat transfer","3.8-slot massive heatsink optimized for airflow from four Axial-tech fans","80-amp MOSFETs deliver over 35% more power headroom","Protective PCB coating against moisture and debris","Dual BIOS: Performance and Quiet modes","Aura Sync ARGB lighting","GPU Tweak III tuning utility"]',
    '1 x Speedsetup Manual, 1 x ROG Graphics Card Holder, 1 x ROG Velcro Hook & Loop, 1 x ROG Magnet, 1 x ROG Graphics Card Keycap, 1 x ROG PCB Ruler, 1 x Thank You Card, 1 x Adapter Cable (1 to 4)',
    NULL
  );

  INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index) VALUES
    (v_product_id, NULL, 'ROG Astral GeForce RTX 5090 32GB GDDR7 OC Edition', 'Model', 1),
    (v_product_id, NULL, 'NVIDIA GeForce RTX 5090', 'Graphic Engine', 2),
    (v_product_id, NULL, '3352 TOPs', 'AI Performance', 3),
    (v_product_id, NULL, 'PCI Express 5.0', 'Bus Standard', 4),
    (v_product_id, NULL, 'OpenGL 4.6', 'OpenGL', 5),
    (v_product_id, NULL, '32GB GDDR7', 'Video Memory', 6),
    (v_product_id, NULL, 'OC mode: 2610 MHz, Default mode: 2580 MHz (Boost clock)', 'Engine Clock', 7),
    (v_product_id, NULL, '21760', 'CUDA Core', 8),
    (v_product_id, NULL, '28 Gbps', 'Memory Speed', 9),
    (v_product_id, NULL, '512-bit', 'Memory Interface', 10),
    (v_product_id, NULL, '7680 x 4320', 'Digital Max Resolution', 11),
    (v_product_id, NULL, '2 x Native HDMI 2.1b, 3 x Native DisplayPort 2.1b', 'Interface', 12),
    (v_product_id, NULL, 'Yes (2.3)', 'HDCP Support', 13),
    (v_product_id, NULL, '4', 'Maximum Display Support', 14),
    (v_product_id, NULL, 'No', 'NVlink / Crossfire Support', 15),
    (v_product_id, NULL, 'ASUS GPU Tweak III, MuseTree, GeForce Game Ready Driver, Studio Driver', 'Software', 16),
    (v_product_id, NULL, '357.6 x 149.3 x 76 mm (14.1 x 5.9 x 3 inch)', 'Dimensions', 17),
    (v_product_id, NULL, '1000W', 'Recommended PSU', 18),
    (v_product_id, NULL, '1 x 16-pin', 'Power Connectors', 19),
    (v_product_id, NULL, '3.8 Slot', 'Slot', 20),
    (v_product_id, NULL, 'ARGB', 'AURA SYNC', 21),
    (v_product_id, NULL, 'Quad Axial-tech fans, patented vapor chamber, phase-change GPU thermal pad', 'Cooling', 22);

  RAISE NOTICE 'Added product id %', v_product_id;
END $$;

COMMIT;
