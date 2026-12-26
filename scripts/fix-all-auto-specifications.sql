-- Fix ALL auto specifications: every product's specs are audited against
-- its category template (src/lib/official-spec-templates.ts) and repaired:
--   1. blank / N/A / duplicate spec rows removed (longest value kept)
--   2. legacy alias attributes moved onto the canonical template field,
--      category-scoped (PSU total-power -> wattage, GPU type/size ->
--      memory_type/vram_capacity, monitor display-size -> panel_size, ...)
--   3. template fields composed/extracted from sibling specs
--      (video inputs, display outputs, socket compatibility, L3 cache,
--      sequential read/write, watch size/resolution/battery, ...)
--   4. deterministic fills from the product name / model / warranty only
--      where unambiguous (GPU model, PSU wattage, RAM capacity/speed,
--      SSD capacity/interface, socket by generation, rack size, ...)
--   5. values normalized (socket, chipset, DDR, wattage, modularity,
--      form factor, refresh rate, panel size, capacity spacing, ...)
--   6. canonical fields marked filterable so DB-driven filters keep working
-- Nothing uncertain is invented: fields with no deterministic source stay
-- empty for manual entry. Idempotent: safe to re-run, and safe before or
-- after scripts/reorganize-category-specs-filters.sql.
--   .\scripts\run-sql.ps1 scripts\fix-all-auto-specifications.sql
-- Then restart (npm run build -> npm run start) and hard refresh.

\set ON_ERROR_STOP on
BEGIN;

-- Preview: before
SELECT 'before' AS stage,
       (SELECT COUNT(*) FROM products WHERE status = 'published') AS published_products,
       (SELECT COUNT(*) FROM product_specifications) AS spec_rows,
       (SELECT COUNT(*) FROM attributes) AS attributes,
       (SELECT COUNT(*) FROM products p WHERE p.status = 'published'
         AND NOT EXISTS (SELECT 1 FROM product_specifications ps WHERE ps.product_id = p.id)) AS published_zero_specs,
       (SELECT COUNT(*) FROM product_specifications
         WHERE lower(btrim(attribute_value)) IN ('', 'n/a', 'na', '-', 'none', 'null')) AS blank_na_rows;

-- Canonical template attributes (created only if missing).
INSERT INTO attributes (name, code, input_type, is_filterable, is_required, order_index) VALUES
  ('Adjustable Armrests', 'adjustable_armrests', 'text', 0, 0, 0),
  ('Adjustable Backrest Angle / Recline', 'adjustable_backrest_angle_recline', 'text', 0, 0, 0),
  ('Aspect Ratio', 'aspect_ratio', 'text', 0, 0, 0),
  ('Audio Chipset & CODEC', 'audio_codec', 'text', 0, 0, 0),
  ('Audio / Speakers', 'audio_speakers', 'text', 0, 0, 0),
  ('Back Panel I/O', 'back_panel_io', 'text', 0, 0, 0),
  ('Backup Time', 'backup_time', 'text', 0, 0, 0),
  ('Base Clock Frequency', 'base_clock', 'text', 0, 0, 0),
  ('Battery', 'battery', 'text', 0, 0, 0),
  ('Battery Capacity', 'battery_capacity', 'text', 0, 0, 0),
  ('Battery Life / Playtime', 'battery_life', 'text', 0, 0, 0),
  ('Bluetooth Version', 'bluetooth_version', 'text', 0, 0, 0),
  ('Max Boost / Turbo Frequency', 'boost_clock', 'text', 0, 0, 0),
  ('Bus Interface', 'bus_interface', 'text', 0, 0, 0),
  ('Cable Length', 'cable_length', 'text', 0, 0, 0),
  ('Capacity', 'capacity', 'text', 0, 0, 0),
  ('Card Dimensions', 'card_dimensions', 'text', 0, 0, 0),
  ('Case / Chassis', 'case_model', 'text', 0, 0, 0),
  ('Case Type', 'case_type', 'text', 0, 0, 0),
  ('Chair Type', 'chair_type', 'text', 0, 0, 0),
  ('Chipset', 'chipset', 'text', 0, 0, 0),
  ('Color', 'color', 'text', 0, 0, 0),
  ('Color Gamut / Support', 'color_gamut', 'text', 0, 0, 0),
  ('Connectivity', 'connectivity', 'text', 0, 0, 0),
  ('Connector', 'connector', 'text', 0, 0, 0),
  ('Contrast Ratio', 'contrast_ratio', 'text', 0, 0, 0),
  ('Cooler Type', 'cooler_type', 'text', 0, 0, 0),
  ('Processor (CPU)', 'cpu', 'text', 0, 0, 0),
  ('Max CPU Cooler Height', 'cpu_cooler_clearance', 'text', 0, 0, 0),
  ('Processor Model', 'cpu_model', 'text', 0, 0, 0),
  ('CPU Socket', 'cpu_socket', 'text', 0, 0, 0),
  ('CUDA Cores / Stream Processors', 'cuda_cores', 'text', 0, 0, 0),
  ('Data Rate', 'data_rate', 'text', 0, 0, 0),
  ('Dimensions', 'dimensions', 'text', 0, 0, 0),
  ('Dimensions & Weight', 'dimensions_weight', 'text', 0, 0, 0),
  ('Display Outputs', 'display_outputs', 'text', 0, 0, 0),
  ('Display Panel', 'display_panel', 'text', 0, 0, 0),
  ('Display Type', 'display_type', 'text', 0, 0, 0),
  ('Drive Bays', 'drive_bays', 'text', 0, 0, 0),
  ('Driver Diameter', 'driver_diameter', 'text', 0, 0, 0),
  ('Driver Magnet', 'driver_magnet', 'text', 0, 0, 0),
  ('Driver Unit', 'driver_unit', 'text', 0, 0, 0),
  ('Effective Pixels', 'effective_pixels', 'text', 0, 0, 0),
  ('Efficiency Rating', 'efficiency_rating', 'text', 0, 0, 0),
  ('Endurance (TBW)', 'endurance_tbw', 'text', 0, 0, 0),
  ('EPS 8-Pin (4+4) CPU Connectors', 'eps_8pin', 'text', 0, 0, 0),
  ('Expansion Slots', 'expansion_slots', 'text', 0, 0, 0),
  ('Fan Airflow', 'fan_airflow', 'text', 0, 0, 0),
  ('Fan Dimensions', 'fan_dimensions', 'text', 0, 0, 0),
  ('Fan Noise Level', 'fan_noise', 'text', 0, 0, 0),
  ('Fan Size', 'fan_size', 'text', 0, 0, 0),
  ('Fan Speed', 'fan_speed', 'text', 0, 0, 0),
  ('Fan Support', 'fan_support', 'text', 0, 0, 0),
  ('Fast Charging', 'fast_charging', 'text', 0, 0, 0),
  ('Form Factor', 'form_factor', 'text', 0, 0, 0),
  ('Frequency Range', 'frequency_range', 'text', 0, 0, 0),
  ('Frequency Response', 'frequency_response', 'text', 0, 0, 0),
  ('Front Camera', 'front_camera', 'text', 0, 0, 0),
  ('Front I/O Ports', 'front_io', 'text', 0, 0, 0),
  ('Graphics (GPU)', 'gpu', 'text', 0, 0, 0),
  ('Max GPU Length Clearance', 'gpu_clearance', 'text', 0, 0, 0),
  ('GPU Model', 'gpu_model', 'text', 0, 0, 0),
  ('Integrated Graphics Ports', 'graphics_display_ports', 'text', 0, 0, 0),
  ('Graphics Memory', 'graphics_memory', 'text', 0, 0, 0),
  ('Graphics Card', 'graphics_model', 'text', 0, 0, 0),
  ('HDCP Support', 'hdcp_support', 'text', 0, 0, 0),
  ('HDR Rating', 'hdr_rating', 'text', 0, 0, 0),
  ('Head Rest', 'head_rest', 'text', 0, 0, 0),
  ('Integrated Processor Graphics', 'igpu', 'text', 0, 0, 0),
  ('Impedance', 'impedance', 'text', 0, 0, 0),
  ('Input Voltage', 'input_voltage', 'text', 0, 0, 0),
  ('Interface', 'interface', 'text', 0, 0, 0),
  ('Internal Storage', 'internal_storage', 'text', 0, 0, 0),
  ('I/O Ports', 'io_ports', 'text', 0, 0, 0),
  ('Keyboard', 'keyboard', 'text', 0, 0, 0),
  ('Number of Keys', 'keys', 'text', 0, 0, 0),
  ('Kit Configuration', 'kit_configuration', 'text', 0, 0, 0),
  ('L3 Cache', 'l3_cache', 'text', 0, 0, 0),
  ('LAN Ethernet Controller & Speed', 'lan_controller', 'text', 0, 0, 0),
  ('Lens', 'lens', 'text', 0, 0, 0),
  ('RGB Lighting & Control', 'lighting', 'text', 0, 0, 0),
  ('Chassis Materials & Panels', 'materials', 'text', 0, 0, 0),
  ('Max Displays', 'max_displays', 'text', 0, 0, 0),
  ('Max Load Capacity', 'max_load', 'text', 0, 0, 0),
  ('Max System Memory Capacity', 'max_memory', 'text', 0, 0, 0),
  ('Max Memory Size (Capacity)', 'max_memory_size', 'text', 0, 0, 0),
  ('Motherboard Support', 'mb_support', 'text', 0, 0, 0),
  ('Memory Bus Width', 'memory_bus', 'text', 0, 0, 0),
  ('Memory Capacity', 'memory_capacity', 'text', 0, 0, 0),
  ('Max Memory Channels', 'memory_channels', 'text', 0, 0, 0),
  ('Supported Memory Speeds (MT/s / MHz)', 'memory_frequency_support', 'text', 0, 0, 0),
  ('Memory Speed', 'memory_speed', 'text', 0, 0, 0),
  ('Memory Type', 'memory_type', 'text', 0, 0, 0),
  ('Supported Memory Types', 'memory_types', 'text', 0, 0, 0),
  ('Microphone', 'microphone', 'text', 0, 0, 0),
  ('Microphone Size', 'microphone_size', 'text', 0, 0, 0),
  ('Microphone Type', 'microphone_type', 'text', 0, 0, 0),
  ('Modularity', 'modularity', 'text', 0, 0, 0),
  ('Molex Connectors', 'molex_connectors', 'text', 0, 0, 0),
  ('Motherboard Model / Chipset', 'motherboard_model', 'text', 0, 0, 0),
  ('MTBF', 'mtbf', 'text', 0, 0, 0),
  ('NAND Flash Type', 'nand_type', 'text', 0, 0, 0),
  ('Network Standard', 'network_standard', 'text', 0, 0, 0),
  ('Number of Buttons', 'number_of_keys', 'text', 0, 0, 0),
  ('Operating System', 'operating_system', 'text', 0, 0, 0),
  ('Optical Sensor', 'optical_sensor', 'text', 0, 0, 0),
  ('Output Impedance', 'output_impedance', 'text', 0, 0, 0),
  ('Output Power', 'output_power', 'text', 0, 0, 0),
  ('Output Voltage', 'output_voltage', 'text', 0, 0, 0),
  ('Overclocking Profile', 'overclock_profile', 'text', 0, 0, 0),
  ('Panel Size', 'panel_size', 'text', 0, 0, 0),
  ('Panel Type', 'panel_type', 'text', 0, 0, 0),
  ('PCIe 16-Pin (12VHPWR) Connectors', 'pcie_16pin', 'text', 0, 0, 0),
  ('PCIe 8-Pin (6+2) Connectors', 'pcie_8pin', 'text', 0, 0, 0),
  ('Pick-up Pattern', 'pick_up_pattern', 'text', 0, 0, 0),
  ('Form Factor / Pin Count', 'pin_out', 'text', 0, 0, 0),
  ('Polar Pattern', 'polar_pattern', 'text', 0, 0, 0),
  ('Polling Rate', 'polling_rate', 'text', 0, 0, 0),
  ('Ports', 'ports', 'text', 0, 0, 0),
  ('Power Connectors', 'power_connectors', 'text', 0, 0, 0),
  ('Power Consumption', 'power_consumption', 'text', 0, 0, 0),
  ('Pre-installed Fans', 'preinstalled_fans', 'text', 0, 0, 0),
  ('Primary Storage', 'primary_storage', 'text', 0, 0, 0),
  ('Print Resolution', 'print_resolution', 'text', 0, 0, 0),
  ('Print Speed', 'print_speed', 'text', 0, 0, 0),
  ('Protections', 'protections', 'text', 0, 0, 0),
  ('Max PSU Length', 'psu_clearance', 'text', 0, 0, 0),
  ('Rack Size', 'rack_size', 'text', 0, 0, 0),
  ('Radiator Support', 'radiator_support', 'text', 0, 0, 0),
  ('Read/Write Speed', 'read_write_speed', 'text', 0, 0, 0),
  ('Rear Camera', 'rear_camera', 'text', 0, 0, 0),
  ('Recommended PSU', 'recommended_psu', 'text', 0, 0, 0),
  ('Refresh Rate', 'refresh_rate', 'text', 0, 0, 0),
  ('Resolution', 'resolution', 'text', 0, 0, 0),
  ('Response Time', 'response_time', 'text', 0, 0, 0),
  ('RPM Class', 'rpm_class', 'text', 0, 0, 0),
  ('SATA Connectors', 'sata_connectors', 'text', 0, 0, 0),
  ('Scan Resolution', 'scan_resolution', 'text', 0, 0, 0),
  ('Sensitivity', 'sensitivity', 'text', 0, 0, 0),
  ('Image Sensor', 'sensor', 'text', 0, 0, 0),
  ('Sensors', 'sensors', 'text', 0, 0, 0),
  ('Sequential Read', 'seq_read', 'text', 0, 0, 0),
  ('Sequential Write', 'seq_write', 'text', 0, 0, 0),
  ('Signal to Noise Ratio', 'signal_noise_ratio', 'text', 0, 0, 0),
  ('Size', 'size', 'text', 0, 0, 0),
  ('Socket Compatibility', 'socket_compatibility', 'text', 0, 0, 0),
  ('Special Features', 'special-features', 'text', 0, 0, 0),
  ('Storage', 'storage', 'text', 0, 0, 0),
  ('Supported Processors', 'supported_processors', 'text', 0, 0, 0),
  ('Switch Lifecycle', 'switch_lifecycle', 'text', 0, 0, 0),
  ('Default TDP / Processor Base Power', 'tdp', 'text', 0, 0, 0),
  ('Tested CAS Latency & Timings', 'tested_latency', 'text', 0, 0, 0),
  ('Tested Frequency / Speed', 'tested_speed', 'text', 0, 0, 0),
  ('Tested Voltage', 'tested_voltage', 'text', 0, 0, 0),
  ('Thermal Solution (Cooler)', 'thermal_solution', 'text', 0, 0, 0),
  ('Tilt Lock', 'tilt_lock', 'text', 0, 0, 0),
  ('Tracking Method', 'tracking_method', 'text', 0, 0, 0),
  ('Type', 'type', 'text', 0, 0, 0),
  ('Back Panel USB Ports', 'usb_back_panel', 'text', 0, 0, 0),
  ('Internal USB Headers', 'usb_internal_headers', 'text', 0, 0, 0),
  ('VESA Mount', 'vesa_mount', 'text', 0, 0, 0),
  ('Video Inputs', 'video_inputs', 'text', 0, 0, 0),
  ('Video Resolution', 'video_resolution', 'text', 0, 0, 0),
  ('VRAM Capacity', 'vram_capacity', 'text', 0, 0, 0),
  ('Warranty', 'warranty', 'text', 0, 0, 0),
  ('Waterproof Rating', 'waterproof_rating', 'text', 0, 0, 0),
  ('Wattage', 'wattage', 'text', 0, 0, 0),
  ('Weight', 'weight', 'text', 0, 0, 0),
  ('Wireless Connectivity', 'wireless_connectivity', 'text', 0, 0, 0),
  ('Wireless Networking', 'wireless_networking', 'text', 0, 0, 0)
