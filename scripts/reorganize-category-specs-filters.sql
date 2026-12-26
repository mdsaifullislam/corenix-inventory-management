-- Reorganize categories / specifications so the dynamic DB-driven filters
-- work perfectly. Filters come from the DB (attributes.is_filterable +
-- order_index + name, options from product_specifications values), so this
-- script cleans the data they are derived from:
--   1. merge duplicate attributes into one canonical attribute
--   2. delete blank / N/A spec rows and duplicate product+attribute rows
--   3. normalize facet values (socket, chipset, DDR type, capacity, …)
--   4. fill missing facet specs from chipset / product name / sibling specs
--   5. set is_filterable + order_index + clean labels on facet attributes
-- Idempotent: safe to re-run. Run once, then restart:
--   .\scripts\run-sql.ps1 scripts\reorganize-category-specs-filters.sql

\set ON_ERROR_STOP on
BEGIN;

-- Preview: before
SELECT 'before' AS stage,
       (SELECT COUNT(*) FROM attributes) AS attributes,
       (SELECT COUNT(*) FROM attributes WHERE is_filterable = 1) AS filterable_attributes,
       (SELECT COUNT(*) FROM product_specifications) AS spec_rows,
       (SELECT COUNT(*) FROM categories) AS categories,
       (SELECT COUNT(*) FROM products WHERE status = 'published') AS published_products;

-- ---------------------------------------------------------------------------
-- 1. Merge duplicate attributes into the canonical one. Spec rows move over
--    (a product that already has the canonical attribute keeps that row),
--    then the duplicate attribute row is removed.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  pair record;
  from_id integer;
  to_id integer;
BEGIN
  FOR pair IN
    SELECT * FROM (VALUES
      ('dimension', 'dimensions'),
      ('colors', 'color'),
      ('color-s', 'color'),
      ('wifi', 'wi-fi'),
      ('specialfeatures', 'special-features'),
      ('smart-phone', 'smartphone'),
      ('materials', 'material'),
      ('sensor', 'sensors'),
      ('cpu_cores', 'cores'),
      ('total_cores', 'cores'),
      ('cpu_threads', 'threads'),
      ('total_threads', 'threads'),
      ('architecture_core_family', 'architecture'),
      ('manufacturing_process_lithography_', 'lithography'),
      ('platform_launch_generation', 'launch_date'),
      ('base_clock_frequency', 'base_clock'),
      ('max_boost_turbo_frequency', 'boost_clock'),
      ('boost_clock', 'maximum-turbo-frequency'),
      ('l3_cache', 'cache'),
      ('default_tdp_processor_base_power', 'tdp'),
      ('supported_memory_types', 'memory_types'),
      ('max_memory_size_capacity_', 'max_memory_size'),
      ('max_memory_channels', 'memory_channels'),
      ('integrated_processor_graphics', 'igpu'),
      ('pci_express_revision_lanes', 'pcie_revision'),
      ('ram_type', 'ram-type'),
      ('storage_capacity', 'storage-capacity'),
      ('screen_resolution', 'resolution'),
      ('sw_resolution', 'resolution'),
      ('refresh_rate', 'refresh-rate'),
      ('panel_type', 'panel-type'),
      ('form_factor', 'form-factor'),
      ('network_standard', 'network-standard'),
      ('power_supply', 'power-supply'),
      ('operating_system', 'operating-system'),
      ('sw_os', 'operating-system'),
      ('sw_weight', 'weight'),
      ('sw_connectivity', 'connectivity'),
      ('sw_display_size', 'display-size'),
      ('sw_display_type', 'display-type'),
      ('sw_battery', 'battery-life'),
      ('sw_water', 'water-resistance'),
      ('sw_sensors', 'sensors'),
      ('sw_compatibility', 'compatibility'),
      ('sw_charging', 'charging'),
      ('sw_warranty', 'warranty')
    ) AS t(from_code, to_code)
  LOOP
    SELECT id INTO from_id FROM attributes WHERE code = pair.from_code;
    SELECT id INTO to_id FROM attributes WHERE code = pair.to_code;
    IF from_id IS NULL OR to_id IS NULL OR from_id = to_id THEN
      CONTINUE;
    END IF;
    UPDATE product_specifications ps
       SET attribute_id = to_id
     WHERE ps.attribute_id = from_id
       AND NOT EXISTS (
         SELECT 1 FROM product_specifications x
          WHERE x.product_id = ps.product_id AND x.attribute_id = to_id
       );
    DELETE FROM product_specifications WHERE attribute_id = from_id;
    DELETE FROM attributes WHERE id = from_id;
  END LOOP;
END $$;

-- Duplicate-code variants that never carried any spec rows.
DELETE FROM attributes a
 WHERE a.code IN ('cuda_cores', 'power_consumption', 'recommended_psu',
                  'gpu_memory_type', 'gpu_chipset', 'gpu_vram', 'gpu_memory_bus',
                  'ram_capacity', 'ram_speed', 'ssd_interface', 'screen_size',
                  'psu_wattage', 'psu_rating', 'cooler_socket')
   AND NOT EXISTS (SELECT 1 FROM product_specifications ps WHERE ps.attribute_id = a.id);

