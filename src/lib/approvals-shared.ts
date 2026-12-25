// Pure approval-workflow rules (no DB imports, unit-testable).
//
// Saiful's rule: anyone except Admin purchasing or transferring needs
// approval. Who can approve is the RBAC menu tick on /admin/approvals
// (plus Admin / Super Admin always). An approver's own purchase or
// transfer still waits — nobody approves their own request; Admin can.

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type ApprovalKind =
  | 'partner_purchase'
  | 'purchase_order'
  | 'purchase_order_receive'
  | 'stock_transfer';

export interface ApprovalActor {
  id?: number;
  role_id?: number;
  role_slug?: string;
  role_name?: string;
  menu_access?: string | string[] | null;
}

function slugOf(user: ApprovalActor | null | undefined): string {
  return (user?.role_slug || '').toLowerCase().replace(/_/g, '-');
}

/** Admin / Super Admin: own purchases & transfers apply immediately. */
export function isApprovalExemptAdmin(user: ApprovalActor | null | undefined): boolean {
  if (!user) return false;
  const slug = slugOf(user);
  const name = (user.role_name || '').toLowerCase().trim();
  return (
    slug === 'super-admin' ||
    slug === 'superadmin' ||
    slug === 'admin' ||
    name === 'super admin' ||
    name === 'admin' ||
    user.role_id === 1
  );
}

function parseAccess(raw: ApprovalActor['menu_access']): string[] | null {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

/**
 * Who can give approval: Admin / Super Admin always; any other role
 * only when the admin ticked the Approvals menu for that role.
 * A NULL menu selection (legacy role) does NOT grant approval.
 */
export function canApproveRequests(user: ApprovalActor | null | undefined): boolean {
  if (!user) return false;
  if (isApprovalExemptAdmin(user)) return true;
  const access = parseAccess(user.menu_access);
  return Boolean(access && access.includes('/admin/approvals'));
}

/** Non-admin purchase/transfer must wait for approval. */
export function needsApproval(user: ApprovalActor | null | undefined): boolean {
  return !isApprovalExemptAdmin(user);
}

/** Approver may decide, but never their own request (Admin exempt). */
export function canReviewRequest(
  user: ApprovalActor | null | undefined,
  requestedBy: number | null | undefined
): boolean {
  if (!canApproveRequests(user)) return false;
  if (isApprovalExemptAdmin(user)) return true;
  return Number(requestedBy) !== Number(user?.id);
}

/** Legacy rows (no approval columns / NULL) count as approved. */
export function effectiveApprovalStatus(row: {
  approval_status?: string | null;
} | null | undefined): ApprovalStatus {
  const s = String(row?.approval_status || 'approved').toLowerCase();
  return s === 'pending' || s === 'rejected' ? s : 'approved';
}

export function isApprovedRow(row: { approval_status?: string | null } | null | undefined): boolean {
  return effectiveApprovalStatus(row) === 'approved';
}
