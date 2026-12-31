import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { logAudit } from '@/lib/audit';
import { getCurrentUser, requireStaff } from '@/lib/auth';
import { ensureRoleMenuAccessColumn } from '@/lib/menu-access';
import { expandMenuAccess, parseMenuAccess, serializeMenuAccess } from '@/lib/menu-access-shared';
import { ALL_MENU_HREFS } from '@/components/layout/menu';

/**
 * Role-name normalisation for the reserved-name guards below:
 * case, punctuation and repeated spacing must not disguise a name
 * ("Super-Admin", "super  admin" and "Super Admin" are the same).
 */
function normalizeRoleName(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * A name/slug that reads as Super Admin — exact or merely containing
 * it ("Super Admin Assistant", "Super Administrator", "superadmin").
 * Such a name must never be given to an ordinary role: name-based
 * Super Admin checks elsewhere have matched on containment, so a
 * containing name silently carried full Super Admin power.
 */
function isReservedSuperAdminName(value: unknown): boolean {
  const normalized = normalizeRoleName(value);
  return normalized.includes('super admin') || normalized.includes('superadmin');
}

/**
 * The real Super Admin role, exact match only: role id 1, an exact
 * super-admin/superadmin slug, or a name that is exactly
 * "Super Admin" after normalisation. A name merely containing
 * "Super Admin" is an ordinary (restrict-able) role.
 */
function isExactSuperAdminRole(role: any): boolean {
  const slug = String(role?.slug || '').toLowerCase().replace(/_/g, '-');
  return (
    Number(role?.id) === 1 ||
    slug === 'super-admin' ||
    slug === 'superadmin' ||
    normalizeRoleName(role?.name) === 'super admin'
  );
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

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

export async function GET() {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    await ensureRoleMenuAccessColumn().catch(() => false);
    const roles = await query<any[]>(
      `SELECT r.*,
              COUNT(DISTINCT u.id) as user_count,
              (SELECT COUNT(*) FROM role_permissions rp WHERE rp.role_id = r.id) as permission_count
       FROM roles r
       LEFT JOIN users u ON u.role_id = r.id
       GROUP BY r.id
       ORDER BY r.id ASC`
    );

    const permissions = await query<any[]>(`SELECT * FROM permissions ORDER BY module ASC, action ASC`);

    return NextResponse.json({
      success: true,
      roles: roles || [],
      permissions: permissions || [],
    });
  } catch (error: any) {
    console.error('Fetch roles error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch roles' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser || !isExactSuperAdminUser(currentUser)) {
      return NextResponse.json(
        { success: false, error: 'Access Denied: Only Super Administrators can create new roles.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { name, slug, description, permissions, menuAccess } = body;


    if (!name || !name.trim()) {
      return NextResponse.json({ success: false, error: 'Role name is required.' }, { status: 400 });
    }

    const cleanName = name.trim();
    let baseSlug = (slug || cleanName)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');

    if (!baseSlug) baseSlug = 'role-' + Date.now().toString(36);

    // Reserved-name guard: a new role may not be named (or slugged)
    // as, or containing, "Super Admin" — only the seeded Super Admin
    // role itself carries that name.
    if (isReservedSuperAdminName(cleanName) || isReservedSuperAdminName(baseSlug)) {
      return NextResponse.json(
        { success: false, error: 'Role name is reserved: a role name or slug cannot be or contain "Super Admin". Choose a different name.' },
        { status: 400 }
      );
    }

    // Check existing role name or slug
    const existing = await queryOne<any>(
      `SELECT id FROM roles WHERE LOWER(name) = ? OR LOWER(slug) = ? LIMIT 1`,
      [cleanName.toLowerCase(), baseSlug.toLowerCase()]
    );

    if (existing) {
      return NextResponse.json({ success: false, error: 'A role with this name or slug already exists.' }, { status: 409 });
    }

    // RBAC menu selection: only ticked menus, stored as JSON hrefs.
    // Unknown hrefs are dropped; no selection sent = unrestricted
    // (legacy behaviour for API callers that do not send the field).
    const hasMenuAccessColumn = await ensureRoleMenuAccessColumn().catch(() => false);
    let menuAccessValue: string | null = null;
    if (menuAccess !== undefined && menuAccess !== null) {
      if (!hasMenuAccessColumn) {
        return NextResponse.json(
          { success: false, error: 'Menu access column is not ready. Run .\\scripts\\run-sql.ps1 scripts\\add-role-menu-access.sql as postgres, restart, then create the role again.' },
          { status: 503 }
        );
      }
      const selected = (expandMenuAccess(parseMenuAccess(menuAccess)) || []).filter((href) => ALL_MENU_HREFS.includes(href) && !href.startsWith('/admin/edit'));
      menuAccessValue = serializeMenuAccess(selected);
    }

    // Insert new role
    const res = hasMenuAccessColumn
      ? await query<any>(
          `INSERT INTO roles (name, slug, description, is_system, menu_access) VALUES (?, ?, ?, 0, ?)`,
          [cleanName, baseSlug, description ? description.trim() : `Custom role: ${cleanName}`, menuAccessValue]
        )
      : await query<any>(
          `INSERT INTO roles (name, slug, description, is_system) VALUES (?, ?, ?, 0)`,
          [cleanName, baseSlug, description ? description.trim() : `Custom role: ${cleanName}`]
        );

    const newRoleId = (res as any).insertId;

    // Optional: assign selected or default permissions
    if (permissions && Array.isArray(permissions) && permissions.length > 0) {
      for (const permId of permissions) {
        await query(`INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?) ON CONFLICT DO NOTHING`, [newRoleId, permId]);
      }
    } else {
      // Default basic read permissions if available
      const basicPerms = await query<any[]>(`SELECT id FROM permissions WHERE action IN ('view', 'read') LIMIT 5`);
      for (const p of basicPerms) {
        await query(`INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?) ON CONFLICT DO NOTHING`, [newRoleId, p.id]);
      }
    }

    await logAudit({
      module: 'roles',
      action: 'create_role',
      recordId: newRoleId,
      newData: { name: cleanName, slug: baseSlug, description, menuAccess: menuAccessValue },
    });

    const newRole = await queryOne<any>(`SELECT * FROM roles WHERE id = ?`, [newRoleId]);

    return NextResponse.json({
      success: true,
      message: 'Role created successfully',
      role: newRole,
    });
  } catch (error: any) {
    console.error('Create role error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to create role' }, { status: 500 });
  }
}

/**
 * Edit a role: name, description and RBAC menu access selection.
 * Super Admin only. The Super Admin role itself can never be
 * restricted (menu_access forced back to NULL = all access).
 * menuAccess: array of menu hrefs = only those menus;
 *             null = unrestricted (all menus).
 */
export async function PATCH(req: NextRequest) {
  try {
    const currentUser = await getCurrentUser();
    if (!currentUser || !isExactSuperAdminUser(currentUser)) {
      return NextResponse.json(
        { success: false, error: 'Access Denied: Only Super Administrators can edit roles.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { id, name, description, menuAccess } = body;
    if (!id) {
      return NextResponse.json({ success: false, error: 'Role id is required.' }, { status: 400 });
    }

    const role = await queryOne<any>(`SELECT * FROM roles WHERE id = ?`, [id]);
    if (!role) {
      return NextResponse.json({ success: false, error: 'Role not found.' }, { status: 404 });
    }

    const hasMenuAccessColumn = await ensureRoleMenuAccessColumn().catch(() => false);
    if (menuAccess !== undefined && !hasMenuAccessColumn) {
      return NextResponse.json(
        { success: false, error: 'Menu access column is not ready. Run .\\scripts\\run-sql.ps1 scripts\\add-role-menu-access.sql as postgres, restart, then save again.' },
        { status: 503 }
      );
    }

    // Exact match only: a role merely named e.g. "Super Admin
    // Assistant" is NOT the Super Admin role, so its menu access
    // can be restricted like any other role.
    const isSuperRole = isExactSuperAdminRole(role);

    const sets: string[] = [];
    const params: any[] = [];
    if (name !== undefined) {
      if (!String(name).trim()) {
        return NextResponse.json({ success: false, error: 'Role name is required.' }, { status: 400 });
      }
      const newName = String(name).trim();
      const renamed = normalizeRoleName(newName) !== normalizeRoleName(role.name);
      if (renamed) {
        // Rename guards: the Super Admin role itself cannot be
        // renamed away, and no other role can be renamed into a
        // name that is or contains "Super Admin" (which would hand
        // its users Super Admin power by name).
        if (isSuperRole) {
          return NextResponse.json(
            { success: false, error: 'Access Denied: The Super Admin role cannot be renamed.' },
            { status: 403 }
          );
        }
        if (isReservedSuperAdminName(newName)) {
          return NextResponse.json(
            { success: false, error: 'Role name is reserved: a role cannot be renamed to a name that is or contains "Super Admin". Choose a different name.' },
            { status: 400 }
          );
        }
        // No duplicate names either (POST already checks this;
        // PATCH previously let a role be renamed onto an existing
        // role's name, e.g. "Admin").
        const others = await query<any[]>(`SELECT id, name FROM roles WHERE id <> ?`, [id]);
        if ((others || []).some((other) => normalizeRoleName(other.name) === normalizeRoleName(newName))) {
          return NextResponse.json(
            { success: false, error: 'A role with this name already exists.' },
            { status: 409 }
          );
        }
      }
      sets.push('name = ?');
      params.push(newName);
    }
    if (description !== undefined) {
      sets.push('description = ?');
      params.push(description ? String(description).trim() : null);
    }
    let menuAccessValue: string | null | undefined;
    if (menuAccess !== undefined) {
      if (isSuperRole || menuAccess === null) {
        menuAccessValue = null;
      } else {
        const selected = (expandMenuAccess(parseMenuAccess(menuAccess)) || []).filter((href) =>
          ALL_MENU_HREFS.includes(href) && !href.startsWith('/admin/edit')
        );
        menuAccessValue = serializeMenuAccess(selected);
      }
      sets.push('menu_access = ?');
      params.push(menuAccessValue);
    }
    if (sets.length === 0) {
      return NextResponse.json({ success: false, error: 'Nothing to update.' }, { status: 400 });
    }

    await query(`UPDATE roles SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);

    await logAudit({
      module: 'roles',
      action: 'update_role',
      recordId: id,
      newData: { name, description, menuAccess: menuAccessValue },
    });

    const updated = await queryOne<any>(`SELECT * FROM roles WHERE id = ?`, [id]);
    return NextResponse.json({ success: true, message: 'Role updated successfully', role: updated });
  } catch (error: any) {
    console.error('Update role error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Failed to update role' }, { status: 500 });
  }
}