-- ---------------------------------------------------------------------------
-- 2. Blank / N/A rows and duplicate product+attribute rows.
-- ---------------------------------------------------------------------------
DELETE FROM product_specifications
 WHERE attribute_value IS NULL
    OR btrim(attribute_value) = ''
    OR lower(btrim(attribute_value)) IN ('n/a', 'na', '-', 'none', 'null');

DELETE FROM product_specifications ps
 USING product_specifications keep
 WHERE keep.product_id = ps.product_id
   AND keep.attribute_id = ps.attribute_id
   AND keep.id < ps.id;

-- Trim and collapse whitespace everywhere.
UPDATE product_specifications
   SET attribute_value = regexp_replace(btrim(attribute_value), '\s+', ' ', 'g')
 WHERE attribute_value <> regexp_replace(btrim(attribute_value), '\s+', ' ', 'g');

-- ---------------------------------------------------------------------------
-- 3. Normalize facet values.
-- ---------------------------------------------------------------------------
-- Socket: "AMD Socket AM5" / "Intel LGA1700" / "LGA 1700" -> AM5 / LGA1700
UPDATE product_specifications ps
   SET attribute_value = upper(regexp_replace(
         regexp_replace(ps.attribute_value, '(AMD|Intel|Socket)\s*', '', 'gi'),
         'LGA\s+', 'LGA', 'gi'))
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'cpu_socket';

-- Chipset: "Intel H81 Express Chipset" / "AMD B650" -> H81 / B650
UPDATE product_specifications ps
   SET attribute_value = btrim(regexp_replace(
         regexp_replace(ps.attribute_value, '\s+(Chipset|Express)(\s+Chipset)?\s*$', '', 'i'),
         '^(Intel|AMD)\s+(?=[A-Z][0-9])', '', 'i'))
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'chipset';

-- Memory type: "DDR4, Dual Channel, Non-ECC" -> DDR4
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '(LP)?DDR[0-9]X?')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'memory_type'
   AND ps.attribute_value ~ '(LP)?DDR[0-9]';

-- RAM / GPU "type" is the memory type in those categories.
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '(G?DDR[0-9]X?|DDR3L)')
  FROM attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'type'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('ram', 'laptop-ram', 'ecc-memory', 'graphics-card', 'workstation-graphics-card')
   AND ps.attribute_value ~ '(G?DDR[0-9]|DDR3L)';

-- Junk GPU type rows that are not a memory type at all.
DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'type'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('graphics-card', 'workstation-graphics-card')
   AND ps.attribute_value !~ '(G?DDR[0-9]|DDR3L)';

-- Casing / keyboard type wording.
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ILIKE '%mid tower%' THEN 'Mid Tower'
     WHEN ps.attribute_value ILIKE '%mini tower%' THEN 'Mini Tower'
     WHEN ps.attribute_value ILIKE '%full tower%' THEN 'Full Tower'
     WHEN ps.attribute_value ILIKE '%portable%' THEN 'Portable'
     WHEN ps.attribute_value ILIKE '%gaming%' THEN 'Gaming Case'
     ELSE ps.attribute_value END
  FROM attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'type'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('casing', 'workstation-casing');

UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ILIKE '%mechanical%' THEN 'Mechanical'
     WHEN ps.attribute_value ILIKE '%membrane%' THEN 'Membrane'
     WHEN ps.attribute_value ILIKE '%gaming%' THEN 'Gaming'
     WHEN ps.attribute_value ILIKE '%office%' OR ps.attribute_value ILIKE '%regular%'
       OR ps.attribute_value ILIKE '%standard%' OR ps.attribute_value ILIKE '%wired%'
       OR ps.attribute_value ILIKE '%usb%' THEN 'Office'
     ELSE ps.attribute_value END
  FROM attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'type'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('keyboards', 'gaming-keyboard');

-- Capacity: "8 TB" / "8GB (1 x 8GB)" / "10000mAh (5900mAh Rated)" -> 8TB / 8GB / 10000mAh
UPDATE product_specifications ps
   SET attribute_value = replace(substring(ps.attribute_value from '^([0-9][0-9,.]*\s*(GB|TB|MB|mAh|VA|KW|kW))'), ' ', '')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'capacity'
   AND ps.attribute_value ~ '^[0-9][0-9,.]*\s*(GB|TB|MB|mAh|VA|KW|kW)';

-- RAM speed: "3200 MHz" / "1600MHZ" -> 3200MHz
UPDATE product_specifications ps
   SET attribute_value = regexp_replace(ps.attribute_value, '\s*MHZ', 'MHz', 'gi')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code IN ('tested_speed', 'frequency')
   AND ps.attribute_value ~* '[0-9]\s*MHZ';

