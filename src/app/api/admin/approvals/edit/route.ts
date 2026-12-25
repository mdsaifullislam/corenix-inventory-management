import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import { ApprovalError } from '@/lib/approvals';
import { loadEditable, requestOrApplyEdit, type EditKind } from '@/lib/approval-edits';
import { canManagePurchases, canPurchaseProducts, canManageUsers, hasMenuAccess, MENU_ACCESS_GROUPS } from '@/lib/permissions';
import { isApprovalExemptAdmin } from '@/lib/approvals-shared';

export const dynamic = 'force-dynamic';

const KINDS: EditKind[] = ['edit_purchase', 'edit_sale', 'edit_transfer', 'edit_user'];

function canEdit(user: any, kind: EditKind): boolean {
  if (isApprovalExemptAdmin(user)) return true;
  if (kind === 'edit_purchase') return canPurchaseProducts(user);
  if (kind === 'edit_sale') return canPurchaseProducts(user) || hasMenuAccess(user, MENU_ACCESS_GROUPS.pos);
  if (kind === 'edit_transfer') return hasMenuAccess(user, MENU_ACCESS_GROUPS.inventory);
  return canManageUsers(user);
}

// GET ?kind=edit_purchase&recordId=123 -> current editable values.
export async function GET(req: NextRequest) {
  try {
    const user = await requireStaff();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const kind = req.nextUrl.searchParams.get('kind') as EditKind;
    const recordId = Number(req.nextUrl.searchParams.get('recordId'));
    if (!KINDS.includes(kind) || !recordId) {
      return NextResponse.json({ success: false, error: 'Valid kind and recordId required.' }, { status: 400 });
    }
    if (!canEdit(user, kind)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    const loaded = await loadEditable(kind, recordId);
    return NextResponse.json({ success: true, ...loaded, isAdmin: isApprovalExemptAdmin(user) });
  } catch (err: any) {
    if (err instanceof ApprovalError) return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    console.error('Load editable error:', err);
    return NextResponse.json({ success: false, error: 'Failed to load record.' }, { status: 500 });
  }
}

// POST { kind, recordId, wanted } -> admin applies now, non-admin
// saves a pending approval request with the diff.
export async function POST(req: NextRequest) {
  try {
    const user = await requireStaff();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const body = await req.json().catch(() => null);
    const kind = body?.kind as EditKind;
    const recordId = Number(body?.recordId);
    if (!KINDS.includes(kind) || !recordId || !body?.wanted || typeof body.wanted !== 'object') {
      return NextResponse.json({ success: false, error: 'Valid kind, recordId and wanted changes required.' }, { status: 400 });
    }
    if (!canEdit(user, kind)) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    const result = await requestOrApplyEdit({ kind, recordId, wanted: body.wanted, user });
    await logAudit({
      userId: user.id, userName: user.name, roleName: (user as any).role_name,
      module: 'approvals',
      action: result.applied ? `${kind}_applied` : `${kind}_requested`,
      recordId,
      newData: { summary: `${result.applied ? 'Edited' : 'Edit waiting approval'} ${result.reference}`, changes: result.changes },
    }).catch(() => {});
    if (result.applied) revalidateStorefront();
    return NextResponse.json({
      success: true,
      ...result,
      message: result.applied
        ? 'Edit saved.'
        : 'Edit saved — waiting for approval. Nothing changes until an approver approves it.',
    });
  } catch (err: any) {
    if (err instanceof ApprovalError) return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    console.error('Edit request error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Failed to save edit.' }, { status: 500 });
  }
}
