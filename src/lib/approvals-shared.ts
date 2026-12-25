// Pure approval-workflow rules (no DB imports, unit-testable).
//
// Saiful's rule: anyone except Admin purchasing or transferring needs
// approval. Who can approve is the RBAC menu tick, split by section:
// Purchase Approvals (partner purchases + purchase orders + operator
// change requests) and Transfer Approvals (stock transfers), plus
// Admin / Super Admin always. A legacy tick on the old combined
// /admin/approvals menu grants BOTH sections. An approver's own
// purchase or transfer still waits — nobody approves their own
// request; Admin can.

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type ApprovalKind =
  | 'partner_purchase'
  | 'purchase_order'
  | 'purchase_order_receive'
  | 'stock_transfer';

export type ApprovalSection = 'purchase' | 'transfer';

export const APPROVAL_HREFS = {
  purchase: '/admin/approvals/purchase',
  transfer: '/admin/approvals/transfer',
  /** Old combined menu; a stored tick here grants both sections. */
  legacy: '/admin/approvals',
} as const;

export function approvalSectionForKind(kind: ApprovalKind): ApprovalSection {
  return kind === 'stock_transfer' ? 'transfer' : 'purchase';
}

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
 * Who can give approval for one section: Admin / Super Admin always;
 * any other role only when the admin ticked that section's menu
 * (Purchase Approvals / Transfer Approvals) for that role, or the
 * legacy combined Approvals tick (grants both). A NULL menu selection
 * (legacy role) does NOT grant approval.
 */
export function canApproveSection(
  user: ApprovalActor | null | undefined,
  section: ApprovalSection
): boolean {
  if (!user) return false;
  if (isApprovalExemptAdmin(user)) return true;
  const access = parseAccess(user.menu_access);
  return Boolean(
    access && (access.includes(APPROVAL_HREFS[section]) || access.includes(APPROVAL_HREFS.legacy))
  );
}

/**
 * Approver at all, or for a specific section when one is given.
 * Operator change requests live under Purchase Approvals.
 */
export function canApproveRequests(
  user: ApprovalActor | null | undefined,
  section?: ApprovalSection
): boolean {
  if (section) return canApproveSection(user, section);
  return canApproveSection(user, 'purchase') || canApproveSection(user, 'transfer');
}

/** Non-admin purchase/transfer must wait for approval. */
export function needsApproval(user: ApprovalActor | null | undefined): boolean {
  return !isApprovalExemptAdmin(user);
}

/** Approver may decide, but never their own request (Admin exempt). */
export function canReviewRequest(
  user: ApprovalActor | null | undefined,
  requestedBy: number | null | undefined,
  sectionOrKind?: ApprovalSection | ApprovalKind
): boolean {
  const section =
    sectionOrKind === 'purchase' || sectionOrKind === 'transfer'
      ? sectionOrKind
      : sectionOrKind
        ? approvalSectionForKind(sectionOrKind)
        : undefined;
  if (!canApproveRequests(user, section)) return false;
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
