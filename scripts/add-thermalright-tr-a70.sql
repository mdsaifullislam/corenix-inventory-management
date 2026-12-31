-- Bytex: add Thermalright TR-A70 ATX PC Case with 6 model variations
-- Source: https://www.thermalright.com/product-category/products/pc-cases/case-a70/
-- Models: TR-A70, TR-A70 WHITE, TR-A70 ARGB, TR-A70 ARGB WHITE,
--         TR-A70 VISION, TR-A70 VISION WHITE (official Thermalright pages).
-- Specifications: DB specification attributes ONLY, never custom. The live
-- DB's casing specifications use the legacy catalogue codes that existing
-- casing products already carry (type, motherboard-support, material,
-- dimensions, maximum-graphics-card-length, maximum-cpu-cooler-height,
-- maximum-psu-length, drive-bays, expansion-slots, radiator-support,
-- fan-support, pre-installed-fans, i-o-port, color-s,
-- tempered-glass-panel, weight) — NOT the canonical template codes from
-- src/lib/official-spec-templates.ts (case_type, mb_support, gpu_clearance,
-- ...), which do not exist in the DB unless fix-all-auto-specifications.sql
-- has been run. Each spec therefore lists candidate codes, legacy DB code
-- first and canonical template code as fallback, and picks the candidate
-- other casing products actually use, so it lands on the DB's own field
-- either way. This script NEVER creates a specification attribute and never
-- writes a custom_label: if no candidate exists in the DB the spec is
-- skipped with a NOTICE instead. Re-running fills any specs a previous run
-- skipped. Official facts with no DB casing field (VISION 9.16" 1920x480
-- screen, RGB/LCD connectors) live in the description and key features, not
-- in custom specification rows.
-- Media library rows need stored file data (media_files.data_base64 NOT NULL),
-- so official external URLs live in product_images / option image_url.
-- Safe to re-run: existing product keeps price/stock; gallery, variations,
-- description, specifications and SEO rows are refreshed.
-- Price is 0 with Call for Price — set the real price in Admin > Products.
-- Run: .\scripts\run-sql.ps1 scripts\add-thermalright-tr-a70.sql  then restart.
BEGIN;

ALTER TABLE product_option_values ADD COLUMN IF NOT EXISTS color_hex VARCHAR(7);
ALTER TABLE product_option_values ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE product_option_values ADD COLUMN IF NOT EXISTS quantity INTEGER;

DO $$
DECLARE
  v_brand_id INTEGER;
  v_category_id INTEGER;
  v_product_id INTEGER;
  v_model_option_id INTEGER;
  v_slug TEXT := 'thermalright-tr-a70-atx-pc-case';
  v_name TEXT := 'Thermalright TR-A70 ATX PC Case';
  v_primary_image TEXT := 'https://www.thermalright.com/wp-content/uploads/2026/08/a70.png';
