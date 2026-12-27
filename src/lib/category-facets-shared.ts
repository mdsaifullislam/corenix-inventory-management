/**
 * Dynamic category facets — derived entirely from the database.
 *
 * No hardcoded facet or category lists: every filter group comes from an
 * `attributes` row (label = attributes.name, visibility = is_filterable,
 * order = order_index, all editable in Admin → Attributes) and every
 * option from the real `product_specifications` values in the category
 * tree, with distinct-product counts.
 *
 * Data-quality gates decide whether an attribute can work as a filter on
 * THIS category: enough coverage, a sane number of distinct values, short
 * human-readable values, and no single value covering (almost) everything.
 * Numeric-looking values (capacity, cores, refresh rate…) become numeric
 * options with unit scaling (1TB = 1000GB, 3.2KW = 3200W, 2.4GHz =
 * 2400MHz); everything else becomes exact options with case/spacing
 * variants merged. Each option carries its raw DB values so the SQL
 * filter matches exactly the rows that were counted.
 */

export interface FacetRow {
  code: string;
  name: string;
  value: string;
  n: number;
  isFilterable?: number | boolean | null;
  orderIndex?: number | null;
  /** category_attributes.is_visible_filter for this category, if configured */
  catVisible?: number | boolean | null;
  /** category_attributes.filter_order for this category, if configured */
  catOrder?: number | null;
}

export interface FacetOption {
  key: string;
  label: string;
  count: number;
  rawValues: string[];
}

export interface FacetGroup {
  key: string; // attribute code — also the URL param
  label: string; // attributes.name from the DB
  codes: string[];
  options: FacetOption[];
}

const MAX_GROUPS = 8;
const MAX_OPTIONS = 16;
const MAX_DISTINCT_EXACT = 24;
const MAX_VALUE_LENGTH = 34;

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\s*([/-])\s*/g, '$1')
    .replace(/[.]+$/, '');
}

function optionKey(normalized: string): string {
  return normalized.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'value';
}

// Unit families that scale into one canonical unit, so "1TB", "960GB" and
// "8 TB" land on one numeric axis instead of colliding on their first digit.
const UNIT_SCALES: Record<string, { family: string; scale: number; label: string }> = {
  tb: { family: 'capacity', scale: 1000, label: 'GB' },
  gb: { family: 'capacity', scale: 1, label: 'GB' },
  mb: { family: 'capacity-mb', scale: 1, label: 'MB' },
  kw: { family: 'power', scale: 1000, label: 'W' },
  w: { family: 'power', scale: 1, label: 'W' },
  va: { family: 'power', scale: 1, label: 'VA' },
  ghz: { family: 'frequency', scale: 1000, label: 'MHz' },
  mhz: { family: 'frequency', scale: 1, label: 'MHz' },
  hz: { family: 'frequency-hz', scale: 1, label: 'Hz' },
  mah: { family: 'battery', scale: 1, label: 'mAh' },
  wh: { family: 'battery-wh', scale: 1, label: 'Wh' },
  inch: { family: 'length', scale: 1, label: 'inch' },
  inches: { family: 'length', scale: 1, label: 'inch' },
  in: { family: 'length', scale: 1, label: 'inch' },
  '"': { family: 'length', scale: 1, label: 'inch' },
  mm: { family: 'mm', scale: 1, label: 'mm' },
  rpm: { family: 'rpm', scale: 1, label: 'RPM' },
  mp: { family: 'mp', scale: 1, label: 'MP' },
  megapixels: { family: 'mp', scale: 1, label: 'MP' },
  megapixel: { family: 'mp', scale: 1, label: 'MP' },
};

interface NumericValue {
  amount: number; // scaled into the family base unit
  family: string;
  unitLabel: string;
  unitScale: number; // base units per one original unit
}

