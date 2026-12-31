/**
 * Variant (product option) identity for cart / checkout / POS lines.
 *
 * The storefront cart keys a variant row as "<productId>-<valueId>-…"
 * (e.g. "123-45-67": product 123, option values 45 and 67) and also
 * carries productId + variantValueIds explicitly. The old server code
 * did Number(item.id), which is NaN for a variant key, so variant
 * carts were rejected as invalid — and even when a plain productId
 * got through, the option price adjustment was silently dropped
 * because only the base product price was charged.
 *
 * This pure module is the one parser/resolver both order paths
 * (online checkout and POS sale) use. It never trusts a client-sent
 * adjustment: the adjustment, label and SKU suffix are resolved from
 * product_option_values rows the caller loaded from the database,
 * after verifying every value really belongs to the product and that
 * no option group contributes two values to one line.
 */

export interface VariantLineRef {
  productId: number;
  /** Selected product_option_values ids, sorted, de-duplicated. */
  variantValueIds: number[];
}

const MAX_VARIANT_VALUES_PER_LINE = 10;

function positiveInt(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
}

/** "<productId>-<valueId>-…" → ref; a bare product id → no variants. */
export function parseVariantCartId(id: unknown): VariantLineRef | null {
  if (typeof id === 'number') {
    const productId = positiveInt(id);
    return productId ? { productId, variantValueIds: [] } : null;
  }
  if (typeof id !== 'string') return null;
  const trimmed = id.trim();
  if (!/^\d+(?:-\d+)*$/.test(trimmed)) return null;
  const parts = trimmed.split('-').map((p) => Number(p));
  if (parts.some((p) => !Number.isInteger(p) || p <= 0)) return null;
  if (parts.length - 1 > MAX_VARIANT_VALUES_PER_LINE) return null;
  const variantValueIds = [...new Set(parts.slice(1))].sort((a, b) => a - b);
  // A repeated value id in the key is a malformed line, not two picks.
  if (variantValueIds.length !== parts.length - 1) return null;
  return { productId: parts[0], variantValueIds };
}

function explicitVariantValueIds(item: any): number[] | null {
  const raw = item?.variantValueIds ?? item?.variantIds ?? item?.optionValueIds;
  if (raw === undefined || raw === null) return null;
  if (!Array.isArray(raw) || raw.length > MAX_VARIANT_VALUES_PER_LINE) return null;
  const ids: number[] = [];
  for (const v of raw) {
    const id = positiveInt(v);
    if (!id || ids.includes(id)) return null;
    ids.push(id);
  }
  return ids.sort((a, b) => a - b);
}

/**
 * Resolve one client line ({id, productId, variantValueIds} in any of
 * the shapes the cart / checkout / POS send) to a product + variant
 * values. Returns null for anything malformed or self-contradictory
 * (e.g. productId disagreeing with the variant key's product, or the
 * explicit value ids disagreeing with the key) — callers reject the
 * line instead of guessing which product was meant.
 */
export function parseVariantLine(item: any): VariantLineRef | null {
  if (!item || typeof item !== 'object') return null;

  const explicitProductId = positiveInt(item.productId ?? item.product_id);
  const explicitValues = explicitVariantValueIds(item);
  if (
    (item.variantValueIds !== undefined ||
      item.variantIds !== undefined ||
      item.optionValueIds !== undefined) &&
    explicitValues === null
  ) {
    return null;
  }

  // The id may be a plain product id, a variant key, or (POS) a cart
  // line key like "p-123" / "sn-123-ABC" that is not a product ref at
  // all — only parse it as one when it is purely numeric/dashed.
  const fromId = parseVariantCartId(item.id);
  const fromProductIdField =
    explicitProductId === null ? parseVariantCartId(item.productId ?? item.product_id) : null;

  // A productId field that is neither an id nor a variant key is a
  // malformed line, even if `id` happens to parse.
  const rawProductId = item.productId ?? item.product_id;
  if (
    rawProductId !== undefined &&
    rawProductId !== null &&
    explicitProductId === null &&
    fromProductIdField === null
  ) {
    return null;
  }

  const productId = explicitProductId ?? fromProductIdField?.productId ?? fromId?.productId ?? null;
  if (!productId) return null;
  if (fromId && fromId.productId !== productId) return null;
  if (fromProductIdField && fromProductIdField.productId !== productId) return null;

  const keyValues = fromId?.variantValueIds.length
    ? fromId.variantValueIds
    : fromProductIdField?.variantValueIds ?? [];
  if (
    explicitValues !== null &&
    keyValues.length > 0 &&
    (explicitValues.length !== keyValues.length ||
      explicitValues.some((v, i) => v !== keyValues[i]))
  ) {
    return null;
  }

  return { productId, variantValueIds: explicitValues ?? keyValues };
}