-- Router band: any value mentioning both bands is Dual Band.
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~* '2\.4' AND ps.attribute_value ~* '(^|[^0-9])5(\s|GHz|\.)' THEN 'Dual Band'
     WHEN ps.attribute_value ~* '2\.4' THEN '2.4GHz'
     WHEN ps.attribute_value ~* '5\s*GHz' THEN '5GHz'
     ELSE ps.attribute_value END
  FROM attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'frequency'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('router', 'access-point');

-- Storage interface: SATA III 6Gb/s -> SATA, NVMe PCIe -> NVMe, mixed -> SAS/SATA
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~* 'SAS' AND ps.attribute_value ~* 'SATA' THEN 'SAS/SATA'
     WHEN ps.attribute_value ~* 'NVMe' THEN 'NVMe'
     WHEN ps.attribute_value ~* '^SATA|SATA (III|6)' THEN 'SATA'
     WHEN ps.attribute_value ~* '^SAS' THEN 'SAS'
     ELSE ps.attribute_value END
  FROM attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'interface'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('ssd', 'server-ssd', 'workstation-ssd', 'portable-ssd',
                  'hard-disk-drive', 'server-hdd', 'portable-hard-disk-drive', 'enclosure');

-- Form factor: Micro-ATX (180mm…) / mATX / Mirco-ATX -> Micro ATX, 2.5" -> 2.5 Inch
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~* 'micro|mirco|matx|m-atx' THEN 'Micro ATX'
     WHEN ps.attribute_value ~* 'mini-itx|mini itx' THEN 'Mini ITX'
     WHEN ps.attribute_value ~* 'e-atx|eatx' THEN 'E-ATX'
     WHEN ps.attribute_value ~* '^atx' THEN 'ATX'
     WHEN ps.attribute_value ~ '2\.5' THEN '2.5 Inch'
     WHEN ps.attribute_value ~ '3\.5' THEN '3.5 Inch'
     WHEN ps.attribute_value ~* '2280' THEN 'M.2 2280'
     WHEN ps.attribute_value ~* '2242' THEN 'M.2 2242'
     ELSE ps.attribute_value END
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'form-factor';

-- Panel type casing / synonyms.
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN lower(ps.attribute_value) IN ('fast ips') THEN 'Fast IPS'
     WHEN ps.attribute_value ILIKE '%ips technology%' OR ps.attribute_value ILIKE '%super speed ips%' THEN 'IPS'
     WHEN ps.attribute_value ILIKE '%led backlit lcd%' THEN 'LCD'
     ELSE ps.attribute_value END
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'panel-type';

-- Refresh rate: "100Hz (max)" / "Up to 120Hz" / "Typ 60, Max 100 Hz" -> 100Hz / 120Hz
UPDATE product_specifications ps
   SET attribute_value = COALESCE(
         substring(ps.attribute_value from '(?i)max\s*([0-9]+)\s*Hz'),
         substring(ps.attribute_value from '([0-9]+)\s*Hz')) || 'Hz'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'refresh-rate'
   AND ps.attribute_value ~* '[0-9]\s*Hz' AND length(ps.attribute_value) <= 40;

-- Display size: 27" / 27 inches / 15.6-Inch -> "27 inch" / "15.6 inch"
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '([0-9]+(\.[0-9]+)?)') || ' inch'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'display-size'
   AND ps.attribute_value ~* 'inch|"';

-- Resolution separators: 1920×1080 / 1920*1080 / 1920x1080 -> 1920 x 1080
UPDATE product_specifications ps
   SET attribute_value = regexp_replace(
         regexp_replace(ps.attribute_value, '\s*[×*]\s*', ' x ', 'g'),
         '([0-9])x([0-9])', '\1 x \2', 'g')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code IN ('resolution', 'display-resolution');

-- Modular type typos / casing.
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~* 'non' THEN 'Non Modular'
     WHEN ps.attribute_value ~* 'semi' THEN 'Semi Modular'
     WHEN ps.attribute_value ~* 'full' THEN 'Full Modular'
     ELSE ps.attribute_value END
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'modular-type';

-- RAM type typos / casing.
UPDATE product_specifications ps
   SET attribute_value = upper(replace(ps.attribute_value, 'LDDR', 'LPDDR'))
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'ram-type'
   AND ps.attribute_value ~* '^(LP)?DDR|LDDR';

-- Plain counts: "8 Cores" / "16 Threads" / "104 Keys" / "2 x DIMM" -> 8 / 16 / 104 / 2
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '([0-9]+)')
  FROM attributes a
 WHERE a.id = ps.attribute_id
   AND a.code IN ('cores', 'threads', 'keys', 'memory_slots')
   AND ps.attribute_value ~ '[0-9]';

-- Cache: keep the L3 figure — "L1…L3 Cache: 128 MB" / "6 MB SmartCache" -> 128 MB / 6 MB
UPDATE product_specifications ps
   SET attribute_value = COALESCE(
         substring(ps.attribute_value from '(?i)L3[^0-9]*([0-9]+)\s*MB'),
         substring(ps.attribute_value from '([0-9]+)\s*MB')) || ' MB'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'cache'
   AND ps.attribute_value ~* '[0-9]\s*MB';