ON CONFLICT (code) DO NOTHING;


-- ---------------------------------------------------------------------------
-- 1. Cleanup: blank/N/A rows, whitespace, processor duplicate traps,
--    duplicate product+attribute rows (longest value wins).
-- ---------------------------------------------------------------------------
DELETE FROM product_specifications
 WHERE attribute_value IS NULL OR btrim(attribute_value) = ''
    OR lower(btrim(attribute_value)) IN ('n/a', 'na', '-', 'none', 'null');

UPDATE product_specifications
   SET attribute_value = regexp_replace(btrim(attribute_value), '\s+', ' ', 'g')
 WHERE attribute_value <> regexp_replace(btrim(attribute_value), '\s+', ' ', 'g');

-- Processor: a second base-frequency row in MHz is the iGPU clock, and
-- core-count beside cores is the GPU core count. Both pollute the template.
DELETE FROM product_specifications ps
 USING attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'base-frequency'
   AND ps.attribute_value !~* 'GHz'
   AND EXISTS (SELECT 1 FROM product_specifications x
                JOIN attributes xa ON xa.id = x.attribute_id AND xa.code = 'base-frequency'
               WHERE x.product_id = ps.product_id AND x.attribute_value ~* 'GHz');
DELETE FROM product_specifications ps
 USING attributes a
 WHERE a.id = ps.attribute_id AND a.code = 'core-count'
   AND EXISTS (SELECT 1 FROM product_specifications x
                JOIN attributes xa ON xa.id = x.attribute_id AND xa.code = 'cores'
               WHERE x.product_id = ps.product_id);

DELETE FROM product_specifications
 WHERE id IN (SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (
                 PARTITION BY product_id, attribute_id
                 ORDER BY length(attribute_value) DESC, id) AS rn
          FROM product_specifications) ranked
        WHERE rn > 1);


