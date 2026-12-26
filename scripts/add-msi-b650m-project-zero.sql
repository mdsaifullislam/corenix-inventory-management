-- Bytex: add MSI B650M PROJECT ZERO motherboard
-- Source: https://www.msi.com/Motherboard/B650M-PROJECT-ZERO
--         https://www.msi.com/Motherboard/B650M-PROJECT-ZERO/Specification
-- Images: official MSI images from storage-asset.msi.com (PROJECT-ZERO folder).
-- Safe to re-run: if the product slug already exists, only its gallery is
-- refreshed with the official MSI images; price/stock are never touched.
-- Price is 0 with Call for Price — set the real price in Admin > Products.
BEGIN;

DO $$
DECLARE
  v_brand_id INTEGER;
  v_category_id INTEGER;
  v_product_id INTEGER;
  v_slug TEXT := 'msi-b650m-project-zero';
  v_base TEXT := 'https://storage-asset.msi.com/global/picture/image/feature/mb/B650M/PROJECT-ZERO/';
BEGIN
  SELECT id INTO v_product_id FROM products WHERE slug = v_slug LIMIT 1;
  IF v_product_id IS NOT NULL THEN
    -- Product exists: refresh its gallery with official MSI images only.
    DELETE FROM product_images WHERE product_id = v_product_id;
    INSERT INTO product_images (product_id, image_url, alt_text, is_primary) VALUES
      (v_product_id, v_base || 'modelblock-mb.png', 'MSI B650M PROJECT ZERO motherboard', 1),
      (v_product_id, v_base || 'block01.png', 'MSI B650M PROJECT ZERO exclusive features', 0),
      (v_product_id, v_base || 'block02.png', 'MSI B650M PROJECT ZERO premium thermal solution', 0),
      (v_product_id, v_base || 'block03.png', 'MSI B650M PROJECT ZERO high-speed transmission', 0),
      (v_product_id, v_base || 'BACK.jpg', 'MSI B650M PROJECT ZERO back-connect design', 0),
      (v_product_id, v_base || 'storage-overview.jpg', 'MSI B650M PROJECT ZERO storage overview', 0),
      (v_product_id, v_base || 'wifi-high.jpg', 'MSI B650M PROJECT ZERO Wi-Fi 6E and 2.5G LAN', 0);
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
   WHERE slug = 'motherboard' OR lower(name) = 'motherboard'
   ORDER BY CASE WHEN slug = 'motherboard' THEN 0 ELSE 1 END
   LIMIT 1;
  IF v_category_id IS NULL THEN
    INSERT INTO categories (name, slug, is_active) VALUES ('Motherboard', 'motherboard', 1)
    RETURNING id INTO v_category_id;
  END IF;

  INSERT INTO products (
    name, slug, sku, model, mpn, brand_id, category_id, warranty_period,
    status, stock_status, purchase_cost, avg_cost, selling_price,
    discount_price, min_selling_price, discount_amount, discount_percent,
    is_featured, is_hot, is_new, is_pc_builder, pc_builder_component, seo_score
  ) VALUES (
    'MSI B650M PROJECT ZERO AMD AM5 DDR5 mATX Motherboard',
    v_slug,
    'MSI-B650M-PROJECT-ZERO',
    'B650M PROJECT ZERO',
    NULL,
    v_brand_id, v_category_id, NULL,
    'published', 'call_for_price', 0, 0, 0,
    NULL, 0, 0, 0,
    1, 1, 1, 1, 'motherboard', 92
  ) RETURNING id INTO v_product_id;

  INSERT INTO product_images (product_id, image_url, alt_text, is_primary) VALUES
    (v_product_id, v_base || 'modelblock-mb.png', 'MSI B650M PROJECT ZERO motherboard', 1),
    (v_product_id, v_base || 'block01.png', 'MSI B650M PROJECT ZERO exclusive features', 0),
    (v_product_id, v_base || 'block02.png', 'MSI B650M PROJECT ZERO premium thermal solution', 0),
    (v_product_id, v_base || 'block03.png', 'MSI B650M PROJECT ZERO high-speed transmission', 0),
    (v_product_id, v_base || 'BACK.jpg', 'MSI B650M PROJECT ZERO back-connect design', 0),
    (v_product_id, v_base || 'storage-overview.jpg', 'MSI B650M PROJECT ZERO storage overview', 0),
    (v_product_id, v_base || 'wifi-high.jpg', 'MSI B650M PROJECT ZERO Wi-Fi 6E and 2.5G LAN', 0);

  INSERT INTO product_descriptions (product_id, overview, key_features_json, what_in_box, warranty_info) VALUES (
    v_product_id,
    'B650M PROJECT ZERO moves the power connectors, fan connectors, and other pin headers to the back of the motherboard. This provides a cleaner and neater front view, allowing the motherboard, liquid cooler, and graphics card''s aesthetic design to be fully displayed. Built on the AMD B650 chipset for Ryzen 9000/8000/7000 series processors on Socket AM5, with DDR5 memory, Lightning Gen 4 PCIe and M.2, Wi-Fi 6E, Bluetooth 5.3 and 2.5G LAN.',
    '["Back-Connect Design: power, fan, SATA and pin headers moved to the back for a cleaner front view","Direct 10+2+1 phases power design with 8+8-pin CPU power connectors and Core Boost","Supports AMD Ryzen 9000/8000/7000 Series Desktop Processors, Socket AM5","4x DDR5, maximum 256GB, up to 7600+ MT/s (OC) with Memory Boost and EXPO","Lightning Gen 4 PCI-E x16 with Steel Armor","2x Lightning Gen 4 M.2 with M.2 Shield Frozr, 4x SATA 6G","Wi-Fi 6E, Bluetooth 5.3 and Realtek 2.5Gbps LAN","Extended heatsink, heavy plated VRM heatsink, 7W/mK thermal pad","6-layer PCB with 2oz thickened copper","Flash BIOS Button, EZ Debug LED, pre-installed I/O shield"]',
    NULL,
    NULL
  );

  DECLARE
    spec RECORD;
    v_attr_id INTEGER;
  BEGIN
    FOR spec IN
      SELECT * FROM (VALUES
        ('Model', 'B650M PROJECT ZERO', 1),
        ('Chipset', 'AMD B650', 2),
        ('CPU Support', 'AMD Ryzen 9000/8000/7000 Series Desktop Processors', 3),
        ('Socket', 'AM5', 4),
        ('Form Factor', 'Back-connect mATX, 243.84mm x 243.84mm', 5),
        ('Power Design', 'Direct 10+2+1 phases (10 core SPS/80A, 2 SoC, 1 misc), 8+8-pin CPU power', 6),
        ('Memory', '4x DDR5, Maximum Memory Capacity 256GB', 7),
        ('Memory Support', 'DDR5 7600+(OC)/7400(OC)/7200(OC)/7000(OC)/6800(OC)/6600(OC)/6400(OC)/6200(OC)/6000(OC)/5800(OC)/5600(OC)/5400(OC)/5200(OC)/5000(OC)/4800(JEDEC) MT/s', 8),
        ('Onboard Graphics', '1x HDMI 2.1 with HDR, 4K 60Hz; 1x DisplayPort (CPU with integrated graphics required)', 9),
        ('Expansion Slots', '1x PCI-E x16 slot (PCIe 4.0, from CPU), 1x PCI-E x1 slot (PCIe 3.0, from chipset)', 10),
        ('Storage', '2x M.2 (PCIe 4.0 x4, 2280/2260, from CPU), 4x SATA 6G', 11),
        ('RAID', 'RAID 0/1/10 for SATA, RAID 0/1 for M.2 NVMe', 12),
        ('Audio', 'Realtek ALC897 Codec, 7.1-Channel High Definition Audio, up to 32-Bit/384 kHz front panel playback', 13),
        ('LAN', 'Realtek RTL8125BG 2.5Gbps LAN', 14),
        ('Wireless', 'AMD Wi-Fi 6E, Bluetooth 5.3', 15),
        ('USB', '2x USB 2.0 (Rear), 4x USB 2.0 (Front), 2x USB 5Gbps Type-A (Rear), 2x USB 5Gbps Type-A (Front), 3x USB 10Gbps Type-A (Rear), 1x USB 10Gbps Type-C (Rear), 1x USB 10Gbps Type-C (Front), 1x USB 20Gbps Type-C (Rear)', 16),
        ('Internal I/O', '1x ATX power, 2x CPU power, 1x CPU fan, 1x pump fan, 3x system fan, 3x Addressable V2 RGB, 1x TPM 2.0 header', 17),
        ('Back Panel Ports', 'DisplayPort, HDMI, 2.5G LAN, Wi-Fi/Bluetooth, audio connectors, Flash BIOS Button, Clear CMOS Button, USB 2.0/5Gbps/10Gbps/20Gbps', 18),
        ('Cooling', 'Extended heatsink, M.2 Shield Frozr, heavy plated VRM heatsink, 7W/mK thermal pad', 19),
        ('PCB', '6-layer PCB with 2oz thickened copper', 20),
        ('LED Feature', '4x EZ Debug LED', 21),
        ('Operating System', 'Windows 11 64-bit, Windows 10 64-bit', 22)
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