-- Boost clock: "Up to 5.40 GHz" -> 5.4 GHz
UPDATE product_specifications ps
   SET attribute_value = rtrim(rtrim(to_char(substring(ps.attribute_value from '([0-9]+(\.[0-9]+)?)\s*GHz')::numeric, 'FM999990.99'), '0'), '.') || ' GHz'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'maximum-turbo-frequency'
   AND ps.attribute_value ~* '[0-9](\.[0-9]+)?\s*GHz';

-- RPM: "7,200 rpm" / "7.2K" -> 7200 RPM; junk rows (UASP text) removed.
DELETE FROM product_specifications ps
 USING attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'rpm-class'
   AND ps.attribute_value !~* 'rpm|7\.2K|5400|7200|10000|15000';
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~* '7\.2K' THEN '7200 RPM'
     ELSE replace(substring(ps.attribute_value from '([0-9][0-9,]*)'), ',', '') || ' RPM' END
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'rpm-class';

-- PSU wattage: "Output Capacity: 300W" / "350 Watt" -> 300W / 350W
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '([0-9]+)\s*(W|Watt)') || 'W'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code IN ('total-power', 'continuous-power')
   AND ps.attribute_value ~ '[0-9]+\s*(W|Watt)';

-- GPU memory size / HDD size cleanup.
UPDATE product_specifications ps
   SET attribute_value = replace(ps.attribute_value, ' GB', 'GB')
  FROM attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'size'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('graphics-card', 'workstation-graphics-card');
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~ '2\.5' THEN '2.5 Inch'
     WHEN ps.attribute_value ~ '3\.5' THEN '3.5 Inch'
     ELSE ps.attribute_value END
  FROM attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'size'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('server-hdd', 'hard-disk-drive', 'portable-hard-disk-drive');
DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'size'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('server-hdd', 'hard-disk-drive')
   AND ps.attribute_value !~ '2\.5|3\.5';

-- Flash type: 3D NAND Flash / TLC 3D NAND -> 3D NAND / TLC
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~* 'QLC' THEN 'QLC'
     WHEN ps.attribute_value ~* 'TLC' THEN 'TLC'
     WHEN ps.attribute_value ~* 'MLC' THEN 'MLC'
     WHEN ps.attribute_value ~* 'SLC' THEN 'SLC'
     WHEN ps.attribute_value ~* '3D NAND' THEN '3D NAND'
     ELSE ps.attribute_value END
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'flash-type';

-- Bluetooth version out of long connectivity text.
UPDATE product_specifications ps
   SET attribute_value = 'Bluetooth ' || substring(ps.attribute_value from '(?i)bluetooth\s*(?:version:?\s*)?v?([0-9]+\.[0-9]+)')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code IN ('connection-type', 'connectivity')
   AND ps.attribute_value ~* 'bluetooth\s*(version:?\s*)?v?[0-9]+\.[0-9]+'
   AND length(ps.attribute_value) > 15;

-- Effective pixels: "24.2 Megapixel" -> 24.2MP
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '([0-9]+(\.[0-9]+)?)') || 'MP'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'effective-pixels'
   AND ps.attribute_value ~ '[0-9]';

-- OS + certification + color casing.
UPDATE product_specifications ps
   SET attribute_value = 'FreeDOS'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'operating-system'
   AND lower(ps.attribute_value) IN ('free dos', 'freedos', 'free-dos');
UPDATE product_specifications ps
   SET attribute_value = initcap(lower(ps.attribute_value))
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'certification'
   AND ps.attribute_value ~* '^[0-9]+ plus';
DELETE FROM product_specifications ps
 USING attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'certification'
   AND length(ps.attribute_value) > 30;
UPDATE product_specifications ps
   SET attribute_value = CASE lower(ps.attribute_value)
     WHEN 'black' THEN 'Black' WHEN 'white' THEN 'White'
     WHEN 'gray' THEN 'Grey' WHEN 'grey' THEN 'Grey'
     WHEN 'silver' THEN 'Silver' WHEN 'blue' THEN 'Blue'
     WHEN 'red' THEN 'Red' WHEN 'green' THEN 'Green'
     ELSE ps.attribute_value END
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'color';



-- GPU bus / memory interface: bit widths and PCIe generations, nothing else.
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '([0-9]+)\s*-?\s*bit') || '-bit'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code IN ('bus-type', 'memory-interface')
   AND ps.attribute_value ~ '[0-9]+\s*-?\s*bit';
UPDATE product_specifications ps
   SET attribute_value = 'PCIe ' || substring(ps.attribute_value from '(?:PCI Express|PCIe)\s*(?:Gen\s*)?([0-9]+\.[0-9]+)')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'bus-type'
   AND ps.attribute_value ~ '(PCI Express|PCIe)\s*(Gen\s*)?[0-9]+\.[0-9]+';
DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'memory-interface'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('graphics-card', 'workstation-graphics-card')
   AND ps.attribute_value !~ '^[0-9]+-bit$';

-- Fan size: "Fan Size: 120mm Hydraulic bearing" -> "120mm"
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '([0-9]+)\s*mm') || 'mm'
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'fan-size'
   AND ps.attribute_value ~ '[0-9]+\s*mm';

-- Casing motherboard support token cleanup so combos merge.
UPDATE product_specifications ps
   SET attribute_value = btrim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
       replace(replace(replace(ps.attribute_value, 'M-ATX', 'Micro ATX'), 'Micro-ATX', 'Micro ATX'), 'Mini-ITX', 'Mini ITX'),
       '\mITX\M', 'Mini ITX', 'g'), '\s*/\s*', ', ', 'g'), '\s+', ' ', 'g'), '(, )+', ', ', 'g'), ', ')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'motherboard-support';

-- Monitor display type variants; resolution words are not a display type.
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~* '^E-?LED' THEN 'E-LED'
     WHEN ps.attribute_value ~* '^LED' THEN 'LED'
     WHEN ps.attribute_value ~* 'mini.?led' THEN 'Mini LED'
     ELSE ps.attribute_value END
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'display-type';
DELETE FROM product_specifications ps
 USING attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'display-type'
   AND ps.attribute_value ~* '^(4K|FHD|QHD|UHD|HD)$';

-- Resolution pre-clean so the canonical labels below catch (H)/(V) and
-- comma variants too.
UPDATE product_specifications ps
   SET attribute_value = replace(replace(replace(ps.attribute_value, ',', ''), ' (H)', ''), ' (V)', '')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code IN ('resolution', 'display-resolution');

-- Operating system short names.
UPDATE product_specifications ps
   SET attribute_value = substring(ps.attribute_value from '^(Windows [0-9]+(?: Home| Pro)?|FreeDOS|Linux|Android [0-9]+)')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'operating-system'
   AND ps.attribute_value ~ '^(Windows|FreeDOS|Linux|Android)';

-- Casing / keyboard material canonical names.
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~* '\mABS\M' THEN 'ABS'
     WHEN ps.attribute_value ~* 'SPCC' THEN 'SPCC Steel'
     WHEN ps.attribute_value ~* 'plastic.*metal|metal.*plastic' THEN 'Plastic & Metal'
     WHEN ps.attribute_value ~* 'alumin' THEN 'Aluminum'
     WHEN ps.attribute_value ~* 'tempered glass' THEN 'Tempered Glass'
     WHEN ps.attribute_value ~* 'steel' THEN 'Steel'
     WHEN ps.attribute_value ~* 'plastic' THEN 'Plastic'
     ELSE ps.attribute_value END
  FROM attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'material'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('casing', 'workstation-casing', 'keyboards', 'gaming-keyboard');

-- Resolution canonical labels: every FHD/QHD/4K spelling variant collapses.
UPDATE product_specifications ps
   SET attribute_value = CASE
     WHEN ps.attribute_value ~ '7680\s*x\s*4320' THEN '8K UHD (7680 x 4320)'
     WHEN ps.attribute_value ~ '5120\s*x\s*2160' THEN '5K2K (5120 x 2160)'
     WHEN ps.attribute_value ~ '3840\s*x\s*2160' THEN '4K UHD (3840 x 2160)'
     WHEN ps.attribute_value ~ '3440\s*x\s*1440' THEN 'UWQHD (3440 x 1440)'
     WHEN ps.attribute_value ~ '2560\s*x\s*1440' THEN 'QHD (2560 x 1440)'
     WHEN ps.attribute_value ~ '2560\s*x\s*1080' THEN 'UW-FHD (2560 x 1080)'
     WHEN ps.attribute_value ~ '1920\s*x\s*1200' THEN 'WUXGA (1920 x 1200)'
     WHEN ps.attribute_value ~ '1920\s*x\s*1080' THEN 'FHD (1920 x 1080)'
     WHEN ps.attribute_value ~ '1600\s*x\s*900' THEN 'HD+ (1600 x 900)'
     WHEN ps.attribute_value ~ '1366\s*x\s*768' THEN 'HD (1366 x 768)'
     ELSE ps.attribute_value END
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code IN ('resolution', 'display-resolution')
   AND ps.attribute_value ~ '[0-9]{3,4}\s*x\s*[0-9]{3,4}';

-- Battery capacity unit casing: 36WH / 42Whr -> 36Wh / 42Wh
UPDATE product_specifications ps
   SET attribute_value = regexp_replace(ps.attribute_value, '([0-9])\s*(WH|Whr|whr)\M', '\1Wh', 'g')
  FROM attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'battery-capacity';


