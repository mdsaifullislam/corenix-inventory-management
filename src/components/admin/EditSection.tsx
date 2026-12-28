'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Pencil, RefreshCw, Search } from 'lucide-react';
import { EditRecordModal } from '@/components/admin/lazy-admin';
import type { EditKind } from '@/components/admin/EditRecordModal';
import { isApprovalExemptAdmin } from '@/lib/approvals-shared';
import { fetchAuthSession } from '@/lib/auth-session-client';

export type EditSectionKey = 'purchases' | 'sales' | 'transfers' | 'users' | 'products';

interface EditRow {
  key: string;
  id: number;
  kind?: EditKind;
  source?: 'partner' | 'pos';
  title: string;
  detail: string;
  amount?: number | null;
  status?: string;
  date?: string;
  searchText: string;
  /** Products edit on their own page instead of the modal. */
  editHref?: string;
}

const TITLES: Record<EditSectionKey, { title: string; hint: string; placeholder: string }> = {
  purchases: { title: 'Edit Purchases', hint: 'Purchase invoices from partner houses. Admin edit applies immediately.', placeholder: 'Search invoice, house…' },
  sales: { title: 'Edit Sales', hint: 'POS sales and sell-to-house invoices. Admin edit applies immediately.', placeholder: 'Search invoice, customer, house…' },
  transfers: { title: 'Edit Transfers', hint: 'Stock transfers between branches. Branch/quantity only while pending approval.', placeholder: 'Search transfer no, branch…' },
  users: { title: 'Edit Users', hint: 'Staff users — name, phone, role, branch. Admin edit applies immediately.', placeholder: 'Search name, email, role…' },
  products: { title: 'Edit Products', hint: 'Opens the full product edit page.', placeholder: 'Search product name, SKU, model…' },
};

const tk = (n: any) => '৳' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const fmtDate = (d: any) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

