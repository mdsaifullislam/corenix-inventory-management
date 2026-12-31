-- Bytex: add TP-Link TL-SG1024D 24-Port Gigabit Desktop/Rackmount Switch
-- Source: https://www.tp-link.com/bd/service-provider/unmanaged-switch/tl-sg1024d/
-- Specs/images: official TP-Link product page (static.tp-link.com images).
-- Media library rows need stored file data (media_files.data_base64 NOT NULL),
-- so official external URLs live in product_images, same as other add-*.sql.
-- Safe to re-run: existing product keeps price/stock; gallery, description,
-- specifications and SEO rows are refreshed.
-- Price is 0 with Call for Price — set the real price in Admin > Products.
-- Run: .\scripts\run-sql.ps1 scripts\add-tp-link-tl-sg1024d.sql  then restart.
BEGIN;

DO $$
DECLARE
  v_brand_id INTEGER;
  v_category_id INTEGER;
  v_parent_id INTEGER;
  v_product_id INTEGER;
  v_slug TEXT := 'tp-link-tl-sg1024d-24-port-gigabit-desktop-rackmount-switch';
  v_name TEXT := 'TP-Link TL-SG1024D 24-Port Gigabit Desktop/Rackmount Switch';
  v_primary_image TEXT := 'https://static.tp-link.com/TL-SG1024D_UN_6.0_01_1499780147721p.jpg';
