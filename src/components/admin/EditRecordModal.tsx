'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { showToast } from '@/components/Toast';

export type EditKind = 'edit_purchase' | 'edit_sale' | 'edit_transfer' | 'edit_user';

const FIELD_LABELS: Record<string, string> = {
  houseName: 'Partner house',
  branchId: 'Branch',
  fromBranchId: 'From branch',
  toBranchId: 'To branch',
  notes: 'Notes',
  customerName: 'Customer name',
  customerPhone: 'Customer phone',
  customerAddress: 'Customer address',
  discountAmount: 'Discount (৳)',
  name: 'Name',
  phone: 'Phone',
  roleId: 'Role',
};
const NUMERIC = /^(branchId|fromBranchId|toBranchId|roleId|discountAmount|linePrice:\d+|itemQty:\d+)$/;

/**
 * Edit modal for purchase / sale / transfer / user records. Admin edit
 * applies immediately; non-admin edit is saved as a pending approval
 * request (server decides, message says which happened).
 * options: field -> [{value,label}] renders a select (branches, roles).
 */
export default function EditRecordModal({
  kind,
  recordId,
  options = {},
  onClose,
  onSaved,
}: {
  kind: EditKind;
  recordId: number;
  options?: Record<string, { value: any; label: string }[]>;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [title, setTitle] = useState('Edit');
  const [values, setValues] = useState<Record<string, any>>({});
  const [lines, setLines] = useState<any[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/admin/approvals/edit?kind=${kind}&recordId=${recordId}`);
        const data = await res.json();
        if (!data.success) { setError(data.error || 'Could not load record.'); return; }
        setTitle(data.title || 'Edit');
        setValues(data.current || {});
        setLines(data.meta?.lines || []);
        setIsAdmin(Boolean(data.isAdmin));
      } catch { setError('Could not reach the server.'); }
      finally { setLoading(false); }
    })();
  }, [kind, recordId]);

  const save = async () => {
    setSaving(true); setError('');
    try {
      const wanted: Record<string, any> = {};
      for (const [k, v] of Object.entries(values)) {
        wanted[k] = NUMERIC.test(k) && v !== '' && v != null ? Number(v) : v;
      }
      const res = await fetch('/api/admin/approvals/edit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, recordId, wanted }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || 'Could not save edit.'); return; }
      showToast(data.message || 'Edit saved.', data.pending ? 'warning' : 'success');
      onSaved?.();
      onClose();
    } catch { setError('Could not reach the server.'); }
    finally { setSaving(false); }
  };

  const labelFor = (key: string) => {
    if (key.startsWith('linePrice:')) {
      const line = lines.find((l) => String(l.id) === key.split(':')[1]);
      return `${line?.product_name || 'Line'} — price (৳)`;
    }
    if (key.startsWith('itemQty:')) {
      const line = lines.find((l) => String(l.id) === key.split(':')[1]);
      return `${line?.product_name || 'Item'} — quantity`;
    }
    return FIELD_LABELS[key] || key;
  };

  const inputCls = 'h-9 w-full rounded-md border border-slate-200 px-2 text-sm dark:border-slate-800 dark:bg-navy-950';

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-lg bg-white p-4 dark:bg-navy-900" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">{title}</h3>
          <button onClick={onClose} className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"><X size={18} /></button>
        </div>
        <p className="mb-3 text-xs text-slate-500">
          {isAdmin
            ? 'Admin edit — applies immediately.'
            : 'Your edit will wait for approval. Nothing changes until an approver approves it.'}
          {' '}Quantity, serial and product changes are not editable — delete and re-create instead.
        </p>
        {error && <div className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">{error}</div>}
        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading…</p>
        ) : (
          <div className="space-y-3">
            {Object.keys(values).map((key) => (
              <label key={key} className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">{labelFor(key)}</span>
                {options[key] ? (
                  <select value={values[key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} className={inputCls}>
                    <option value="">—</option>
                    {options[key].map((o) => <option key={String(o.value)} value={o.value}>{o.label}</option>)}
                  </select>
                ) : key === 'notes' || key === 'customerAddress' ? (
                  <textarea value={values[key] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                    className="w-full rounded-md border border-slate-200 px-2 py-1.5 text-sm dark:border-slate-800 dark:bg-navy-950" rows={2} />
                ) : (
                  <input value={values[key] ?? ''} type={NUMERIC.test(key) ? 'number' : 'text'}
                    onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))} className={inputCls} />
                )}
              </label>
            ))}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={onClose} className="h-9 rounded-md border border-slate-200 px-4 text-sm font-semibold dark:border-slate-800">Cancel</button>
              <button disabled={saving} onClick={save} className="h-9 rounded-md bg-emerald-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
                {saving ? 'Saving…' : isAdmin ? 'Save edit' : 'Send for approval'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