async function getJson(url: string) {
  const res = await fetch(url, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  // Some list APIs (e.g. /api/products?fields=list) return their payload
  // directly — { products, total, … } with no `success` flag. Only an HTTP
  // error or an explicit success:false is a failure.
  if (!res.ok || data.success === false) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

type Options = Record<string, { value: any; label: string }[]>;

async function loadSection(
  section: EditSectionKey,
  query: string
): Promise<{ rows: EditRow[]; options: Options }> {
  if (section === 'purchases') {
    const [inv, houses] = await Promise.all([
      getJson('/api/admin/purchases/other-house'),
      getJson('/api/admin/partner-houses').catch(() => ({ houses: [] })),
    ]);
    const branches = inv.branches || [];
    const branchName = (id: any) => branches.find((b: any) => b.id === id)?.name || '';
    return {
      options: {
        branchId: branches.map((b: any) => ({ value: b.id, label: b.name })),
        houseName: (houses.houses || []).map((h: any) => ({ value: h.name, label: h.name })),
      },
      rows: (inv.invoices || []).map((i: any) => ({
        key: `purchase-${i.id}`,
        id: i.id,
        kind: 'edit_purchase' as EditKind,
        source: 'partner' as const,
        title: i.invoice_no,
        detail: [i.house_name, branchName(i.branch_id), `${i.line_count ?? i.lines?.length ?? 0} product(s)`]
          .filter(Boolean).join(' · '),
        amount: Number(i.total_amount || 0),
        status: i.approval_status === 'pending' ? 'Pending approval' : i.payment_status,
        date: i.created_at,
        searchText: `${i.invoice_no} ${i.house_name} ${branchName(i.branch_id)}`.toLowerCase(),
      })),
    };
  }

  if (section === 'sales') {
    const [orders, inv, houses] = await Promise.all([
      getJson('/api/admin/orders'),
      getJson('/api/admin/purchases/other-house/sales'),
      getJson('/api/admin/partner-houses').catch(() => ({ houses: [] })),
    ]);
    const branches = inv.branches || [];
    const branchName = (id: any) => branches.find((b: any) => b.id === id)?.name || '';
    const posRows: EditRow[] = (orders.orders || [])
      .filter((o: any) => !o.order_type || o.order_type === 'pos')
      .map((o: any) => ({
        key: `pos-${o.id}`,
        id: o.id,
        kind: 'edit_sale' as EditKind,
        source: 'pos' as const,
        title: o.order_number || `#${o.id}`,
        detail: ['POS sale', o.customer_name || 'Walk-in Customer', o.branch_name].filter(Boolean).join(' · '),
        amount: Number(o.total_amount || 0),
        status: o.approval_status === 'pending' ? 'Pending approval' : o.order_status || o.payment_status,
        date: o.created_at,
        searchText: `${o.order_number || ''} ${o.customer_name || ''} pos`.toLowerCase(),
      }));
    const houseRows: EditRow[] = (inv.invoices || []).map((i: any) => ({
      key: `house-sale-${i.id}`,
      id: i.id,
      kind: 'edit_sale' as EditKind,
      source: 'partner' as const,
      title: i.invoice_no,
      detail: ['Sell to house', i.house_name, branchName(i.branch_id)].filter(Boolean).join(' · '),
      amount: Number(i.total_amount || 0),
      status: i.approval_status === 'pending' ? 'Pending approval' : i.payment_status,
      date: i.created_at,
      searchText: `${i.invoice_no} ${i.house_name} sell to house`.toLowerCase(),
    }));
    const rows = [...posRows, ...houseRows].sort(
      (a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime()
    );
    return {
      options: {
        branchId: branches.map((b: any) => ({ value: b.id, label: b.name })),
        houseName: (houses.houses || []).map((h: any) => ({ value: h.name, label: h.name })),
      },
      rows,
    };
  }

  if (section === 'transfers') {
    const [tr, br] = await Promise.all([
      getJson('/api/admin/transfers?status=all&search='),
      getJson('/api/admin/branches').catch(() => ({ branches: [] })),
    ]);
    const branches = br.branches || [];
    return {
      options: {
        fromBranchId: branches.map((b: any) => ({ value: b.id, label: b.name })),
        toBranchId: branches.map((b: any) => ({ value: b.id, label: b.name })),
      },
      rows: (tr.transfers || []).map((t: any) => ({
        key: `transfer-${t.id}`,
        id: t.id,
        kind: 'edit_transfer' as EditKind,
        title: t.transfer_number,
        detail: `${t.from_branch_name || ''} → ${t.to_branch_name || ''} · ${t.total_quantity ?? t.item_count ?? 0} pc`,
        status: t.approval_status === 'pending' ? 'Pending approval' : String(t.status || '').replace('_', ' '),
        date: t.created_at,
        searchText: `${t.transfer_number} ${t.from_branch_name || ''} ${t.to_branch_name || ''}`.toLowerCase(),
      })),
    };
  }

  if (section === 'users') {
    const data = await getJson('/api/admin/users');
    return {
      options: {
        roleId: (data.roles || []).map((r: any) => ({ value: r.id, label: r.name })),
        branchId: (data.branches || []).map((b: any) => ({ value: b.id, label: b.name })),
      },
      rows: (data.users || []).map((u: any) => ({
        key: `user-${u.id}`,
        id: u.id,
        kind: 'edit_user' as EditKind,
        title: u.name,
        detail: [u.email, u.role_name, u.branch_name].filter(Boolean).join(' · '),
        status: u.approval_status === 'pending' ? 'Pending approval' : u.status,
        date: u.created_at,
        searchText: `${u.name} ${u.email || ''} ${u.role_name || ''}`.toLowerCase(),
      })),
    };
  }

  // products — server search, edit on the product page
  const params = new URLSearchParams({ fields: 'list', page: '1', limit: '50' });
  if (query.trim()) params.set('q', query.trim());
  const data = await getJson(`/api/products?${params.toString()}`);
  return {
    options: {},
    rows: (data.products || []).map((p: any) => ({
      key: `product-${p.id}`,
      id: p.id,
      title: p.name,
      detail: [p.sku, p.brand_name || p.brand, p.stock_status].filter(Boolean).join(' · '),
      amount: p.selling_price != null ? Number(p.selling_price) : null,
      status: p.stock_status,
      date: p.updated_at || p.created_at,
      searchText: `${p.name} ${p.sku || ''}`.toLowerCase(),
      editHref: `/admin/products/${p.id}/edit`,
    })),
  };
}

export default function EditSection({ section }: { section: EditSectionKey }) {
  const meta = TITLES[section];
  const [rows, setRows] = useState<EditRow[]>([]);
  const [options, setOptions] = useState<Options>({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [editRow, setEditRow] = useState<EditRow | null>(null);
  const searchRef = useRef('');

  const load = useCallback(
    async (query: string) => {
      setLoading(true);
      setError('');
      try {
        const { rows: next, options: opts } = await loadSection(section, query);
        setRows(next);
        setOptions(opts);
      } catch (e: any) {
        setError(e?.message || 'Could not load records.');
        setRows([]);
      } finally {
        setLoading(false);
      }
    },
    [section]
  );

  useEffect(() => {
    fetchAuthSession()
      .then((d) => setIsAdmin(isApprovalExemptAdmin(d.user)))
      .catch(() => setIsAdmin(false));
    load('');
  }, [load]);

  // Products search on the server (catalogue is large); the rest filter here.
  useEffect(() => {
    if (section !== 'products') return;
    searchRef.current = search;
    const timer = setTimeout(() => {
      if (searchRef.current === search) load(search);
    }, 300);
    return () => clearTimeout(timer);
  }, [section, search, load]);

  const visible = useMemo(() => {
    if (section === 'products') return rows;
    const q = search.trim().toLowerCase();
    return q ? rows.filter((r) => r.searchText.includes(q)) : rows;
  }, [rows, search, section]);

  if (isAdmin === false) {
    return (
      <div className="mx-auto max-w-md rounded-lg border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-navy-900">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Only admin can edit</h2>
        <p className="mt-2 text-sm text-slate-500">The Edit section is for Admin / Super Admin only.</p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">{meta.title}</h1>
          <p className="text-xs text-slate-500">{meta.hint}</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <label className="relative">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={meta.placeholder}
              className="h-9 w-64 rounded-md border border-slate-200 bg-white pl-8 pr-2 text-sm dark:border-slate-800 dark:bg-navy-950"
            />
          </label>
          <button
            onClick={() => load(section === 'products' ? search : '')}
            className="flex h-9 items-center gap-1.5 rounded-md border border-slate-200 px-3 text-sm font-semibold dark:border-slate-800"
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-navy-900">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500 dark:bg-navy-950">
            <tr>
              <th className="px-3 py-2 font-semibold">Record</th>
              <th className="px-3 py-2 font-semibold">Details</th>
              <th className="px-3 py-2 text-right font-semibold">Amount</th>
              <th className="px-3 py-2 font-semibold">Status</th>
              <th className="px-3 py-2 font-semibold">Date</th>
              <th className="px-3 py-2 text-right font-semibold">Edit</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.key} className="border-t border-slate-100 dark:border-slate-800/60">
                <td className="whitespace-nowrap px-3 py-2 font-semibold text-slate-800 dark:text-slate-100">{row.title}</td>
                <td className="max-w-[420px] truncate px-3 py-2 text-slate-600 dark:text-slate-300" title={row.detail}>{row.detail}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                  {row.amount != null ? tk(row.amount) : '—'}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-300">{row.status || '—'}</td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-500">{fmtDate(row.date)}</td>
                <td className="px-3 py-2 text-right">
                  {row.editHref ? (
                    <Link
                      href={row.editHref}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      <Pencil size={13} /> Edit
                    </Link>
                  ) : (
                    <button
                      onClick={() => setEditRow(row)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      <Pencil size={13} /> Edit
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!loading && visible.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-10 text-center text-slate-500">
                  {search ? 'No records match your search.' : 'No records yet.'}
                </td>
              </tr>
            )}
            {loading && (
              <tr>
                <td colSpan={6} className="px-3 py-10 text-center text-slate-500">Loading…</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {visible.length} record(s){section === 'products' ? ' shown (first 50 — search to narrow)' : ''}
      </p>

      {editRow?.kind && (
        <EditRecordModal
          kind={editRow.kind}
          source={editRow.source}
          recordId={editRow.id}
          options={options}
          onClose={() => setEditRow(null)}
          onSaved={() => load(section === 'products' ? search : '')}
        />
      )}
    </div>
  );
}