-- ---------------------------------------------------------------------------
-- 4. Fill missing facet specs from chipset / product name / sibling specs.
--    Only where the value is unambiguous — nothing invented.
-- ---------------------------------------------------------------------------
-- Motherboard socket from chipset, then from the product name.
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id,
       CASE
         WHEN ch.attribute_value IN ('B650', 'A620', 'X670', 'X870', 'B850') THEN 'AM5'
         WHEN ch.attribute_value IN ('B450', 'A520', 'B550', 'X570', 'A320') THEN 'AM4'
         WHEN ch.attribute_value IN ('H610', 'B660', 'B760', 'H670', 'Z690', 'Z790') THEN 'LGA1700'
         WHEN ch.attribute_value IN ('H510', 'B560', 'H570', 'Z590') THEN 'LGA1200'
         WHEN ch.attribute_value IN ('H310', 'B360', 'B365', 'H370', 'Z390') THEN 'LGA1151'
         WHEN ch.attribute_value IN ('H81', 'B85', 'H87', 'Z87', 'Z97') THEN 'LGA1150'
         WHEN p.name ~* '\mAM5\M' THEN 'AM5'
         WHEN p.name ~* '\mAM4\M' THEN 'AM4'
         WHEN p.name ~* 'LGA\s*1700' THEN 'LGA1700'
         WHEN p.name ~* 'LGA\s*1200' THEN 'LGA1200'
       END,
       0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug = 'motherboard'
  JOIN attributes a ON a.code = 'cpu_socket'
  LEFT JOIN product_specifications ch
    ON ch.product_id = p.id
   AND ch.attribute_id = (SELECT id FROM attributes WHERE code = 'chipset')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (ch.attribute_value IN ('B650','A620','X670','X870','B850','B450','A520','B550','X570','A320',
                               'H610','B660','B760','H670','Z690','Z790','H510','B560','H570','Z590',
                               'H310','B360','B365','H370','Z390','H81','B85','H87','Z87','Z97')
        OR p.name ~* '\mAM[45]\M|LGA\s*(1700|1200)');

-- Motherboard memory type from name, then unambiguous chipsets.
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id,
       COALESCE(substring(p.name from '(DDR[0-9])'),
         CASE WHEN ch.attribute_value IN ('H81', 'B85') THEN 'DDR3'
              WHEN ch.attribute_value IN ('B450', 'A520', 'B550', 'H310', 'H410') THEN 'DDR4'
              WHEN ch.attribute_value IN ('B650', 'A620', 'X670', 'X870', 'B850') THEN 'DDR5' END),
       0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug = 'motherboard'
  JOIN attributes a ON a.code = 'memory_type'
  LEFT JOIN product_specifications ch
    ON ch.product_id = p.id
   AND ch.attribute_id = (SELECT id FROM attributes WHERE code = 'chipset')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~ 'DDR[0-9]'
        OR ch.attribute_value IN ('H81','B85','B450','A520','B550','H310','H410',
                                  'B650','A620','X670','X870','B850'));

-- Motherboard form factor from the product name.
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id,
       CASE
         WHEN p.name ~* 'micro[ -]?atx|matx|m-atx' THEN 'Micro ATX'
         WHEN p.name ~* 'mini[ -]?itx' THEN 'Mini ITX'
         WHEN p.name ~* 'e-atx' THEN 'E-ATX'
         WHEN p.name ~* '\mATX\M' THEN 'ATX'
       END,
       0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug = 'motherboard'
  JOIN attributes a ON a.code = 'form-factor'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND p.name ~* 'micro[ -]?atx|matx|m-atx|mini[ -]?itx|e-atx|\mATX\M';

-- Processor socket from the product name / generation.
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id,
       CASE
         WHEN p.name ~* '\mAM5\M' OR p.name ~* 'Ryzen\s+[3579]\s+[789][0-9]{3}' THEN 'AM5'
         WHEN p.name ~* '\mAM4\M' OR p.name ~* 'Ryzen\s+[3579]\s+[12345][0-9]{3}'
           OR p.name ~* 'Athlon' THEN 'AM4'
         WHEN p.name ~* '(12|13|14)th\s+Gen' OR p.name ~* 'Core\s+i[3579]-1[234][0-9]{3}' THEN 'LGA1700'
         WHEN p.name ~* '(10|11)th\s+Gen' OR p.name ~* 'Core\s+i[3579]-1[01][0-9]{3}'
           OR p.name ~* 'Pentium\s+Gold\s+G[67][0-9]{2}' THEN 'LGA1200'
       END,
       0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug = 'processor'
  JOIN attributes a ON a.code = 'cpu_socket'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '\mAM[45]\M|Ryzen\s+[3579]\s+[0-9]{4}|Athlon|(10|11|12|13|14)th\s+Gen|Core\s+i[3579]-1[0-9]{4}|Pentium\s+Gold\s+G[67][0-9]{2}');

-- RAM memory type from the type spec; speed from frequency (and back).
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id, substring(t.attribute_value from '(G?DDR[0-9]X?|DDR3L)'), 0
  FROM products p
  JOIN categories c ON c.id = p.category_id
   AND c.slug IN ('ram', 'laptop-ram', 'ecc-memory')
  JOIN attributes a ON a.code = 'memory_type'
  JOIN product_specifications t
    ON t.product_id = p.id
   AND t.attribute_id = (SELECT id FROM attributes WHERE code = 'type')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND t.attribute_value ~ '(G?DDR[0-9]|DDR3L)';

INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id, f.attribute_value, 0
  FROM products p
  JOIN categories c ON c.id = p.category_id
   AND c.slug IN ('ram', 'laptop-ram', 'ecc-memory')
  JOIN attributes a ON a.code = 'tested_speed'
  JOIN product_specifications f
    ON f.product_id = p.id
   AND f.attribute_id = (SELECT id FROM attributes WHERE code = 'frequency')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND f.attribute_value ~* '^[0-9]+\s*MHz$';

-- PSU wattage from continuous power, then from the product name.
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id,
       COALESCE(cp.attribute_value, substring(p.name from '([0-9]+)\s*W') || 'W'),
       0
  FROM products p
  JOIN categories c ON c.id = p.category_id
   AND c.slug IN ('power-supply', 'workstation-power-supply')
  JOIN attributes a ON a.code = 'total-power'
  LEFT JOIN product_specifications cp
    ON cp.product_id = p.id
   AND cp.attribute_id = (SELECT id FROM attributes WHERE code = 'continuous-power')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (cp.attribute_value IS NOT NULL OR p.name ~ '[0-9]+\s*W');

-- PSU modular type from the product name.
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id,
       CASE WHEN p.name ~* 'non[ -]?modular' THEN 'Non Modular'
            WHEN p.name ~* 'semi[ -]?modular' THEN 'Semi Modular'
            ELSE 'Full Modular' END,
       0
  FROM products p
  JOIN categories c ON c.id = p.category_id
   AND c.slug IN ('power-supply', 'workstation-power-supply')
  JOIN attributes a ON a.code = 'modular-type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND p.name ~* 'modular';

-- Keyboard key count from the product name.
INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)[ -]?[Kk]eys?'), 0
  FROM products p
  JOIN categories c ON c.id = p.category_id
   AND c.slug IN ('keyboards', 'gaming-keyboard')
  JOIN attributes a ON a.code = 'keys'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND p.name ~ '[0-9]+[ -]?[Kk]eys?';


-- Duplicate facet rows, removed after the fills above have used them.
DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'type'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('motherboard', 'ram', 'laptop-ram', 'ecc-memory');

INSERT INTO product_specifications (product_id, attribute_id, attribute_value, order_index)
SELECT p.id, a.id, substring(t.attribute_value from '(DDR[0-9])'), 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug = 'processor'
  JOIN attributes a ON a.code = 'memory_type'
  JOIN product_specifications t
    ON t.product_id = p.id
   AND t.attribute_id = (SELECT id FROM attributes WHERE code = 'type')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND t.attribute_value ~ 'DDR[0-9]';

DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'type'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug = 'processor';

DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code = 'frequency'
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug IN ('ram', 'laptop-ram', 'ecc-memory');

-- ---------------------------------------------------------------------------
-- 5. Which attributes may filter, in which order, with clean labels.
--    Everything else is_filterable = 0 (still shown as specs, never a
--    filter). Admin → Attributes can change any of this later; the
--    storefront derives its filters from these rows.
-- ---------------------------------------------------------------------------
UPDATE attributes SET is_filterable = 0, order_index = 0;

