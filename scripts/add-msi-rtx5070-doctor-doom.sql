-- Bytex: add MSI GeForce RTX 5070 12G DOCTOR DOOM EDITION OC
-- Source: https://www.msi.com/Graphics-Card/GeForce-RTX-5070-12G-DOCTOR-DOOM-EDITION-OC/Specification
-- Safe to re-run: does nothing if the product slug already exists.
-- Price is 0 with Call for Price — set the real price in Admin > Products.
BEGIN;

DO $$
DECLARE
  v_brand_id INTEGER;
  v_category_id INTEGER;
  v_product_id INTEGER;
  v_slug TEXT := 'msi-geforce-rtx-5070-12g-doctor-doom-edition-oc';
BEGIN
  SELECT id INTO v_product_id FROM products WHERE slug = v_slug LIMIT 1;
  IF v_product_id IS NOT NULL THEN
    -- Product exists: refresh its gallery with official MSI images only.
    DELETE FROM product_images WHERE product_id = v_product_id;
    INSERT INTO product_images (product_id, image_url, alt_text, is_primary) VALUES
      (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/design/dr-design-lighting-big.png', 'MSI GeForce RTX 5070 12G DOCTOR DOOM EDITION OC', 1),
      (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-torx-fan.png', 'TORX FAN 5.0', 0),
      (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-cooper.png', 'Copper baseplate', 0),
      (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-core-pipes.png', 'Core Pipes', 0),
      (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-backplate.png', 'Metal backplate', 0),
      (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-zero-frozr.png', 'ZERO FROZR', 0),
      (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/colorbox/doom-small-doll.png', 'Doctor Doom collectible figure', 0);
    RAISE NOTICE 'Product exists: official MSI gallery images refreshed for id %', v_product_id;
    RETURN;
  END IF;

  SELECT id INTO v_brand_id FROM brands
   WHERE lower(name) = 'msi' OR slug = 'msi' LIMIT 1;
  IF v_brand_id IS NULL THEN
    INSERT INTO brands (name, slug, is_active) VALUES ('MSI', 'msi', 1)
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
    'MSI GeForce RTX 5070 12G DOCTOR DOOM EDITION OC',
    v_slug,
    'G5070-12DRDEC',
    'GeForce RTX 5070 12G DOCTOR DOOM EDITION OC',
    'G5070-12DRDEC',
    v_brand_id, v_category_id, NULL,
    'published', 'call_for_price', 0, 0, 0,
    NULL, 0, 0, 0,
    1, 1, 1, 1, 'gpu', 92
  ) RETURNING id INTO v_product_id;

  INSERT INTO product_images (product_id, image_url, alt_text, is_primary) VALUES
    (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/design/dr-design-lighting-big.png', 'MSI GeForce RTX 5070 12G DOCTOR DOOM EDITION OC', 1),
    (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-torx-fan.png', 'TORX FAN 5.0', 0),
    (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-cooper.png', 'Copper baseplate', 0),
    (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-core-pipes.png', 'Core Pipes', 0),
    (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-backplate.png', 'Metal backplate', 0),
    (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/thermal/thermal-zero-frozr.png', 'ZERO FROZR', 0),
    (v_product_id, 'https://storage-asset.msi.com/global/picture/image/feature/vga/NVIDIA/2026/rtx-5070-12g-doctor-doom-edition/colorbox/doom-small-doll.png', 'Doctor Doom collectible figure', 0);

  INSERT INTO product_descriptions (product_id, overview, key_features_json, what_in_box, warranty_info) VALUES (
    v_product_id,
    'Doctor Doom commands this special edition, a symbol of intellect, strength, and absolute authority. The MSI GeForce RTX 5070 12G DOCTOR DOOM EDITION OC pairs exclusive Doctor Doom artwork, a dual-tone shroud with green fans and a custom metal backplate with advanced engineering and an efficient dual-fan cooling solution. An exclusive 12 cm Doctor Doom action figure accompanies this special bundle.',
    '["Exclusive Doctor Doom design: dual-tone shroud, green fans, custom artwork metal backplate","Special bundle: exclusive 12 cm fully articulated Doctor Doom action figure","Dual-fan thermal design with TORX FAN 5.0","Copper baseplate and Core Pipes for efficient heat transfer","ZERO FROZR: fans stop at low temperatures","Reinforced metal structure and metal backplate with airflow vents","DrMOS power stage for efficiency and voltage control","SFF-Ready Enthusiast GeForce card"]',
    'Doctor Doom Edition graphics card, 1-to-2 dongle, exclusive 12 cm Doctor Doom action figure',
    NULL
  );

  DECLARE
    spec RECORD;
    v_attr_id INTEGER;
  BEGIN
    FOR spec IN
      SELECT * FROM (VALUES
        ('Model', 'GeForce RTX 5070 12G DOCTOR DOOM EDITION OC', 1),
        ('Graphic Engine', 'NVIDIA GeForce RTX 5070', 2),
        ('Bus Standard', 'PCI Express Gen 5', 3),
        ('Engine Clock', 'Extreme Performance: 2557 MHz (MSI Center), Boost: 2542 MHz', 4),
        ('CUDA Core', '6144 Units', 5),
        ('Video Memory', '12GB GDDR7', 6),
        ('Memory Speed', '28 Gbps', 7),
        ('Memory Interface', '192-bit', 8),
        ('Interface', '3 x DisplayPort 2.1b, 1 x HDMI 2.1b (4K 480Hz / 8K 120Hz with DSC, Gaming VRR, HDR)', 9),
        ('HDCP Support', 'Yes', 10),
        ('Power Consumption', '250 W', 11),
        ('Power Connectors', '16-pin x 1 (ATX 3.1 PSU recommended)', 12),
        ('Recommended PSU', '650 W', 13),
        ('Dimensions', '236 x 126 x 50 mm', 14),
        ('Weight', '767g (card) / 1796g (package)', 15),
        ('DirectX', '12 Ultimate', 16),
        ('OpenGL', '4.6', 17),
        ('Maximum Display Support', '4', 18),
        ('G-SYNC', 'Yes', 19),
        ('Digital Max Resolution', '7680 x 4320', 20),
        ('Cooling', 'Dual TORX FAN 5.0, copper baseplate, Core Pipes, metal backplate, ZERO FROZR', 21),
        ('Form Factor', 'SFF-Ready Enthusiast', 22),
        ('RGB Lighting', 'No', 23)
      ) AS t(label, val, ord)
    LOOP
      SELECT id INTO v_attr_id FROM attributes
       WHERE lower(name) = lower(spec.label)
          OR code = trim(both '_' from regexp_replace(lower(spec.label), '[^a-z0-9]+', '_', 'g'))
       LIMIT 1;
      IF v_attr_id IS NULL THEN
        INSERT INTO attributes (group_id, name, code, input_type, is_filterable, is_required, order_index)
        VALUES (NULL, spec.label,
                trim(both '_' from regexp_replace(lower(spec.label), '[^a-z0-9]+', '_', 'g')),
                'text', 0, 0, 0)
        RETURNING id INTO v_attr_id;
      END IF;
      INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
      VALUES (v_product_id, v_attr_id, spec.val, spec.label, spec.ord);
    END LOOP;
  END;

  RAISE NOTICE 'Added product id %', v_product_id;
END $$;

COMMIT;
