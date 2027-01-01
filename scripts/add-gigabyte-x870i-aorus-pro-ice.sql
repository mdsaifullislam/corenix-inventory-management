-- Bytex: add Gigabyte X870I AORUS PRO ICE (Rev. 1.0) motherboard
-- Source: https://www.gigabyte.com/Motherboard/X870I-AORUS-PRO-ICE-rev-10
--         https://www.gigabyte.com/in/Motherboard/X870I-AORUS-PRO-ICE-rev-10/sp
-- Specifications: DB specification attributes ONLY, never custom. Each spec
-- lists candidate codes (legacy catalogue code + canonical template code)
-- and picks the candidate other motherboard products actually use most, so
-- it lands on the DB's own field either way. This script NEVER creates a
-- specification attribute and never writes a custom_label: if no candidate
-- exists in the DB the spec is skipped with a NOTICE instead. Official facts
-- with no DB motherboard field (8+2+1 VRM phases) live in the description
-- and key features, not in custom specification rows.
-- Media library rows need stored file data (media_files.data_base64 NOT NULL),
-- so official external URLs live in product_images.
-- Safe to re-run: existing product keeps price/stock; gallery, description,
-- specifications and SEO rows are refreshed.
-- Price is 0 with Call for Price — set the real price in Admin > Products.
-- Run: .\scripts\run-sql.ps1 scripts\add-gigabyte-x870i-aorus-pro-ice.sql  then restart.
BEGIN;

DO $$
DECLARE
  v_brand_id INTEGER;
  v_category_id INTEGER;
  v_product_id INTEGER;
  v_slug TEXT := 'gigabyte-x870i-aorus-pro-ice-amd-am5-mini-itx-motherboard';
  v_name TEXT := 'Gigabyte X870I AORUS PRO ICE AMD AM5 Mini-ITX Motherboard';
  v_primary_image TEXT := 'https://www.gigabyte.com/FileUpload/Global/KeyFeature/3797/innergigabyte/images/product/summary.png';