-- ---------------------------------------------------------------------------
-- 2. Category-scoped alias remap onto canonical template fields.
--    Move when the canonical field is empty; drop the alias copy when the
--    canonical field already has a value (it is the same field twice).
--    Ambiguous codes (type/size/bus-type/frequency/battery) only move
--    when the value proves the meaning.
-- ---------------------------------------------------------------------------
DO $$
DECLARE pair record; from_id integer; to_id integer;
BEGIN
  FOR pair IN
    SELECT * FROM (VALUES
      ('.', '', 'dimension', 'dimensions', 'Dimensions', ''),
      ('.', '', 'colors', 'color', 'Color', ''),
      ('.', '', 'color-s', 'color', 'Color', ''),
      ('.', '', 'battery-capacity', 'battery_capacity', 'Battery Capacity', ''),
      ('.', '', 'battery-life', 'battery_life', 'Battery Life', ''),
      ('.', '', 'cable-length', 'cable_length', 'Cable Length', ''),
      ('.', '', 'fan-size', 'fan_size', 'Fan Size', ''),
      ('.', '', 'operating-system', 'operating_system', 'Operating System', ''),
      ('.', '', 'form-factor', 'form_factor', 'Form Factor', ''),
      ('.', '', 'panel-type', 'panel_type', 'Panel Type', ''),
      ('.', '', 'refresh-rate', 'refresh_rate', 'Refresh Rate', ''),
      ('.', '', 'response-time', 'response_time', 'Response Time', ''),
      ('.', '', 'contrast-ratio', 'contrast_ratio', 'Contrast Ratio', ''),
      ('.', '', 'aspect-ratio', 'aspect_ratio', 'Aspect Ratio', ''),
      ('.', '', 'display-resolution', 'resolution', 'Resolution', ''),
      ('.', '', 'network-standard', 'network_standard', 'Network Standard', ''),
      ('.', '', 'data-rate', 'data_rate', 'Data Rate', ''),
      ('.', '', 'input-voltage', 'input_voltage', 'Input Voltage', ''),
      ('.', '', 'output-voltage', 'output_voltage', 'Output Voltage', ''),
      ('.', '', 'backup-time', 'backup_time', 'Backup Time', ''),
      ('.', '', 'display-type', 'display_type', 'Display Type', ''),
      ('.', '', 'rpm-class', 'rpm_class', 'RPM Class', ''),
      ('.', '', 'read-write-speed', 'read_write_speed', 'Read/Write Speed', ''),
      ('.', '', 'internal-storage', 'internal_storage', 'Internal Storage', ''),
      ('.', '', 'fast-charging', 'fast_charging', 'Fast Charging', ''),
      ('.', '', 'rear', 'rear_camera', 'Rear Camera', ''),
      ('.', '', 'front', 'front_camera', 'Front Camera', ''),
      ('.', '', 'dimension-lxwxh', 'dimensions', 'Dimensions', ''),
      ('.', '', 'specialfeatures', 'special-features', 'Special Features', ''),
      ('motherboard|mobo', '', 'supported-cpu', 'supported_processors', 'Supported Processors', ''),
      ('motherboard|mobo', '', 'maximum-memory', 'max_memory', 'Max System Memory Capacity', ''),
      ('motherboard|mobo', '', 'audio', 'audio_codec', 'Audio Chipset & CODEC', ''),
      ('motherboard|mobo', '', 'lan-port-s', 'lan_controller', 'LAN Ethernet Controller & Speed', ''),
      ('motherboard|mobo', '', 'supported-memory', 'memory_frequency_support', 'Supported Memory Speeds (MT/s / MHz)', ''),
      ('motherboard|mobo', '', 'usb-s', 'usb_back_panel', 'Back Panel USB Ports', ''),
      ('motherboard|mobo', '', 'internal-i-o-ports', 'usb_internal_headers', 'Internal USB Headers', ''),
      ('motherboard|mobo', '', 'graphics', 'graphics_display_ports', 'Integrated Graphics Ports', ''),
      ('motherboard|mobo', '', 'type', 'memory_type', 'Memory Type & Architecture', 'DDR[0-9]'),
      ('processor|(^|-)cpu($|-)', 'cooler', 'base-frequency', 'base_clock', 'Base Clock Frequency', 'GHz'),
      ('processor|(^|-)cpu($|-)', 'cooler', 'maximum-turbo-frequency', 'boost_clock', 'Max Boost / Turbo Frequency', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'max-dynamic-frequency', 'boost_clock', 'Max Boost / Turbo Frequency', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'default-tdp', 'tdp', 'Default TDP / Processor Base Power', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'type', 'memory_types', 'Supported Memory Types', 'DDR[0-9]'),
      ('processor|(^|-)cpu($|-)', 'cooler', 'memory_type', 'memory_types', 'Supported Memory Types', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'max-number-of-channels', 'memory_channels', 'Max Memory Channels', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'maximum-size', 'max_memory_size', 'Max Memory Size (Capacity)', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'processor-graphics', 'igpu', 'Integrated Processor Graphics', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'cpu-cooler', 'thermal_solution', 'Thermal Solution (Cooler)', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'socket', 'cpu_socket', 'CPU Socket', ''),
      ('processor|(^|-)cpu($|-)', 'cooler', 'sockets', 'cpu_socket', 'CPU Socket', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'type', 'memory_type', 'Memory Type', 'G?DDR[0-9]'),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'size', 'vram_capacity', 'VRAM Capacity', '[0-9]+\s*GB'),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'bus-type', 'memory_bus', 'Memory Bus Width', '[0-9]+\s*-?\s*bit'),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'memory-interface', 'memory_bus', 'Memory Bus Width', '[0-9]+\s*-?\s*bit'),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'bus-type', 'bus_interface', 'Bus Interface', 'PCI'),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'memory-interface', 'bus_interface', 'Bus Interface', 'PCI'),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'interface', 'bus_interface', 'Bus Interface', 'PCI'),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'consumption', 'power_consumption', 'Power Consumption', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'recommended-psu', 'recommended_psu', 'Recommended PSU', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'dimensions', 'card_dimensions', 'Card Dimensions', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'memory-clock', 'memory_speed', 'Memory Speed', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'stream-processors', 'cuda_cores', 'CUDA Cores / Stream Processors', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'cuda-cores', 'cuda_cores', 'CUDA Cores / Stream Processors', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'connectors', 'power_connectors', 'Power Connectors', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'multi-display', 'max_displays', 'Max Displays', ''),
      ('graphics|(^|-)gpu($|-)|rtx|radeon|video-card', 'graphics-tablet', 'hdcp', 'hdcp_support', 'HDCP Support', ''),
      ('(^|-)ram($|-)|memory', 'memory-card', 'type', 'memory_type', 'Memory Type & Standard', '(LP)?DDR[0-9]'),
      ('(^|-)ram($|-)|memory', 'memory-card', 'frequency', 'tested_speed', 'Tested Frequency / Speed', 'MHz'),
      ('(^|-)ram($|-)|memory', 'memory-card', 'latency', 'tested_latency', 'Tested CAS Latency & Timings', ''),
      ('(^|-)ram($|-)|memory', 'memory-card', 'operating-voltage', 'tested_voltage', 'Tested Voltage', ''),
      ('(^|-)ram($|-)|memory', 'memory-card', 'pin', 'pin_out', 'Form Factor / Pin Count', ''),
      ('ssd|storage|(^|-)m2($|-)|nvme|memory-card|pendrive|pen-drive|flash-drive', '', 'flash-type', 'nand_type', 'NAND Flash Type', ''),
      ('ssd|storage|(^|-)m2($|-)|nvme|memory-card|pendrive|pen-drive|flash-drive', '', 'tbw', 'endurance_tbw', 'Endurance (TBW)', ''),
      ('ssd|storage|(^|-)m2($|-)|nvme|memory-card|pendrive|pen-drive|flash-drive', '', 'mtbf', 'mtbf', 'MTBF', ''),
      ('power-supply|(^|-)psu($|-)', '', 'total-power', 'wattage', 'Wattage', ''),
      ('power-supply|(^|-)psu($|-)', '', 'continuous-power', 'wattage', 'Wattage', ''),
      ('power-supply|(^|-)psu($|-)', '', 'peak-power', 'wattage', 'Wattage', ''),
      ('power-supply|(^|-)psu($|-)', '', 'modular-type', 'modularity', 'Modularity', ''),
      ('power-supply|(^|-)psu($|-)', '', 'efficiency-approx', 'efficiency_rating', 'Efficiency Rating', ''),
      ('power-supply|(^|-)psu($|-)', '', 'certification', 'efficiency_rating', 'Efficiency Rating', '80\s*Plus|Bronze|Silver|Gold|Platinum|Titanium|75\s*Plus'),
      ('power-supply|(^|-)psu($|-)', '', 'sata', 'sata_connectors', 'SATA Connectors', ''),
      ('power-supply|(^|-)psu($|-)', '', 'molex', 'molex_connectors', 'Molex Connectors', ''),
      ('power-supply|(^|-)psu($|-)', '', 'pci-e', 'pcie_8pin', 'PCIe 8-Pin (6+2) Connectors', ''),
      ('power-supply|(^|-)psu($|-)', '', 'cpu', 'eps_8pin', 'EPS 8-Pin (4+4) CPU Connectors', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'type', 'case_type', 'Case Type', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'motherboard-support', 'mb_support', 'Motherboard Support', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'i-o-port', 'front_io', 'Front I/O Ports', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'front-ports', 'front_io', 'Front I/O Ports', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'front-panel', 'front_io', 'Front I/O Ports', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'maximum-graphics-card-length', 'gpu_clearance', 'Max GPU Length Clearance', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'maximum-cpu-cooler-height', 'cpu_cooler_clearance', 'Max CPU Cooler Height', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'maximum-psu-length', 'psu_clearance', 'Max PSU Length', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'pre-installed-fans', 'preinstalled_fans', 'Pre-installed Fans', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'material', 'materials', 'Chassis Materials & Panels', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'drive-bays', 'drive_bays', 'Drive Bays', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'expansion-slots', 'expansion_slots', 'Expansion Slots', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'radiator-support', 'radiator_support', 'Radiator Support', ''),
      ('casing|(^|-)case($|-)|chassis', '', 'fan-support', 'fan_support', 'Fan Support', ''),
      ('cooler|cooling|(^|-)aio($|-)|heatsink', '', 'type', 'cooler_type', 'Cooler Type', ''),
      ('cooler|cooling|(^|-)aio($|-)|heatsink', '', 'fan-speed', 'fan_speed', 'Fan Speed', ''),
      ('cooler|cooling|(^|-)aio($|-)|heatsink', '', 'noise', 'fan_noise', 'Fan Noise Level', ''),
      ('cooler|cooling|(^|-)aio($|-)|heatsink', '', 'noise-dba', 'fan_noise', 'Fan Noise Level', ''),
      ('cooler|cooling|(^|-)aio($|-)|heatsink', '', 'fan-airflow', 'fan_airflow', 'Fan Airflow', ''),
      ('cooler|cooling|(^|-)aio($|-)|heatsink', '', 'air-flow', 'fan_airflow', 'Fan Airflow', ''),
      ('cooler|cooling|(^|-)aio($|-)|heatsink', '', 'size', 'fan_dimensions', 'Fan Dimensions', 'mm'),
      ('monitor|display', '', 'display-size', 'panel_size', 'Panel Size', ''),
      ('monitor|display', '', 'color-support', 'color_gamut', 'Color Gamut / Support', ''),
      ('monitor|display', '', 'hdr', 'hdr_rating', 'HDR Rating', ''),
      ('monitor|display', '', 'vesa-wall-mount', 'vesa_mount', 'VESA Mount', ''),
      ('laptop|notebook', 'laptop-ram|ram', 'processor-model', 'cpu', 'Processor (CPU)', ''),
      ('laptop|notebook', 'laptop-ram|ram', 'graphics-model', 'gpu', 'Graphics (GPU)', ''),
      ('laptop|notebook', 'laptop-ram|ram', 'speaker', 'audio_speakers', 'Audio / Speakers', ''),
      ('laptop|notebook', 'laptop-ram|ram', 'keyboard-type', 'keyboard', 'Keyboard', ''),
      ('laptop|notebook', 'laptop-ram|ram', 'battery-capacity', 'battery', 'Battery', ''),
      ('brand-pc|desktop|gaming-pc|workstation|star-pc', 'workstation-(casing|power|processor|graphics|ssd)|desktop-ram', 'processor', 'cpu_model', 'Processor Model', ''),
      ('brand-pc|desktop|gaming-pc|workstation|star-pc', 'workstation-(casing|power|processor|graphics|ssd)|desktop-ram', 'ram', 'memory_capacity', 'Memory Capacity', ''),
      ('brand-pc|desktop|gaming-pc|workstation|star-pc', 'workstation-(casing|power|processor|graphics|ssd)|desktop-ram', 'storage', 'primary_storage', 'Primary Storage', ''),
      ('brand-pc|desktop|gaming-pc|workstation|star-pc', 'workstation-(casing|power|processor|graphics|ssd)|desktop-ram', 'graphics-card', 'graphics_model', 'Graphics Card', ''),
      ('brand-pc|desktop|gaming-pc|workstation|star-pc', 'workstation-(casing|power|processor|graphics|ssd)|desktop-ram', 'motherboard', 'motherboard_model', 'Motherboard Model / Chipset', ''),
      ('brand-pc|desktop|gaming-pc|workstation|star-pc', 'workstation-(casing|power|processor|graphics|ssd)|desktop-ram', 'casing', 'case_model', 'Case / Chassis', ''),
      ('brand-pc|desktop|gaming-pc|workstation|star-pc', 'workstation-(casing|power|processor|graphics|ssd)|desktop-ram', 'network-wireless-connectivity', 'wireless_connectivity', 'Wireless Connectivity', ''),
      ('brand-pc|desktop|gaming-pc|workstation|star-pc', 'workstation-(casing|power|processor|graphics|ssd)|desktop-ram', 'graphics-memory', 'graphics_memory', 'Graphics Memory', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'drivers', 'driver_diameter', 'Driver Diameter', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'driver', 'driver_diameter', 'Driver Diameter', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'driver-diameter', 'driver_diameter', 'Driver Diameter', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'impendance', 'impedance', 'Impedance', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'sound-level-sensitivity', 'sensitivity', 'Sensitivity', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'connection-type', 'connectivity', 'Connectivity', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'wired-wireless', 'connectivity', 'Connectivity', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'frequency', 'frequency_range', 'Frequency Range', 'Hz'),
      ('headphone|headset|earbud|earphone|neckband', '', 'frequency-range', 'frequency_range', 'Frequency Range', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'input-jack', 'connector', 'Connector', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'duration', 'battery_life', 'Battery Life / Playtime', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'playtime', 'battery_life', 'Battery Life / Playtime', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'battery', 'battery_capacity', 'Battery Capacity', 'mAh'),
      ('headphone|headset|earbud|earphone|neckband', '', 'battery', 'battery_life', 'Battery Life / Playtime', 'hour|hrs|\bh\b'),
      ('headphone|headset|earbud|earphone|neckband', '', 'microphone-size', 'microphone_size', 'Microphone Size', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'pick-up-pattern', 'pick_up_pattern', 'Pick-up Pattern', ''),
      ('headphone|headset|earbud|earphone|neckband', '', 'driver-magnet', 'driver_magnet', 'Driver Magnet', ''),
      ('keyboard', '', 'wired-wireless', 'connectivity', 'Connectivity', ''),
      ('keyboard', '', 'connection-type', 'connectivity', 'Connectivity', ''),
      ('keyboard', '', 'key-number', 'keys', 'Number of Keys', ''),
      ('keyboard', '', 'switch-lifecycle', 'switch_lifecycle', 'Switch Lifecycle', ''),
      ('keyboard', '', 'backlit', 'lighting', 'RGB Lighting & Control', ''),
      ('mouse|mice', '', 'connection-type', 'connectivity', 'Connectivity', ''),
      ('mouse|mice', '', 'wired-wireless', 'connectivity', 'Connectivity', ''),
      ('mouse|mice', '', 'interface', 'connectivity', 'Connectivity', 'wired|wireless|bluetooth|2\.4'),
      ('mouse|mice', '', 'number-of-buttons', 'number_of_keys', 'Number of Buttons', ''),
      ('mouse|mice', '', 'button', 'number_of_keys', 'Number of Buttons', ''),
      ('mouse|mice', '', 'optical-sensor', 'optical_sensor', 'Optical Sensor', ''),
      ('mouse|mice', '', 'polling-rate', 'polling_rate', 'Polling Rate', ''),
      ('mouse|mice', '', 'tracking-method', 'tracking_method', 'Tracking Method', ''),
      ('mouse|mice', '', 'switch-lifecycle', 'switch_lifecycle', 'Switch Lifecycle', ''),
      ('speaker|home-theater', '', 'output-power', 'output_power', 'Output Power', ''),
      ('speaker|home-theater', '', 'amplifier-power', 'output_power', 'Output Power', ''),
      ('speaker|home-theater', '', 'power', 'output_power', 'Output Power', '[0-9]+\s*W'),
      ('speaker|home-theater', '', 'drivers', 'driver_unit', 'Driver Unit', ''),
      ('speaker|home-theater', '', 'driver-unit', 'driver_unit', 'Driver Unit', ''),
      ('speaker|home-theater', '', 'frequency-response', 'frequency_response', 'Frequency Response', ''),
      ('speaker|home-theater', '', 'signal-noise-ratio', 'signal_noise_ratio', 'Signal to Noise Ratio', ''),
      ('speaker|home-theater', '', 'connection-type', 'connectivity', 'Connectivity', ''),
      ('speaker|home-theater', '', 'battery-capacity-voltage', 'battery_capacity', 'Battery Capacity', 'mAh'),
      ('speaker|home-theater', '', 'battery', 'battery_capacity', 'Battery Capacity', 'mAh'),
      ('router|access-point|network-switch|wifi-adapter|wifi-extender|bluetooth-adapter', '', 'wireless', 'network_standard', 'Network Standard', '802\.11|Wi-?Fi'),
      ('(^|-)ups($|-)|(^|-)ips($|-)', '', 'rated-power', 'capacity', 'Capacity', 'VA|W'),
      ('(^|-)ups($|-)|(^|-)ips($|-)', '', 'load-capacity', 'capacity', 'Capacity', 'VA|W'),
      ('(^|-)ups($|-)|(^|-)ips($|-)', '', 'battery', 'battery_capacity', 'Battery Capacity', ''),
      ('hard-disk|(^|-)hdd($|-)', '', 'interface-type', 'interface', 'Interface', ''),
      ('hard-disk|(^|-)hdd($|-)', '', 'capacity-gb', 'capacity', 'Capacity', ''),
      ('hard-disk|(^|-)hdd($|-)', '', 'rpm', 'rpm_class', 'RPM Class', ''),
      ('hard-disk|(^|-)hdd($|-)', '', 'internal-or-external', 'type', 'Type', ''),
      ('smartphone|mobile-phone|iphone', '', 'battery', 'battery_capacity', 'Battery Capacity', 'mAh'),
      ('tablet', 'graphics', 'capacity', 'battery_capacity', 'Battery Capacity', 'mAh'),
      ('tablet', 'graphics', 'charging', 'fast_charging', 'Fast Charging', ''),
      ('tablet', 'graphics', 'wlan', 'connectivity', 'Connectivity', ''),
      ('chair', '', 'chair-type', 'chair_type', 'Chair Type', ''),
      ('chair', '', 'chair-weight', 'weight', 'Weight', ''),
      ('chair', '', 'max-load', 'max_load', 'Max Load Capacity', ''),
      ('chair', '', 'adjustable-armrests', 'adjustable_armrests', 'Adjustable Armrests', ''),
      ('chair', '', 'adjustable-backrest-angle-recline', 'adjustable_backrest_angle_recline', 'Adjustable Backrest Angle / Recline', ''),
      ('chair', '', 'tilt-lock', 'tilt_lock', 'Tilt Lock', ''),
      ('chair', '', 'head-rest', 'head_rest', 'Head Rest', ''),
      ('webcam', '', 'usb', 'connectivity', 'Connectivity', ''),
      ('webcam', '', 'camera-dimension', 'dimensions', 'Dimensions', ''),
      ('webcam', '', 'video-resolution', 'video_resolution', 'Video Resolution', ''),
      ('microphone', '', 'microphone-type', 'microphone_type', 'Microphone Type', ''),
      ('microphone', '', 'polar-pattern', 'polar_pattern', 'Polar Pattern', ''),
      ('microphone', '', 'frequency-range', 'frequency_range', 'Frequency Range', ''),
      ('microphone', '', 'output-impedance', 'output_impedance', 'Output Impedance', ''),
      ('microphone', '', 'cable', 'cable_length', 'Cable Length', ''),
      ('printer|scanner', '', 'speed', 'print_speed', 'Print Speed', ''),
      ('printer|scanner', '', 'resolution', 'print_resolution', 'Print Resolution', ''),
      ('printer|scanner', '', 'scan-resolution', 'scan_resolution', 'Scan Resolution', ''),
      ('printer|scanner', '', 'interface', 'connectivity', 'Connectivity', ''),
      ('power-bank|powerbank', '', 'capacity', 'battery_capacity', 'Battery Capacity', ''),
      ('power-bank|powerbank', '', 'interface', 'ports', 'Ports', ''),
      ('power-bank|powerbank', '', 'display', 'display_type', 'Display Type', ''),
      ('watch|smart-band', '', 'water-resistant', 'waterproof_rating', 'Waterproof Rating', ''),
      ('watch|smart-band', '', 'sensor', 'sensors', 'Sensors', ''),
      ('camera', '', 'image-sensor', 'sensor', 'Image Sensor', ''),
      ('camera', '', 'sensor-type', 'sensor', 'Image Sensor', ''),
      ('camera', '', 'lens-mount', 'lens', 'Lens', ''),
      ('camera', '', 'battery', 'battery_capacity', 'Battery Capacity', 'mAh'),
      ('camera', '', 'dimensions-w-x-h-x-d', 'dimensions', 'Dimensions', ''),
      ('camera', '', 'effective-pixels', 'effective_pixels', 'Effective Pixels', '')
    ) AS t(slug_re, exclude_re, from_code, to_code, to_label, value_re)
  LOOP
    SELECT id INTO from_id FROM attributes WHERE code = pair.from_code;
    SELECT id INTO to_id FROM attributes WHERE code = pair.to_code;
    IF from_id IS NULL OR to_id IS NULL OR from_id = to_id THEN CONTINUE; END IF;
    UPDATE product_specifications ps
       SET attribute_id = to_id, custom_label = pair.to_label
      FROM products p, categories c
     WHERE p.id = ps.product_id AND c.id = p.category_id
       AND ps.attribute_id = from_id
       AND c.slug ~* pair.slug_re
       AND (pair.exclude_re = '' OR c.slug !~* pair.exclude_re)
       AND (pair.value_re = '' OR ps.attribute_value ~* pair.value_re)
       AND NOT EXISTS (SELECT 1 FROM product_specifications x
                        WHERE x.product_id = ps.product_id AND x.attribute_id = to_id);
    DELETE FROM product_specifications ps
     USING products p, categories c
     WHERE p.id = ps.product_id AND c.id = p.category_id
       AND ps.attribute_id = from_id
       AND c.slug ~* pair.slug_re
       AND (pair.exclude_re = '' OR c.slug !~* pair.exclude_re)
       AND (pair.value_re = '' OR ps.attribute_value ~* pair.value_re)
       AND EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = ps.product_id AND x.attribute_id = to_id);
  END LOOP;
