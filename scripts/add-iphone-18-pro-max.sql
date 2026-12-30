-- Bytex: add Apple iPhone 18 Pro Max with full SEO
-- Source: https://www.apple.com/iphone-18-pro/specs/ (official Apple specs)
-- Images: official Apple images from apple.com/v/iphone-18-pro/
-- Media library rows need stored file data (media_files.data_base64 NOT NULL),
-- so official external URLs live in product_images, same as other add-*.sql.
-- Safe to re-run: existing product keeps price/stock; gallery, description,
-- specifications, options and SEO rows are refreshed.
-- Price is 0 with Call for Price — set the real price in Admin > Products.
-- Run: .\scripts\run-sql.ps1 scripts\add-iphone-18-pro-max.sql  then restart.
BEGIN;

ALTER TABLE product_option_values ADD COLUMN IF NOT EXISTS color_hex VARCHAR(7);

DO $$
DECLARE
  v_brand_id INTEGER;
  v_category_id INTEGER;
  v_product_id INTEGER;
  v_color_option_id INTEGER;
  v_storage_option_id INTEGER;
  v_slug TEXT := 'apple-iphone-18-pro-max';
  v_name TEXT := 'Apple iPhone 18 Pro Max';
  v_primary_image TEXT := 'https://www.apple.com/v/iphone-18-pro/e/images/overview/aio/hero__elo7tt0mnqy6_large.jpg';
