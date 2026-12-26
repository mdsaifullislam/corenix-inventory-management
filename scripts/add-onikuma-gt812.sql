-- Bytex: add ONIKUMA GT812 2.4G Tri-mode Headset with full SEO
-- Source: https://www.onikuma.com/product/onikuma-gt812-2-4g-tri-mode-headset/
-- Specs/colors from the official ONIKUMA product page. Gallery images are
-- GT812 product photos found via image search (official page image URLs are
-- not exposed in fetched page text); replace in Admin > Image Manager if
-- official files are supplied later.
-- Safe to re-run: existing product keeps price/stock; gallery, description,
-- specifications and SEO rows are refreshed.
-- Price is 0 with Call for Price — set the real price in Admin > Products.
BEGIN;

DO $$
DECLARE
  v_brand_id INTEGER;
  v_category_id INTEGER;
  v_product_id INTEGER;
  v_slug TEXT := 'onikuma-gt812-2-4g-tri-mode-headset';
  v_name TEXT := 'ONIKUMA GT812 2.4G Tri-mode Wireless Gaming Headset';
  v_primary_image TEXT := 'https://www.itech.ph/wp-content/uploads/2026/10/onikuma-gt812-4-mode-2-4ghz-rgb-over-ear-wireless-gaming-headset8-780x780.jpg';