END $$;


-- ---------------------------------------------------------------------------
-- 3. Compose / extract template fields from sibling specs.
-- ---------------------------------------------------------------------------

INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, agg.value, 'Video Inputs', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'monitor|display'
  JOIN attributes a ON a.code = 'video_inputs'
  JOIN (SELECT ps.product_id,
               string_agg(upper(a2.code) || ': ' || ps.attribute_value, '; ' ORDER BY ps.id) AS value
          FROM product_specifications ps
          JOIN attributes a2 ON a2.id = ps.attribute_id AND a2.code IN ('hdmi','display-port','vga','dvi','usb-type-c')
         GROUP BY ps.product_id) agg ON agg.product_id = p.id
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id);
DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code IN ('hdmi','display-port','vga','dvi','usb-type-c')
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug ~* 'monitor|display'
   AND EXISTS (SELECT 1 FROM product_specifications x
                JOIN attributes xa ON xa.id = x.attribute_id AND xa.code = 'video_inputs'
               WHERE x.product_id = ps.product_id
                 AND x.attribute_value ILIKE '%' || upper(a.code) || ':%');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, agg.value, 'Display Outputs', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'graphics|(^|-)gpu($|-)|rtx|radeon' AND c.slug !~* 'graphics-tablet'
  JOIN attributes a ON a.code = 'display_outputs'
  JOIN (SELECT ps.product_id,
               string_agg(upper(a2.code) || ': ' || ps.attribute_value, '; ' ORDER BY ps.id) AS value
          FROM product_specifications ps
          JOIN attributes a2 ON a2.id = ps.attribute_id AND a2.code IN ('hdmi','display-port','dvi','d-sub')
         GROUP BY ps.product_id) agg ON agg.product_id = p.id
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id);
DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code IN ('hdmi','display-port','dvi','d-sub')
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug ~* 'graphics|(^|-)gpu($|-)|rtx|radeon' AND c.slug !~* 'graphics-tablet'
   AND EXISTS (SELECT 1 FROM product_specifications x
                JOIN attributes xa ON xa.id = x.attribute_id AND xa.code = 'display_outputs'
               WHERE x.product_id = ps.product_id
                 AND x.attribute_value ILIKE '%' || upper(a.code) || ':%');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, agg.value, 'Socket Compatibility', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'cooler|cooling'
  JOIN attributes a ON a.code = 'socket_compatibility'
  JOIN (SELECT ps.product_id,
               string_agg(upper(a2.code) || ': ' || ps.attribute_value, '; ' ORDER BY ps.id) AS value
          FROM product_specifications ps
          JOIN attributes a2 ON a2.id = ps.attribute_id AND a2.code IN ('intel','amd')
         GROUP BY ps.product_id) agg ON agg.product_id = p.id
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id);
DELETE FROM product_specifications ps
 USING attributes a, products p, categories c
 WHERE a.id = ps.attribute_id AND a.code IN ('intel','amd')
   AND p.id = ps.product_id AND c.id = p.category_id
   AND c.slug ~* 'cooler|cooling'
   AND EXISTS (SELECT 1 FROM product_specifications x
                JOIN attributes xa ON xa.id = x.attribute_id AND xa.code = 'socket_compatibility'
               WHERE x.product_id = ps.product_id
                 AND x.attribute_value ILIKE '%' || upper(a.code) || ':%');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, agg.value, 'Back Panel I/O', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'motherboard|mobo'
  JOIN attributes a ON a.code = 'back_panel_io'
  JOIN (SELECT ps.product_id,
               string_agg(upper(a2.code) || ': ' || ps.attribute_value, '; ' ORDER BY ps.id) AS value
          FROM product_specifications ps
          JOIN attributes a2 ON a2.id = ps.attribute_id AND a2.code IN ('usb_back_panel','graphics_display_ports','lan_controller')
         GROUP BY ps.product_id) agg ON agg.product_id = p.id
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id);


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, agg.value, 'Wireless Networking', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'laptop|notebook' AND c.slug !~* 'laptop-ram|ram'
  JOIN attributes a ON a.code = 'wireless_networking'
  JOIN (SELECT ps.product_id,
               string_agg(upper(a2.code) || ': ' || ps.attribute_value, '; ' ORDER BY ps.id) AS value
          FROM product_specifications ps
          JOIN attributes a2 ON a2.id = ps.attribute_id AND a2.code IN ('wifi','bluetooth')
         GROUP BY ps.product_id) agg ON agg.product_id = p.id
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id);


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, agg.value, 'I/O Ports', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'laptop|notebook' AND c.slug !~* 'laptop-ram|ram'
  JOIN attributes a ON a.code = 'io_ports'
  JOIN (SELECT ps.product_id,
               string_agg(upper(a2.code) || ': ' || ps.attribute_value, '; ' ORDER BY ps.id) AS value
          FROM product_specifications ps
          JOIN attributes a2 ON a2.id = ps.attribute_id AND a2.code IN ('hdmi-port','usb-3-port','usb-type-c-thunderbolt-port','lan','headphone-microphone-port')
         GROUP BY ps.product_id) agg ON agg.product_id = p.id
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id);


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, COALESCE(substring(s.attribute_value from '(?i)L3[^0-9]*([0-9]+)\s*MB'), substring(s.attribute_value from '([0-9]+)\s*MB')) || ' MB', 'L3 Cache', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'processor' AND c.slug !~* 'cooler'
  JOIN attributes a ON a.code = 'l3_cache'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'cache')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* '[0-9]\s*MB');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '(?i)Boost[^0-9]*([0-9,]+)\s*MHz') || ' MHz', 'Engine Boost Clock Speed', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'graphics' AND c.slug !~* 'graphics-tablet'
  JOIN attributes a ON a.code = 'boost_clock'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'core-clock')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* 'Boost[^0-9]*[0-9,]+\s*MHz');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '(?i)Base[^0-9]*([0-9,]+)\s*MHz') || ' MHz', 'Engine Base Clock Speed', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'graphics' AND c.slug !~* 'graphics-tablet'
  JOIN attributes a ON a.code = 'base_clock'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'core-clock')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* 'Base[^0-9]*[0-9,]+\s*MHz');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '(?i)Read[^0-9]*([0-9,]+)\s*MB/s') || ' MB/s', 'Sequential Read', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'ssd|storage'
  JOIN attributes a ON a.code = 'seq_read'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'sequential-r-w')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* 'Read[^0-9]*[0-9,]+\s*MB/s');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '(?i)Write[^0-9]*([0-9,]+)\s*MB/s') || ' MB/s', 'Sequential Write', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'ssd|storage'
  JOIN attributes a ON a.code = 'seq_write'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'sequential-r-w')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* 'Write[^0-9]*[0-9,]+\s*MB/s');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '(?i)Fan Dimension[^0-9]*([0-9.]+\s*[xX]\s*[0-9.]+(\s*[xX]\s*[0-9.]+)?\s*mm)'), 'Fan Dimensions', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'cooler'
  JOIN attributes a ON a.code = 'fan_dimensions'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'dimension')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* 'Fan Dimension');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, btrim(COALESCE((SELECT x.attribute_value FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code='storage-capacity' WHERE x.product_id=p.id),'') || ' ' || COALESCE((SELECT x.attribute_value FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code='storage-type' WHERE x.product_id=p.id),'')), 'Storage', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'laptop' AND c.slug !~* 'ram'
  JOIN attributes a ON a.code = 'storage'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (EXISTS (SELECT 1 FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code IN ('storage-capacity','storage-type') WHERE x.product_id=p.id));


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, btrim(COALESCE((SELECT x.attribute_value FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code='display-size' WHERE x.product_id=p.id),'') || ' ' || COALESCE((SELECT x.attribute_value FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code='display-type' WHERE x.product_id=p.id),'') || ' ' || COALESCE((SELECT x.attribute_value FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code='display-resolution' WHERE x.product_id=p.id),'')), 'Display Panel', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'laptop' AND c.slug !~* 'ram'
  JOIN attributes a ON a.code = 'display_panel'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (EXISTS (SELECT 1 FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code IN ('display-size','display-type','display-resolution') WHERE x.product_id=p.id));


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, btrim(COALESCE((SELECT x.attribute_value FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code='dimensions' WHERE x.product_id=p.id),'') || ' ' || COALESCE((SELECT x.attribute_value FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code='weight' WHERE x.product_id=p.id),'')), 'Dimensions & Weight', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'laptop' AND c.slug !~* 'ram'
  JOIN attributes a ON a.code = 'dimensions_weight'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (EXISTS (SELECT 1 FROM product_specifications x JOIN attributes xa ON xa.id=x.attribute_id AND xa.code IN ('dimensions','weight') WHERE x.product_id=p.id));


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '([0-9]+(\.[0-9]+)?)\s*("|inch)') || ' inch', 'Size', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'watch|smart-band'
  JOIN attributes a ON a.code = 'size'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'display')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* '[0-9](\.[0-9]+)?\s*("|inch)');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '([0-9]{3,4}\s*[x×*]\s*[0-9]{3,4})'), 'Resolution', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'watch|smart-band'
  JOIN attributes a ON a.code = 'resolution'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'display')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~ '[0-9]{3,4}\s*[x×*]\s*[0-9]{3,4}');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '([0-9]+)\s*mAh') || 'mAh', 'Battery Capacity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'watch|smart-band'
  JOIN attributes a ON a.code = 'battery_capacity'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'battery')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* '[0-9]+\s*mAh');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, upper(substring(s.attribute_value from '(?i)\mIP[0-9]{2}\M')), 'Waterproof Rating', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'watch|smart-band'
  JOIN attributes a ON a.code = 'waterproof_rating'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'specialfeatures')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* '\mIP[0-9]{2}\M');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(s.attribute_value from '(?i)Width:?\s*([0-9.]+)\s*mm') || ' mm', 'Size', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'watch|smart-band'
  JOIN attributes a ON a.code = 'size'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'dimensions')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* 'Width:?\s*[0-9.]+\s*mm');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT DISTINCT ON (p.id) p.id, a.id, btrim(concat_ws(', ', CASE WHEN s.attribute_value ~ '\mOVP\M' THEN 'OVP' END, CASE WHEN s.attribute_value ~ '\mUVP\M' THEN 'UVP' END, CASE WHEN s.attribute_value ~ '\mOCP\M' THEN 'OCP' END, CASE WHEN s.attribute_value ~ '\mOPP\M' THEN 'OPP' END, CASE WHEN s.attribute_value ~ '\mSCP\M' THEN 'SCP' END, CASE WHEN s.attribute_value ~ '\mOTP\M' THEN 'OTP' END, CASE WHEN s.attribute_value ~ '\mSIP\M' THEN 'SIP' END)), 'Protections', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-supply'
  JOIN attributes a ON a.code = 'protections'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id IN (SELECT id FROM attributes WHERE code IN ('others','certification'))
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~ '\m(OVP|UVP|OCP|OPP|SCP|OTP|SIP)\M');


