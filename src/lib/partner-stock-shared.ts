// Pure helpers for the partner-house stock model (unit-tested, no DB).
//
// One physical unit, one stock record. A catalogue-linked partner
// purchase ALWAYS adds branch inventory quantity + 'available' serials
// (regardless of the sync toggle, which only controls website display),
// marked by an inventory_transactions row (reference_type=
// 'other_house_purchase', reference_id = purchase line id, quantity =
// units counted); every sale path deducts that inventory once and flips
// the serial to 'sold'. A legacy unlinked / addToInventory: false line
// keeps serials 'reserved' until its first POS sale, which registers
// the remaining units into the purchase branch's inventory first and
// then deducts the sold unit — a sale always depends on branch
// inventory. Either way the purchase line flips to 'sold' only when
// its last unit goes.

export const serialKey = (s: string) => String(s || '').trim().toLowerCase();

/** Serials on a purchase line that have not been sold yet. */
export function remainingSerials(lineSerials: string[], soldSerials: Iterable<string>): string[] {
  const sold = new Set([...soldSerials].map(serialKey));
  return lineSerials.filter((s) => s && !sold.has(serialKey(s)));
}

/** A purchase line is fully sold when no unit serial remains unsold. */
export function isLineFullySold(lineSerials: string[], soldSerials: Iterable<string>): boolean {
  return lineSerials.length > 0 && remainingSerials(lineSerials, soldSerials).length === 0;
}

/**
 * Units a reconciliation should add to inventory for one catalogue-linked
 * purchase line: unsold units not already counted by a marker transaction,
 * regardless of the sync toggle. Never negative, so re-running the
 * reconciliation is a no-op.
 */
export function reconcileAddQty(
  lineQty: number,
  soldUnits: number,
  alreadyCountedQty: number
): number {
  const unsold = Math.max(0, Math.floor(lineQty || 0) - Math.max(0, Math.floor(soldUnits || 0)));
  return Math.max(0, unsold - Math.max(0, Math.floor(alreadyCountedQty || 0)));
}
