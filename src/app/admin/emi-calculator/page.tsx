'use client';

import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, CreditCard, Plus, Save, Trash2 } from 'lucide-react';
import { adminAlert } from '@/lib/admin-events';
import {
  DEFAULT_EMI_CHARGES,
  validateEmiConfig,
  type EmiBankConfig,
  type EmiConfig,
} from '@/lib/emi-config-shared';

/**
 * Admin → EMI Calculator. Edits the config the storefront calculator
 * reads: banks with a charge % per tenure (the Month | Charges |
 * Installment | Overall Cost table), allowed tenures, minimum price
 * and disclaimer. Saved as one JSON document via /api/admin/emi-config.
 */

type BankRow = EmiBankConfig & { _key: string };

let keyCounter = 0;
const withKey = (bank: EmiBankConfig): BankRow => ({ ...bank, _key: `bank-${keyCounter++}` });

const inputCls =
  'w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:text-white dark:focus:border-slate-500';
const labelCls = 'block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1';

export default function AdminEmiCalculatorPage() {
  const [config, setConfig] = useState<EmiConfig | null>(null);
  const [banks, setBanks] = useState<BankRow[]>([]);
  const [tenuresText, setTenuresText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const applyConfig = (next: EmiConfig) => {
    setConfig(next);
    setBanks(next.banks.map(withKey));
    setTenuresText(next.settings.allowedTenures.join(', '));
  };

  useEffect(() => {
    fetch('/api/admin/emi-config')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.config) applyConfig(d.config);
        else setError(d.error || 'Could not load EMI settings.');
      })
      .catch(() => setError('Could not load EMI settings.'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setSettings = (patch: Partial<EmiConfig['settings']>) =>
    setConfig((c) => (c ? { ...c, settings: { ...c.settings, ...patch } } : c));

  const setBank = (key: string, patch: Partial<EmiBankConfig>) =>
    setBanks((rows) => rows.map((r) => (r._key === key ? { ...r, ...patch } : r)));

  const moveBank = (index: number, dir: -1 | 1) =>
    setBanks((rows) => {
      const next = [...rows];
      const target = index + dir;
      if (target < 0 || target >= next.length) return rows;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const addBank = () =>
    setBanks((rows) => [
      ...rows,
      withKey({
        id: '',
        name: 'New Bank',
        shortName: 'New Bank',
        cards: '',
        maxTenure: 12,
        feePercent: 0,
        interestRatePercent: 0,
        scheme: 'zero_percent',
        charges: { ...DEFAULT_EMI_CHARGES },
        enabled: true,
        sortOrder: rows.length,
      }),
    ]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setError('');

    const allowedTenures = tenuresText
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((v) => Number(v));

    let payload: EmiConfig;
    try {
      payload = validateEmiConfig({
        settings: {
          ...config.settings,
          allowedTenures,
          defaultTenure: allowedTenures.includes(config.settings.defaultTenure)
            ? config.settings.defaultTenure
            : allowedTenures[0],
        },
        banks: banks.map(({ _key, ...bank }, i) => ({ ...bank, sortOrder: i })),
      });
    } catch (err: any) {
      setError(err.message || 'Please check the EMI settings.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/admin/emi-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: payload }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not save EMI settings.');
      applyConfig(data.config);
      adminAlert({
        type: 'success',
        title: 'EMI calculator updated',
        message: 'The storefront EMI calculator now uses these banks and settings.',
        duration: 5000,
      });
    } catch (err: any) {
      setError(err.message || 'Could not save EMI settings.');
      adminAlert({
        type: 'error',
        title: 'Could not save EMI settings',
        message: err.message || 'Please try again.',
        duration: 6000,
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-6 text-sm text-slate-400">Loading EMI settings…</div>;
  }
  if (!config) {
    return (
      <div className="p-6">
        <p className="text-sm text-rose-600">{error || 'Could not load EMI settings.'}</p>
      </div>
    );
  }

  const { settings } = config;

  // Tenures shown in each bank's charge grid follow the Allowed tenures
  // field as it is typed; fall back to the saved list while it is empty.
  const typedTenures = [
    ...new Set(
      tenuresText
        .split(/[,\s]+/)
        .filter(Boolean)
        .map((v) => Number(v))
        .filter((v) => Number.isInteger(v) && v >= 1 && v <= 60)
    ),
  ].sort((a, b) => a - b);
  const gridTenures = typedTenures.length ? typedTenures : settings.allowedTenures;

  return (
    <form onSubmit={save} className="mx-auto max-w-3xl p-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900 dark:text-white">
        <CreditCard className="h-6 w-6" /> EMI Calculator
      </h1>
      <p className="mt-1 mb-6 text-sm text-slate-500">
        Banks and their charge % for each tenure, shown as the Month | Charges | Installment |
        Overall Cost table on the storefront EMI calculator. Changes apply as soon as you save.
      </p>

      {/* Global settings */}
      <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-navy-900">
        <label className="flex items-center justify-between gap-4">
          <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Calculator enabled
            <span className="block text-xs font-normal text-slate-400">
              Off hides EMI options on product pages and shows an unavailable message.
            </span>
          </span>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => setSettings({ enabled: e.target.checked })}
            className="h-5 w-5 shrink-0 accent-emerald-600"
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="emi-min-price">Minimum price (৳)</label>
            <input
              id="emi-min-price"
              type="number" min={0} step={500} value={settings.minPrice}
              onChange={(e) => setSettings({ minPrice: Math.max(0, Number(e.target.value) || 0) })}
              className={inputCls}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="emi-tenures">Allowed tenures</label>
            <input
              id="emi-tenures"
              value={tenuresText}
              onChange={(e) => setTenuresText(e.target.value)}
              placeholder="3, 6, 9, 12, 18, 24, 30, 36"
              className={inputCls}
            />
          </div>
        </div>

        <div>
          <label className={labelCls} htmlFor="emi-disclaimer">Disclaimer text</label>
          <textarea
            id="emi-disclaimer"
            value={settings.disclaimer}
            onChange={(e) => setSettings({ disclaimer: e.target.value })}
            rows={2}
            maxLength={500}
            className={inputCls}
          />
        </div>
      </section>

      {/* Banks */}
      <div className="mt-8 mb-3 flex items-center justify-between">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Banks ({banks.length})
        </h2>
        <button
          type="button"
          onClick={addBank}
          className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" /> Add bank
        </button>
      </div>

      <div className="space-y-3">
        {banks.map((bank, index) => (
          <section
            key={bank._key}
            className={`rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-navy-900 ${
              bank.enabled ? '' : 'opacity-60'
            }`}
          >
            <div className="mb-3 flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-800 dark:text-slate-100">
                {bank.shortName || bank.name || 'New bank'}
              </span>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                <input
                  type="checkbox"
                  checked={bank.enabled}
                  onChange={(e) => setBank(bank._key, { enabled: e.target.checked })}
                  className="h-4 w-4 accent-emerald-600"
                />
                Enabled
              </label>
              <button type="button" title="Move up" disabled={index === 0}
                onClick={() => moveBank(index, -1)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 dark:hover:text-slate-200">
                <ArrowUp className="h-4 w-4" />
              </button>
              <button type="button" title="Move down" disabled={index === banks.length - 1}
                onClick={() => moveBank(index, 1)}
                className="rounded p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 dark:hover:text-slate-200">
                <ArrowDown className="h-4 w-4" />
              </button>
              <button type="button" title="Delete bank"
                onClick={() => setBanks((rows) => rows.filter((r) => r._key !== bank._key))}
                className="rounded p-1 text-slate-400 hover:text-rose-600">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Bank name</label>
                <input value={bank.name} onChange={(e) => setBank(bank._key, { name: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Short name (dropdown)</label>
                <input value={bank.shortName} onChange={(e) => setBank(bank._key, { shortName: e.target.value })} className={inputCls} />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Cards accepted</label>
                <input value={bank.cards} onChange={(e) => setBank(bank._key, { cards: e.target.value })} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Max tenure (months)</label>
                <input type="number" min={1} max={60} step={1} value={bank.maxTenure}
                  onChange={(e) => setBank(bank._key, { maxTenure: Number(e.target.value) || 0 })} className={inputCls} />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>EMI charge (%) per tenure</label>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {gridTenures.map((months) => (
                    <label key={months} className="block">
                      <span className="mb-1 block text-[11px] font-semibold text-slate-400">
                        {months} months
                      </span>
                      <span className="flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={0.01}
                          value={bank.charges?.[String(months)] ?? DEFAULT_EMI_CHARGES[String(months)] ?? 0}
                          onChange={(e) =>
                            setBank(bank._key, {
                              charges: {
                                ...bank.charges,
                                [String(months)]: Number(e.target.value) || 0,
                              },
                            })
                          }
                          className={inputCls}
                        />
                        <span className="text-xs text-slate-400">%</span>
                      </span>
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400">
                  Charge = amount × %. Rows above the bank&apos;s max tenure are not shown.
                </p>
              </div>
            </div>
          </section>
        ))}
        {banks.length === 0 && (
          <p className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-400 dark:border-slate-700">
            No banks yet — add one above.
          </p>
        )}
      </div>

      {error && <p className="mt-4 text-sm text-rose-600">{error}</p>}

      <button
        type="submit"
        disabled={saving}
        className="mt-6 flex items-center gap-2 rounded-lg bg-[#2340D0] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
      >
        <Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save EMI Settings'}
      </button>
    </form>
  );
}
