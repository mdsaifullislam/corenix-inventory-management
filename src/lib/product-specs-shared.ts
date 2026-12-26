/**
 * Shared product-specification mapping.
 *
 * One identity rule everywhere (form payload, create/update APIs, edit-page
 * seeding): a template field is identified by its template KEY
 * (e.g. `architecture`), displayed with its template LABEL
 * (e.g. "Architecture & Core Family"), and stored on the attribute whose
 * code is that key. The old flow saved a humanized key as the label
 * ("Architecture") and the update API derived the attribute code from the
 * label, minting duplicate attributes (`architecture_core_family`) and
 * making saved template values reappear as Custom rows on edit.
 */

export interface SpecFieldLike {
  key: string;
  label: string;
}

export interface SpecTemplateLike {
  sections: Array<{ fields: SpecFieldLike[] }>;
}

export interface CustomSpecRow {
  id: string;
  label: string;
  value: string;
  attribute_id?: number;
}

export interface SpecPayloadItem {
  key: string;
  custom_label: string;
  attribute_value: string;
  attribute_id?: number;
}

export interface SavedSpecRow {
  id?: number | string | null;
  attribute_id?: number | string | null;
  attribute_value?: string | null;
  custom_label?: string | null;
  attr_name?: string | null;
  attr_code?: string | null;
}