BEGIN
  SELECT id INTO v_brand_id FROM brands
   WHERE lower(name) = 'gigabyte' OR slug = 'gigabyte'
   LIMIT 1;
  IF v_brand_id IS NULL THEN
    INSERT INTO brands (name, slug, website, is_active, meta_title, meta_desc, focus_keyword, og_title, og_desc)
    VALUES ('Gigabyte', 'gigabyte', 'https://www.gigabyte.com', 1,
      'Gigabyte Motherboard Price in Bangladesh',
      'Shop original Gigabyte motherboards in Bangladesh with official specifications.',
      'Gigabyte Bangladesh',
      'Gigabyte Products Price in Bangladesh',
      'Original Gigabyte motherboards and PC components with official specifications.')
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

  SELECT id INTO v_product_id FROM products
   WHERE slug = v_slug OR sku = 'X870I AORUS PRO ICE' OR lower(model) = 'x870i aorus pro ice'
   LIMIT 1;
  IF v_product_id IS NULL THEN
    INSERT INTO products (
      name, slug, sku, model, mpn, brand_id, category_id, warranty_period,
      status, stock_status, purchase_cost, avg_cost, selling_price,
      discount_price, min_selling_price, discount_amount, discount_percent,
      is_featured, is_hot, is_new, is_pc_builder, pc_builder_component, seo_score
    ) VALUES (
      v_name, v_slug, 'X870I AORUS PRO ICE', 'X870I AORUS PRO ICE', NULL,
      v_brand_id, v_category_id, NULL,
      'published', 'call_for_price', 0, 0, 0,
      NULL, 0, 0, 0,
      1, 0, 1, 1, 'motherboard', 95
    ) RETURNING id INTO v_product_id;
  ELSE
    -- Refresh identity only; price and stock stay exactly as admin set them.
    UPDATE products
       SET name = v_name, slug = v_slug, sku = 'X870I AORUS PRO ICE',
           model = 'X870I AORUS PRO ICE',
           brand_id = v_brand_id, category_id = v_category_id,
           status = 'published',
           is_pc_builder = 1, pc_builder_component = 'motherboard'
     WHERE id = v_product_id;
  END IF;

  -- Gallery: official Gigabyte product/feature images.
  DELETE FROM product_images WHERE product_id = v_product_id;
  INSERT INTO product_images (product_id, image_url, alt_text, is_primary, order_index) VALUES
    (v_product_id, v_primary_image, 'Gigabyte X870I AORUS PRO ICE Mini-ITX motherboard', 1, 1),
    (v_product_id, 'https://www.gigabyte.com/FileUpload/Global/KeyFeature/3797/innergigabyte/images/product/vrm.jpg', 'Gigabyte X870I AORUS PRO ICE 8+2+1 phases VRM', 0, 2),
    (v_product_id, 'https://www.gigabyte.com/FileUpload/Global/KeyFeature/3797/innergigabyte/images/ip/cooling.jpg', 'Gigabyte X870I AORUS PRO ICE VRM Thermal Armor and M.2 Thermal Guard', 0, 3),
    (v_product_id, 'https://www.gigabyte.com/FileUpload/Global/KeyFeature/3797/innergigabyte/images/product/connectivity.png', 'Gigabyte X870I AORUS PRO ICE USB4 Wi-Fi 7 and 2.5GbE connectivity', 0, 4),
    (v_product_id, 'https://www.gigabyte.com/FileUpload/Global/KeyFeature/3797/innergigabyte/images/ip/ddr5.jpg', 'Gigabyte X870I AORUS PRO ICE DDR5 memory support', 0, 5),
    (v_product_id, 'https://www.gigabyte.com/FileUpload/Global/KeyFeature/3797/innergigabyte/images/product/thermal-guard-ext.jpg', 'Gigabyte X870I AORUS PRO ICE M.2 Thermal Guard Ext', 0, 6);

  DELETE FROM product_descriptions WHERE product_id = v_product_id;
  INSERT INTO product_descriptions (product_id, overview, key_features_json, rich_content, what_in_box, warranty_info, faq_json) VALUES (
    v_product_id,
    'The Gigabyte X870I AORUS PRO ICE (Rev. 1.0) is a Mini-ITX AMD X870 motherboard for Socket AM5 Ryzen 9000, 8000 and 7000 Series processors. It uses a digital 8+2+1 phases VRM solution (8 VCORE SPS 110A, 2 SOC SPS 80A, 1 MISC MXL 30A), 2 DDR5 DIMM sockets up to 128 GB with AMD EXPO support up to 8400 MT/s (OC), a PCIe 5.0 x16 slot, 2 M.2 slots including PCIe 5.0 x4, Wi-Fi 7, 2.5GbE LAN, USB4 Type-C with DP-Alt and Realtek ALC4080 HD audio, in a white ICE design.',
    '["AMD Socket AM5: Ryzen 9000 / 8000 / 7000 Series Processors, AMD X870 chipset","Digital 8+2+1 phases VRM: 8 VCORE SPS 110A, 2 SOC SPS 80A, 1 MISC MXL 30A","2 x DDR5 DIMM, up to 128 GB, AMD EXPO, up to 8400 MT/s (OC)","PCIe 5.0 x16 UD Slot X with 10X strength, EZ-Latch Plus quick release","2 x M.2 2280: PCIe 5.0 x4 (CPU) + PCIe 4.0 x4 (chipset, rear), 2 x SATA 6Gb/s","Wi-Fi 7 RTL8922AE + Bluetooth 5.4, Realtek 2.5GbE LAN, WIFI EZ-Plug antenna","USB4 Type-C 40Gbps with DP-Alt 3840x2160@240Hz, HDMI 2.1 4096x2160@60Hz","Realtek ALC4080 HD Audio with audiophile grade capacitors","VRM Thermal Armor Advanced, M.2 Thermal Guard Ext., Smart Fan 6","Mini-ITX 17.0 x 17.0 cm, Q-Flash Plus, EZ Debug Zone"]',
    '<h2>Gigabyte X870I AORUS PRO ICE (Rev. 1.0)</h2><p>A white Mini-ITX AMD X870 board for Socket AM5 Ryzen 9000, 8000 and 7000 Series processors, built around a digital 8+2+1 phases VRM solution with VRM Thermal Armor Advanced cooling.</p><h3>Memory and storage</h3><p>Two DDR5 DIMM sockets take up to 128 GB (64 GB per DIMM) in dual channel, with AMD EXPO and XMP profile support up to 8400 MT/s (OC). Storage is 2 x M.2 2280 slots — PCIe 5.0 x4 from the CPU and PCIe 4.0 x4 from the chipset on the back of the board — plus 2 x SATA 6Gb/s, with NVMe RAID 0/1/5/10 support.</p><h3>Connectivity</h3><p>Wi-Fi 7 (Realtek RTL8922AE, 2.4/5/6 GHz) with Bluetooth 5.4 and a directional ultra-high gain antenna on the WIFI EZ-Plug design, Realtek 2.5GbE LAN, a 40Gbps USB4 Type-C port with DisplayPort Alt output, HDMI 2.1, and Realtek ALC4080 HD audio. EZ-Latch Plus gives screwless PCIe and M.2 installation, and Q-Flash Plus updates the BIOS without CPU, RAM or GPU installed.</p>',
    NULL,
    NULL,
    '[{"q":"Which processors does the Gigabyte X870I AORUS PRO ICE support?","a":"AMD Socket AM5 Ryzen 9000, 8000 and 7000 Series processors on the AMD X870 chipset."},{"q":"How much RAM does the X870I AORUS PRO ICE support?","a":"2 x DDR5 DIMM sockets, up to 128 GB total (64 GB per DIMM), dual channel, AMD EXPO support up to 8400 MT/s (OC)."},{"q":"How many M.2 slots does it have?","a":"Two M.2 2280 slots: one PCIe 5.0 x4 from the CPU and one PCIe 4.0 x4 from the chipset on the back of the motherboard, plus 2 x SATA 6Gb/s."},{"q":"Does it have Wi-Fi 7 and USB4?","a":"Yes, Realtek Wi-Fi 7 RTL8922AE with Bluetooth 5.4, 2.5GbE LAN, and a USB4 Type-C port with DisplayPort Alt output."},{"q":"What size is the X870I AORUS PRO ICE?","a":"Mini-ITX form factor, 17.0 cm x 17.0 cm."},{"q":"What is the price of Gigabyte X870I AORUS PRO ICE in Bangladesh?","a":"Call for the latest Gigabyte X870I AORUS PRO ICE price in Bangladesh. The product page always shows the current price once set."}]'
  );

  -- Specifications from the DB only, never custom. Candidate codes per spec:
  -- legacy catalogue code and canonical template code; the winner is the
  -- candidate other motherboard products actually use most. No attribute is
  -- created here and custom_label stays NULL, so the storefront shows the DB
  -- attribute name. A spec whose candidates are all missing from the DB is
  -- skipped with a NOTICE. DELETE + re-insert makes a re-run fill skipped
  -- specs. 8+2+1 VRM has no DB motherboard field, so it stays in the
  -- description/key features above.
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
        ('CPU Socket',              ARRAY['cpu_socket', 'socket', 'sockets'],              'AMD Socket AM5', 1),
        ('Supported Processors',    ARRAY['supported_processors', 'supported-cpu'],       'AMD Ryzen 9000 / 8000 / 7000 Series Processors', 2),
        ('Chipset',                 ARRAY['chipset', 'chipset-model'],                    'AMD X870', 3),
        ('Form Factor',             ARRAY['form-factor', 'form_factor'],                  'Mini-ITX Form Factor; 17.0cm x 17.0cm', 4),
        ('Memory Type',             ARRAY['memory_type', 'type'],                         'Dual Channel DDR5 DIMM', 5),
        ('Memory Slots',            ARRAY['memory_slots'],                                '2 x DDR5 DIMM sockets', 6),
        ('Max Memory',              ARRAY['max_memory', 'maximum-memory'],                'Up to 128 GB (64 GB single DIMM capacity)', 7),
        ('Memory Frequency Support', ARRAY['memory_frequency_support', 'supported-memory'], 'DDR5 8400(OC) / 8200(OC) / 8000(OC) / 7800(OC) / 7600(OC) / 7200(OC) / 7000(OC) / 6800(OC) / 6666(OC) / 6600(OC) / 6400(OC) / 6200(OC) / 6000(OC) / 5600(OC) / 5200 / 4800 / 4400 MT/s', 8),
        ('Memory Overclock Profile', ARRAY['memory_overclock_profile'],                   'AMD EXPO and XMP memory modules', 9),
        ('ECC Support',             ARRAY['ecc_support', 'ecc_supported'],                'Non-ECC Un-buffered DIMM 1Rx8/2Rx8/1Rx16', 10),
        ('Integrated Graphics Ports', ARRAY['graphics_display_ports', 'graphics'],        '1 x USB4 USB Type-C (DisplayPort 1.4, max 3840x2160@240 Hz), 1 x HDMI 2.1 (max 4096x2160@60 Hz)', 11),
        ('Audio',                   ARRAY['audio', 'audio_codec'],                        'Realtek ALC4080 CODEC, High Definition Audio', 12),
        ('Audio Channels',          ARRAY['audio_channels'],                              '2-channel', 13),
        ('LAN',                     ARRAY['lan_controller', 'lan-port-s', 'lan'],         'Realtek 2.5GbE LAN chip (2.5 Gbps / 1 Gbps / 100 Mbps)', 14),
        ('Wireless Module',         ARRAY['wireless_module', 'wireless-communication-module', 'wireless'], 'Realtek Wi-Fi 7 RTL8922AE, 802.11a/b/g/n/ac/ax/be, 2.4/5/6 GHz, 11be 160MHz', 15),
        ('Bluetooth Version',       ARRAY['bluetooth_version', 'bluetooth'],              'Bluetooth 5.4', 16),
        ('PCIe x16 Slot',           ARRAY['pcie_x16_cpu', 'pci'],                         '1 x PCI Express x16 slot (CPU): PCIe 5.0 x16 with Ryzen 9000/7000, PCIe 4.0 x8/x4 with Ryzen 8000 Phoenix 1/2', 17),
        ('M.2 CPU Slot',            ARRAY['m2_cpu_slots', 'm-2-socket'],                  '1 x M.2 (M2A_CPU) Socket 3, M key, type 2280: PCIe 5.0 x4/x2 (Ryzen 9000/7000), PCIe 4.0 x4/x2 (Ryzen 8000)', 18),
        ('M.2 Chipset Slot',        ARRAY['m2_chipset_slots'],                            '1 x M.2 (M2C_SB, back of motherboard) Socket 3, M key, type 2280 PCIe 4.0 x4/x2', 19),
        ('SATA Ports',              ARRAY['sata_ports', 'sata'],                          '2 x SATA 6Gb/s connectors', 20),
        ('RAID Support',            ARRAY['raid_support', 'raid'],                        'NVMe RAID 0/1/5/10 (RAID 5 Ryzen 9000 only), SATA RAID 0/1', 21),
        ('USB4 Ports',              ARRAY['usb4_ports', 'usb-type-c-thunderbolt-port'],   '1 x USB4 USB Type-C port on the back panel (40Gbps, DP-Alt)', 22),
        ('Back Panel USB Ports',    ARRAY['usb_back_panel', 'usb-s'],                     '1 x USB4 Type-C, 1 x USB 3.2 Gen 2 Type-C, 2 x USB 3.2 Gen 2 Type-A, 2 x USB 3.2 Gen 1, 2 x USB 2.0/1.1', 23),
        ('Internal USB Headers',    ARRAY['usb_internal_headers', 'internal-i-o-ports'],  '1 x USB Type-C header (USB 3.2 Gen 2), 1 x USB 3.2 Gen 1 header, 1 x USB 2.0/1.1 header', 24),
        ('Power Connectors',        ARRAY['power_connectors'],                            '1 x 24-pin ATX main power, 1 x 8-pin ATX 12V power', 25),
        ('Back Panel I/O',          ARRAY['back_panel_io'],                               'Q-Flash Plus button, HDMI, 2 x antenna connectors (2T2R), USB4 Type-C, USB 3.2 Gen 2 Type-C, 2 x USB 3.2 Gen 2 Type-A, 2 x USB 3.2 Gen 1, 2 x USB 2.0/1.1, RJ-45, 2 x audio jacks', 26),
        ('I/O Controller',          ARRAY['io_controller'],                               'iTE I/O Controller Chip', 27),
        ('BIOS',                    ARRAY['bios'],                                        '1 x 256 Mbit flash, AMI UEFI BIOS, PnP 1.0a, DMI 2.7, WfM 2.0, SM BIOS 2.7, ACPI 5.0', 28),
        ('Bundled Software',        ARRAY['bundled-software', 'bundled_software'],        'Norton Internet Security (OEM version), LAN bandwidth management software', 29),
        ('Operating System',        ARRAY['operating_system', 'operating-system'],        'Windows 11 64-bit', 30),
        ('Special Features',        ARRAY['special-features', 'unique_features'],         'GIGABYTE Control Center (GCC), Q-Flash, Q-Flash Plus, Smart Backup, EZ-Latch Plus, WIFI EZ-Plug, EZ Debug Zone', 31)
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
             AND (c.id = v_category_id OR c.slug = 'motherboard')) DESC,
         array_position(spec.codes, a.code)
       LIMIT 1;
      IF v_attr_id IS NULL THEN
        v_skipped := v_skipped || ' ' || spec.label;
        RAISE NOTICE 'X870I spec skipped, no DB attribute for % (tried %)',
          spec.label, array_to_string(spec.codes, ', ');
      ELSE
        INSERT INTO product_specifications
          (product_id, attribute_id, attribute_value, custom_label, order_index)
        VALUES (v_product_id, v_attr_id, spec.val, NULL, spec.ord);
        v_inserted := v_inserted + 1;
        RAISE NOTICE 'X870I spec % -> DB attribute % (%)',
          spec.label, v_attr_code, v_attr_name;
      END IF;
      v_attr_id := NULL;
    END LOOP;
    RAISE NOTICE 'X870I DB specifications inserted: %, skipped:%', v_inserted,
      CASE WHEN v_skipped = '' THEN ' none' ELSE v_skipped END;
  END;

  DELETE FROM product_seo WHERE product_id = v_product_id;
  INSERT INTO product_seo (
    product_id, meta_title, meta_desc, focus_keyword, secondary_keywords,
    seo_description, canonical_url, og_title, og_desc, og_image,
    twitter_title, twitter_desc, image_alt, structured_data_json
  ) VALUES (
    v_product_id,
    'Gigabyte X870I AORUS PRO ICE Motherboard Price in Bangladesh',
    'Buy Gigabyte X870I AORUS PRO ICE AMD AM5 Mini-ITX motherboard in Bangladesh. Ryzen 9000/8000/7000, DDR5 8400, PCIe 5.0, Wi-Fi 7, USB4. Call for latest price.',
    'Gigabyte X870I AORUS PRO ICE price in Bangladesh',
    'X870I AORUS PRO ICE, Gigabyte X870 Mini-ITX, AM5 motherboard Bangladesh, DDR5 8400 motherboard, Wi-Fi 7 motherboard, white motherboard',
    'Gigabyte X870I AORUS PRO ICE (Rev. 1.0) Mini-ITX AMD X870 motherboard for Socket AM5 Ryzen 9000/8000/7000 processors. Digital 8+2+1 phases VRM, 2 x DDR5 up to 128 GB and 8400 MT/s (OC) with AMD EXPO, PCIe 5.0 x16, 2 x M.2 including PCIe 5.0 x4, Wi-Fi 7, Bluetooth 5.4, 2.5GbE LAN, USB4 Type-C with DP-Alt, HDMI 2.1 and Realtek ALC4080 audio. Mini-ITX 17.0 x 17.0 cm.',
    '/' || v_slug,
    'Gigabyte X870I AORUS PRO ICE AMD AM5 Mini-ITX Motherboard',
    'Ryzen 9000/8000/7000, DDR5 8400, PCIe 5.0 x16, Wi-Fi 7, USB4, ALC4080.',
    v_primary_image,
    'Gigabyte X870I AORUS PRO ICE Price in Bangladesh',
    'Mini-ITX X870, AM5, DDR5 8400, PCIe 5.0, Wi-Fi 7, USB4.',
    'Gigabyte X870I AORUS PRO ICE Mini-ITX motherboard',
    '{"@context":"https://schema.org","@type":"Product","name":"Gigabyte X870I AORUS PRO ICE AMD AM5 Mini-ITX Motherboard","sku":"X870I AORUS PRO ICE","mpn":"X870I AORUS PRO ICE","brand":{"@type":"Brand","name":"Gigabyte"},"category":"Motherboard","description":"Mini-ITX AMD X870 motherboard for Socket AM5 Ryzen 9000/8000/7000. 8+2+1 phases VRM, 2 x DDR5 up to 128 GB 8400 MT/s (OC), PCIe 5.0 x16, 2 x M.2, Wi-Fi 7, 2.5GbE LAN, USB4, ALC4080 audio."}'
  );

  RAISE NOTICE 'Gigabyte X870I AORUS PRO ICE ready, product id %', v_product_id;
END $$;

COMMIT;
