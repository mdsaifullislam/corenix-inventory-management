'use client';

import React, { useState, useEffect } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';

const fmtDate = (v: any) => (v ? new Date(v).toLocaleString() : '—');
const fmtMoney = (v: any) => (v == null ? '—' : `৳${Number(v).toLocaleString('en-IN')}`);
const label = (v: any) => String(v || '').replaceAll('_', ' ');

export type ApprovalsSectionKind = 'purchase' | 'transfer' | 'sales' | 'users' | 'all';

const SECTION_META: Record<ApprovalsSectionKind, { title: string; tick: string; empty: string }> = {
  purchase: {
    title: 'Purchase Approvals',
    tick: 'Approvals → Purchase Approvals',
    empty: 'No purchase is waiting for approval.',
  },
  transfer: {
    title: 'Transfer Approvals',
    tick: 'Approvals → Transfer Approvals',
    empty: 'No transfer is waiting for approval.',
  },
  sales: {
    title: 'Sales Approvals',
    tick: 'Approvals → Sales Approvals',
    empty: 'No sale is waiting for approval.',
  },
  users: {
    title: 'Users Approvals',
    tick: 'Approvals → Users Approvals',
    empty: 'No new user is waiting for approval.',
  },
  all: {
    title: 'Approvals',
    tick: 'Approvals → Purchase Approvals / Transfer Approvals',
    empty: '{meta.empty}',
  },
};

/**
 * One approvals section. Purchase = partner purchases + POs + operator
 * change requests; Transfer = stock transfers; all = combined legacy
 * page (only sections the approver is ticked for are returned).
 */
