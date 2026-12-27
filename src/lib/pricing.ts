import { formatMoney } from './format';
/**
 * The one price rule for the whole store: a discount or scheduled special
 * price only counts when it is actually below the regular selling price.
 * A "discount" at or above the selling price (e.g. regular 1,300 with a
 * special discount of 1,350) is ignored everywhere — storefront, cart,
 * POS, PC Builder and search all charge/show the regular price instead.
 */
export function effectivePrice(
  sellingPrice: number | string | null | undefined,
  discountPrice?: number | string | null,
  specialPrice?: number | string | null
): number {
  const regular = Number(sellingPrice) || 0;
  const special = Number(specialPrice) || 0;
  if (special > 0 && regular > 0 && special < regular) return special;
  const discount = Number(discountPrice) || 0;
  if (discount > 0 && regular > 0 && discount < regular) return discount;
  return regular;
}

/**
 * The one money formatter for the whole store, kept under its historical
 * name: configured currency symbol + number locale from lib/format
 * (defaults: taka symbol, en-IN lakh/crore grouping — 1,00,000 not
 * 100,000 — whole units). Pass { symbol: false } for table columns whose
 * header already carries the symbol. quote-config re-exports this so
 * PDF/quote code shares the same helper.
 */
export function formatTaka(
  n: number | string | null | undefined,
  opts?: { symbol?: boolean; decimals?: number }
): string {
  return formatMoney(n, opts);
}