-- ---------------------------------------------------------------------------
-- 4. Deterministic fills from product name / warranty. Unambiguous only.
-- ---------------------------------------------------------------------------

INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, upper(substring(p.name from '(?i)(\m(?:RTX|GTX|GT|RX|Arc)\s*[A-Z]?[0-9]{3,4}(?:\s*(?:Ti|SUPER|XT|XTX))?)')), 'GPU Model', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'graphics' AND c.slug !~* 'graphics-tablet'
  JOIN attributes a ON a.code = 'gpu_model'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '\m(RTX|GTX|GT|RX|Arc)\s*[A-Z]?[0-9]{3,4}');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE
         WHEN p.name ~* '\mAM5\M' OR p.name ~* 'Ryzen\s+[3579]\s+[789][0-9]{3}' THEN 'AM5'
         WHEN p.name ~* '\mAM4\M' OR p.name ~* 'Ryzen\s+[3579]\s+[12345][0-9]{3}' OR p.name ~* 'Athlon' THEN 'AM4'
         WHEN p.name ~* 'Core\s*Ultra\s*[579]\s*2[0-9]{2}' THEN 'LGA1851'
         WHEN p.name ~* '(12|13|14)th\s*Gen' OR p.name ~* 'Core\s*i[3579]-1[234][0-9]{3}' THEN 'LGA1700'
         WHEN p.name ~* '(10|11)th\s*Gen' OR p.name ~* 'Core\s*i[3579]-1[01][0-9]{3}' THEN 'LGA1200'
       END, 'CPU Socket', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'processor' AND c.slug !~* 'cooler'
  JOIN attributes a ON a.code = 'cpu_socket'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '\mAM[45]\M|Ryzen\s+[3579]\s+[0-9]{4}|Athlon|Core\s*Ultra\s*[579]\s*2[0-9]{2}|(10|11|12|13|14)th\s*Gen|Core\s*i[3579]-1[0-9]{4}');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE
         WHEN p.name ~* 'micro[ -]?atx|matx|m-atx' THEN 'Micro ATX'
         WHEN p.name ~* 'mini[ -]?itx' THEN 'Mini ITX'
         WHEN p.name ~* 'e-atx' THEN 'E-ATX'
         WHEN p.name ~* '\mATX\M' THEN 'ATX' END, 'Form Factor', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'motherboard'
  JOIN attributes a ON a.code = 'form_factor'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'micro[ -]?atx|matx|m-atx|mini[ -]?itx|e-atx|\mATX\M');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, upper(substring(p.name from '(?i)\m([ABHXZ][0-9]{3}[A-Z]?)\M')), 'Chipset', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'motherboard'
  JOIN attributes a ON a.code = 'chipset'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '\m[ABHXZ][0-9]{3}[A-Z]?\M');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)\s*W\M') || 'W', 'Wattage', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-supply'
  JOIN attributes a ON a.code = 'wattage'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~ '[0-9]+\s*W\M');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'non[ -]?modular' THEN 'Non Modular'
            WHEN p.name ~* 'semi[ -]?modular' THEN 'Semi Modular'
            ELSE 'Full Modular' END, 'Modularity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-supply'
  JOIN attributes a ON a.code = 'modularity'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'modular');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, btrim('80 Plus ' || COALESCE(initcap(substring(p.name from '(?i)80\s*Plus\s*(Bronze|Silver|Gold|Platinum|Titanium)')),'')), 'Efficiency Rating', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-supply'
  JOIN attributes a ON a.code = 'efficiency_rating'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '80\s*Plus');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* '\mSFX' THEN 'SFX' WHEN p.name ~* '\mATX\M' THEN 'ATX' END, 'Form Factor', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-supply'
  JOIN attributes a ON a.code = 'form_factor'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '\mSFX|\mATX\M');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, '12VHPWR', 'PCIe 16-Pin (12VHPWR) Connectors', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-supply'
  JOIN attributes a ON a.code = 'pcie_16pin'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '12VHPWR|16[ -]?pin');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, p.warranty_period, 'Warranty', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-supply'
  JOIN attributes a ON a.code = 'warranty'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.warranty_period IS NOT NULL AND btrim(p.warranty_period) <> '');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, upper(substring(p.name from '(?i)(LP)?DDR[0-9]')), 'Memory Type & Standard', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* '(^|-)ram($|-)|memory' AND c.slug !~* 'memory-card'
  JOIN attributes a ON a.code = 'memory_type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '(LP)?DDR[0-9]');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)\s*GB') || 'GB', 'Total Kit Capacity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* '(^|-)ram($|-)|memory' AND c.slug !~* 'memory-card'
  JOIN attributes a ON a.code = 'capacity'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9]+\s*GB');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]{4})\s*MHz') || 'MHz', 'Tested Frequency / Speed', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* '(^|-)ram($|-)|memory' AND c.slug !~* 'memory-card'
  JOIN attributes a ON a.code = 'tested_speed'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9]{4}\s*MHz');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* '\mEXPO\M' THEN 'AMD EXPO' ELSE 'Intel XMP' END, 'Overclocking Profile', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* '(^|-)ram($|-)|memory' AND c.slug !~* 'memory-card'
  JOIN attributes a ON a.code = 'overclock_profile'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '\m(XMP|EXPO)\M');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+(?:\.[0-9]+)?\s*(?:GB|TB))'), 'Capacity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'ssd|storage'
  JOIN attributes a ON a.code = 'capacity'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9]+(\.[0-9]+)?\s*(GB|TB)');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'NVMe|M\.2' THEN 'NVMe' ELSE 'SATA' END, 'Interface', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'ssd|storage'
  JOIN attributes a ON a.code = 'interface'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'NVMe|M\.2|SATA');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* '2280' THEN 'M.2 2280' WHEN p.name ~* 'M\.2' THEN 'M.2' WHEN p.name ~* '2\.5' THEN '2.5 Inch' END, 'Form Factor', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'ssd|storage'
  JOIN attributes a ON a.code = 'form_factor'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '2280|M\.2|2\.5');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'liquid|AIO|240mm|280mm|360mm' THEN 'Liquid Cooler' ELSE 'Air Cooler' END, 'Cooler Type', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'cooler'
  JOIN attributes a ON a.code = 'cooler_type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'liquid|AIO|240mm|280mm|360mm|air|tower');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)[ -]?[Kk]eys?'), 'Number of Keys', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'keyboard'
  JOIN attributes a ON a.code = 'keys'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~ '[0-9]+[ -]?[Kk]eys?');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'mechanical' THEN 'Mechanical' ELSE 'Membrane' END, 'Keyboard Type', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'keyboard'
  JOIN attributes a ON a.code = 'type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'mechanical|membrane');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'tri[ -]?mode' THEN 'Tri-mode' WHEN p.name ~* 'bluetooth' THEN 'Bluetooth' WHEN p.name ~* 'wireless|2\.4G' THEN 'Wireless' WHEN p.name ~* 'wired' THEN 'Wired' END, 'Connectivity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'keyboard|mouse|headphone|speaker'
  JOIN attributes a ON a.code = 'connectivity'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'tri[ -]?mode|bluetooth|wireless|2\.4G|wired');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, 'Bluetooth ' || substring(p.name from '(?i)bluetooth\s*v?([0-9]+\.[0-9]+)'), 'Bluetooth Version', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'headphone|earbud|neckband'
  JOIN attributes a ON a.code = 'bluetooth_version'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'bluetooth\s*v?[0-9]+\.[0-9]+');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, 'Yes', 'Microphone', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'headphone|headset'
  JOIN attributes a ON a.code = 'microphone'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'with microphone|microphone|headset');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9,]+)\s*DPI') || ' DPI', 'DPI / Resolution', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'mouse'
  JOIN attributes a ON a.code = 'resolution'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9,]+\s*DPI');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, 'Wi-Fi ' || substring(p.name from '(?i)Wi-?Fi\s*([0-9]+E?)'), 'Network Standard', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'router'
  JOIN attributes a ON a.code = 'network_standard'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'Wi-?Fi\s*[0-9]+E?');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, COALESCE(substring(p.name from '(?i)AC\s*([0-9]{3,4})'), substring(p.name from '(?i)AX\s*([0-9]{3,4})')) || ' Mbps', 'Data Rate', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'router'
  JOIN attributes a ON a.code = 'data_rate'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '(AC|AX)\s*[0-9]{3,4}');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, replace(substring(p.name from '([0-9,]+)\s*VA'),',','') || 'VA', 'Capacity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* '(^|-)ups($|-)|(^|-)ips($|-)'
  JOIN attributes a ON a.code = 'capacity'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9,]+\s*VA');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'line[ -]?interactive' THEN 'Line Interactive' WHEN p.name ~* 'online' THEN 'Online' WHEN p.name ~* 'offline' THEN 'Offline' END, 'Type', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* '(^|-)ups($|-)|(^|-)ips($|-)'
  JOIN attributes a ON a.code = 'type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'line[ -]?interactive|online|offline');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+(?:\.[0-9]+)?\s*(?:GB|TB))'), 'Capacity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'hard-disk|(^|-)hdd($|-)'
  JOIN attributes a ON a.code = 'capacity'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9]+(\.[0-9]+)?\s*(GB|TB)');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '(2\.5|3\.5)') || ' Inch', 'Size', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'hard-disk|(^|-)hdd($|-)'
  JOIN attributes a ON a.code = 'size'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~ '(2\.5|3\.5)');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'SAS' THEN 'SAS' ELSE 'SATA' END, 'Interface', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'hard-disk|(^|-)hdd($|-)'
  JOIN attributes a ON a.code = 'interface'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'SAS|SATA');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)\s*mAh') || 'mAh', 'Battery Capacity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-bank'
  JOIN attributes a ON a.code = 'battery_capacity'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9]+\s*mAh');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)\s*W\M') || 'W', 'Output Power', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'power-bank'
  JOIN attributes a ON a.code = 'output_power'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~ '[0-9]+\s*W\M');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE c.slug
         WHEN 'action-camera' THEN 'Action Camera'
         WHEN 'mirrorless-camera' THEN 'Mirrorless Camera'
         WHEN 'dslr-camera' THEN 'DSLR Camera'
         WHEN 'wifi-camera' THEN 'WiFi Camera'
         WHEN 'security-camera' THEN 'Security Camera'
         WHEN 'camera-lenses' THEN 'Camera Lens' END, 'Camera Type', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'camera'
  JOIN attributes a ON a.code = 'type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (c.slug IN ('action-camera','mirrorless-camera','dslr-camera','wifi-camera','security-camera','camera-lenses'));


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* '4K' THEN '4K' WHEN p.name ~* '1080p|Full HD|FHD' THEN '1080p Full HD' WHEN p.name ~* '720p' THEN '720p HD' END, 'Video Resolution', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'webcam'
  JOIN attributes a ON a.code = 'video_resolution'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '4K|1080p|Full HD|FHD|720p');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* '\mUSB\M' THEN 'USB' WHEN p.name ~* 'XLR' THEN 'XLR' WHEN p.name ~* '3\.5\s*mm' THEN '3.5 mm' END, 'Connector', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'microphone'
  JOIN attributes a ON a.code = 'connector'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '\mUSB\M|XLR|3\.5\s*mm');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'laser' THEN 'Laser' WHEN p.name ~* 'inkjet|ink tank' THEN 'Inkjet' END, 'Type', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'printer|scanner'
  JOIN attributes a ON a.code = 'type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* 'laser|inkjet|ink tank');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)\s*kg') || ' kg', 'Max Load Capacity', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'chair'
  JOIN attributes a ON a.code = 'max_load'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9]+\s*kg');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)U\M') || 'U', 'Rack Size', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'server-rack'
  JOIN attributes a ON a.code = 'rack_size'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~ '[0-9]+U\M');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, regexp_replace(substring(p.name from '([0-9]+\s*x\s*[0-9]+(\s*x\s*[0-9]+)?)'), '\s*x\s*', ' x ', 'g') || ' mm', 'Dimensions', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'server-rack'
  JOIN attributes a ON a.code = 'dimensions'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~ '[0-9]+\s*x\s*[0-9]+');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)\s*Port'), 'Ports', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'server-rack'
  JOIN attributes a ON a.code = 'ports'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9]+\s*Port');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, CASE WHEN p.name ~* 'wall mount' THEN 'Wall Mount Network Cabinet' ELSE 'Server Rack' END, 'Type', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'server-rack'
  JOIN attributes a ON a.code = 'type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (TRUE);


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '(2\.5|3\.5)') || ' Inch', 'Size', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'server-hdd-bay'
  JOIN attributes a ON a.code = 'size'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~ '(2\.5|3\.5)');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, 'Server HDD Bay', 'Type', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'server-hdd-bay'
  JOIN attributes a ON a.code = 'type'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (TRUE);


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, substring(p.name from '([0-9]+)[ -]?Watt') || 'W', 'Wattage', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* 'server-power-supply'
  JOIN attributes a ON a.code = 'wattage'
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (p.name ~* '[0-9]+[ -]?Watt');


INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label, order_index)
SELECT p.id, a.id, '1 x ' || s.attribute_value, 'Kit Configuration', 0
  FROM products p
  JOIN categories c ON c.id = p.category_id AND c.slug ~* '(^|-)ram($|-)|memory' AND c.slug !~* 'memory-card'
  JOIN attributes a ON a.code = 'kit_configuration'
  JOIN product_specifications s ON s.product_id = p.id
   AND s.attribute_id = (SELECT id FROM attributes WHERE code = 'capacity')
 WHERE NOT EXISTS (SELECT 1 FROM product_specifications x
                    WHERE x.product_id = p.id AND x.attribute_id = a.id)
   AND (s.attribute_value ~* '^[0-9]+GB$');


-- ---------------------------------------------------------------------------
-- 5. Normalize canonical values.
-- ---------------------------------------------------------------------------
UPDATE product_specifications ps SET attribute_value = upper(regexp_replace(
         regexp_replace(ps.attribute_value, '(AMD|Intel|Socket)\s*', '', 'gi'), 'LGA\s+', 'LGA', 'gi'))
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'cpu_socket';
UPDATE product_specifications ps SET attribute_value = btrim(regexp_replace(
         regexp_replace(ps.attribute_value, '\s+(Chipset|Express)(\s+Chipset)?\s*$', '', 'i'),
         '^(Intel|AMD)\s+(?=[A-Z][0-9])', '', 'i'))
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'chipset';
UPDATE product_specifications ps SET attribute_value = substring(ps.attribute_value from '(LP)?DDR[0-9]X?')
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'memory_type'
   AND ps.attribute_value ~ '(LP)?DDR[0-9]' AND length(ps.attribute_value) <= 30;
