/**
 * Pure helpers for the POS counter sale (no DB access, unit-tested).
 *
 * Why these exist: the Dec-3 schema has customers.email and
 * customers.password_hash as NOT NULL + UNIQUE(email). A counter sale to
 * a brand-new phone number used to INSERT a customer with email = NULL
 * and no password_hash at all, so every such sale died inside the
 * transaction with a generic "Failed to process POS sale transaction."
 * POS-created customers get a placeholder email (blanked again wherever
 * customers are listed) and an unusable random password hash — they are
 * counter records, not login accounts.
 */

export const POS_PLACEHOLDER_EMAIL_DOMAIN = 'counter.local';

/** Unique placeholder email for a POS-created customer with no real email. */
export function posPlaceholderEmail(phone: string, suffix: string): string {
  const digits = String(phone || '').replace(/\D/g, '') || 'walkin';
  const cleanSuffix = String(suffix || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'pos';
  return `pos-${digits}-${cleanSuffix}@${POS_PLACEHOLDER_EMAIL_DOMAIN}`;
}

export function isPosPlaceholderEmail(email: unknown): boolean {
  return (
    typeof email === 'string' &&
    email.toLowerCase().endsWith(`@${POS_PLACEHOLDER_EMAIL_DOMAIN}`)
  );
}

/** Truncate to a varchar limit so long names/notes cannot fail a sale. */
export function clip(value: unknown, max: number): string {
  const s = String(value ?? '');
  return s.length > max ? s.slice(0, max) : s;
}

export interface SerialRecordLike {
  product_id: number | string;
  branch_id: number | string;
  serial_number: string;
  status: string;
  branch_name?: string | null;
  product_name?: string | null;
}

/**
 * Clear, specific message when a picked serial cannot be sold here:
 * unknown serial, serial of a different product, serial sitting at
 * another branch, or serial no longer available. Returns null when the
 * serial is sellable for this product at this branch.
 */
export function serialSaleProblem(
  rec: SerialRecordLike | null | undefined,
  opts: {
    serialNumber: string;
    productId: number;
    productName?: string | null;
    branchId: number;
    branchName: string;
  }
): string | null {
  const { serialNumber, productId, productName, branchId, branchName } = opts;
  if (!rec) {
    return `Serial number "${serialNumber}" is not registered in the system. Check the serial or pick another unit.`;
  }
  if (Number(rec.product_id) !== productId) {
    return `Serial number "${rec.serial_number}" belongs to "${rec.product_name || 'another product'}", not "${productName || 'this product'}".`;
  }
  if (Number(rec.branch_id) !== branchId) {
    return `Serial number "${rec.serial_number}" is at ${rec.branch_name || `branch #${rec.branch_id}`}, not ${branchName}. Transfer it to ${branchName} first, or change the counter branch.`;
  }
  if (rec.status !== 'available') {
    return `Serial number "${rec.serial_number}" is already ${rec.status} and cannot be sold.`;
  }
  return null;
}

/**
 * Turn a raw Postgres error into a safe, specific message for the till.
 * Uses only the error code + table/column/constraint names — never the
 * row values in `detail`, which can contain customer data.
 */
export function describePosDbError(error: any): string | null {
  const code = error?.code;
  if (!code || typeof code !== 'string') return null;
  const where = [error.table, error.column].filter(Boolean).join('.');
  switch (code) {
    case '23502': // not_null_violation
      return `Sale could not be saved: required field ${where || 'unknown'} is empty. Nothing was sold — check the customer/product details and retry.`;
    case '23505': // unique_violation
      return `Sale could not be saved: a duplicate record already exists${error.constraint ? ` (${error.constraint})` : ''}. Nothing was sold — refresh and retry.`;
    case '23503': // foreign_key_violation
      return `Sale could not be saved: a linked record is missing${error.constraint ? ` (${error.constraint})` : ''}. Nothing was sold.`;
    case '23514': // check_violation
      return `Sale could not be saved: a value is not allowed${error.constraint ? ` (${error.constraint})` : ''}. Nothing was sold.`;
    case '22001': // string_data_right_truncation
      return `Sale could not be saved: a field is too long${where ? ` (${where})` : ''}. Shorten it and retry. Nothing was sold.`;
    case '42501': // insufficient_privilege
      return 'Sale could not be saved: the app database user lacks permission on a table. Run scripts\\fix-all-table-permissions.sql, restart, then retry. Nothing was sold.';
    case '42P01': // undefined_table
      return `Sale could not be saved: a database table is missing${error.message?.match(/relation "([^"]+)"/)?.[1] ? ` (${error.message.match(/relation "([^"]+)"/)[1]})` : ''}. Nothing was sold.`;
    case '42703': // undefined_column
      return 'Sale could not be saved: the database schema is missing a column the app expects. Nothing was sold.';
    default:
      return null;
  }
}
