'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Wrench, Search, ChevronDown, ChevronUp, CheckCircle2, Printer, X } from 'lucide-react';
import { postPdfInBrowser } from '@/lib/pdf/open-pdf';
import { showToast } from '@/components/Toast';
import {
  RMA_STATUSES,
  RMA_STEPS,
  RMA_STATUS_STEP,
  isRmaInHub,
  isRmaTerminal,
  rmaStatusLabel,
} from '@/lib/rma-status';

type RmaCase = {
  id: number;
  rma_number: string;
  customer_name: string;
  customer_phone: string;
  product_name: string;
  product_sku: string | null;
  serial_number: string;
  problem_description: string;
  warranty_status: string | null;
  status: string;
  technician_id: number | null;
  technician_name: string | null;
  vendor_name: string | null;
  parts_cost: string | number | null;
  labor_cost: string | number | null;
  total_rma_cost: string | number | null;
  resolution_notes: string | null;
  received_condition: string | null;
  accessories_received: string | null;
  customer_note: string | null;
  estimated_delivery_date: string | null;
  received_branch_id: number | null;
  received_by: number | null;
  received_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  history: { id: number; status: string; notes: string | null; created_at: string }[];
};

type Technician = { id: number; name: string; specialization: string | null };
type Branch = { id: number; name: string; code: string; type: string };
type ReceiptDraft = {
  condition: string;
  accessories: string;
  customerNote: string;
  estimatedDelivery: string; // YYYY-MM-DD
  branchId: string;
};

const fmtDate = (v: string | null) => (v ? new Date(v).toLocaleDateString() : '—');
const fmtDateTime = (v: string | null) => (v ? new Date(v).toLocaleString() : '—');