function parseNumeric(raw: string): NumericValue | null {
  const v = raw.trim();
  if (v.length > 32) return null;
  // Leading words allowed ("Up to 5.4 GHz", "Keys: 104", "L3 Cache: 256 MB"
  // is handled by preferring the number before a known unit).
  const unitMatch = v.match(/([0-9][0-9,]*(?:\.[0-9]+)?)\s*(TB|GB|MB|kW|KW|W|VA|GHz|MHz|Hz|mAh|Wh|inch|inches|in|"|mm|RPM|rpm|MP|Megapixels?)\b/);
  if (unitMatch) {
    const unit = UNIT_SCALES[unitMatch[2].toLowerCase()] || UNIT_SCALES[unitMatch[2]];
    if (unit) {
      return {
        amount: parseFloat(unitMatch[1].replace(/,/g, '')) * unit.scale,
        family: unit.family,
        unitLabel: ({ tb: 'TB', gb: 'GB', mb: 'MB', kw: 'kW', w: 'W', va: 'VA', ghz: 'GHz', mhz: 'MHz', hz: 'Hz', mah: 'mAh', wh: 'Wh', inch: 'inch', inches: 'inch', in: 'inch', '"': 'inch', mm: 'mm', rpm: 'RPM', mp: 'MP', megapixel: 'MP', megapixels: 'MP' } as Record<string, string>)[unitMatch[2].toLowerCase()] || unitMatch[2],
        unitScale: unit.scale,
      };
    }
  }
  // Plain numbers only when the value starts with the number (or a short
  // qualifier). Letter+number codes — AM5, B650, DDR4, GDDR6, M.2 — are
  // exact values, never the bare number inside them.
  const plain = v.match(/^(?:up to|max|approx\.?|~|<)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\b/i);
  if (!plain) return null;
  if (v.length > 24) return null;
  return { amount: parseFloat(plain[1].replace(/,/g, '')), family: 'plain', unitLabel: '', unitScale: 1 };
}

function formatAmount(amount: number, unitLabel: string): string {
  const rounded = Math.round(amount * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : String(rounded);
  // Capacity reads better back in TB once it reaches 1000GB.
  if (unitLabel === 'GB' && rounded >= 1000 && rounded % 1000 === 0) return `${rounded / 1000}TB`;
  if (unitLabel === 'GB' && rounded >= 1000) return `${Math.round((rounded / 1000) * 10) / 10}TB`;
  return unitLabel ? `${text}${unitLabel === 'inch' ? ' inch' : unitLabel}` : text;
}

interface AttrBucket {
  code: string;
  name: string;
  isFilterable: boolean;
  orderIndex: number;
  catVisible: boolean | null;
  rows: Array<{ value: string; n: number }>;
}

export function buildCategoryFacets(rows: FacetRow[], totalProducts: number): FacetGroup[] {
  const byCode = new Map<string, AttrBucket>();
  for (const r of rows) {
    const value = String(r.value ?? '').trim();
    if (!value) continue;
    let bucket = byCode.get(r.code);
    if (!bucket) {
      bucket = {
        code: r.code,
        name: String(r.name || r.code),
        isFilterable: r.isFilterable === true || Number(r.isFilterable) === 1,
        orderIndex: Number(r.catOrder) > 0 ? Number(r.catOrder) : Number(r.orderIndex) || 0,
        catVisible: r.catVisible === null || r.catVisible === undefined ? null : Number(r.catVisible) === 1,
        rows: [],
      };
      byCode.set(r.code, bucket);
    }
    bucket.rows.push({ value, n: Number(r.n) || 0 });
  }

  const total = Math.max(totalProducts, 1);
  const candidates: Array<{ group: FacetGroup; score: number; orderIndex: number; coverage: number }> = [];

  const hasCategoryConfig = [...byCode.values()].some((b) => b.catVisible !== null);
  for (const bucket of byCode.values()) {
    // The DB decides which attributes may filter: per-category config in
    // category_attributes when present (populated by the reorganize
    // script), otherwise attributes.is_filterable (Admin → Attributes).
    // Before the script runs almost everything is flagged, so the
    // quality gates below still protect the page.
    if (hasCategoryConfig ? bucket.catVisible !== true : !bucket.isFilterable) continue;

    const covered = bucket.rows.reduce((sum, r) => sum + r.n, 0);
    const coverage = covered / total;
    if (covered < 4 || coverage < 0.15) continue;

    // Merge case/spacing/punctuation variants of the same value. The
    // merge key is the option key itself (the URL value and React key),
    // so "USB 3.0", "USB-3.0" and "USB 3 0" — which all slugify to
    // "usb-3-0" — become ONE option with summed count and every raw
    // value kept for the SQL filter, never two options sharing a key.
    const merged = new Map<string, { label: string; labelCount: number; count: number; rawValues: string[] }>();
    for (const r of bucket.rows) {
      const key = optionKey(normalizeKey(r.value));
      const entry = merged.get(key) || { label: r.value, labelCount: 0, count: 0, rawValues: [] };
      entry.count += r.n;
      if (!entry.rawValues.includes(r.value)) entry.rawValues.push(r.value);
      if (r.n > entry.labelCount) {
        entry.label = r.value;
        entry.labelCount = r.n;
      }
      merged.set(key, entry);
    }
    const distinct = [...merged.entries()];
    if (distinct.length < 2) continue;

    // Long free-text values (descriptions, feature lists) are not filters.
    const longShare =
      distinct.filter(([, e]) => e.label.length > MAX_VALUE_LENGTH).reduce((s, [, e]) => s + e.count, 0) / covered;
    if (longShare > 0.25) continue;

    // One value covering everything discriminates nothing.
    const topShare = Math.max(...distinct.map(([, e]) => e.count)) / covered;
    if (topShare > 0.97) continue;

    // Numeric options when (almost) every value is a number with a unit
    // from one family — capacity, cores, wattage, refresh rate, keys…
    const numeric = distinct.map(([key, e]) => ({ key, entry: e, parsed: parseNumeric(e.label) }));
    const numericShare =
      numeric.filter((x) => x.parsed).reduce((s, x) => s + x.entry.count, 0) / covered;
    const families = new Map<string, number>();
    numeric.forEach((x) => {
      if (x.parsed) families.set(x.parsed.family, (families.get(x.parsed.family) || 0) + x.entry.count);
    });
    const [dominantFamily, dominantFamilyCount] = [...families.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];

    let options: FacetOption[] = [];
    if (numericShare >= 0.85 && dominantFamilyCount / covered >= 0.8) {
      // Label in the unit most values already use (GHz for boost clock,
      // MHz for RAM speed, GB for capacity) instead of forcing one unit.
      const unitCounts = new Map<string, { count: number; scale: number }>();
      numeric.forEach((x) => {
        if (!x.parsed || x.parsed.family !== dominantFamily) return;
        const u = unitCounts.get(x.parsed.unitLabel) || { count: 0, scale: x.parsed.unitScale };
        u.count += x.entry.count;
        unitCounts.set(x.parsed.unitLabel, u);
      });
      const fixedUnit = dominantFamily === 'capacity' ? 'GB' : dominantFamily === 'power' ? 'W' : null;
      const [canonicalUnit, canonical] = fixedUnit && unitCounts.has(fixedUnit)
        ? [fixedUnit, unitCounts.get(fixedUnit)!]
        : [...unitCounts.entries()].sort((a, b) => b[1].count - a[1].count)[0] || ['', { scale: 1 }];
      const byAmount = new Map<number, { count: number; rawValues: string[]; unitLabel: string }>();
      for (const x of numeric) {
        if (!x.parsed || x.parsed.family !== dominantFamily) continue;
        const amount = Math.round((x.parsed.amount / canonical.scale) * 100) / 100;
        const entry = byAmount.get(amount) || { count: 0, rawValues: [], unitLabel: canonicalUnit };
        entry.count += x.entry.count;
        entry.rawValues.push(...x.entry.rawValues);
        byAmount.set(amount, entry);
      }
      if (byAmount.size < 2) continue;
      options = [...byAmount.entries()]
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, MAX_OPTIONS)
        .sort((a, b) => a[0] - b[0])
        .map(([amount, e]) => ({
          key: String(amount),
          label: formatAmount(amount, e.unitLabel),
          count: e.count,
          rawValues: e.rawValues,
        }));
    } else {
      if (distinct.length > MAX_DISTINCT_EXACT) continue;
      options = distinct
        .filter(([, e]) => e.label.length <= MAX_VALUE_LENGTH)
        .sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label, undefined, { numeric: true }))
        .slice(0, MAX_OPTIONS)
        .map(([key, e]) => ({ key: optionKey(key), label: e.label, count: e.count, rawValues: e.rawValues }));
    }
    // Final guarantee: no two options in a group ever share a key
    // (React key + URL value). Merge any collision by summing counts
    // and unioning raw values, keeping the bigger option's label.
    const deduped = new Map<string, FacetOption>();
    for (const o of options) {
      const existing = deduped.get(o.key);
      if (!existing) {
        deduped.set(o.key, { ...o, rawValues: [...new Set(o.rawValues)] });
      } else {
        if (o.count > existing.count) existing.label = o.label;
        existing.count += o.count;
        for (const raw of o.rawValues) {
          if (!existing.rawValues.includes(raw)) existing.rawValues.push(raw);
        }
      }
    }
    options = [...deduped.values()];
    if (options.length < 2) continue;

    // Rank: DB order first (script/admin set), then coverage. Attributes
    // with no explicit order (0) fall back to coverage alone.
    const score = coverage + Math.min(distinct.length, 12) / 100;
    candidates.push({
      group: { key: bucket.code, label: bucket.name, codes: [bucket.code], options },
      score,
      orderIndex: bucket.orderIndex,
      coverage,
    });
  }

  candidates.sort((a, b) => {
    const ao = a.orderIndex > 0 ? a.orderIndex : 10000;
    const bo = b.orderIndex > 0 ? b.orderIndex : 10000;
    if (ao !== bo) return ao - bo;
    return b.score - a.score;
  });

  // Drop duplicate groups: two attributes carrying the same options
  // (e.g. Memory Type and Type both holding DDR4/DDR5 on RAM) or the
  // same label — keep the first by DB order.
  const seenSignatures = new Set<string>();
  const seenLabels = new Set<string>();
  const seenGroupKeys = new Set<string>();
  const groups: FacetGroup[] = [];
  for (const c of candidates) {
    const signature = c.group.options.map((o) => `${o.key}:${o.count}`).sort().join('|');
    const label = c.group.label.toLowerCase();
    if (seenGroupKeys.has(c.group.key) || seenSignatures.has(signature) || seenLabels.has(label)) continue;
    seenGroupKeys.add(c.group.key);
    seenSignatures.add(signature);
    seenLabels.add(label);
    groups.push(c.group);
    if (groups.length >= MAX_GROUPS) break;
  }
  return groups;
}