BEGIN
  SELECT id INTO v_brand_id FROM brands
   WHERE lower(name) = 'thermalright' OR slug = 'thermalright'
   LIMIT 1;
  IF v_brand_id IS NULL THEN
    INSERT INTO brands (name, slug, website, is_active, meta_title, meta_desc, focus_keyword, og_title, og_desc)
    VALUES ('Thermalright', 'thermalright', 'https://www.thermalright.com', 1,
      'Thermalright PC Case & Cooling Price in Bangladesh',
      'Shop original Thermalright PC cases, CPU coolers and fans in Bangladesh with official specifications.',
      'Thermalright Bangladesh',
      'Thermalright Products Price in Bangladesh',
      'Original Thermalright PC cases and cooling products with official specifications.')
    RETURNING id INTO v_brand_id;
  END IF;

  SELECT id INTO v_category_id FROM categories
   WHERE slug IN ('casing', 'pc-case', 'case', 'chassis', 'gaming-casing', 'pc-casing')
      OR lower(name) IN ('casing', 'pc case', 'case', 'chassis', 'gaming casing')
   ORDER BY CASE WHEN slug = 'casing' THEN 0 WHEN slug = 'pc-case' THEN 1
                 WHEN slug = 'case' THEN 2 ELSE 3 END
   LIMIT 1;
  IF v_category_id IS NULL THEN
    INSERT INTO categories (name, slug, is_active) VALUES ('Casing', 'casing', 1)
    RETURNING id INTO v_category_id;
  END IF;

  SELECT id INTO v_product_id FROM products
   WHERE slug = v_slug OR sku = 'TR-A70' OR lower(model) = 'tr-a70'
   LIMIT 1;
  IF v_product_id IS NULL THEN
    INSERT INTO products (
      name, slug, sku, model, mpn, brand_id, category_id, warranty_period,
      status, stock_status, purchase_cost, avg_cost, selling_price,
      discount_price, min_selling_price, discount_amount, discount_percent,
      is_featured, is_hot, is_new, is_pc_builder, pc_builder_component, seo_score
    ) VALUES (
      v_name, v_slug, 'TR-A70', 'TR-A70', NULL,
      v_brand_id, v_category_id, '1 Year',
      'published', 'call_for_price', 0, 0, 0,
      NULL, 0, 0, 0,
      1, 0, 1, 1, 'case', 95
    ) RETURNING id INTO v_product_id;
  ELSE
    -- Refresh identity only; price and stock stay exactly as admin set them.
    UPDATE products
       SET name = v_name, slug = v_slug, sku = 'TR-A70', model = 'TR-A70',
           brand_id = v_brand_id, category_id = v_category_id,
           warranty_period = '1 Year', status = 'published',
           is_pc_builder = 1, pc_builder_component = 'case'
     WHERE id = v_product_id;
  END IF;

  -- Gallery: official images, the 6 model primaries first (same URLs the
  -- variations link to), then extra official angles per model.
  DELETE FROM product_images WHERE product_id = v_product_id;
  INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index) VALUES
    (v_product_id, v_primary_image, 'Thermalright TR-A70 ATX PC Case', 1, 1),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2026/08/a70-white.png', 'Thermalright TR-A70 WHITE ATX PC Case', 0, 2),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2026/08/a70-argb.png', 'Thermalright TR-A70 ARGB ATX PC Case', 0, 3),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2026/08/a70-argb-white.png', 'Thermalright TR-A70 ARGB WHITE ATX PC Case', 0, 4),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2026/08/a70-vision.png', 'Thermalright TR-A70 VISION ATX PC Case with 9.16 inch screen', 0, 5),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2026/08/a70-vision-white.png', 'Thermalright TR-A70 VISION WHITE ATX PC Case with 9.16 inch screen', 0, 6),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-1500%E4%B8%BB%E5%9B%BE-1.jpg', 'Thermalright TR-A70 ATX PC Case front view', 0, 7),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-1500%E4%B8%BB%E5%9B%BE-4.jpg', 'Thermalright TR-A70 ATX PC Case side view', 0, 8),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-w-1500%E4%B8%BB%E5%9B%BE-1.jpg', 'Thermalright TR-A70 WHITE ATX PC Case front view', 0, 9),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-w-1500%E4%B8%BB%E5%9B%BE-4.jpg', 'Thermalright TR-A70 WHITE ATX PC Case side view', 0, 10),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-ARGB-1500%E4%B8%BB%E5%9B%BE-1.jpg', 'Thermalright TR-A70 ARGB ATX PC Case front view', 0, 11),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-ARGB-1500%E4%B8%BB%E5%9B%BE-4.jpg', 'Thermalright TR-A70 ARGB ATX PC Case side view', 0, 12),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-argb-w-1500%E4%B8%BB%E5%9B%BE-1.jpg', 'Thermalright TR-A70 ARGB WHITE ATX PC Case front view', 0, 13),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-argb-w-1500%E4%B8%BB%E5%9B%BE-4.jpg', 'Thermalright TR-A70 ARGB WHITE ATX PC Case side view', 0, 14),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-1500%E4%B8%BB%E5%9B%BE-1-1.jpg', 'Thermalright TR-A70 VISION ATX PC Case front view', 0, 15),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-1500%E4%B8%BB%E5%9B%BE-4-1.jpg', 'Thermalright TR-A70 VISION ATX PC Case side view', 0, 16),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-V-W-1500%E4%B8%BB%E5%9B%BE-1.jpg', 'Thermalright TR-A70 VISION WHITE ATX PC Case front view', 0, 17),
    (v_product_id, 'https://www.thermalright.com/wp-content/uploads/2025/12/A70-V-W-1500%E4%B8%BB%E5%9B%BE-4.jpg', 'Thermalright TR-A70 VISION WHITE ATX PC Case side view', 0, 18);

  -- Variations: one Model option, 6 official models, each linked to its own
  -- official image. Price adjustment 0 and quantity NULL: no price or stock
  -- is invented — set per-model price/stock in Admin > Products.
  DELETE FROM product_options
   WHERE product_id = v_product_id
     AND lower(name) IN ('model', 'color', 'colour', 'type', 'variant', 'version');
  INSERT INTO product_options (product_id, name, is_required, display_order)
  VALUES (v_product_id, 'Model', 1, 0) RETURNING id INTO v_model_option_id;
  INSERT INTO product_option_values
    (option_id, label, price_adjustment, sku_suffix, image_url, color_hex, display_order, quantity) VALUES
    (v_model_option_id, 'TR-A70', 0, 'TR-A70',
     'https://www.thermalright.com/wp-content/uploads/2026/08/a70.png', '#111111', 0, NULL),
    (v_model_option_id, 'TR-A70 WHITE', 0, 'TR-A70-WHITE',
     'https://www.thermalright.com/wp-content/uploads/2026/08/a70-white.png', '#ffffff', 1, NULL),
    (v_model_option_id, 'TR-A70 ARGB', 0, 'TR-A70-ARGB',
     'https://www.thermalright.com/wp-content/uploads/2026/08/a70-argb.png', '#111111', 2, NULL),
    (v_model_option_id, 'TR-A70 ARGB WHITE', 0, 'TR-A70-ARGB-WHITE',
     'https://www.thermalright.com/wp-content/uploads/2026/08/a70-argb-white.png', '#ffffff', 3, NULL),
    (v_model_option_id, 'TR-A70 VISION', 0, 'TR-A70-VISION',
     'https://www.thermalright.com/wp-content/uploads/2026/08/a70-vision.png', '#111111', 4, NULL),
    (v_model_option_id, 'TR-A70 VISION WHITE', 0, 'TR-A70-VISION-WHITE',
     'https://www.thermalright.com/wp-content/uploads/2026/08/a70-vision-white.png', '#ffffff', 5, NULL);

  DELETE FROM product_descriptions WHERE product_id = v_product_id;
  INSERT INTO product_descriptions (product_id, overview, key_features_json, rich_content, what_in_box, warranty_info, faq_json) VALUES (
    v_product_id,
    'The Thermalright TR-A70 is an ATX PC case series in ABS, SPCC steel and tempered glass, available in six models: TR-A70 and TR-A70 WHITE (Non-LED), TR-A70 ARGB and TR-A70 ARGB WHITE (3-pin 5V addressable RGB), and TR-A70 VISION and TR-A70 VISION WHITE with a 9.16-inch 1920x480 screen (9-pin USB 2.0 LCD connector). It supports ATX, Micro-ATX and Mini-ITX motherboards including back-connected ASUS/MSI ATX boards, graphics cards up to 420 mm, CPU coolers up to 168.4 mm, 200 mm ATX power supplies, and 360 mm liquid cooling radiators on the bottom and side.',
    '["6 models: TR-A70 / TR-A70 WHITE (Non-LED), TR-A70 ARGB / ARGB WHITE, TR-A70 VISION / VISION WHITE","VISION models: 9.16-inch screen, 1920x480 resolution, 9-pin USB 2.0 LCD connector","ARGB models: 3-pin / 5V Addressable RGB support","Motherboard: ATX / Micro-ATX / Mini-ITX, back-connected MB supported (ASUS/MSI ATX)","Max GPU length 420 mm, max CPU cooler height 168.4 mm, max PSU 200 mm ATX","Radiator support: Bottom 120/240/360 mm, Side 120/240/360 mm","Fan support: Bottom 120 mm x 3, Side 120 mm x 3, Rear 120 mm x 2 (no pre-installed fans)","ABS + SPCC + Tempered Glass, 450.8 x 289.5 x 477 mm (LxWxH)","I/O: Power Button, Headset Audio Jack x 1, USB Type-A x 2, USB Type-C","Drive bays: 1 x 3.5 inch + 2 x 2.5 inch, 7 PCIe slots"]',
    '<h2>Thermalright TR-A70 ATX PC Case</h2><p>The TR-A70 series covers six models on one chassis: the Non-LED TR-A70 and TR-A70 WHITE, the TR-A70 ARGB and TR-A70 ARGB WHITE with 3-pin 5V addressable RGB, and the TR-A70 VISION and TR-A70 VISION WHITE with a built-in 9.16-inch 1920x480 screen connected over a 9-pin USB 2.0 header.</p><h3>Compatibility</h3><p>ATX, Micro-ATX and Mini-ITX motherboards are supported, including back-connected ASUS/MSI ATX boards. Clearance is 420 mm for the graphics card, 168.4 mm for the CPU cooler and 200 mm for an ATX power supply.</p><h3>Cooling</h3><p>Bottom and side mounts each take 120, 240 or 360 mm radiators. Fan support is 3 x 120 mm bottom, 3 x 120 mm side and 2 x 120 mm rear, with no pre-installed fans, so the full cooling setup is your choice. Net weight is 11.03 kg (standard/white), 11.17 kg (ARGB) and 11.44 kg (VISION).</p>',
    NULL,
    '1 Year',
    '[{"q":"What models does the Thermalright TR-A70 come in?","a":"Six models: TR-A70, TR-A70 WHITE, TR-A70 ARGB, TR-A70 ARGB WHITE, TR-A70 VISION and TR-A70 VISION WHITE."},{"q":"What screen do the TR-A70 VISION models have?","a":"A 9.16-inch screen with 1920x480 resolution, connected via a 9-pin USB 2.0 LCD connector."},{"q":"What motherboard sizes fit the TR-A70?","a":"ATX, Micro-ATX and Mini-ITX, including back-connected motherboards (ASUS/MSI ATX)."},{"q":"What is the maximum GPU and CPU cooler size for the TR-A70?","a":"Graphics cards up to 420 mm long and CPU coolers up to 168.4 mm tall; power supply up to 200 mm ATX."},{"q":"Does the TR-A70 support 360 mm liquid cooling?","a":"Yes, 120/240/360 mm radiators fit on both the bottom and the side. No fans are pre-installed."},{"q":"What is the price of Thermalright TR-A70 in Bangladesh?","a":"Call for the latest Thermalright TR-A70 price in Bangladesh. The product page always shows the current price once set."}]'
  );

  -- Specifications from the DB only, never custom. Candidate codes per spec:
  -- the legacy catalogue code existing casing products use in this DB first,
  -- then the canonical template code (only present if
  -- fix-all-auto-specifications.sql has migrated the catalogue). The winner
  -- is the candidate other casing products actually use most, so the value
  -- lands on the DB's own specification field before or after that
  -- migration. No attribute is created here and custom_label stays NULL, so
  -- the storefront shows the DB attribute name (Type, Motherboard Support,
  -- Material, Maximum Graphics Card Length, ...). A spec whose candidates
  -- are all missing from the DB is skipped with a NOTICE. The DELETE +
  -- re-insert makes a re-run fill specs an earlier run skipped.
  DELETE FROM product_specifications WHERE product_id = v_product_id;
  DECLARE
    spec RECORD;
    v_attr_id INTEGER;
    v_attr_code TEXT;
    v_attr_name TEXT;
    v_inserted INTEGER := 0;
    v_skipped TEXT := '';
  BEGIN
    FOR spec IN
      SELECT * FROM (VALUES
        ('Type',                        ARRAY['type', 'case_type'],                          'ATX PC Case (Standard / ARGB / VISION)', 1),
        ('Motherboard Support',         ARRAY['motherboard-support', 'mb_support'],          'ATX / Micro-ATX / Mini-ITX (Back-Connected MB Supported) (ASUS/MSI ATX)', 2),
        ('Material',                    ARRAY['material', 'materials'],                      'ABS + SPCC + Tempered Glass', 3),
        ('Color(s)',                    ARRAY['color-s', 'color', 'colors'],                 'Black / White', 4),
        ('Dimensions',                  ARRAY['dimensions', 'dimension'],                    '450.8 x 289.5 x 477 mm (LxWxH)', 5),
        ('Maximum Graphics Card Length', ARRAY['maximum-graphics-card-length', 'gpu_clearance'], '420 mm', 6),
        ('Maximum CPU Cooler Height',   ARRAY['maximum-cpu-cooler-height', 'cpu_cooler_clearance'], '168.4 mm', 7),
        ('Maximum PSU Length',          ARRAY['maximum-psu-length', 'psu_clearance'],        '200 mm ATX', 8),
        ('Drive Bays',                  ARRAY['drive-bays', 'drive_bays'],                   '1 x 3.5" HDD + 2 x 2.5" SSD', 9),
        ('Expansion Slots',             ARRAY['expansion-slots', 'expansion_slots'],         '7', 10),
        ('Radiator Support',            ARRAY['radiator-support', 'radiator_support'],       'Bottom: 120 / 240 / 360 mm, Side: 120 / 240 / 360 mm', 11),
        ('Fan Support',                 ARRAY['fan-support', 'fan_support'],                 'Bottom: 120 mm x 3, Side: 120 mm x 3, Rear: 120 mm x 2', 12),
        ('Pre-Installed Fans',          ARRAY['pre-installed-fans', 'preinstalled_fans'],    'No pre-installed fans', 13),
        ('I/O Port',                    ARRAY['i-o-port', 'front_io', 'front-ports'],        'Power Button, Headset Audio Jack x 1, USB Type-A x 2, USB Type-C', 14),
        ('Tempered Glass Panel',        ARRAY['tempered-glass-panel'],                       'Yes', 15),
        ('Weight',                      ARRAY['weight'],                                     '11.03 kg (Standard/White), 11.17 kg (ARGB), 11.44 kg (VISION)', 16)
      ) AS t(label, codes, val, ord)
    LOOP
      SELECT a.id, a.code, a.name INTO v_attr_id, v_attr_code, v_attr_name
        FROM attributes a
       WHERE a.code = ANY (spec.codes)
       ORDER BY
         (SELECT COUNT(*)
            FROM product_specifications ps
            JOIN products p ON p.id = ps.product_id
            JOIN categories c ON c.id = p.category_id
           WHERE ps.attribute_id = a.id
             AND p.id <> v_product_id
             AND (c.id = v_category_id
                  OR c.slug = 'casing'
                  OR c.slug LIKE '%-casing'
                  OR c.slug IN ('pc-case', 'case', 'chassis'))
             AND c.slug NOT LIKE '%cooler%') DESC,
         array_position(spec.codes, a.code)
       LIMIT 1;
      IF v_attr_id IS NULL THEN
        v_skipped := v_skipped || ' ' || spec.label;
        RAISE NOTICE 'TR-A70 spec skipped, no DB attribute for % (tried %)',
          spec.label, array_to_string(spec.codes, ', ');
      ELSE
        INSERT INTO product_specifications
          (product_id, attribute_id, attribute_value, custom_label, order_index)
        VALUES (v_product_id, v_attr_id, spec.val, NULL, spec.ord);
        v_inserted := v_inserted + 1;
        RAISE NOTICE 'TR-A70 spec % -> DB attribute % (%)',
          spec.label, v_attr_code, v_attr_name;
      END IF;
      v_attr_id := NULL;
    END LOOP;
    RAISE NOTICE 'TR-A70 DB specifications inserted: %, skipped:%', v_inserted,
      CASE WHEN v_skipped = '' THEN ' none' ELSE v_skipped END;
  END;

  DELETE FROM product_seo WHERE product_id = v_product_id;
  INSERT INTO product_seo (
    product_id, meta_title, meta_desc, focus_keyword, secondary_keywords,
    seo_description, canonical_url, og_title, og_desc, og_image,
    twitter_title, twitter_desc, image_alt, structured_data_json
  ) VALUES (
    v_product_id,
    'Thermalright TR-A70 ATX PC Case Price in Bangladesh',
    'Buy Thermalright TR-A70 ATX PC Case in Bangladesh. Standard, ARGB and VISION 9.16-inch screen models, 420mm GPU, 168.4mm cooler, 360mm radiator. Call for latest price.',
    'Thermalright TR-A70 price in Bangladesh',
    'TR-A70, TR-A70 WHITE, TR-A70 ARGB, TR-A70 VISION, Thermalright casing Bangladesh, ATX case 360mm radiator, case with screen',
    'Thermalright TR-A70 ATX PC case in six models: TR-A70, TR-A70 WHITE, TR-A70 ARGB, TR-A70 ARGB WHITE, TR-A70 VISION and TR-A70 VISION WHITE with 9.16-inch 1920x480 screen. ATX/Micro-ATX/Mini-ITX with back-connected support, 420 mm GPU clearance, 168.4 mm CPU cooler clearance, 200 mm ATX PSU, bottom and side 360 mm radiator support, ABS + SPCC + tempered glass, 450.8 x 289.5 x 477 mm.',
    '/' || v_slug,
    'Thermalright TR-A70 ATX PC Case',
    'Standard, ARGB and VISION screen models. 420mm GPU, 168.4mm cooler, 360mm radiator support.',
    v_primary_image,
    'Thermalright TR-A70 Price in Bangladesh',
    'ATX case, 6 models incl. VISION 9.16-inch screen, 360mm radiator.',
    'Thermalright TR-A70 ATX PC Case',
    '{"@context":"https://schema.org","@type":"Product","name":"Thermalright TR-A70 ATX PC Case","sku":"TR-A70","mpn":"TR-A70","brand":{"@type":"Brand","name":"Thermalright"},"category":"Casing","description":"ATX PC case in Standard, ARGB and VISION 9.16-inch screen models. 420 mm GPU clearance, 168.4 mm CPU cooler clearance, 360 mm radiator support bottom and side, ABS + SPCC + tempered glass."}'
  );

  RAISE NOTICE 'Thermalright TR-A70 ready, product id %, 6 model variations', v_product_id;
END $$;

COMMIT;
