import React from 'react';
import { headers } from 'next/headers';
import AdminLayoutClient from './AdminLayoutClient';
import { MenuAccessDenied } from '@/components/admin/MenuAccessGate';
import { getCurrentUser } from '@/lib/auth';
import { canAccessAdminPage } from '@/lib/menu-api-access';
import { ALL_MENU_HREFS } from '@/components/layout/menu';

/**
 * Server-side RBAC menu gate for every admin page (direct URL entry).
 *
 * The client shell hides unticked sections, but a role with an empty
 * menu_access ([]) could still open e.g. /admin/expenses directly and
 * the server-rendered page (dashboard/inventory/reports data in the
 * RSC payload) would be delivered before the shell hid it. Here the
 * page element is not rendered at all unless the role may open this
 * path: NULL menu_access = all menus, [] = none, Super Admin
 * bypasses, Admin bypasses Approvals/Edit only (see
 * src/lib/menu-api-access.ts). Middleware stamps the real pathname;
 * soft navigation within the admin is additionally gated by
 * AdminShell (client) and the API guards (data).
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [headerStore, user] = await Promise.all([
    headers().catch(() => null),
    getCurrentUser().catch(() => null),
  ]);
  const pathname = headerStore?.get('x-corenix-pathname') || '/admin';

  if (!user || !canAccessAdminPage(user, pathname, ALL_MENU_HREFS)) {
    // No staff session: the client layout redirects to login. Denied
    // menu: show the no-access message. Either way `children` (the
    // page and its server data) is never rendered.
    return (
      <AdminLayoutClient>
        <MenuAccessDenied user={user} />
      </AdminLayoutClient>
    );
  }

  return <AdminLayoutClient>{children}</AdminLayoutClient>;
}
