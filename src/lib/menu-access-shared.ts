/**
 * RBAC menu access (pure logic, shared by sidebar, admin shell gate,
 * roles API and tests).
 *
 * Stored on roles.menu_access as a JSON array of admin menu hrefs
 * (e.g. ["/admin/products", "/admin/pos"]).
 *   NULL / missing / unparseable -> unrestricted (all menus). This is
 *     the default for every existing role, so nobody gets locked out
 *     when the feature ships.
 *   JSON array (possibly empty) -> only those menus. A new role gets
 *     exactly what the admin ticked in the role modal, nothing more.
 * Super Admin always has all access regardless of the stored value.
 */

/** Parse the stored value. Returns null for "all access". */
export function parseMenuAccess(value: unknown): string[] | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === 'string' && v.startsWith('/admin'));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parseMenuAccess(parsed);
    } catch {
      return null;
    }
    return null;
  }
  return null;
}

/**
 * Expand a stored selection for checks: the old combined Approvals
 * tick (/admin/approvals) now grants both split sections, Purchase
 * Approvals and Transfer Approvals. The legacy href itself is dropped
 * so counts/selections only ever show real current menus.
 */
export function expandMenuAccess(access: string[] | null): string[] | null {
  if (access === null) return null;
  const out = new Set(access);
  if (out.delete('/admin/approvals')) {
    out.add('/admin/approvals/purchase');
    out.add('/admin/approvals/transfer');
  }
  return [...out];
}

/** Serialize a selection for storage (deduped, sorted). */
export function serializeMenuAccess(hrefs: Iterable<string>): string {
  return JSON.stringify([...new Set(hrefs)].sort());
}

/**
 * The menu href that governs a pathname: the longest menu href that is
 * the pathname itself or a path-segment prefix of it. The dashboard
 * href "/admin" only governs "/admin" exactly, so it never swallows
 * every admin page. Returns null when no menu entry covers the path.
 */
export function governingMenuHref(pathname: string, allHrefs: string[]): string | null {
  const path = pathname.split('?')[0].replace(/\/+$/, '') || '/admin';
  let best: string | null = null;
  for (const href of allHrefs) {
    if (href === '/admin') {
      if (path === '/admin' && (!best || href.length > best.length)) best = href;
      continue;
    }
    if (path === href || path.startsWith(href + '/')) {
      if (!best || href.length > best.length) best = href;
    }
  }
  return best;
}

/**
 * Can this role open this admin path?
 * Unrestricted (null) and Super Admin: always. Restricted: only when
 * the governing menu href was ticked; paths no menu covers are denied.
 */
export function isAdminPathAllowed(
  menuAccess: unknown,
  pathname: string,
  allHrefs: string[],
  isSuperAdmin = false
): boolean {
  if (isSuperAdmin) return true;
  const access = expandMenuAccess(parseMenuAccess(menuAccess));
  if (access === null) return true;
  const governing = governingMenuHref(pathname, allHrefs);
  if (!governing) return false;
  return access.includes(governing);
}

/** First ticked menu href (for "go to your first allowed page" links). */
export function firstAllowedHref(menuAccess: unknown, allHrefs: string[]): string | null {
  const access = expandMenuAccess(parseMenuAccess(menuAccess));
  if (access === null) return '/admin';
  return allHrefs.find((href) => access.includes(href)) || null;
}

/**
 * Toggle a whole subtree (parent href + descendant hrefs) in a
 * selection set. Returns a new set; the input is not mutated.
 */
export function toggleMenuSubtree(
  selected: ReadonlySet<string>,
  subtreeHrefs: string[],
  on: boolean
): Set<string> {
  const next = new Set(selected);
  for (const href of subtreeHrefs) {
    if (on) next.add(href);
    else next.delete(href);
  }
  return next;
}

/** Checkbox state for a subtree: all / some / none ticked. */
export function subtreeCheckState(
  selected: ReadonlySet<string>,
  subtreeHrefs: string[]
): 'all' | 'some' | 'none' {
  if (subtreeHrefs.length === 0) return 'none';
  const ticked = subtreeHrefs.filter((href) => selected.has(href)).length;
  if (ticked === 0) return 'none';
  if (ticked === subtreeHrefs.length) return 'all';
  return 'some';
}