/** Aggregation key: same product, different variants = different lines. */
export function variantLineKey(ref: VariantLineRef): string {
  return ref.variantValueIds.length
    ? `${ref.productId}-${ref.variantValueIds.join('-')}`
    : String(ref.productId);
}

export interface VariantValueRow {
  value_id: number | string;
  option_id: number | string;
  product_id: number | string;
  group_name: string;
  label: string;
  price_adjustment: number | string | null;
  sku_suffix?: string | null;
  quantity?: number | string | null;
}

export interface ResolvedVariant {
  variantValueIds: number[];
  /** Sum of the DB price_adjustment values (never client-sent). */
  adjustment: number;
  /** "Color: Red · Type: Wireless", in option-group order. */
  label: string;
  skuSuffix: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Validate a line's variant values against DB rows and resolve the
 * adjustment/label/SKU suffix. Throws a customer-facing Error when a
 * value is missing, belongs to another product, duplicates an option
 * group, or is marked out of stock (quantity 0 — the same rule the
 * storefront selector disables on). A null quantity means the option
 * is not stock-tracked per variant.
 */
export function resolveVariant(
  ref: VariantLineRef,
  rows: VariantValueRow[],
  productName: string
): ResolvedVariant {
  if (!ref.variantValueIds.length) {
    return { variantValueIds: [], adjustment: 0, label: '', skuSuffix: '' };
  }
  const byValueId = new Map(rows.map((r) => [Number(r.value_id), r]));
  const seenGroups = new Set<number>();
  const picked: VariantValueRow[] = [];
  for (const valueId of ref.variantValueIds) {
    const row = byValueId.get(valueId);
    if (!row || Number(row.product_id) !== ref.productId) {
      throw new Error(
        `The selected option for "${productName}" is no longer available. Please remove it and choose again.`
      );
    }
    const groupId = Number(row.option_id);
    if (seenGroups.has(groupId)) {
      throw new Error(
        `Only one "${row.group_name}" option can be selected for "${productName}". Please review your cart.`
      );
    }
    seenGroups.add(groupId);
    if (row.quantity !== null && row.quantity !== undefined && Number(row.quantity) <= 0) {
      throw new Error(
        `"${productName}" (${row.group_name}: ${row.label}) is out of stock. Please choose another option.`
      );
    }
    picked.push(row);
  }
  // Stable display order: option group, then value id.
  picked.sort(
    (a, b) => Number(a.option_id) - Number(b.option_id) || Number(a.value_id) - Number(b.value_id)
  );
  return {
    variantValueIds: ref.variantValueIds,
    adjustment: round2(
      picked.reduce((sum, r) => sum + (Number(r.price_adjustment) || 0), 0)
    ),
    label: picked.map((r) => `${r.group_name}: ${r.label}`).join(' · '),
    skuSuffix: picked
      .map((r) => String(r.sku_suffix || '').trim())
      .filter(Boolean)
      .join('-'),
  };
}

/**
 * SQL + params loading the option-value rows for a set of lines, for
 * callers running inside their order transaction. Returns null when
 * no line carries a variant (no query needed).
 */
export function variantRowsQuery(
  refs: VariantLineRef[]
): { sql: string; params: number[] } | null {
  const valueIds = [...new Set(refs.flatMap((r) => r.variantValueIds))];
  if (!valueIds.length) return null;
  return {
    sql: `SELECT v.id AS value_id, v.option_id, g.product_id, g.name AS group_name,
                 v.label, v.price_adjustment, v.sku_suffix, v.quantity
          FROM product_option_values v
          JOIN product_options g ON g.id = v.option_id
          WHERE v.id IN (${valueIds.map(() => '?').join(', ')})`,
    params: valueIds,
  };
}
