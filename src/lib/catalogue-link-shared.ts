/** Pure helpers for auto-linking partner-house items to the catalogue. */

export function normalizeCatalogueName(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function catalogueSlug(value: unknown, max = 110): string {
  const slug = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return slug || 'product';
}

export function catalogueSku(value: unknown, max = 90): string {
  const sku = String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return sku || 'OH-ITEM';
}

/** Append -2, -3, ... until `candidate` is not in `taken` (case-insensitive). */
export function uniqueCatalogueValue(candidate: string, taken: Iterable<string>, max = 120): string {
  const used = new Set([...taken].map((v) => String(v).toLowerCase()));
  if (!used.has(candidate.toLowerCase())) return candidate;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const next = candidate.slice(0, Math.max(1, max - suffix.length)).replace(/-+$/g, '') + suffix;
    if (!used.has(next.toLowerCase())) return next;
  }
}
