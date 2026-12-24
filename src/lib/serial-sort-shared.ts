// Serial list order everywhere: available first, then reserved /
// in_transit / rma, sold last; serial number ascending within a group.

export function serialStatusRank(status: string | null | undefined): number {
  switch ((status || '').trim().toLowerCase()) {
    case 'available':
      return 0;
    case 'reserved':
      return 1;
    case 'in_transit':
      return 2;
    case 'rma':
      return 3;
    case 'sold':
      return 5;
    default:
      return 4;
  }
}

export function compareSerials(
  a: { status?: string | null; serial?: string; serial_number?: string },
  b: { status?: string | null; serial?: string; serial_number?: string }
): number {
  const rank = serialStatusRank(a.status) - serialStatusRank(b.status);
  if (rank !== 0) return rank;
  const sa = a.serial ?? a.serial_number ?? '';
  const sb = b.serial ?? b.serial_number ?? '';
  return sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
}

export function sortSerials<T extends { status?: string | null; serial?: string; serial_number?: string }>(
  list: T[]
): T[] {
  return [...list].sort(compareSerials);
}

/** SQL ORDER BY expression matching serialStatusRank for a status column. */
export function serialStatusRankSql(column: string): string {
  return `CASE lower(${column})
            WHEN 'available' THEN 0
            WHEN 'reserved' THEN 1
            WHEN 'in_transit' THEN 2
            WHEN 'rma' THEN 3
            WHEN 'sold' THEN 5
            ELSE 4
          END`;
}