/** "Architecture & Core Family" / "architecture-core-family" -> one key. */
export function normalizeSpecKey(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function humanizeSpecKey(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Legacy attribute codes / labels that mean a template field. Applied only
 * when the canonical key is actually a field of the template in play, so
 * e.g. `socket` never hijacks a cooler-socket field.
 */
const SPEC_KEY_ALIASES: Record<string, string> = {
  socket: 'cpu_socket',
  sockets: 'cpu_socket',
  architecture_core_family: 'architecture',
  manufacturing_process_lithography: 'lithography',
  platform_launch_generation: 'launch_date',
  launch_generation: 'launch_date',
  cpu_cores: 'cores',
  total_cores: 'cores',
  core_count: 'cores',
  processor_core: 'cores',
  cpu_threads: 'threads',
  total_threads: 'threads',
  thread_count: 'threads',
  processor_thread: 'threads',
  default_tdp_processor_base_power: 'tdp',
  default_tdp: 'tdp',
  processor_base_power: 'tdp',
  l3_cache_amd_3d_v_cache: 'l3_cache',
  supported_memory_types: 'memory_types',
  max_boost_turbo_frequency: 'boost_clock',
  base_clock_frequency: 'base_clock',
  // Headphone / accessory legacy attribute codes
  drivers: 'driver_diameter',
  driver: 'driver_diameter',
  frequency: 'frequency_range',
  sound_level_sensitivity: 'sensitivity',
  connection_type: 'connectivity',
  wired_wireless: 'connectivity',
  input_jack: 'connector',
  duration: 'battery_life',
  playtime: 'battery_life',
  colors: 'color',
  dimension: 'dimensions',
  dimension_lxwxh: 'dimensions',
  key_number: 'keys',
  number_of_buttons: 'number_of_keys',
  chair_weight: 'weight',
  // Legacy catalogue codes that mean a template field (see
  // scripts/fix-all-auto-specifications.sql). Applied only when the
  // canonical key is a field of the template in play.
  total_power: 'wattage',
  continuous_power: 'wattage',
  peak_power: 'wattage',
  modular_type: 'modularity',
  efficiency_approx: 'efficiency_rating',
  display_size: 'panel_size',
  motherboard_support: 'mb_support',
  maximum_graphics_card_length: 'gpu_clearance',
  maximum_cpu_cooler_height: 'cpu_cooler_clearance',
  i_o_port: 'front_io',
  front_ports: 'front_io',
  flash_type: 'nand_type',
  tbw: 'endurance_tbw',
  consumption: 'power_consumption',
  maximum_turbo_frequency: 'boost_clock',
  base_frequency: 'base_clock',
  supported_cpu: 'supported_processors',
  maximum_memory: 'max_memory',
  lan_port_s: 'lan_controller',
  stream_processors: 'cuda_cores',
  memory_clock: 'memory_speed',
  recommended_psu: 'recommended_psu',
  operating_voltage: 'tested_voltage',
  latency: 'tested_latency',
  pin: 'pin_out',
  cooler_type: 'cooler_type',
  noise: 'fan_noise',
  air_flow: 'fan_airflow',
  fan_airflow: 'fan_airflow',
  color_support: 'color_gamut',
  vesa_wall_mount: 'vesa_mount',
  processor_model: 'cpu',
  graphics_model: 'gpu',
  battery_capacity_voltage: 'battery_capacity',
  amplifier_power: 'output_power',
  water_resistant: 'waterproof_rating',
  image_sensor: 'sensor',
  sensor_type: 'sensor',
  lens_mount: 'lens',
  impendance: 'impedance',
  max_load: 'max_load',
  rear: 'rear_camera',
  front: 'front_camera',
};

export function canonicalSpecKey(value: unknown): string {
  const key = normalizeSpecKey(value);
  return SPEC_KEY_ALIASES[key] || key;
}

/** Every normalized identity a template field answers to. */
function fieldIdentities(field: SpecFieldLike): string[] {
  return [
    normalizeSpecKey(field.key),
    normalizeSpecKey(field.label),
    normalizeSpecKey(humanizeSpecKey(field.key)),
  ].filter(Boolean);
}

/**
 * Map of normalized identity -> template field key. Templates are taken in
 * priority order (the product's own category template first); the first
 * template to claim an identity keeps it, so a shared key like
 * `memory_type` resolves to the product's own category meaning.
 */
export function buildSpecFieldMap(
  templates: Array<SpecTemplateLike | null | undefined>
): Map<string, string> {
  const map = new Map<string, string>();
  for (const template of templates) {
    if (!template) continue;
    for (const section of template.sections) {
      for (const field of section.fields) {
        for (const identity of fieldIdentities(field)) {
          if (!map.has(identity)) map.set(identity, field.key);
        }
      }
    }
  }
  // Legacy aliases point at a field only when that field exists here.
  const knownKeys = new Set(map.values());
  for (const [alias, canonical] of Object.entries(SPEC_KEY_ALIASES)) {
    if (knownKeys.has(canonical) && !map.has(alias)) map.set(alias, canonical);
  }
  return map;
}

function resolveFieldKey(
  candidates: unknown[],
  fieldMap: Map<string, string>
): string | undefined {
  for (const candidate of candidates) {
    const identity = normalizeSpecKey(candidate);
    if (!identity) continue;
    const hit = fieldMap.get(identity) || fieldMap.get(canonicalSpecKey(identity));
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Build the save payload from template values + custom rows.
 * Template rows carry the real field label; a custom row that names a
 * filled template field (by key or label) or repeats another custom row
 * is dropped instead of creating a duplicate specification.
 */
export function buildSpecPayload(args: {
  templateFields: SpecFieldLike[];
  specs: Record<string, string>;
  customSpecs: CustomSpecRow[];
}): SpecPayloadItem[] {
  const { templateFields, specs, customSpecs } = args;
  const fieldByKey = new Map(templateFields.map((f) => [f.key, f]));
  const fieldMap = buildSpecFieldMap([{ sections: [{ fields: templateFields }] }]);

  const payload: SpecPayloadItem[] = [];
  const seenIdentities = new Set<string>();

  for (const [key, rawValue] of Object.entries(specs || {})) {
    const value = String(rawValue ?? '').trim();
    if (!value) continue;
    const field = fieldByKey.get(key);
    const label = field?.label || humanizeSpecKey(key);
    const identity = normalizeSpecKey(key);
    if (seenIdentities.has(identity)) continue;
    seenIdentities.add(identity);
    seenIdentities.add(normalizeSpecKey(label));
    payload.push({ key: identity, custom_label: label, attribute_value: value });
  }

  for (const row of customSpecs || []) {
    const label = String(row.label ?? '').trim();
    const value = String(row.value ?? '').trim();
    if (!label || !value) continue;
    // A custom row naming a template field belongs in that field; when the
    // field already has a value the custom copy is a duplicate, and when
    // it does not, save it under the template key/label so it round-trips
    // into the template input instead of staying Custom forever.
    const fieldKey = resolveFieldKey([label], fieldMap);
    if (fieldKey) {
      if (seenIdentities.has(normalizeSpecKey(fieldKey))) continue;
      const field = fieldByKey.get(fieldKey);
      seenIdentities.add(normalizeSpecKey(fieldKey));
      seenIdentities.add(normalizeSpecKey(field?.label || label));
      payload.push({
        key: normalizeSpecKey(fieldKey),
        custom_label: field?.label || label,
        attribute_value: value,
        ...(row.attribute_id ? { attribute_id: row.attribute_id } : {}),
      });
      continue;
    }
    const identity = normalizeSpecKey(label);
    if (seenIdentities.has(identity)) continue;
    seenIdentities.add(identity);
    payload.push({
      key: identity,
      custom_label: label,
      attribute_value: value,
      ...(row.attribute_id ? { attribute_id: row.attribute_id } : {}),
    });
  }

  return payload;
}

/**
 * Split saved specification rows back into template values + custom rows
 * for the edit form. Rows matching a template field (by attribute code,
 * saved label, or attribute name, incl. legacy aliases) go into that
 * field; duplicate rows for an already-filled field are dropped rather
 * than shown as Custom. Genuinely unknown rows stay custom, deduped by
 * label, with their attribute id preserved.
 */
export function splitSavedSpecs(
  rows: SavedSpecRow[],
  templates: Array<SpecTemplateLike | null | undefined>
): { specs: Record<string, string>; customSpecs: CustomSpecRow[] } {
  const fieldMap = buildSpecFieldMap(templates);
  const specs: Record<string, string> = {};
  const customSpecs: CustomSpecRow[] = [];
  const seenCustom = new Set<string>();

  (rows || []).forEach((row, idx) => {
    const value = String(row.attribute_value ?? '');
    const fieldKey = resolveFieldKey(
      [row.attr_code, row.custom_label, row.attr_name],
      fieldMap
    );
    if (fieldKey) {
      if (specs[fieldKey] === undefined) specs[fieldKey] = value;
      return;
    }
    const label = String(row.custom_label || row.attr_name || 'Spec').trim() || 'Spec';
    const identity = normalizeSpecKey(label);
    if (seenCustom.has(identity)) return;
    seenCustom.add(identity);
    customSpecs.push({
      id: `seed_${row.id ?? idx}`,
      label,
      value,
      attribute_id: row.attribute_id ? Number(row.attribute_id) : undefined,
    });
  });

  return { specs, customSpecs };
}

/**
 * Normalize an incoming save payload (any caller shape) to deduped items
 * with a stable key + display label. The explicit `key` wins over the
 * label, so template fields keep their canonical attribute code.
 */
export function normalizeSpecPayload(
  specs: unknown
): Array<{ key: string; label: string; value: string; attribute_id?: number }> {
  if (!Array.isArray(specs)) return [];
  const out: Array<{ key: string; label: string; value: string; attribute_id?: number }> = [];
  const seen = new Set<string>();
  for (const entry of specs) {
    if (!entry || typeof entry !== 'object') continue;
    const s = entry as Record<string, unknown>;
    const value = String(s.attribute_value ?? s.value ?? '').trim();
    if (!value) continue;
    const label = String(
      s.custom_label || s.label || s.attr_name || s.name || humanizeSpecKey(String(s.key || ''))
    ).trim();
    const attributeId = Number(s.attribute_id);
    // Legacy rows may carry only an attribute_id (no key/label): keep
    // them, deduped by that id, instead of dropping the value.
    const key =
      canonicalSpecKey(s.key || label) ||
      (Number.isFinite(attributeId) && attributeId > 0 ? `attribute_${attributeId}` : '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: label || (key.startsWith('attribute_') ? '' : humanizeSpecKey(key)),
      value,
      ...(Number.isFinite(attributeId) && attributeId > 0
        ? { attribute_id: attributeId }
        : {}),
    });
  }
  return out;
}