BEGIN
  SELECT id INTO v_brand_id FROM brands
   WHERE lower(name) IN ('tp-link', 'tp link', 'tplink') OR slug IN ('tp-link', 'tplink')
   LIMIT 1;
  IF v_brand_id IS NULL THEN
    INSERT INTO brands (name, slug, website, is_active, meta_title, meta_desc, focus_keyword, og_title, og_desc)
    VALUES ('TP-Link', 'tp-link', 'https://www.tp-link.com/bd/', 1,
      'TP-Link Networking Products Price in Bangladesh',
      'Shop original TP-Link switches, routers and networking products in Bangladesh with official specifications.',
      'TP-Link Bangladesh',
      'TP-Link Networking Products Price in Bangladesh',
      'Original TP-Link networking products with official specifications.')
    RETURNING id INTO v_brand_id;
  END IF;

  SELECT id INTO v_category_id FROM categories
   WHERE slug IN ('network-switch', 'unmanaged-switch', 'switch', 'networking-switch')
      OR lower(name) IN ('network switch', 'unmanaged switch', 'switch')
   ORDER BY CASE WHEN slug = 'network-switch' THEN 0 WHEN slug = 'unmanaged-switch' THEN 1
                 WHEN slug = 'switch' THEN 2 ELSE 3 END
   LIMIT 1;
  IF v_category_id IS NULL THEN
    SELECT id INTO v_parent_id FROM categories
     WHERE slug IN ('networking', 'network') OR lower(name) IN ('networking', 'network')
     LIMIT 1;
    INSERT INTO categories (name, slug, parent_id, is_active)
    VALUES ('Network Switch', 'network-switch', v_parent_id, 1)
    RETURNING id INTO v_category_id;
  END IF;

  SELECT id INTO v_product_id FROM products
   WHERE slug = v_slug OR sku = 'TL-SG1024D' OR lower(model) = 'tl-sg1024d'
   LIMIT 1;
  IF v_product_id IS NULL THEN
    INSERT INTO products (
      name, slug, sku, model, mpn, brand_id, category_id, warranty_period,
      status, stock_status, purchase_cost, avg_cost, selling_price,
      discount_price, min_selling_price, discount_amount, discount_percent,
      is_featured, is_hot, is_new, is_pc_builder, pc_builder_component, seo_score
    ) VALUES (
      v_name, v_slug, 'TL-SG1024D', 'TL-SG1024D', NULL,
      v_brand_id, v_category_id, NULL,
      'published', 'call_for_price', 0, 0, 0,
      NULL, 0, 0, 0,
      1, 0, 1, 0, NULL, 95
    ) RETURNING id INTO v_product_id;
  ELSE
    UPDATE products
       SET name = v_name, slug = v_slug, sku = 'TL-SG1024D', model = 'TL-SG1024D',
           brand_id = v_brand_id, category_id = v_category_id, status = 'published'
     WHERE id = v_product_id;
  END IF;

  DELETE FROM product_images WHERE product_id = v_product_id;
  INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index) VALUES
    (v_product_id, v_primary_image, 'TP-Link TL-SG1024D 24-Port Gigabit Desktop Rackmount Switch', 1, 1),
    (v_product_id, 'https://static.tp-link.com/TL-SG1024D_UN_6.0_02_1499780185147y.jpg', 'TP-Link TL-SG1024D front ports', 0, 2),
    (v_product_id, 'https://static.tp-link.com/TL-SG1024D_UN_6.0_03_1499780409637j.jpg', 'TP-Link TL-SG1024D side view', 0, 3),
    (v_product_id, 'https://static.tp-link.com/TL-SG1024D_UN_6.0_04_1499780238347h.jpg', 'TP-Link TL-SG1024D rackmount switch', 0, 4);

  DELETE FROM product_descriptions WHERE product_id = v_product_id;
  INSERT INTO product_descriptions (product_id, overview, key_features_json, rich_content, what_in_box, warranty_info, faq_json) VALUES (
    v_product_id,
    'The TP-Link TL-SG1024D is a 24-port Gigabit desktop/rackmount unmanaged switch for upgrading a business network to 1000Mbps. All 24 RJ45 ports support auto-negotiation and Auto MDI/MDIX for plug-and-play installation with no configuration. Non-blocking switching forwards and filters packets at full wire speed, with 48Gbps switching capacity, 35.7Mpps packet forwarding, 8K MAC address table and 10KB jumbo frame support. TP-Link Green Technology adjusts power consumption according to link status.',
    '["24 x 10/100/1000Mbps RJ45 ports (Auto Negotiation / Auto MDI/MDIX)","48Gbps switching capacity, 35.7Mpps packet forwarding rate","8K MAC address table, 10KB jumbo frame","Non-blocking architecture, full wire-speed forwarding and filtering","IEEE 802.3x flow control (Full Duplex) and backpressure (Half Duplex)","Isolation Mode (Ports 1-22) and Loop Prevention (Ports 1-24)","TP-Link Green Technology energy-efficient power saving","Plug and play, no configuration required","Fanless desktop / rackmount design"]',
    '<h2>TP-Link TL-SG1024D 24-Port Gigabit Switch</h2><p>The TL-SG1024D Gigabit Ethernet Switch provides a high-performance, low-cost, easy-to-use upgrade to a 1000Mbps network. All 24 ports support Auto MDI/MDIX, so there is no need to worry about cable type — simply plug and play.</p><h3>High Performance</h3><p>All 24 Gigabit RJ45 ports are compatible with 10Mbps and 100Mbps devices. The non-blocking switching architecture forwards and filters packets at full wire speed for maximum throughput, and 10KB jumbo frame support improves large file transfers.</p><h3>Green Technology</h3><p>Innovative energy-efficient technology automatically adjusts power consumption according to link status to limit the carbon footprint of your network.</p>',
    '24-Port Gigabit Desktop/Rackmount Switch, Power Cord, Installation Guide, Rackmount Kits, Rubber Feet',
    NULL,
    '[{"q":"How many ports does the TP-Link TL-SG1024D have?","a":"24 x 10/100/1000Mbps RJ45 ports with Auto Negotiation and Auto MDI/MDIX."},{"q":"Is the TL-SG1024D managed or unmanaged?","a":"It is an unmanaged plug-and-play switch; no configuration is required."},{"q":"What is the switching capacity of the TL-SG1024D?","a":"48Gbps switching capacity with 35.7Mpps packet forwarding rate, 8K MAC address table and 10KB jumbo frame."},{"q":"Can the TL-SG1024D be rack mounted?","a":"Yes, it is a desktop/rackmount design and rackmount kits are included in the package."},{"q":"What is the price of TP-Link TL-SG1024D in Bangladesh?","a":"Call for the latest TP-Link TL-SG1024D price in Bangladesh. The product page always shows the current price once set."}]'
  );

  DELETE FROM product_specifications WHERE product_id = v_product_id;
  DECLARE
    spec RECORD;
    v_attr_id INTEGER;
  BEGIN
    FOR spec IN
      SELECT * FROM (VALUES
        ('Model', 'TL-SG1024D', 1),
        ('Type', '24-Port Gigabit Desktop/Rackmount Unmanaged Switch', 2),
        ('Standards and Protocols', 'IEEE 802.3i, IEEE 802.3u, IEEE 802.3ab, IEEE 802.3x', 3),
        ('Interface', '24 x 10/100/1000Mbps RJ45 Ports (Auto Negotiation / Auto MDI/MDIX)', 4),
        ('Network Media', '10BASE-T: UTP category 3, 4, 5 cable (maximum 100m); 100BASE-TX/1000BASE-T: UTP category 5, 5e or above cable (maximum 100m)', 5),
        ('Switching Capacity', '48Gbps', 6),
        ('Packet Forwarding Rate', '35.7Mpps', 7),
        ('MAC Address Table', '8K', 8),
        ('Jumbo Frame', '10KB', 9),
        ('Transmission Method', 'Store-and-Forward', 10),
        ('Advanced Features', 'Isolation Mode: Ports 1-22; Loop Prevention: Ports 1-24', 11),
        ('Green Technology', 'Yes', 12),
        ('Fan', 'Fanless', 13),
        ('Mounting', 'Desktop / Rack Mountable', 14),
        ('Power Supply', '100-240VAC, 50/60Hz', 15),
        ('Max Power Consumption', '13.08W (220V/50Hz)', 16),
        ('Max Heat Dissipation', '44.63BTU/h', 17),
        ('Dimensions', '11.6 x 7.1 x 1.7 in. (294 x 180 x 44 mm)', 18),
        ('Certification', 'FCC, CE', 19),
        ('Environment', 'Operating Temperature: 0C to 40C (32F to 104F); Storage Temperature: -40C to 70C (-40F to 158F); Operating Humidity: 10% to 90% non-condensing; Storage Humidity: 5% to 90% non-condensing', 20)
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
    'TP-Link TL-SG1024D 24-Port Gigabit Switch Price in Bangladesh',
    'Buy TP-Link TL-SG1024D 24-Port Gigabit Desktop/Rackmount Switch in Bangladesh. 48Gbps, 35.7Mpps, 8K MAC, 10KB jumbo, plug and play. Call for latest price.',
    'TP-Link TL-SG1024D price in Bangladesh',
    'TL-SG1024D, TP-Link 24 port gigabit switch, unmanaged switch Bangladesh, rackmount switch, 48Gbps switch',
    'TP-Link TL-SG1024D 24-Port Gigabit Desktop/Rackmount unmanaged switch with 24 x 10/100/1000Mbps RJ45 ports, Auto MDI/MDIX, 48Gbps switching capacity, 35.7Mpps packet forwarding, 8K MAC address table, 10KB jumbo frame, Isolation Mode, Loop Prevention and TP-Link Green Technology. Fanless plug-and-play design.',
    '/' || v_slug,
    'TP-Link TL-SG1024D 24-Port Gigabit Switch',
    '24 Gigabit ports, 48Gbps, 35.7Mpps, plug and play desktop/rackmount unmanaged switch.',
    v_primary_image,
    'TP-Link TL-SG1024D Price in Bangladesh',
    '24-port Gigabit unmanaged switch, 48Gbps, fanless, rackmount.',
    'TP-Link TL-SG1024D 24-Port Gigabit Desktop Rackmount Switch',
    '{"@context":"https://schema.org","@type":"Product","name":"TP-Link TL-SG1024D 24-Port Gigabit Desktop/Rackmount Switch","sku":"TL-SG1024D","mpn":"TL-SG1024D","brand":{"@type":"Brand","name":"TP-Link"},"category":"Network Switch","description":"24 x 10/100/1000Mbps RJ45 unmanaged switch, 48Gbps switching capacity, 35.7Mpps, 8K MAC, 10KB jumbo frame, Green Technology, fanless desktop/rackmount."}'
  );

  RAISE NOTICE 'TP-Link TL-SG1024D ready, product id %', v_product_id;
END $$;

COMMIT;
