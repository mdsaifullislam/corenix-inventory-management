import React from 'react';
import Link from 'next/link';
import { getCurrentUser } from '@/lib/auth';
import { canAccessMenuHrefs } from '@/lib/menu-api-access';
import { firstAllowedHref } from '@/lib/menu-access-shared';
import { ALL_MENU_HREFS } from '@/components/layout/menu';

/**
 * Server-side RBAC menu gate for admin pages that load data in a
 * server component (dashboard, inventory, visitors, …). AdminShell
 * already hides unticked sections client-side, but the RSC payload
 * would still carry the page's data — so these pages check BEFORE
 * querying and render this instead:
 *
 *   const denied = await menuAccessDenied(['/admin/visitors']);
 *   if (denied) return denied;
 *
 * NULL menu_access = unrestricted, [] = no access, Super Admin
 * bypasses (Admin: approvals/edit only, via canAccessMenuHrefs).
 * Returns null when access is allowed.
 */
export async function menuAccessDenied(
  hrefs: readonly string[]
): Promise<React.ReactElement | null> {
  const user = await getCurrentUser().catch(() => null);
  if (user && canAccessMenuHrefs(user, hrefs)) return null;
  return <MenuAccessDenied user={user} />;
}

export function MenuAccessDenied({
  user,
}: {
  user: { role_name?: string; menu_access?: string | string[] | null } | null;
}) {
  const first = user ? firstAllowedHref(user.menu_access, ALL_MENU_HREFS) : null;
  return (
    <div className="mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm dark:border-slate-800 dark:bg-navy-900">
      <h2 className="text-base font-bold text-slate-900 dark:text-white">
        No access to this section
      </h2>
      <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
        Your role ({user?.role_name || 'Staff'}) does not include this menu. Ask the Super
        Admin to tick it in Users &amp; Staff RBAC → Role → Menu Access.
      </p>
      {first && (
        <Link
          href={first}
          className="mt-4 inline-block rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
        >
          Go to my first allowed page
        </Link>
      )}
    </div>
  );
}
