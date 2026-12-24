'use client';

import React, { useEffect, useState } from 'react';
import { BadgePercent, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { adminAlert } from '@/lib/admin-events';

interface SpecialPriceEntry {
  id: number;
  price: number;
  starts_at: string | null;
  ends_at: string | null;
  priority: number;
  is_active: number;
  status: 'live' | 'upcoming' | 'ended' | 'off';
}

interface Draft {
  id: number | null;
  price: string;
  starts_at: string;
  ends_at: string;
  priority: string;
  is_active: boolean;
}

const emptyDraft: Draft = { id: null, price: '', starts_at: '', ends_at: '', priority: '0', is_active: true };

function toDraft(entry: SpecialPriceEntry): Draft {
  return {
    id: entry.id,
    price: String(entry.price),
    starts_at: entry.starts_at ? entry.starts_at.slice(0, 16) : '',
    ends_at: entry.ends_at ? entry.ends_at.slice(0, 16) : '',
    priority: String(entry.priority ?? 0),
    is_active: entry.is_active !== 0,
  };
}

const statusStyles: Record<SpecialPriceEntry['status'], string> = {
  live: 'bg-emerald-100 text-emerald-700',
  upcoming: 'bg-sky-100 text-sky-700',
  ended: 'bg-slate-200 text-slate-500',
  off: 'bg-slate-200 text-slate-500',
};

export default function ProductSpecialPrices({ productId, sellingPrice }: { productId?: number; sellingPrice?: number }) {
  const [entries, setEntries] = useState<SpecialPriceEntry[]>([]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const applyEntries = (next: SpecialPriceEntry[]) => {
    setEntries(next);
    setDrafts((current) => {
      const rebuilt: Record<string, Draft> = { new: current.new || emptyDraft };
      for (const entry of next) rebuilt[String(entry.id)] = toDraft(entry);
      return rebuilt;
    });
  };

  useEffect(() => {
    if (!productId) return;
    setLoading(true);
    fetch(`/api/admin/product-special-prices?product_id=${productId}`)
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.entries)) applyEntries(data.entries);
      })
      .catch(() => adminAlert({ type: 'error', title: 'Special prices', message: 'Could not load special prices.' }))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId]);

  if (!productId) {
    return (
      <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900 p-4 text-xs text-slate-400">
        <span className="font-bold text-slate-200">Scheduled Special Prices</span> — save the product
        first, then reopen it to add special prices with a schedule and priority.
      </div>
    );
  }

  const liveWinnerId = entries.find(
    (entry) => entry.status === 'live' && (!sellingPrice || Number(entry.price) < sellingPrice)
  )?.id;

  const updateDraft = (key: string, patch: Partial<Draft>) =>
    setDrafts((current) => ({ ...current, [key]: { ...(current[key] || emptyDraft), ...patch } }));

  const saveDraft = async (key: string) => {
    const draft = drafts[key] || emptyDraft;
    if (!draft.price || Number(draft.price) <= 0) {
      adminAlert({ type: 'error', title: 'Special price', message: 'Enter a special price first.' });
      return;
    }
    setSavingKey(key);
    try {
      const res = await fetch('/api/admin/product-special-prices', {
        method: draft.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: draft.id,
          product_id: productId,
          price: Number(draft.price),
          starts_at: draft.starts_at || null,
          ends_at: draft.ends_at || null,
          priority: Number(draft.priority) || 0,
          is_active: draft.is_active,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Save failed');
      if (key === 'new') updateDraft('new', { ...emptyDraft });
      applyEntries(data.entries || []);
      adminAlert({ type: 'success', title: 'Special price saved', message: 'It applies on its schedule.' });
    } catch (error: any) {
      adminAlert({ type: 'error', title: 'Special price', message: error.message || 'Could not save the special price.' });
    } finally {
      setSavingKey(null);
    }
  };

  const deleteEntry = async (entry: SpecialPriceEntry) => {
    setSavingKey(String(entry.id));
    try {
      const res = await fetch(`/api/admin/product-special-prices?id=${entry.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Delete failed');
      applyEntries(data.entries || []);
      adminAlert({ type: 'success', title: 'Special price deleted', message: '' });
    } catch (error: any) {
      adminAlert({ type: 'error', title: 'Special price', message: error.message || 'Could not delete the special price.' });
    } finally {
      setSavingKey(null);
    }
  };

  const inputClass =
    'w-full bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-2 text-white font-mono placeholder:text-slate-600 focus:outline-none focus:border-brand-500 text-xs';

  const renderRow = (key: string, entry?: SpecialPriceEntry) => {
    const draft = drafts[key] || emptyDraft;
    const saving = savingKey === key;
    return (
      <div
        key={key}
        className={`rounded-xl border p-3 ${
          entry && entry.id === liveWinnerId
            ? 'border-emerald-500/60 bg-emerald-500/5'
            : 'border-slate-800 bg-slate-900'
        }`}
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-[1fr_1.2fr_1.2fr_0.7fr_auto_auto] lg:items-end">
          <div>
            <label className="mb-1 block font-semibold text-slate-400">Special Price (৳)</label>
            <input
              type="number"
              min="0"
              value={draft.price}
              onChange={(e) => updateDraft(key, { price: e.target.value })}
              placeholder="e.g. 74900"
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-400">Starts</label>
            <input
              type="datetime-local"
              value={draft.starts_at}
              onChange={(e) => updateDraft(key, { starts_at: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-400">Ends</label>
            <input
              type="datetime-local"
              value={draft.ends_at}
              onChange={(e) => updateDraft(key, { ends_at: e.target.value })}
              className={inputClass}
            />
          </div>
          <div>
            <label className="mb-1 block font-semibold text-slate-400">Priority</label>
            <input
              type="number"
              value={draft.priority}
              onChange={(e) => updateDraft(key, { priority: e.target.value })}
              className={inputClass}
            />
          </div>
          <label className="flex items-center gap-1.5 pb-2 font-semibold text-slate-300">
            <input
              type="checkbox"
              checked={draft.is_active}
              onChange={(e) => updateDraft(key, { is_active: e.target.checked })}
              className="h-4 w-4 accent-emerald-500"
            />
            Active
          </label>
          <div className="flex gap-1.5 pb-0.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => saveDraft(key)}
              className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : entry ? <Save className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {entry ? 'Save' : 'Add'}
            </button>
            {entry && (
              <button
                type="button"
                disabled={saving}
                onClick={() => deleteEntry(entry)}
                aria-label="Delete special price"
                className="rounded-lg bg-slate-800 px-2.5 py-2 text-red-400 hover:bg-red-500/10 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        {entry && (
          <div className="mt-2 flex items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${statusStyles[entry.status]}`}>
              {entry.status}
            </span>
            {entry.id === liveWinnerId && (
              <span className="text-[11px] font-semibold text-emerald-500">
                This price is showing on the storefront now.
              </span>
            )}
            {sellingPrice !== undefined && sellingPrice > 0 && Number(entry.price) >= sellingPrice && (
              <span className="text-[11px] font-semibold text-red-500">
                Not below the selling price (৳{sellingPrice.toLocaleString()}) — the storefront ignores it.
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/40 p-4">
      <div>
        <h4 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-white">
          <BadgePercent className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> Scheduled Special Prices
        </h4>
        <p className="mt-1 text-[11px] text-slate-500">
          Add special prices with their own schedule. Empty start = starts now, empty end = no end.
          If two special prices are live at the same time, the lowest priority number wins — 0 is first priority, then 1, 2, 3 (equal priority:
          the lower price). These save immediately — no need to press Save Changes.
        </p>
      </div>
      {loading ? (
        <p className="flex items-center gap-2 text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading special prices…
        </p>
      ) : (
        <>
          {entries.map((entry) => renderRow(String(entry.id), entry))}
          {renderRow('new')}
        </>
      )}
    </div>
  );
}