UPDATE attributes a
   SET is_filterable = 1,
       order_index = v.ord,
       name = COALESCE(v.label, a.name)
  FROM (VALUES
    ('cpu_socket',          10, 'Socket'),
    ('chipset',             20, 'Chipset'),
    ('form-factor',         30, 'Form Factor'),
    ('memory_type',         40, 'Memory Type'),
    ('memory_slots',        45, 'Memory Slots'),
    ('capacity',            50, 'Capacity'),
    ('cores',               60, 'Cores'),
    ('threads',             70, 'Threads'),
    ('maximum-turbo-frequency', 80, 'Boost Clock'),
    ('cache',               90, 'Cache'),
    ('tested_speed',       100, 'Bus Speed'),
    ('frequency',          105, 'Frequency'),
    ('interface',          110, 'Interface'),
    ('flash-type',         115, 'Flash Type'),
    ('rpm-class',          118, 'RPM'),
    ('size',               120, 'Size'),
    ('type',               130, 'Type'),
    ('display-size',       140, 'Display Size'),
    ('resolution',         150, 'Resolution'),
    ('display-resolution', 152, 'Resolution'),
    ('panel-type',         160, 'Panel Type'),
    ('refresh-rate',       170, 'Refresh Rate'),
    ('display-type',       175, 'Display Type'),
    ('processor-brand',    180, 'Processor'),
    ('ram',                185, 'RAM'),
    ('ram-type',           190, 'RAM Type'),
    ('storage',            195, 'Storage'),
    ('internal-storage',   196, 'Storage'),
    ('total-power',        200, 'Wattage'),
    ('modular-type',       210, 'Modular Type'),
    ('certification',      215, 'Certification'),
    ('motherboard-support', 220, 'Motherboard Support'),
    ('keys',               230, 'Keys'),
    ('wired-wireless',     235, 'Wired/Wireless'),
    ('connection-type',    240, 'Connection Type'),
    ('connectivity',       245, 'Connectivity'),
    ('operating-system',   250, 'Operating System'),
    ('bus-type',           255, 'Bus Type'),
    ('memory-interface',   260, 'Memory Interface'),
    ('cuda-cores',         265, 'CUDA Cores'),
    ('fan-size',           270, 'Fan Size'),
    ('connector',          275, 'Connector'),
    ('microphone-type',    280, 'Microphone Type'),
    ('polar-pattern',      285, 'Polar Pattern'),
    ('ip-camera-input',    290, 'IP Camera Input'),
    ('decoding-capacity',  295, 'Decoding Capacity'),
    ('effective-pixels',   300, 'Effective Pixels'),
    ('image-sensor',       305, 'Image Sensor'),
    ('sensor-type',        310, 'Sensor Type'),
    ('battery-capacity',   315, 'Battery Capacity'),
    ('load-capacity',      320, 'Load Capacity'),
    ('type-of-wave',       325, 'Type of Wave'),
    ('inverter-type',      330, 'Inverter Type'),
    ('battery-type',       335, 'Battery Type'),
    ('chair-type',         340, 'Chair Type'),
    ('water-resistant',    345, 'Water Resistant'),
    ('sim',                350, 'SIM'),
    ('material',           360, 'Material'),
    ('color',              900, 'Color')
  ) AS v(code, ord, label)
 WHERE a.code = v.code;

-- ---------------------------------------------------------------------------
-- 6. Per-category filter configuration, derived from the data itself:
--    an attribute becomes a visible filter on a category only when enough
--    of that category's products carry it, with a sane number of distinct
--    short values. The storefront reads category_attributes first, so
--    filters are fully DB-driven per category (edit rows to change them).
-- ---------------------------------------------------------------------------
DELETE FROM category_attributes;

WITH RECURSIVE tree(root_id, id) AS (
  SELECT id, id FROM categories
  UNION ALL
  SELECT t.root_id, c.id FROM categories c JOIN tree t ON c.parent_id = t.id
),
totals AS (
  SELECT t.root_id, COUNT(DISTINCT p.id) AS total
    FROM tree t
    JOIN products p ON p.category_id = t.id AND p.status = 'published'
   GROUP BY t.root_id
),
stats AS (
  SELECT t.root_id AS category_id,
         a.id AS attribute_id,
         a.order_index,
         COUNT(DISTINCT ps.product_id) AS covered,
         COUNT(DISTINCT lower(btrim(ps.attribute_value))) AS distinct_values,
         AVG(length(ps.attribute_value)) AS avg_length
    FROM tree t
    JOIN products p ON p.category_id = t.id AND p.status = 'published'
    JOIN product_specifications ps ON ps.product_id = p.id
    JOIN attributes a ON a.id = ps.attribute_id AND a.is_filterable = 1
   GROUP BY t.root_id, a.id, a.order_index
)
INSERT INTO category_attributes (category_id, attribute_id, is_required, filter_type, filter_order, is_visible_filter)
SELECT s.category_id, s.attribute_id, 0, 'checkbox', s.order_index, 1
  FROM stats s
  JOIN totals t ON t.root_id = s.category_id
 WHERE s.covered >= 4
   AND s.covered::numeric / NULLIF(t.total, 0) >= 0.15
   AND s.distinct_values BETWEEN 2 AND 40
   AND s.avg_length <= 42;

COMMIT;

-- Verify: after + facet coverage on the key categories
SELECT 'after' AS stage,
       (SELECT COUNT(*) FROM attributes) AS attributes,
       (SELECT COUNT(*) FROM attributes WHERE is_filterable = 1) AS filterable_attributes,
       (SELECT COUNT(*) FROM product_specifications) AS spec_rows,
       (SELECT COUNT(*) FROM product_specifications ps
         WHERE lower(btrim(ps.attribute_value)) IN ('n/a', 'na', '')) AS blank_na_rows;

SELECT c.slug AS category, a.code AS facet, a.name AS label,
       COUNT(DISTINCT ps.product_id) AS products_with_value,
       COUNT(DISTINCT ps.attribute_value) AS distinct_values
  FROM categories c
  JOIN products p ON p.category_id = c.id AND p.status = 'published'
  JOIN product_specifications ps ON ps.product_id = p.id
  JOIN attributes a ON a.id = ps.attribute_id AND a.is_filterable = 1
 WHERE c.slug IN ('motherboard', 'processor', 'ram', 'laptop-ram', 'ssd',
                  'hard-disk-drive', 'graphics-card', 'power-supply', 'casing',
                  'keyboards', 'gaming-keyboard')
 GROUP BY c.slug, a.code, a.name, a.order_index
 ORDER BY c.slug, a.order_index;
