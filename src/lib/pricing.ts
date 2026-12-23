/**
 * The one price rule for the whole store: a discount or scheduled special
 * price only counts when it is actually below the regular selling price.
 * A "discount" at or above the selling price (e.g. regular ৳1,300 with a
 * special discount of ৳1,350) is ignored everywhere — storefront, cart,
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
 * The one taka formatter for the whole store: ৳ symbol, lakh/crore
 * grouping (en-IN: 1,00,000 not 100,000), whole taka. Pass
 * { symbol: false } for table columns whose header already says (৳).
 * quote-config re-exports this so PDF/quote code shares the same helper.
 */
export function formatTaka(
  n: number | string | null | undefined,
  opts?: { symbol?: boolean }
): string {
  const value = Math.round(Number(n) || 0);
  const grouped = Math.abs(value).toLocaleString('en-IN');
  const sign = value < 0 ? '-' : '';
  return opts?.symbol === false ? `${sign}${grouped}` : `${sign}৳ ${grouped}`;
}