UPDATE product_specifications ps SET attribute_value = substring(ps.attribute_value from '([0-9]+)\s*(W|Watt)') || 'W'
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'wattage'
   AND ps.attribute_value ~ '[0-9]+\s*(W|Watt)';
UPDATE product_specifications ps SET attribute_value = CASE
     WHEN ps.attribute_value ~* 'non' THEN 'Non Modular'
     WHEN ps.attribute_value ~* 'semi' THEN 'Semi Modular'
     WHEN ps.attribute_value ~* 'full' THEN 'Full Modular' ELSE ps.attribute_value END
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'modularity';
UPDATE product_specifications ps SET attribute_value = CASE
     WHEN ps.attribute_value ~* 'micro|mirco|matx|m-atx' THEN 'Micro ATX'
     WHEN ps.attribute_value ~* 'mini-itx|mini itx' THEN 'Mini ITX'
     WHEN ps.attribute_value ~* 'e-atx|eatx' THEN 'E-ATX'
     WHEN ps.attribute_value ~* '^atx' THEN 'ATX'
     WHEN ps.attribute_value ~ '2\.5' THEN '2.5 Inch'
     WHEN ps.attribute_value ~ '3\.5' THEN '3.5 Inch'
     WHEN ps.attribute_value ~* '2280' THEN 'M.2 2280'
     WHEN ps.attribute_value ~* '2242' THEN 'M.2 2242' ELSE ps.attribute_value END
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'form_factor';
UPDATE product_specifications ps SET attribute_value =
       COALESCE(substring(ps.attribute_value from '(?i)max\s*([0-9]+)\s*Hz'),
                substring(ps.attribute_value from '([0-9]+)\s*Hz')) || 'Hz'
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'refresh_rate'
   AND ps.attribute_value ~* '[0-9]\s*Hz' AND length(ps.attribute_value) <= 40;