BEGIN
  SELECT id INTO v_brand_id FROM brands
   WHERE lower(name) = 'onikuma' OR slug = 'onikuma' LIMIT 1;
  IF v_brand_id IS NULL THEN
    INSERT INTO brands (name, slug, website, is_active, meta_title, meta_desc, focus_keyword, og_title, og_desc)
    VALUES ('ONIKUMA', 'onikuma', 'https://www.onikuma.com', 1,
      'ONIKUMA Gaming Headset Price in Bangladesh',
      'Shop original ONIKUMA gaming headsets in Bangladesh. Compare tri-mode wireless models, specifications and prices with delivery across Bangladesh.',
      'ONIKUMA gaming headset Bangladesh',
      'ONIKUMA Gaming Headset Price in Bangladesh',
      'Original ONIKUMA gaming headsets with 2.4G, Bluetooth and wired connectivity.')
    RETURNING id INTO v_brand_id;
  END IF;

  SELECT id INTO v_category_id FROM categories
   WHERE slug IN ('gaming-headphone', 'headphone', 'bluetooth-headphone')
   ORDER BY CASE slug WHEN 'gaming-headphone' THEN 0 WHEN 'headphone' THEN 1 ELSE 2 END
   LIMIT 1;
  IF v_category_id IS NULL THEN
    INSERT INTO categories (name, slug, is_active) VALUES ('Gaming Headphone', 'gaming-headphone', 1)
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
      v_name, v_slug, 'ONIKUMA-GT812', 'GT812', NULL,
      v_brand_id, v_category_id, NULL,
      'published', 'call_for_price', 0, 0, 0,
      NULL, 0, 0, 0,
      1, 1, 1, 0, NULL, 95
    ) RETURNING id INTO v_product_id;
  END IF;

  DELETE FROM product_images WHERE product_id = v_product_id;
  INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index) VALUES
    (v_product_id, v_primary_image, 'ONIKUMA GT812 tri-mode wireless gaming headset', 1, 1),
    (v_product_id, 'https://store.mediamistrz.eu/uploads/products/1796693439539-31bfdbccf181-og.jpg', 'ONIKUMA GT812 pink gaming headset with wireless receiver', 0, 2),
    (v_product_id, 'https://store.mediamistrz.eu/uploads/products/1796693440208-8b30d4991da4-og.jpg', 'ONIKUMA GT812 rose pink gaming headset', 0, 3),
    (v_product_id, 'https://mms.img.susercontent.com/th-11134210-81ztj-mv5jz9fwuu4o04@resize_ss400x400', 'ONIKUMA GT812 gaming headset black pink rose red and white colors', 0, 4);

  DELETE FROM product_descriptions WHERE product_id = v_product_id;
  INSERT INTO product_descriptions (product_id, overview, key_features_json, rich_content, what_in_box, warranty_info, faq_json) VALUES (
    v_product_id,
    'The ONIKUMA GT812 is a 2.4G tri-mode wireless gaming headset with 50mm drivers, Bluetooth 5.4 and a 1000mAh battery. It delivers up to 20 hours of playback with RGB on and up to 60 hours with the lights off at 60% volume, with up to 15m wireless range and 1.5-hour fast charging. Available in Rose Red, Black, Pink and White.',
    '["2.4G tri-mode connectivity with Bluetooth 5.4","50mm driver unit, 32 ohm impedance","115.4dB sensitivity, 20Hz-20kHz frequency response","Adjustable gooseneck microphone, -42dB sensitivity","1000mAh battery: 20h with RGB on, 60h with lights off","1.5-hour fast charging, 15m wireless range","Ring RGB lighting","Colors: Rose Red, Black, Pink, White"]',
    '<h2>ONIKUMA GT812 2.4G Tri-mode Gaming Headset</h2><p>The ONIKUMA GT812 combines 2.4G wireless, Bluetooth 5.4 and wired tri-mode connectivity for gaming, music and calls. Its 50mm drivers deliver clear, open sound across a 20Hz-20kHz frequency response, while the adjustable gooseneck microphone keeps voice chat clear.</p><h3>Long Battery Life with Fast Charging</h3><p>The 1000mAh battery provides up to 20 hours of playtime with RGB lighting on and up to 60 hours with the lights off at 60% volume. A full recharge takes about 1.5 hours.</p><h3>RGB Ring Lighting and Four Colors</h3><p>The GT812 features ring RGB lighting that pulses with the sound, and comes in Rose Red, Black, Pink and White color options.</p>',
    NULL,
    NULL,
    '[{"q":"What connectivity does the ONIKUMA GT812 support?","a":"The ONIKUMA GT812 supports 2.4G wireless, Bluetooth 5.4 and wired tri-mode connectivity."},{"q":"How long does the ONIKUMA GT812 battery last?","a":"Up to 20 hours with RGB on and up to 60 hours with the lights off at 60% volume, from its 1000mAh battery."},{"q":"What colors is the ONIKUMA GT812 available in?","a":"Rose Red, Black, Pink and White."},{"q":"What is the price of ONIKUMA GT812 in Bangladesh?","a":"Call for the latest ONIKUMA GT812 price in Bangladesh. The product page always shows the current price once set."}]'
  );

  DELETE FROM product_specifications WHERE product_id = v_product_id;
  DECLARE
    spec RECORD;
    v_attr_id INTEGER;
  BEGIN
    FOR spec IN
      SELECT * FROM (VALUES
        ('Model', 'GT812', 1),
        ('Type', 'Tri-mode wireless gaming headset', 2),
        ('Connectivity', '2.4G wireless, Bluetooth 5.4, wired', 3),
        ('Driver Unit', '50mm', 4),
        ('Impedance', '32 ohm +/- 15%', 5),
        ('Sensitivity', '115.4dB +/- 3dB', 6),
        ('Frequency Response', '20Hz-20kHz', 7),
        ('Microphone', 'Adjustable gooseneck microphone', 8),
        ('Microphone Sensitivity', '-42 +/- 3dB', 9),
        ('Chipset', 'JL7018M', 10),
        ('Bluetooth Version', '5.4', 11),
        ('Wireless Range', '15m', 12),
        ('Battery Capacity', '1000mAh', 13),
        ('Charging Time', '1.5 hours', 14),
        ('Playtime', '20 hours with RGB on / 60 hours with lights off (at 60% volume)', 15),
        ('Lighting', 'Ring RGB', 16),
        ('Color', 'Rose Red, Black, Pink, White', 17),
        ('Package Size', '18.5 x 9.5 x 20.5 cm', 18),
        ('Package Weight', '421g', 19)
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
    'ONIKUMA GT812 Tri-mode Gaming Headset Price in Bangladesh',
    'Buy ONIKUMA GT812 2.4G tri-mode gaming headset in Bangladesh. 50mm drivers, Bluetooth 5.4, RGB ring, 1000mAh battery, up to 60 hours playtime. Call for latest price.',
    'ONIKUMA GT812 price in Bangladesh',
    'ONIKUMA GT812, GT812 gaming headset, tri-mode wireless headset, 2.4G gaming headset Bangladesh, Bluetooth 5.4 headset, RGB gaming headphone',
    'ONIKUMA GT812 2.4G tri-mode wireless gaming headset with 50mm drivers, 115.4dB sensitivity, gooseneck microphone, Bluetooth 5.4, 15m range, 1000mAh battery, 1.5-hour fast charge and up to 60 hours playtime with RGB off. Available in Rose Red, Black, Pink and White in Bangladesh.',
    '/' || v_slug,
    'ONIKUMA GT812 2.4G Tri-mode Wireless Gaming Headset',
    '50mm drivers, Bluetooth 5.4, RGB ring lighting, 1000mAh battery and up to 60 hours playtime. Rose Red, Black, Pink and White.',
    v_primary_image,
    'ONIKUMA GT812 Tri-mode Gaming Headset Price in Bangladesh',
    '2.4G + Bluetooth 5.4 + wired, 50mm drivers, RGB ring, 1000mAh battery, up to 60h playtime.',
    'ONIKUMA GT812 tri-mode wireless gaming headset',
    '{"@context":"https://schema.org","@type":"Product","name":"ONIKUMA GT812 2.4G Tri-mode Wireless Gaming Headset","sku":"ONIKUMA-GT812","mpn":"GT812","brand":{"@type":"Brand","name":"ONIKUMA"},"category":"Gaming Headphone","color":"Rose Red, Black, Pink, White","description":"2.4G tri-mode wireless gaming headset with 50mm drivers, Bluetooth 5.4, RGB ring lighting, 1000mAh battery and up to 60 hours playtime with lights off."}'
  );

  RAISE NOTICE 'ONIKUMA GT812 ready, product id %', v_product_id;
END $$;

COMMIT;
