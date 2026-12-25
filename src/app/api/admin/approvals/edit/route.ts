import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import { ApprovalError } from '@/lib/approvals';
import { loadEditable, requestOrApplyEdit, type EditKind, type EditSource } from '@/lib/approval-edits';
import { isApprovalExemptAdmin } from '@/lib/approvals-shared';

export const dynamic = 'force-dynamic';

const KINDS: EditKind[] = ['edit_purchase', 'edit_sale', 'edit_transfer', 'edit_user'];

// Only Admin / Super Admin can edit purchase, sale, transfer and user
// records. Non-admins get 403 — there is no edit-approval request path.
function canEdit(user: any): boolean {
  return isApprovalExemptAdmin(user);
}

// GET ?kind=edit_purchase&recordId=123 -> current editable values.
export async function GET(req: NextRequest) {
  try {
    const user = await requireStaff();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const kind = req.nextUrl.searchParams.get('kind') as EditKind;
    const recordId = Number(req.nextUrl.searchParams.get('recordId'));
    const sourceParam = req.nextUrl.searchParams.get('source');
    const source: EditSource | undefined = sourceParam === 'partner' || sourceParam === 'pos' ? sourceParam : undefined;
    if (!KINDS.includes(kind) || !recordId) {
      return NextResponse.json({ success: false, error: 'Valid kind and recordId required.' }, { status: 400 });
    }
    if (!canEdit(user)) return NextResponse.json({ success: false, error: 'Only admin can edit.' }, { status: 403 });
    const loaded = await loadEditable(kind, recordId, source);
    return NextResponse.json({ success: true, ...loaded, isAdmin: isApprovalExemptAdmin(user) });
  } catch (err: any) {
    if (err instanceof ApprovalError) return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    console.error('Load editable error:', err);
    return NextResponse.json({ success: false, error: 'Failed to load record.' }, { status: 500 });
  }
}

// POST { kind, recordId, wanted } -> admin edit applies now.
// Non-admin: 403, no approval request is created.
export async function POST(req: NextRequest) {
  try {
    const user = await requireStaff();
    if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const body = await req.json().catch(() => null);
    const kind = body?.kind as EditKind;
    const recordId = Number(body?.recordId);
    const source: EditSource | undefined = body?.source === 'partner' || body?.source === 'pos' ? body.source : undefined;
    if (!KINDS.includes(kind) || !recordId || !body?.wanted || typeof body.wanted !== 'object') {
      return NextResponse.json({ success: false, error: 'Valid kind, recordId and wanted changes required.' }, { status: 400 });
    }
    if (!canEdit(user)) return NextResponse.json({ success: false, error: 'Only admin can edit.' }, { status: 403 });
    const result = await requestOrApplyEdit({ kind, recordId, source, wanted: body.wanted, user });
    await logAudit({
      userId: user.id, userName: user.name, roleName: (user as any).role_name,
      module: 'approvals',
      action: `${kind}_applied`,
      recordId,
      newData: { summary: `Edited ${result.reference}`, changes: result.changes },
    }).catch(() => {});
    revalidateStorefront();
    return NextResponse.json({
      success: true,
      ...result,
      message: 'Edit saved.',
    });
  } catch (err: any) {
    if (err instanceof ApprovalError) return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    console.error('Edit request error:', err);
    return NextResponse.json({ success: false, error: err.message || 'Failed to save edit.' }, { status: 500 });
  }
}