export default function AdminRmaPage() {
  const [cases, setCases] = useState<RmaCase[]>([]);
  const [technicians, setTechnicians] = useState<Technician[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, { resolution: string; note: string }>>({});
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [currentUserBranchId, setCurrentUserBranchId] = useState<number | null>(null);
  const [receiptCase, setReceiptCase] = useState<RmaCase | null>(null);
  const [receiptDraft, setReceiptDraft] = useState<ReceiptDraft>({
    condition: '', accessories: '', customerNote: '', estimatedDelivery: '', branchId: '',
  });
  const [printingReceipt, setPrintingReceipt] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/rma', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.error || 'Failed to load RMA cases', 'error');
        return;
      }
      setCases(data.cases || []);
      setTechnicians(data.technicians || []);
      setBranches(data.branches || []);
      setCurrentUserBranchId(data.currentUserBranchId ?? null);
    } catch {
      showToast('Failed to load RMA cases', 'error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const patchCase = async (c: RmaCase, body: Record<string, any>, successMsg: string) => {
    setSavingId(c.id);
    try {
      const res = await fetch(`/api/admin/rma/${c.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.error || 'Failed to update RMA case', 'error');
        return false;
      }
      showToast(successMsg, 'success');
      await load();
      return true;
    } catch {
      showToast('Failed to update RMA case', 'error');
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const canPrintReceipt = (c: RmaCase) =>
    isRmaInHub(c.status) || c.status === 'delivered' || c.status === 'closed';

  const openReceiptModal = (c: RmaCase) => {
    const defaultBranch =
      c.received_branch_id ??
      currentUserBranchId ??
      branches.find((b) => b.type === 'rma_center')?.id ??
      branches[0]?.id ??
      null;
    setReceiptDraft({
      condition: c.received_condition || '',
      accessories: c.accessories_received || '',
      customerNote: c.customer_note || '',
      estimatedDelivery: c.estimated_delivery_date
        ? String(c.estimated_delivery_date).slice(0, 10)
        : '',
      branchId: defaultBranch ? String(defaultBranch) : '',
    });
    setReceiptCase(c);
  };

  const printReceipt = async () => {
    if (!receiptCase) return;
    setPrintingReceipt(true);
    try {
      // Opens the PDF in the browser viewer first (blob); the written
      // fields are saved on the case by the endpoint before printing.
      await postPdfInBrowser('/api/pdf/rma-receipt', {
        caseId: receiptCase.id,
        receivedCondition: receiptDraft.condition,
        accessoriesReceived: receiptDraft.accessories,
        customerNote: receiptDraft.customerNote,
        estimatedDeliveryDate: receiptDraft.estimatedDelivery || null,
        branchId: receiptDraft.branchId ? Number(receiptDraft.branchId) : null,
      });
      showToast(`${receiptCase.rma_number}: received receipt opened`, 'success');
      setReceiptCase(null);
      await load();
    } catch (err: any) {
      showToast(err?.message || 'Could not generate the received receipt', 'error');
    } finally {
      setPrintingReceipt(false);
    }
  };

  const totalRmaCost = cases.reduce((sum, c) => sum + Number(c.total_rma_cost || 0), 0);
  const activeCases = cases.filter((c) => !isRmaTerminal(c.status)).length;
  const requestedCases = cases.filter((c) => c.status === 'requested').length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cases.filter((c) => {
      if (statusFilter === 'active' && isRmaTerminal(c.status)) return false;
      if (statusFilter !== 'all' && statusFilter !== 'active' && c.status !== statusFilter) return false;
      if (!q) return true;
      return [c.rma_number, c.customer_name, c.customer_phone, c.product_name, c.serial_number]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [cases, search, statusFilter]);

  const selectCls =
    'rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-2 py-1.5 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-brand-500 disabled:opacity-50';
  const inputCls =
    'w-full rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-brand-500';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-brand-400">
            Warranty & Service Engineering
          </span>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">
            RMA & Service Hub Management
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Change a case status here — the customer tracking page updates immediately.
          </p>
        </div>

        <Link
          href="/rma"
          target="_blank"
          className="px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-400 text-navy-950 font-bold text-xs flex items-center gap-1.5 shadow"
        >
          <Wrench className="w-4 h-4" />
          <span>New RMA Case</span>
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-navy-900 border border-slate-800">
          <span className="text-xs text-slate-400 font-semibold block">Total RMA Cases</span>
          <span className="text-2xl font-black text-slate-900 dark:text-white">{cases.length} Cases</span>
          <span className="text-xs text-slate-400 mt-1 block">Lifetime volume</span>
        </div>
        <div className="p-4 rounded-2xl bg-navy-900 border border-slate-800">
          <span className="text-xs text-slate-400 font-semibold block">Active in Hub</span>
          <span className="text-2xl font-black text-amber-400">{activeCases} Active</span>
          <button
            onClick={() => setStatusFilter('requested')}
            className="text-xs text-amber-400/80 mt-1 block hover:text-amber-300 font-semibold"
            title="Show warranty requests awaiting approval"
          >
            {requestedCases} requested for warranty — awaiting approval
          </button>
        </div>
        <div className="p-4 rounded-2xl bg-navy-900 border border-slate-800">
          <span className="text-xs text-slate-400 font-semibold block">Total RMA Cost</span>
          <span className="text-2xl font-black text-rose-400">৳{totalRmaCost.toLocaleString()}</span>
          <span className="text-xs text-slate-400 mt-1 block">Parts + Labor + Transport</span>
        </div>
        <div className="p-4 rounded-2xl bg-navy-900 border border-slate-800">
          <span className="text-xs text-slate-400 font-semibold block">Certified Techs</span>
          <span className="text-2xl font-black text-brand-400">{technicians.length} In-House</span>
          <span className="text-xs text-slate-400 mt-1 block">Service Hub</span>
        </div>
      </div>

      {/* RMA Table */}
      <div className="p-6 rounded-2xl bg-navy-900 border border-slate-800 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Live Service Tickets</h3>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search RMA #, customer, serial…"
                className={`${inputCls} pl-8 w-56`}
              />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={selectCls}>
              <option value="all">All statuses</option>
              <option value="active">Active only</option>
              {RMA_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {rmaStatusLabel(s)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-400 font-bold uppercase tracking-wider">
                <th className="py-3 px-4">RMA # & Date</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Component & Serial</th>
                <th className="py-3 px-4">Technician</th>
                <th className="py-3 px-4 text-center">Status (change)</th>
                <th className="py-3 px-4 text-right">RMA Cost</th>
                <th className="py-3 px-4" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">Loading RMA cases…</td>
                </tr>
              )}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">No RMA cases found.</td>
                </tr>
              )}
              {filtered.map((r) => {
                const expanded = expandedId === r.id;
                const draft = drafts[r.id] || { resolution: r.resolution_notes || '', note: '' };
                const currentStep = RMA_STATUS_STEP[r.status] ?? 0;
                return (
                  <React.Fragment key={r.id}>
                    <tr className={`hover:bg-slate-800/40 transition-colors ${r.status === 'requested' ? 'bg-amber-50 dark:bg-amber-950/30' : ''}`}>
                      <td className="py-3 px-4">
                        <span className="font-mono font-bold text-brand-400 block">{r.rma_number}</span>
                        {r.status === 'requested' && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-amber-400 text-navy-950 text-[10px] font-black uppercase tracking-wide">
                            New warranty request
                          </span>
                        )}
                        {r.status === 'rejected' && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-rose-500 text-white text-[10px] font-black uppercase tracking-wide">
                            Rejected
                          </span>
                        )}
                        <span className="text-[10px] text-slate-500">{fmtDate(r.created_at)}</span>
                      </td>
                      <td className="py-3 px-4">
                        <span className="text-slate-900 dark:text-white font-bold block">{r.customer_name}</span>
                        <span className="text-[10px] text-slate-400">{r.customer_phone}</span>
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <span className="text-slate-900 dark:text-white font-medium block truncate" title={r.product_name}>
                          {r.product_name}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">SN: {r.serial_number}</span>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          className={selectCls}
                          value={r.technician_id ?? ''}
                          disabled={savingId === r.id}
                          onChange={(e) =>
                            patchCase(
                              r,
                              { technicianId: e.target.value === '' ? null : Number(e.target.value) },
                              `${r.rma_number}: technician updated`
                            )
                          }
                        >
                          <option value="">Unassigned</option>
                          {technicians.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <select
                          className={`${selectCls} uppercase`}
                          value={r.status}
                          disabled={savingId === r.id}
                          onChange={(e) =>
                            patchCase(
                              r,
                              { status: e.target.value },
                              `${r.rma_number} → ${rmaStatusLabel(e.target.value)}`
                            )
                          }
                        >
                          {RMA_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {rmaStatusLabel(s)}
                            </option>
                          ))}
                        </select>
                        <span className="block text-[10px] text-slate-500 mt-1">
                          Stage {currentStep + 1}/7 · {RMA_STEPS[currentStep].label}
                        </span>
                        {canPrintReceipt(r) && (
                          <span className="flex justify-center mt-2">
                            <button
                              disabled={savingId === r.id}
                              onClick={() => openReceiptModal(r)}
                              className="px-2.5 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-400 text-navy-950 font-bold text-[11px] flex items-center gap-1 disabled:opacity-50"
                            >
                              <Printer className="w-3.5 h-3.5" /> Print Received Receipt
                            </button>
                          </span>
                        )}
                        {r.status === 'requested' && (
                          <span className="flex gap-1.5 justify-center mt-2">
                            <button
                              disabled={savingId === r.id}
                              onClick={async () => {
                                const ok = await patchCase(
                                  r,
                                  { status: 'received' },
                                  `${r.rma_number} approved — Received Product`
                                );
                                if (ok) openReceiptModal({ ...r, status: 'received' });
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-[11px] disabled:opacity-50"
                            >
                              Approve / Receive
                            </button>
                            <button
                              disabled={savingId === r.id}
                              onClick={() => {
                                setRejectingId(rejectingId === r.id ? null : r.id);
                                setRejectReason('');
                                setExpandedId(r.id);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-bold text-[11px] disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span className="font-mono font-black text-rose-400 block">
                          ৳{Number(r.total_rma_cost || 0).toLocaleString()}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          Parts: ৳{Number(r.parts_cost || 0).toLocaleString()} • Labor: ৳
                          {Number(r.labor_cost || 0).toLocaleString()}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <button
                          onClick={() => {
                            setExpandedId(expanded ? null : r.id);
                            setDrafts((d) => ({
                              ...d,
                              [r.id]: d[r.id] || { resolution: r.resolution_notes || '', note: '' },
                            }));
                          }}
                          className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-brand-400"
                          aria-label={expanded ? 'Collapse case' : 'Expand case'}
                        >
                          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </button>
                      </td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={7} className="py-4 px-4 bg-slate-50 dark:bg-slate-900/50">
                          {/* Stage stepper — click a stage to move the case there */}
                          <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 mb-4">
                            {RMA_STEPS.map((st, idx) => (
                              <button
                                key={st.key}
                                disabled={savingId === r.id}
                                onClick={() =>
                                  patchCase(r, { status: st.key }, `${r.rma_number} → ${st.label}`)
                                }
                                className="text-center space-y-1 disabled:opacity-50"
                                title={`Set status: ${st.label}`}
                              >
                                <span
                                  className={`w-8 h-8 rounded-full mx-auto flex items-center justify-center text-xs font-bold ${
                                    idx === currentStep
                                      ? 'bg-brand-500 text-navy-950 ring-4 ring-brand-500/20'
                                      : idx < currentStep
                                        ? 'bg-slate-200 dark:bg-slate-800 text-brand-500 border border-slate-300 dark:border-slate-700'
                                        : 'bg-slate-100 dark:bg-slate-900 text-slate-400 border border-slate-200 dark:border-slate-800'
                                  }`}
                                >
                                  {idx <= currentStep ? <CheckCircle2 className="w-4 h-4" /> : idx + 1}
                                </span>
                                <span className="text-[11px] font-semibold block leading-tight text-slate-700 dark:text-slate-300">
                                  {st.label}
                                </span>
                              </button>
                            ))}
                          </div>

                          {rejectingId === r.id && r.status === 'requested' && (
                            <div className="mb-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-500/40 space-y-2">
                              <label className="text-xs font-bold text-rose-700 dark:text-rose-300 block">
                                Rejection reason (customer sees this on tracking) *
                              </label>
                              <textarea
                                rows={2}
                                className={inputCls}
                                value={rejectReason}
                                onChange={(e) => setRejectReason(e.target.value)}
                                placeholder="e.g. Warranty expired on 12 Dec 2026; paid service available."
                              />
                              <div className="flex gap-2">
                                <button
                                  disabled={savingId === r.id || !rejectReason.trim()}
                                  onClick={async () => {
                                    const ok = await patchCase(
                                      r,
                                      { status: 'rejected', rejectionReason: rejectReason.trim() },
                                      `${r.rma_number} rejected`
                                    );
                                    if (ok) { setRejectingId(null); setRejectReason(''); }
                                  }}
                                  className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-bold text-xs disabled:opacity-50"
                                >
                                  Confirm Reject
                                </button>
                                <button
                                  onClick={() => { setRejectingId(null); setRejectReason(''); }}
                                  className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold text-xs"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                            <div className="space-y-2">
                              <p>
                                <span className="text-slate-500 block">Reported Problem</span>
                                <span className="text-slate-900 dark:text-white">{r.problem_description}</span>
                              </p>
                              <p className="text-slate-500">
                                Warranty: <span className="text-slate-900 dark:text-white font-semibold">{(r.warranty_status || '—').replace(/_/g, ' ')}</span>
                                {r.vendor_name ? <> · Vendor: <span className="text-slate-900 dark:text-white font-semibold">{r.vendor_name}</span></> : null}
                              </p>
                              <p className="text-slate-500">
                                Received: {fmtDateTime(r.received_at)} · Updated: {fmtDateTime(r.updated_at)}
                                {r.closed_at ? <> · Closed: {fmtDateTime(r.closed_at)}</> : null}
                              </p>
                              <div>
                                <label className="text-slate-500 block mb-1">
                                  Resolution / Service Notes (customer sees this on tracking)
                                </label>
                                <textarea
                                  rows={2}
                                  className={inputCls}
                                  value={draft.resolution}
                                  onChange={(e) =>
                                    setDrafts((d) => ({ ...d, [r.id]: { ...draft, resolution: e.target.value } }))
                                  }
                                  placeholder="e.g. Repaired and QC passed. Ready for pickup."
                                />
                              </div>
                              <div>
                                <label className="text-slate-500 block mb-1">Status note (saved to case history)</label>
                                <input
                                  className={inputCls}
                                  value={draft.note}
                                  onChange={(e) =>
                                    setDrafts((d) => ({ ...d, [r.id]: { ...draft, note: e.target.value } }))
                                  }
                                  placeholder="Optional note for this update"
                                />
                              </div>
                              <button
                                disabled={savingId === r.id}
                                onClick={async () => {
                                  const ok = await patchCase(
                                    r,
                                    { resolutionNotes: draft.resolution, note: draft.note || undefined },
                                    `${r.rma_number}: notes saved`
                                  );
                                  if (ok) setDrafts((d) => ({ ...d, [r.id]: { resolution: draft.resolution, note: '' } }));
                                }}
                                className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-400 text-navy-950 font-bold text-xs disabled:opacity-50"
                              >
                                {savingId === r.id ? 'Saving…' : 'Save Notes'}
                              </button>
                            </div>
                            <div>
                              <span className="text-slate-500 block mb-2">Status History</span>
                              {r.history.length === 0 ? (
                                <p className="text-slate-400">No history yet.</p>
                              ) : (
                                <ul className="space-y-2">
                                  {[...r.history].reverse().map((h) => (
                                    <li key={h.id} className="border-l-2 border-brand-500/50 pl-3">
                                      <span className="font-bold text-slate-900 dark:text-white">
                                        {rmaStatusLabel(h.status)}
                                      </span>{' '}
                                      <span className="text-slate-500">· {fmtDateTime(h.created_at)}</span>
                                      {h.notes && <p className="text-slate-600 dark:text-slate-400">{h.notes}</p>}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Received Receipt — write before printing */}
      {receiptCase && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  Product Received Receipt
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {receiptCase.rma_number} · {receiptCase.product_name} · SN {receiptCase.serial_number}
                </p>
                <p className="text-xs text-slate-400">
                  Write the receiving details below — they print on the receipt and are saved on
                  the case. Leave a field blank to write on the printed receipt by hand.
                </p>
              </div>
              <button
                onClick={() => setReceiptCase(null)}
                className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                aria-label="Close receipt form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-500 block mb-1">
                Product condition (as received)
              </label>
              <textarea
                rows={2}
                className={inputCls}
                value={receiptDraft.condition}
                onChange={(e) => setReceiptDraft((d) => ({ ...d, condition: e.target.value }))}
                placeholder="e.g. No physical damage, display ok, body scratch on back"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-500 block mb-1">
                Accessories received (charger / cable / box / others)
              </label>
              <textarea
                rows={2}
                className={inputCls}
                value={receiptDraft.accessories}
                onChange={(e) => setReceiptDraft((d) => ({ ...d, accessories: e.target.value }))}
                placeholder="e.g. Adapter + power cable, no box"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-500 block mb-1">Customer note</label>
              <textarea
                rows={2}
                className={inputCls}
                value={receiptDraft.customerNote}
                onChange={(e) => setReceiptDraft((d) => ({ ...d, customerNote: e.target.value }))}
                placeholder="Anything the customer asked to note"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-500 block mb-1">
                  Estimated delivery date
                </label>
                <input
                  type="date"
                  className={inputCls}
                  value={receiptDraft.estimatedDelivery}
                  onChange={(e) =>
                    setReceiptDraft((d) => ({ ...d, estimatedDelivery: e.target.value }))
                  }
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 block mb-1">Receiving branch</label>
                <select
                  className={`${selectCls} w-full`}
                  value={receiptDraft.branchId}
                  onChange={(e) => setReceiptDraft((d) => ({ ...d, branchId: e.target.value }))}
                >
                  <option value="">Select branch</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setReceiptCase(null)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold text-xs"
              >
                Cancel
              </button>
              <button
                disabled={printingReceipt}
                onClick={printReceipt}
                className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-400 text-navy-950 font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
              >
                <Printer className="w-4 h-4" />
                {printingReceipt ? 'Generating…' : 'Save & Print Receipt'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