export default function ApprovalsSection({ section = 'all' }: { section?: ApprovalsSectionKind }) {
  const meta = SECTION_META[section];
  const [requests, setRequests] = useState<any[]>([]);
  const [pending, setPending] = useState<any[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [loadError, setLoadError] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState('');
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending');
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  useEffect(() => { fetchRequests(); }, []);

  const fetchRequests = async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/admin/approvals${section === 'all' ? '' : `?section=${section}`}`);
      const data = await res.json();
      if (data.success) {
        setRequests(data.requests || []);
        setPending(data.pending || []);
        setHistory(data.history || []);
        setLoadError('');
      } else setLoadError(data.error || 'Could not load approvals.');
    } catch { setLoadError('Could not reach the server.'); }
    finally { setLoading(false); }
  };

  const decide = async (body: any, key: string) => {
    setActionLoading(key); setActionError('');
    try {
      const res = await fetch('/api/admin/approvals', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json();
      if (data.success) fetchRequests();
      else setActionError(data.error || 'Could not process approval.');
    } catch { setActionError('Could not reach the server.'); }
    finally { setActionLoading(null); }
  };

  const handleRecordDecision = (item: any, action: 'approve' | 'reject') => {
    const key = `${item.kind}-${item.id}`;
    const note = (notes[key] || '').trim();
    if (action === 'reject' && !note) { setActionError('Write a reason for rejecting first.'); return; }
    decide({ kind: item.kind, id: item.id, action, note }, key);
  };

  const parseJson = (str: any) => {
    if (!str) return {};
    if (typeof str === 'object') return str;
    try { return JSON.parse(str); } catch { return { raw: str }; }
  };

  const filtered = requests.filter((r) => statusFilter === 'all' || r.status === statusFilter);
  const counts = {
    pending: requests.filter((r) => r.status === 'pending').length,
    approved: requests.filter((r) => r.status === 'approved').length,
    rejected: requests.filter((r) => r.status === 'rejected').length,
  };

  const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';
  const td = 'px-3 py-2 align-top';
  const btn = 'h-8 shrink-0 rounded-md px-3 text-xs font-semibold disabled:opacity-50';

  return (
    <div className="flex h-[calc(100dvh-112px)] min-h-[420px] flex-col gap-3">
      {/* Slim header */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="text-lg font-bold text-slate-900 dark:text-white">{meta.title}</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {pending.length} waiting{section === 'purchase' || section === 'all' ? ` · ${counts.pending} operator pending · ${counts.approved} approved · ${counts.rejected} rejected` : ''}
          <span className="hidden lg:inline"> · Stock moves only after approval. Approvers: Users &amp; Staff RBAC → Role → Menu Access (tick {meta.tick}).</span>
        </p>
        <button onClick={fetchRequests} className="ml-auto flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {loadError && <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">{loadError}</div>}
      {actionError && <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">{actionError}</div>}

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
        {/* Waiting */}
        <section>
          <h2 className="mb-1.5 text-sm font-bold text-slate-900 dark:text-white">Waiting for approval ({pending.length})</h2>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-navy-900">
            <table className="w-full min-w-[980px] text-sm">
              <thead className="sticky top-0 bg-slate-50 dark:bg-navy-950">
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className={th}>Request</th><th className={th}>Location</th><th className={th}>Products</th>
                  <th className={`${th} text-right`}>Total</th><th className={th}>Requested by</th><th className={th}>Decision</th>
                </tr>
              </thead>
              <tbody>
                {pending.length === 0 ? (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-slate-500">{meta.empty}</td></tr>
                ) : pending.map((item) => {
                  const key = `${item.kind}-${item.id}`;
                  const busy = actionLoading === key;
                  return (
                    <tr key={key} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                      <td className={td}>
                        <div className="font-semibold text-slate-900 dark:text-white">{item.title}</div>
                        <div className="text-xs text-slate-500">{item.reference} · <span className="capitalize">{label(item.kind)}</span></div>
                      </td>
                      <td className={`${td} whitespace-nowrap font-medium`}>{item.location || '—'}</td>
                      <td className={td}>
                        {(item.lines || []).map((l: any, i: number) => (
                          <div key={i} className="leading-snug">
                            {l.name} <span className="text-slate-500">×{l.quantity}</span>
                            {l.serials && <span className="block text-[11px] text-slate-400">{l.serials}</span>}
                            {l.detail && <span className="block text-[11px] text-slate-500">{l.detail}</span>}
                          </div>
                        ))}
                      </td>
                      <td className={`${td} whitespace-nowrap text-right font-semibold tabular-nums`}>{fmtMoney(item.total)}</td>
                      <td className={`${td} whitespace-nowrap`}>
                        <div>{item.requested_by_name || 'Staff'}{item.requested_by_role ? <span className="text-slate-500"> ({item.requested_by_role})</span> : null}</div>
                        <div className="text-xs text-slate-500">{fmtDate(item.created_at)}</div>
                      </td>
                      <td className={td}>
                        {item.can_review ? (
                          <div className="flex items-center gap-1.5">
                            <input value={notes[key] || ''} onChange={(e) => setNotes((n) => ({ ...n, [key]: e.target.value }))}
                              placeholder="Note (required to reject)"
                              className="h-8 w-44 rounded-md border border-slate-200 px-2 text-xs dark:border-slate-800 dark:bg-navy-950" />
                            <button disabled={busy} onClick={() => handleRecordDecision(item, 'reject')} className={`${btn} border border-rose-200 text-rose-600 dark:border-rose-900`}>Reject</button>
                            <button disabled={busy} onClick={() => handleRecordDecision(item, 'approve')} className={`${btn} bg-emerald-600 text-white`}>Approve</button>
                          </div>
                        ) : <span className="text-xs text-slate-500">Your own request — another approver must decide.</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* History */}
        {history.length > 0 && (
          <section>
            <h2 className="mb-1.5 text-sm font-bold text-slate-900 dark:text-white">Approval history</h2>
            <div className="max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-navy-900">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="sticky top-0 bg-slate-50 dark:bg-navy-950">
                  <tr className="border-b border-slate-200 dark:border-slate-800">
                    <th className={th}>Date</th><th className={th}>Reference</th><th className={th}>Type</th>
                    <th className={th}>Decision</th><th className={th}>By</th><th className={th}>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h: any) => (
                    <tr key={h.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                      <td className={`${td} whitespace-nowrap text-slate-500`}>{fmtDate(h.created_at)}</td>
                      <td className={`${td} font-medium`}>{h.reference || `#${h.record_id}`}</td>
                      <td className={`${td} capitalize`}>{label(h.kind)}</td>
                      <td className={`${td} capitalize`}>{label(h.action)}</td>
                      <td className={td}>{h.actor_name || '—'}</td>
                      <td className={`${td} text-slate-500`}>{h.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Legacy operator change requests — under Purchase Approvals */}
        {(section === 'purchase' || section === 'all') && (
        <section>
          <div className="mb-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">Operator change requests</h2>
            <div className="flex gap-3 text-xs font-semibold">
              {(['pending', 'approved', 'rejected', 'all'] as const).map((s) => (
                <button key={s} onClick={() => setStatusFilter(s)}
                  className={`border-b-2 pb-0.5 capitalize ${statusFilter === s ? 'border-emerald-600 text-slate-900 dark:text-white' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>
                  {s} ({s === 'all' ? requests.length : counts[s]})
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-navy-900">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="sticky top-0 bg-slate-50 dark:bg-navy-950">
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className={th}>Request</th><th className={th}>Submitted by</th><th className={th}>Status</th>
                  <th className={th}>Change</th><th className={th}>Decision</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-sm text-slate-500">No {statusFilter === 'all' ? '' : statusFilter} operator requests.</td></tr>
                ) : filtered.map((req) => {
                  const oldVal = parseJson(req.old_value_json);
                  const newVal = parseJson(req.new_value_json);
                  const busy = actionLoading === `op-${req.id}`;
                  return (
                    <tr key={req.id} className="border-b border-slate-100 align-top last:border-0 dark:border-slate-800">
                      <td className={td}>
                        <div className="font-semibold capitalize text-slate-900 dark:text-white">{label(req.action_type)}</div>
                        <div className="text-xs text-slate-500">#{req.id} · {req.module} #{req.record_id}</div>
                      </td>
                      <td className={`${td} whitespace-nowrap`}>
                        <div>{req.requester_name} <span className="text-slate-500">({req.requester_role})</span></div>
                        <div className="text-xs text-slate-500">{fmtDate(req.created_at)}</div>
                      </td>
                      <td className={`${td} capitalize ${req.status === 'approved' ? 'text-emerald-600' : req.status === 'rejected' ? 'text-rose-600' : 'text-amber-600'}`}>{req.status}</td>
                      <td className={td}>
                        {req.action_type === 'product_delete' && (
                          <p className="mb-1 flex items-start gap-1.5 text-xs text-rose-600">
                            <Trash2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>Approving permanently deletes <strong>{newVal.name || `product #${req.record_id}`}</strong>{newVal.redirect_to ? <> → <span className="font-mono">{newVal.redirect_to}</span></> : ''}.</span>
                          </p>
                        )}
                        {req.reason && <p className="text-xs text-slate-600 dark:text-slate-300">Reason: “{req.reason}”</p>}
                        {req.review_notes && <p className="text-xs text-slate-500">Review note: {req.review_notes}</p>}
                        <details className="mt-1">
                          <summary className="cursor-pointer text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">View change</summary>
                          <div className="mt-1.5 grid gap-2 font-mono text-[11px] lg:grid-cols-2">
                            <div><span className="font-sans font-semibold text-rose-600">Current</span><pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-2 dark:bg-navy-950">{JSON.stringify(oldVal, null, 2)}</pre></div>
                            <div><span className="font-sans font-semibold text-emerald-600">Proposed</span><pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-2 dark:bg-navy-950">{JSON.stringify(newVal, null, 2)}</pre></div>
                          </div>
                        </details>
                      </td>
                      <td className={td}>
                        {req.status === 'pending' ? (
                          <div className="flex gap-1.5">
                            <button disabled={busy} onClick={() => decide({ id: req.id, action: 'reject' }, `op-${req.id}`)} className={`${btn} border border-rose-200 text-rose-600 dark:border-rose-900`}>Reject</button>
                            <button disabled={busy} onClick={() => decide({ id: req.id, action: 'approve' }, `op-${req.id}`)} className={`${btn} bg-emerald-600 text-white`}>Approve</button>
                          </div>
                        ) : <span className="text-xs text-slate-400">—</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
        )}
      </div>
    </div>
  );
}