BEGIN
  SELECT id INTO v_brand_id FROM brands
   WHERE lower(name) = 'apple' OR slug = 'apple' LIMIT 1;
  IF v_brand_id IS NULL THEN
    INSERT INTO brands (name, slug, website, is_active, meta_title, meta_desc, focus_keyword, og_title, og_desc)
    VALUES ('Apple', 'apple', 'https://www.apple.com', 1,
      'Apple iPhone Price in Bangladesh',
      'Shop original Apple iPhone models in Bangladesh. Compare specifications, storage and colors with delivery across Bangladesh.',
      'Apple iPhone Bangladesh',
      'Apple iPhone Price in Bangladesh',
      'Original Apple iPhone models with official specifications.')
    RETURNING id INTO v_brand_id;
  END IF;

  SELECT id INTO v_category_id FROM categories
   WHERE slug IN ('smartphone', 'smartphones', 'mobile-phone', 'phone')
      OR lower(name) IN ('smartphone', 'smartphones', 'mobile phone')
   ORDER BY CASE WHEN slug = 'smartphone' THEN 0 WHEN slug = 'smartphones' THEN 1
                 WHEN slug = 'mobile-phone' THEN 2 ELSE 3 END
   LIMIT 1;
  IF v_category_id IS NULL THEN
    INSERT INTO categories (name, slug, is_active) VALUES ('Smartphone', 'smartphone', 1)
    RETURNING id INTO v_category_id;
  END IF;

  SELECT id INTO v_product_id FROM products WHERE slug = v_slug LIMIT 1;
  IF v_product_id IS NULL THEN
    INSERT INTO products (
      name, slug, sku, model, mpn, brand_id, category_id, warranty_period,
      status, stock_status, purchase_cost, avg_cost, selling_price,
      discount_price, min_selling_price, discount_amount, discount_percent,
      is_featured, is_hot, is_new, is_pc_builder, pc_builder_component, seo_score
    ) VALUES (
      v_name, v_slug, 'APPLE-IPHONE-18-PRO-MAX', 'iPhone 18 Pro Max', NULL,
      v_brand_id, v_category_id, NULL,
      'published', 'call_for_price', 0, 0, 0,
      NULL, 0, 0, 0,
      1, 1, 1, 0, NULL, 95
    ) RETURNING id INTO v_product_id;
  END IF;

  DELETE FROM product_images WHERE product_id = v_product_id;
  INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index) VALUES
    (v_product_id, v_primary_image, 'Apple iPhone 18 Pro Max', 1, 1),
    (v_product_id, 'https://www.apple.com/v/iphone-18-pro/e/images/overview/contrast/iphone_18_pro_alt__gcw09g1aoqie_large.jpg', 'Apple iPhone 18 Pro Max colors Black Silver Glacier Burgundy', 0, 2),
    (v_product_id, 'https://www.apple.com/v/iphone-18-pro/e/images/specs/dimensions_iphone_pro_max__fgiai7glnu2q_large.jpg', 'Apple iPhone 18 Pro Max dimensions', 0, 3),
    (v_product_id, 'https://www.apple.com/v/iphone-18-pro/e/images/overview/contrast/iphone_18_pro_camera__cr03lr3qm8cy_large.png', 'Apple iPhone 18 Pro Max 48MP Pro Fusion camera system', 0, 4);

  -- Color + storage options (swatch hexes are UI approximations, editable in admin)
  DELETE FROM product_options WHERE product_id = v_product_id AND lower(name) IN ('color', 'colour', 'storage');
  INSERT INTO product_options (product_id, name, is_required, display_order)
  VALUES (v_product_id, 'Color', 1, 0) RETURNING id INTO v_color_option_id;
  INSERT INTO product_option_values (option_id, label, price_adjustment, sku_suffix, color_hex, display_order) VALUES
    (v_color_option_id, 'Black', 0, 'BLACK', '#1c1c1e', 0),
    (v_color_option_id, 'Silver', 0, 'SILVER', '#c7c9cc', 1),
    (v_color_option_id, 'Glacier', 0, 'GLACIER', '#a9c6d4', 2),
    (v_color_option_id, 'Burgundy', 0, 'BURGUNDY', '#6e1423', 3);
  INSERT INTO product_options (product_id, name, is_required, display_order)
  VALUES (v_product_id, 'Storage', 1, 1) RETURNING id INTO v_storage_option_id;
  INSERT INTO product_option_values (option_id, label, price_adjustment, sku_suffix, display_order) VALUES
    (v_storage_option_id, '256GB', 0, '256GB', 0),
    (v_storage_option_id, '512GB', 0, '512GB', 1),
    (v_storage_option_id, '1TB', 0, '1TB', 2),
    (v_storage_option_id, '2TB', 0, '2TB', 3);

  DELETE FROM product_descriptions WHERE product_id = v_product_id;
  INSERT INTO product_descriptions (product_id, overview, key_features_json, rich_content, what_in_box, warranty_info, faq_json) VALUES (
    v_product_id,
    'The Apple iPhone 18 Pro Max features a 6.9-inch Super Retina XDR OLED display with ProMotion up to 120Hz, the A20 Pro chip, and a 48MP Pro Fusion triple camera system with variable aperture. It offers up to 45 hours of video playback, IP68 water resistance, MagSafe and Qi2 wireless charging up to 25W, Wi-Fi 7 and Bluetooth 6, running iOS 27. Available in Black, Silver, Glacier and Burgundy with 256GB, 512GB, 1TB or 2TB storage.',
    '["6.9-inch Super Retina XDR OLED, 2868x1320 at 460 ppi, ProMotion up to 120Hz","A20 Pro chip: 6-core CPU, 7-core GPU, dual 16-core Neural Engine","48MP Pro Fusion triple camera with variable aperture (f/1.48, f/1.8, f/2.8, f/4.0)","18MP Center Stage front camera, f/1.9","Up to 45 hours video playback, 30 hours typical use","IP68 rated (6 meters up to 30 minutes)","MagSafe and Qi2 wireless charging up to 25W","USB-C with USB 3 up to 10Gb/s, DisplayPort","Wi-Fi 7, Bluetooth 6, 5G","Colors: Black, Silver, Glacier, Burgundy — Storage: 256GB / 512GB / 1TB / 2TB"]',
    '<h2>Apple iPhone 18 Pro Max</h2><p>The iPhone 18 Pro Max pairs a 6.9-inch Super Retina XDR OLED display (2868x1320, 460 ppi, ProMotion up to 120Hz, Always-On, Dynamic Island) with the A20 Pro chip in an aluminum unibody design with Ceramic Shield 2 front and Ceramic Shield back.</p><h3>48MP Pro Fusion Camera System</h3><p>Three 48MP Fusion cameras — Main with variable aperture, Ultra Wide and Telephoto — plus an 18MP Center Stage front camera, 4K Dolby Vision video up to 120 fps and ProRes recording.</p><h3>Battery and Charging</h3><p>Up to 45 hours of video playback and 30 hours of typical use, fast-charge capable, with MagSafe and Qi2 wireless charging up to 25W over the USB-C port with USB 3 speeds.</p>',
    'iPhone with iOS 27, USB-C Charge Cable (1 m)',
    NULL,
    '[{"q":"What colors is the iPhone 18 Pro Max available in?","a":"Black, Silver, Glacier and Burgundy."},{"q":"What storage options does the iPhone 18 Pro Max have?","a":"256GB, 512GB, 1TB and 2TB."},{"q":"How long does the iPhone 18 Pro Max battery last?","a":"Up to 45 hours of video playback and up to 30 hours of typical use."},{"q":"Is the iPhone 18 Pro Max water resistant?","a":"Yes, it is rated IP68, maximum depth of 6 meters up to 30 minutes under IEC standard 60529."},{"q":"What is the price of iPhone 18 Pro Max in Bangladesh?","a":"Call for the latest iPhone 18 Pro Max price in Bangladesh. The product page always shows the current price once set."}]'
  );

  DELETE FROM product_specifications WHERE product_id = v_product_id;
  DECLARE
    spec RECORD;
    v_attr_id INTEGER;
  BEGIN
    FOR spec IN
      SELECT * FROM (VALUES
        ('Model', 'iPhone 18 Pro Max', 1),
        ('Color', 'Black, Silver, Glacier, Burgundy', 2),
        ('Internal Storage', '256GB / 512GB / 1TB / 2TB', 3),
        ('Body', 'Aluminum unibody design, Ceramic Shield 2 front, Ceramic Shield back', 4),
        ('Weight', '249 grams (8.78 ounces)', 5),
        ('Display Size', '6.9-inch (diagonal) all-screen OLED, 6.86-inch actual viewable area', 6),
        ('Display Type', 'Super Retina XDR OLED, ProMotion adaptive refresh up to 120Hz, Always-On, Dynamic Island, HDR, True Tone, Wide color (P3)', 7),
        ('Resolution', '2868 x 1320 pixels at 460 ppi', 8),
        ('Display Brightness', '1000 nits max (typical), 1600 nits peak (HDR), 3000 nits peak (outdoor), 1 nit minimum, 2,000,000:1 contrast ratio', 9),
        ('Water Resistance', 'IP68 (maximum depth of 6 meters up to 30 minutes, IEC 60529)', 10),
        ('Chipset', 'A20 Pro chip', 11),
        ('CPU', '6-core CPU with 2 super cores and 4 efficiency cores', 12),
        ('GPU', '7-core GPU with Neural Accelerators, hardware-accelerated ray tracing', 13),
        ('Neural Engine', 'Dual 16-core Neural Engine', 14),
        ('Rear Camera', '48MP Pro Fusion triple camera: 48MP Main variable aperture f/1.48-f/4.0 (24mm), 48MP Ultra Wide f/2.2 120° (13mm), 48MP Telephoto f/2.8 (100mm, 4x); 8x optical-quality zoom in, 16x zoom range, digital zoom up to 40x', 15),
        ('Front Camera', '18MP Center Stage camera, f/1.9 aperture, autofocus with Focus Pixels, Retina Flash', 16),
        ('Video Recording', '4K Dolby Vision up to 120 fps (Fusion Main), Cinematic mode up to 4K Dolby Vision at 60 fps, ProRes up to 4K at 120 fps with external recording, Action mode up to 2.8K Dolby Vision at 60 fps', 17),
        ('Battery Capacity', 'Built-in rechargeable lithium-ion battery', 18),
        ('Battery Life', 'Up to 45 hours video playback, 40 hours streamed, 30 hours typical use', 19),
        ('Fast Charging', 'Up to 50% in around 15 minutes with 60W-capable adapter (USB-C); up to 50% in 30 minutes with 35W adapter and MagSafe Charger', 20),
        ('Wireless Charging', 'MagSafe up to 25W, Qi2 up to 25W', 21),
        ('Network', '5G (sub-6 GHz and mmWave) with 4x4 MIMO, Gigabit LTE with 4x4 MIMO, Apple C2 cellular modem', 22),
        ('Wi-Fi', 'Wi-Fi 7 (802.11be) with 2x2 MIMO, Apple N1 wireless networking chip', 23),
        ('Bluetooth', 'Bluetooth 6', 24),
        ('Connectivity', 'Thread networking, second-generation Ultra Wideband chip, NFC with reader mode, Express Cards with power reserve', 25),
        ('Connector', 'USB-C: charging, DisplayPort, USB 3 up to 10Gb/s', 26),
        ('Sensors', 'Face ID, LiDAR Scanner, barometer, high dynamic range gyro, high-g accelerometer, proximity sensor, dual ambient light sensors', 27),
        ('Location', 'Precision dual-frequency GPS (GPS, GLONASS, Galileo, QZSS, BeiDou, NavIC), digital compass, Wi-Fi, cellular, iBeacon microlocation', 28),
        ('Operating System', 'iOS 27', 29),
        ('Safety', 'Emergency SOS via satellite, Crash Detection, Roadside Assistance via satellite, Messages via satellite, Find My via satellite', 30)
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

  DELETE FROM product_seo WHERE product_id = v_product_id;
  INSERT INTO product_seo (
    product_id, meta_title, meta_desc, focus_keyword, secondary_keywords,
    seo_description, canonical_url, og_title, og_desc, og_image,
    twitter_title, twitter_desc, image_alt, structured_data_json
  ) VALUES (
    v_product_id,
    'Apple iPhone 18 Pro Max Price in Bangladesh',
    'Buy Apple iPhone 18 Pro Max in Bangladesh. 6.9-inch 120Hz OLED, A20 Pro, 48MP triple camera, up to 45h video playback. Black, Silver, Glacier, Burgundy. Call for latest price.',
    'iPhone 18 Pro Max price in Bangladesh',
    'Apple iPhone 18 Pro Max, iPhone 18 Pro Max Bangladesh, A20 Pro iPhone, 48MP iPhone, iPhone 2TB, Glacier iPhone, Burgundy iPhone',
    'Apple iPhone 18 Pro Max with 6.9-inch Super Retina XDR OLED 2868x1320 at 460 ppi and ProMotion up to 120Hz, A20 Pro chip, 48MP Pro Fusion triple camera with variable aperture, 18MP Center Stage front camera, up to 45 hours video playback, IP68, MagSafe and Qi2 25W, USB-C USB 3, Wi-Fi 7, Bluetooth 6 and iOS 27. Colors Black, Silver, Glacier, Burgundy; storage 256GB to 2TB.',
    '/' || v_slug,
    'Apple iPhone 18 Pro Max',
    '6.9-inch 120Hz OLED, A20 Pro, 48MP triple camera, up to 45 hours video playback. Black, Silver, Glacier, Burgundy.',
    v_primary_image,
    'Apple iPhone 18 Pro Max Price in Bangladesh',
    'A20 Pro, 6.9-inch 120Hz OLED, 48MP Pro Fusion camera, 256GB-2TB.',
    'Apple iPhone 18 Pro Max',
    '{"@context":"https://schema.org","@type":"Product","name":"Apple iPhone 18 Pro Max","sku":"APPLE-IPHONE-18-PRO-MAX","brand":{"@type":"Brand","name":"Apple"},"category":"Smartphone","color":"Black, Silver, Glacier, Burgundy","description":"6.9-inch Super Retina XDR OLED 120Hz, A20 Pro chip, 48MP Pro Fusion triple camera with variable aperture, up to 45 hours video playback, IP68, iOS 27."}'
  );

  RAISE NOTICE 'iPhone 18 Pro Max ready, product id %', v_product_id;
END $$;

COMMIT;