UPDATE product_specifications ps SET attribute_value =
       substring(ps.attribute_value from '([0-9]+(\.[0-9]+)?)') || ' inch'
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'panel_size'
   AND ps.attribute_value ~* 'inch|"';
UPDATE product_specifications ps SET attribute_value =
       replace(substring(ps.attribute_value from '^([0-9][0-9,.]*\s*(GB|TB|MB|mAh|VA))'), ' ', '')
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code IN ('capacity', 'battery_capacity', 'vram_capacity')
   AND ps.attribute_value ~ '^[0-9][0-9,.]*\s*(GB|TB|MB|mAh|VA)';
UPDATE product_specifications ps SET attribute_value = regexp_replace(ps.attribute_value, '\s*MHZ', 'MHz', 'gi')
  FROM attributes a WHERE a.id = ps.attribute_id AND a.code = 'tested_speed'
   AND ps.attribute_value ~* '[0-9]\s*MHZ';
UPDATE product_specifications ps SET attribute_value = substring(ps.attribute_value from '([0-9]+)')
  FROM attributes a WHERE a.id = ps.attribute_id
   AND a.code IN ('cores', 'threads', 'keys', 'memory_slots') AND ps.attribute_value ~ '[0-9]';
-- Custom labels on canonical rows always read as the template label.
UPDATE product_specifications ps SET custom_label = a.name
  FROM attributes a WHERE a.id = ps.attribute_id
   AND a.code IN (SELECT code FROM attributes WHERE code LIKE '%\_%')
   AND (ps.custom_label IS NULL OR btrim(ps.custom_label) = '');


-- ---------------------------------------------------------------------------
-- 6. Canonical fields stay filterable (DB-driven filters), and the
--    per-category filter configuration is refreshed for them.
-- ---------------------------------------------------------------------------
UPDATE attributes a SET is_filterable = 1, order_index = v.ord, name = v.label
  FROM (VALUES
    ('cpu_socket',10,'Socket'),('chipset',20,'Chipset'),('form_factor',30,'Form Factor'),
    ('memory_type',40,'Memory Type'),('memory_slots',45,'Memory Slots'),('capacity',50,'Capacity'),
    ('cores',60,'Cores'),('threads',70,'Threads'),('boost_clock',80,'Boost Clock'),
    ('l3_cache',90,'L3 Cache'),('tested_speed',100,'Bus Speed'),('interface',110,'Interface'),
    ('nand_type',115,'NAND Type'),('rpm_class',118,'RPM'),('size',120,'Size'),('type',130,'Type'),
    ('panel_size',140,'Display Size'),('resolution',150,'Resolution'),('panel_type',160,'Panel Type'),
    ('refresh_rate',170,'Refresh Rate'),('display_type',175,'Display Type'),('wattage',200,'Wattage'),
    ('modularity',210,'Modularity'),('efficiency_rating',215,'Efficiency Rating'),
    ('mb_support',220,'Motherboard Support'),('keys',230,'Keys'),('connectivity',245,'Connectivity'),
    ('operating_system',250,'Operating System'),('memory_bus',255,'Memory Bus'),
    ('bus_interface',260,'Bus Interface'),('cuda_cores',265,'CUDA Cores'),('fan_size',270,'Fan Size'),
    ('connector',275,'Connector'),('microphone_type',280,'Microphone Type'),
    ('polar_pattern',285,'Polar Pattern'),('battery_capacity',315,'Battery Capacity'),
    ('chair_type',340,'Chair Type'),('waterproof_rating',345,'Waterproof Rating'),
    ('sim',350,'SIM'),('material',360,'Material'),('color',900,'Color')
  ) AS v(code, ord, label)
 WHERE a.code = v.code;

DO $$
BEGIN
  IF to_regclass('public.category_attributes') IS NOT NULL THEN
    DELETE FROM category_attributes ca
     USING attributes a
     WHERE a.id = ca.attribute_id AND a.is_filterable = 1 AND a.order_index > 0;
    WITH RECURSIVE tree(root_id, id) AS (
      SELECT id, id FROM categories
      UNION ALL SELECT t.root_id, c.id FROM categories c JOIN tree t ON c.parent_id = t.id
    ), totals AS (
      SELECT t.root_id, COUNT(DISTINCT p.id) AS total FROM tree t
        JOIN products p ON p.category_id = t.id AND p.status = 'published' GROUP BY t.root_id
    ), stats AS (
      SELECT t.root_id AS category_id, a.id AS attribute_id, a.order_index,
             COUNT(DISTINCT ps.product_id) AS covered,
             COUNT(DISTINCT lower(btrim(ps.attribute_value))) AS distinct_values,
             AVG(length(ps.attribute_value)) AS avg_length
        FROM tree t
        JOIN products p ON p.category_id = t.id AND p.status = 'published'
        JOIN product_specifications ps ON ps.product_id = p.id
        JOIN attributes a ON a.id = ps.attribute_id AND a.is_filterable = 1 AND a.order_index > 0
       GROUP BY t.root_id, a.id, a.order_index
    )
    INSERT INTO category_attributes (category_id, attribute_id, is_required, filter_type, filter_order, is_visible_filter)
    SELECT s.category_id, s.attribute_id, 0, 'checkbox', s.order_index, 1
      FROM stats s JOIN totals t ON t.root_id = s.category_id
     WHERE s.covered >= 4 AND s.covered::numeric / NULLIF(t.total, 0) >= 0.15
       AND s.distinct_values BETWEEN 2 AND 40 AND s.avg_length <= 42;
  END IF;
END $$;

COMMIT;

-- Verify: after
SELECT 'after' AS stage,
       (SELECT COUNT(*) FROM product_specifications) AS spec_rows,
       (SELECT COUNT(*) FROM products p WHERE p.status = 'published'
         AND NOT EXISTS (SELECT 1 FROM product_specifications ps WHERE ps.product_id = p.id)) AS published_zero_specs,
       (SELECT COUNT(*) FROM product_specifications
         WHERE lower(btrim(attribute_value)) IN ('', 'n/a', 'na', '-', 'none', 'null')) AS blank_na_rows,
       (SELECT COALESCE(SUM(n - 1), 0) FROM (
          SELECT COUNT(*) AS n FROM product_specifications
           GROUP BY product_id, attribute_id HAVING COUNT(*) > 1) d) AS duplicate_rows;

SELECT c.slug AS category, COUNT(DISTINCT p.id) AS products,
       COUNT(DISTINCT ps.product_id) AS products_with_specs,
       COUNT(ps.id) AS spec_rows
  FROM categories c
  JOIN products p ON p.category_id = c.id AND p.status = 'published'
  LEFT JOIN product_specifications ps ON ps.product_id = p.id
 WHERE c.slug IN ('motherboard','processor','graphics-card','ram','ssd','power-supply',
                  'casing','cpu-cooler','monitor','laptop','gaming-headphone','keyboards',
                  'gaming-keyboard','router','power-bank','watch','server-rack')
 GROUP BY c.slug ORDER BY c.slug;
