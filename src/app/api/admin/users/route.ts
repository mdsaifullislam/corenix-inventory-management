import { NextRequest, NextResponse } from 'next/server';
import { isFeatureEnabled } from '@/lib/feature-guard';
import bcrypt from 'bcryptjs';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getCurrentUser, canManageUsers } from '@/lib/auth';
import { validateNewPassword } from '@/lib/password';
import { APPROVAL_SCRIPT_COMMAND, ensureApprovalSchema, hasApprovalColumns, logApprovalEvent, needsApproval } from '@/lib/approvals';
import { isApprovalExemptAdmin } from '@/lib/approvals-shared';

/** Case/punctuation/spacing-insensitive role-name normalisation. */
function normalizeRoleName(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Protective (assignment-blocking) checks. These are deliberately
 * broader than the exact-match checks that GRANT power: a role whose
 * name merely contains "Super Admin" / "Admin" must not be handed
 * out by a lesser manager while any name-based check elsewhere
 * still matches on containment.
 */
function isSuperAdminRoleLike(role: any): boolean {
  const slug = String(role?.slug || '').toLowerCase().replace(/_/g, '-');
  const name = normalizeRoleName(role?.name);
  return (
    Number(role?.id) === 1 ||
    slug === 'super-admin' ||
    slug === 'superadmin' ||
    name.includes('super admin') ||
    name.includes('superadmin')
  );
}

function isAdminRoleLike(role: any): boolean {
  const slug = String(role?.slug || '').toLowerCase().replace(/_/g, '-');
  return slug === 'admin' || normalizeRoleName(role?.name).includes('admin');
}

/** Exact-match Super Admin actor check for this route's gates. */
function isExactSuperAdminUser(user: any): boolean {
  const slug = String(user?.role_slug || '').toLowerCase().replace(/_/g, '-');
  return (
    Number(user?.role_id) === 1 ||
    slug === 'super-admin' ||
    slug === 'superadmin' ||
    normalizeRoleName(user?.role_name) === 'super admin'
  );
}

export async function GET() {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const isSuper = isExactSuperAdminUser(currentUser);

    const users = await query<any[]>(
      `SELECT u.id, u.name, u.email, u.phone, u.role_id, u.branch_id, u.status, u.avatar, u.created_at,
              r.name as role_name, r.slug as role_slug, r.description as role_description,
              b.name as branch_name, b.code as branch_code
       FROM users u
       JOIN roles r ON u.role_id = r.id
       LEFT JOIN branches b ON u.branch_id = b.id
       ORDER BY u.role_id ASC, u.name ASC`
    );

    const roles = await query<any[]>(`SELECT * FROM roles ORDER BY id ASC`);
    const branches = await query<any[]>(`SELECT id, name, code FROM branches WHERE is_active = 1`);

    return NextResponse.json({
      success: true,
      isSuperAdmin: isSuper,
      isAdmin: isApprovalExemptAdmin(currentUser), // only admin can edit users
      canManageUsers: canManageUsers(currentUser),
      currentUser: currentUser ? { id: currentUser.id, name: currentUser.name, role_name: currentUser.role_name, role_slug: currentUser.role_slug } : null,
      users: users || [],
      roles: roles || [],
      branches: branches || [],
    });
  } catch (error: any) {
    console.error('Fetch users error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch users' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser || !canManageUsers(currentUser)) {
      return NextResponse.json(
        { success: false, error: 'Access Denied: Only Super Administrators, or a role given Users menu access, can create new staff users.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { name, email, phone, password, roleId, branchId } = body;

    if (!name || !email || !password || !roleId) {
      return NextResponse.json({ success: false, error: 'Name, Email, Password, and Role are required.' }, { status: 400 });
    }

    const passwordError = validateNewPassword(String(password));
    if (passwordError) {
      return NextResponse.json({ success: false, error: passwordError }, { status: 400 });
    }

    const cleanEmail = email.toLowerCase().trim();

    const targetRole = await queryOne<any>(`SELECT id, slug, name FROM roles WHERE id = ?`, [roleId]);
    if (!targetRole) {
      return NextResponse.json({ success: false, error: 'Selected role does not exist.' }, { status: 400 });
    }
    // Privilege-escalation guards: a Users-menu manager may create
    // ordinary staff, but only a Super Administrator can assign the
    // Super Admin role, and only an Admin (or Super Administrator)
    // can create an Admin account.
    if (!isExactSuperAdminUser(currentUser) && isSuperAdminRoleLike(targetRole)) {
      return NextResponse.json(
        { success: false, error: 'Access Denied: Only a Super Administrator can assign the Super Admin role.' },
        { status: 403 }
      );
    }
    if (!isApprovalExemptAdmin(currentUser) && isAdminRoleLike(targetRole)) {
      return NextResponse.json(
        { success: false, error: 'Access Denied: Only an Admin or Super Administrator can create an Admin account.' },
        { status: 403 }
      );
    }

    // Check duplicate email
    const existing = await queryOne<any>(`SELECT id FROM users WHERE LOWER(email) = ?`, [cleanEmail]);
    if (existing) {
      return NextResponse.json({ success: false, error: 'A staff user with this email already exists.' }, { status: 409 });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // Non-admin adding a user waits for Users approval: account saved
    // pending_approval (login requires status='active', so it cannot
    // sign in) until an approver approves. Admin creates active as before.
    await ensureApprovalSchema();
    const pendingApproval = needsApproval(currentUser) && (await isFeatureEnabled('approvals')); // approvals toggle off: apply immediately
    // Same degrade as POS: if ensure could not ALTER users, an admin
    // creates the user without approval columns; a non-admin pending
    // user cannot be recorded safely, so stop with the exact fix.
    const approvalColumnsReady = await hasApprovalColumns('users');
    if (pendingApproval && !approvalColumnsReady) {
      return NextResponse.json(
        {
          success: false,
          error: `User could not be saved: the approval columns are missing, so a non-admin user cannot wait for approval. Run ${APPROVAL_SCRIPT_COMMAND} then restart the server and retry.`,
        },
        { status: 503 }
      );
    }
    const result = await query<any>(
      `INSERT INTO users (name, email, phone, password_hash, role_id, branch_id, status
         ${approvalColumnsReady ? ', approval_status, approval_kind, approval_requested_by' : ''})
       VALUES (?, ?, ?, ?, ?, ?, ?${approvalColumnsReady ? ', ?, ?, ?' : ''})`,
      [name.trim(), cleanEmail, phone ? phone.trim() : null, passwordHash, roleId, branchId || null,
       pendingApproval ? 'inactive' : 'active',
       ...(approvalColumnsReady
         ? [
             pendingApproval ? 'pending' : 'approved',
             pendingApproval ? 'new_user' : null,
             pendingApproval ? currentUser.id : null,
           ]
         : [])]
    );

    const newId = (result as any).insertId;
    if (pendingApproval) {
      await logApprovalEvent(null, {
        kind: 'new_user', recordId: newId, reference: cleanEmail,
        action: 'requested', actorId: currentUser.id, actorName: currentUser.name,
        note: `New user ${name.trim()}`,
      });
    }

    await logAudit({
      module: 'users',
      action: pendingApproval ? 'create_staff_user_approval_requested' : 'create_staff_user',
      recordId: newId,
      newData: { name, email: cleanEmail, roleId, branchId },
    });

    return NextResponse.json({
      success: true,
      pendingApproval,
      approvalStatus: pendingApproval ? 'pending' : 'approved',
      message: pendingApproval
        ? 'User saved — waiting for Users approval. They can log in after approval.'
        : 'Staff user created successfully',
      userId: newId,
    });
  } catch (error: any) {
    console.error('Create user error:', error);
    return NextResponse.json({ success: false, error: 'Failed to create user' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser || !canManageUsers(currentUser)) {
      return NextResponse.json(
        { success: false, error: 'Access Denied: Only Super Administrators, or a role given Users menu access, can modify staff user status.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { id, status } = body;

    if (!id || !status) {
      return NextResponse.json({ success: false, error: 'ID and status required' }, { status: 400 });
    }

    const target = await queryOne<any>(
      `SELECT u.role_id, r.id, r.slug, r.name, r.slug as role_slug, r.name as role_name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = ?`,
      [id]
    );
    if (target && !isExactSuperAdminUser(currentUser) && isSuperAdminRoleLike(target)) {
      return NextResponse.json(
        { success: false, error: 'Access Denied: Only a Super Administrator can modify a Super Admin account.' },
        { status: 403 }
      );
    }
    // Same boundary as creation: a non-Admin Users-menu manager
    // cannot deactivate/reactivate an Admin account either.
    if (
      target &&
      !isApprovalExemptAdmin(currentUser) &&
      (String(target.slug || '').toLowerCase().replace(/_/g, '-') === 'admin' ||
        normalizeRoleName(target.name) === 'admin')
    ) {
      return NextResponse.json(
        { success: false, error: 'Access Denied: Only an Admin or Super Administrator can modify an Admin account.' },
        { status: 403 }
      );
    }

    // Approval-state guard: the status toggle must not bypass the
    // Users-approval decision — a pending user is activated only by
    // approving them, and a rejected user cannot be reactivated
    // here at all.
    let targetRow = await queryOne<any>(`SELECT status, approval_status FROM users WHERE id = ?`, [id]).catch(() => null);
    if (!targetRow) {
      targetRow = await queryOne<any>(`SELECT status FROM users WHERE id = ?`, [id]).catch(() => null);
    }
    if (String(status).trim().toLowerCase() === 'active') {
      if (targetRow?.approval_status === 'pending' || targetRow?.status === 'pending_approval') {
        return NextResponse.json(
          { success: false, error: 'This user is waiting for Users approval — approve them in Admin → Approvals → Users Approvals.' },
          { status: 409 }
        );
      }
      if (targetRow?.approval_status === 'rejected' || targetRow?.status === 'rejected') {
        return NextResponse.json(
          { success: false, error: 'This user was rejected in Users approval and cannot be reactivated. Create a new account if they should be added.' },
          { status: 409 }
        );
      }
    }
    await query(`UPDATE users SET status = ? WHERE id = ?`, [status, id]);
    await logAudit({ module: 'users', action: 'update_user_status', recordId: id, newData: { status } });

    return NextResponse.json({ success: true, message: 'User status updated' });
  } catch (error: any) {
    console.error('Update user status error:', error);
    return NextResponse.json({ success: false, error: 'Failed to update user' }, { status: 500 });
  }
}

