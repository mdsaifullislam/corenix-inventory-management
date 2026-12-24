'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  BadgePercent,
  Calculator,
  CalendarRange,
  Check,
  CreditCard,
  Landmark,
  Printer,
  Sparkles,
  Wallet,
} from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { postPdfInBrowser } from '@/lib/pdf/open-pdf';
import { showToast } from '@/components/Toast';
import { calculateEmiCharges } from '@/lib/emi';
import type { EmiConfig } from '@/lib/emi-config-shared';

/**
 * EMI calculator, exactly as specified: amount input + bank select,
 * press Calculate, then a table of Month | Charges | Installment |
 * Overall Cost for every allowed tenure up to the bank's maximum.
 * Charge % per tenure per bank is edited in Admin → EMI Calculator.
 * Visual layer only — calculation logic unchanged.
 */

const tk = (n: number) => '৳' + Math.round(n).toLocaleString('en-IN');
const pct = (n: number) => `${n.toFixed(2)}%`;

const BANK_GRADIENTS = [
  'from-emerald-500 to-teal-600',
  'from-blue-500 to-indigo-600',
  'from-violet-500 to-purple-600',
  'from-rose-500 to-pink-600',
  'from-amber-500 to-orange-600',
  'from-cyan-500 to-sky-600',
  'from-fuchsia-500 to-pink-600',
  'from-lime-500 to-green-600',
];

const QUICK_AMOUNTS = [10000, 32000, 50000, 100000];

function EmiCalculatorContent({ config }: { config: EmiConfig }) {
  const searchParams = useSearchParams();
  const banks = config.banks;
  const [amount, setAmount] = useState('');
  const [selectedBank, setSelectedBank] = useState(banks[0]?.id ?? '');
  const [productTitle, setProductTitle] = useState('');
  const [error, setError] = useState('');
  // Snapshot of what was calculated; table shows only after Calculate.
  const [calculated, setCalculated] = useState<{ amount: number; bankId: string } | null>(null);

  useEffect(() => {
    const amt = searchParams.get('amount') || searchParams.get('price');
    const title = searchParams.get('title') || searchParams.get('name');
    if (amt) {
      const parsed = parseFloat(amt);
      if (!isNaN(parsed) && parsed > 0) setAmount(String(Math.round(parsed)));
    }
    if (title) setProductTitle(decodeURIComponent(title));
  }, [searchParams]);

  const bank = banks.find((b) => b.id === selectedBank) || banks[0];
  const calculatedBank = calculated
    ? banks.find((b) => b.id === calculated.bankId) || bank
    : null;

  const rows = useMemo(() => {
    if (!calculated || !calculatedBank) return [];
    const tenures = config.settings.allowedTenures.filter(
      (months) => months <= calculatedBank.maxTenure
    );
    return calculateEmiCharges(calculated.amount, tenures, calculatedBank.charges);
  }, [calculated, calculatedBank, config.settings.allowedTenures]);

  const lowestRow = useMemo(
    () =>
      rows.length
        ? rows.reduce((best, row) => (row.installment < best.installment ? row : best), rows[0])
        : null,
    [rows]
  );
  const maxChargePercent = useMemo(
    () => Math.max(1, ...rows.map((row) => row.chargePercent)),
    [rows]
  );

  const handleCalculate = () => {
    const value = Math.round(parseFloat(amount) || 0);
    if (!bank) return;
    if (value <= 0) {
      setError('Enter an amount first.');
      setCalculated(null);
      return;
    }
    if (value < config.settings.minPrice) {
      setError(`EMI is available for products from ${tk(config.settings.minPrice)}.`);
      setCalculated(null);
      return;
    }
    setError('');
    setCalculated({ amount: value, bankId: bank.id });
  };

  const handlePrint = () => {
    if (!calculated || !calculatedBank || rows.length === 0) return;
    postPdfInBrowser('/api/pdf/report', {
      scope: 'public',
      report: {
        title: 'EMI Calculator',
        subtitle: productTitle || undefined,
        meta: [
          { label: 'Amount', value: tk(calculated.amount) },
          {
            label: 'Bank / Card',
            value: calculatedBank.cards
              ? `${calculatedBank.name} (${calculatedBank.cards})`
              : calculatedBank.name,
          },
          { label: 'Date', value: new Date().toLocaleDateString('en-GB') },
        ],
        sections: [
          {
            heading: 'EMI Charges',
            columns: [
              { label: 'Month', align: 'center', width: 0.8 },
              { label: 'Charges', align: 'right', width: 1.4 },
              { label: 'Installment', align: 'right', width: 1.4 },
              { label: 'Overall Cost', align: 'right', width: 1.4 },
            ],
            rows: rows.map((row) => [
              String(row.months),
              `${tk(row.charge)} [${pct(row.chargePercent)}]`,
              tk(row.installment),
              tk(row.overallCost),
            ]),
          },
        ],
        notes: [
          config.settings.disclaimer,
          'Installment is rounded to the nearest taka; overall cost (amount + charge) is exact.',
        ].filter(Boolean),
        filename: 'EMI-Calculator',
      },
    }).catch((e) => showToast(e.message || 'Could not generate the EMI PDF.', 'error'));
  };

  const clearResult = () => {
    setCalculated(null);
    setError('');
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100">
      <style>{`
        @keyframes emi-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes emi-bar { from { width: 0; } }
        .emi-rise { animation: emi-rise .45s cubic-bezier(.22,1,.36,1) both; }
        .emi-bar { animation: emi-bar .7s cubic-bezier(.22,1,.36,1) both; }
      `}</style>
      <Navbar />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-4 sm:py-6">
        {/* Header */}
        <div className="emi-rise relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-600 to-sky-700 px-6 py-4 text-white shadow-lg shadow-emerald-600/20 sm:px-8">
          <div className="pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full bg-white/10" />
          <div className="pointer-events-none absolute -bottom-16 right-24 h-36 w-36 rounded-full bg-white/10" />
          <div className="relative flex items-start gap-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/20 backdrop-blur">
              <Calculator className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-extrabold tracking-tight sm:text-2xl">EMI Calculator</h1>
              <p className="mt-1 text-sm text-emerald-50/90">
                Enter an amount, pick your bank, and see every monthly plan instantly.
              </p>
              {productTitle && (
                <span className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold backdrop-blur">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{productTitle}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {!config.settings.enabled || !bank ? (
          <div className="mt-6 rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 sm:p-8">
            EMI is not available right now. Please contact the store for payment options.
          </div>
        ) : (
          <div
            className="emi-rise mt-4 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-5"
            style={{ animationDelay: '60ms' }}
          >
            {/* Amount */}
            <label
              className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200"
              htmlFor="emi-amount"
            >
              <Wallet className="h-4 w-4 text-emerald-600" /> Amount
            </label>
            <div className="mt-2 flex items-center gap-2 rounded-2xl border-2 border-slate-200 bg-slate-50 px-4 transition-colors focus-within:border-emerald-500 focus-within:bg-white dark:border-slate-700 dark:bg-slate-800/60 dark:focus-within:border-emerald-500 dark:focus-within:bg-slate-900">
              <span className="text-xl font-extrabold text-emerald-600">৳</span>
              <input
                id="emi-amount"
                type="number"
                min={0}
                step={500}
                value={amount}
                placeholder="32,000"
                onChange={(e) => {
                  setAmount(e.target.value);
                  clearResult();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCalculate();
                }}
                className="w-full bg-transparent py-2.5 text-xl font-extrabold tabular-nums text-slate-900 outline-none placeholder:text-slate-300 dark:text-white dark:placeholder:text-slate-600"
              />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_AMOUNTS.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setAmount(String(value));
                    clearResult();
                  }}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors ${
                    Number(amount) === value
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-emerald-900/40 dark:hover:text-emerald-300'
                  }`}
                >
                  {tk(value)}
                </button>
              ))}
              <span className="ml-auto self-center text-xs text-slate-400">
                EMI from {tk(config.settings.minPrice)}
              </span>
            </div>

            {/* Bank cards */}
            <p className="mt-4 flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
              <Landmark className="h-4 w-4 text-emerald-600" /> Bank / Card
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Bank">
              {banks.map((b, index) => {
                const selected = b.id === selectedBank;
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setSelectedBank(b.id);
                      clearResult();
                    }}
                    className={`relative flex flex-row items-center gap-2 rounded-2xl border-2 p-2.5 text-left transition-all ${
                      selected
                        ? 'border-emerald-500 bg-emerald-50 shadow-sm shadow-emerald-500/10 dark:bg-emerald-900/20'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-sm font-extrabold text-white ${BANK_GRADIENTS[index % BANK_GRADIENTS.length]}`}
                    >
                      {b.shortName.charAt(0)}
                    </span>
                    <span className="w-full">
                      <span className="block truncate text-[13px] font-bold leading-tight text-slate-800 dark:text-slate-100">
                        {b.shortName}
                      </span>
                      <span className="mt-0.5 block text-[11px] font-medium text-slate-400">
                        Up to {b.maxTenure} months
                      </span>
                    </span>
                    {selected && (
                      <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500 text-white">
                        <Check className="h-3 w-3" strokeWidth={3.5} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleCalculate}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 py-3 text-base font-extrabold text-white shadow-lg shadow-emerald-500/30 transition-all hover:from-emerald-400 hover:to-teal-500 hover:shadow-emerald-500/40 active:scale-[0.99] sm:w-auto sm:px-14"
            >
              <CreditCard className="h-5 w-5" />
              Calculate
            </button>

            {error && (
              <p className="emi-rise mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </p>
            )}

            {calculated && calculatedBank && (
              <div className="emi-rise mt-8" key={`${calculated.amount}-${calculated.bankId}`}>
                {rows.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    No EMI tenure is available for {calculatedBank.shortName}.
                  </p>
                ) : (
                  <>
                    {/* Summary cards */}
                    <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                      <div className="rounded-2xl bg-slate-50 p-3.5 dark:bg-slate-800/60 sm:p-4">
                        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                          <Wallet className="h-3.5 w-3.5" /> Amount
                        </p>
                        <p className="mt-1 truncate text-base font-extrabold tabular-nums text-slate-900 dark:text-white sm:text-xl">
                          {tk(calculated.amount)}
                        </p>
                        <p className="truncate text-[11px] font-medium text-slate-400">
                          {calculatedBank.shortName}
                        </p>
                      </div>
                      <div className="rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 p-3.5 text-white shadow-md shadow-emerald-500/25 sm:p-4">
                        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-100">
                          <BadgePercent className="h-3.5 w-3.5" /> Lowest EMI
                        </p>
                        <p className="mt-1 truncate text-base font-extrabold tabular-nums sm:text-xl">
                          {lowestRow ? `${tk(lowestRow.installment)}/mo` : '—'}
                        </p>
                        <p className="truncate text-[11px] font-medium text-emerald-100">
                          {lowestRow ? `for ${lowestRow.months} months` : ''}
                        </p>
                      </div>
                      <div className="rounded-2xl bg-slate-50 p-3.5 dark:bg-slate-800/60 sm:p-4">
                        <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400">
                          <CalendarRange className="h-3.5 w-3.5" /> Max Tenure
                        </p>
                        <p className="mt-1 truncate text-base font-extrabold tabular-nums text-slate-900 dark:text-white sm:text-xl">
                          {calculatedBank.maxTenure} months
                        </p>
                        <p className="truncate text-[11px] font-medium text-slate-400">
                          {rows.length} plan{rows.length === 1 ? '' : 's'} available
                        </p>
                      </div>
                    </div>

                    {/* Result table */}
                    <div className="mt-4 overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full min-w-[540px] border-collapse text-[15px]">
                        <thead>
                          <tr className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                            <th className="px-4 py-3 font-bold">Month</th>
                            <th className="px-4 py-3 font-bold">Charges</th>
                            <th className="px-4 py-3 text-right font-bold">Installment</th>
                            <th className="px-4 py-3 text-right font-bold">Overall Cost</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row, index) => {
                            const isLowest = lowestRow?.months === row.months;
                            return (
                              <tr
                                key={row.months}
                                className={`emi-rise border-t border-slate-100 dark:border-slate-800 ${
                                  isLowest
                                    ? 'bg-emerald-50/80 dark:bg-emerald-900/20'
                                    : index % 2
                                      ? 'bg-slate-50/50 dark:bg-slate-800/30'
                                      : ''
                                }`}
                                style={{ animationDelay: `${index * 45}ms` }}
                              >
                                <td className="px-4 py-3">
                                  <span
                                    className={`inline-flex min-w-11 items-center justify-center rounded-full px-2.5 py-1 text-sm font-extrabold tabular-nums ${
                                      isLowest
                                        ? 'bg-emerald-500 text-white'
                                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
                                    }`}
                                  >
                                    {row.months}
                                  </span>
                                </td>
                                <td className="px-4 py-3">
                                  <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                                    {tk(row.charge)}
                                  </span>{' '}
                                  <span className="ml-1 inline-flex rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-bold tabular-nums text-sky-700 dark:bg-sky-900/40 dark:text-sky-300">
                                    {pct(row.chargePercent)}
                                  </span>
                                  <span className="mt-1.5 block h-1.5 w-24 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                    <span
                                      className="emi-bar block h-full rounded-full bg-gradient-to-r from-sky-400 to-blue-500"
                                      style={{
                                        width: `${Math.max(4, (row.chargePercent / maxChargePercent) * 100)}%`,
                                        animationDelay: `${index * 45}ms`,
                                      }}
                                    />
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <span className="text-base font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">
                                    {tk(row.installment)}
                                  </span>
                                  <span className="text-xs font-medium text-slate-400">/mo</span>
                                  {isLowest && (
                                    <span className="mt-1 block text-[11px] font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">
                                      Lowest monthly
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                                  {tk(row.overallCost)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="mt-4 text-right">
                      <button
                        type="button"
                        onClick={handlePrint}
                        className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600 transition-colors hover:border-emerald-300 hover:text-emerald-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-emerald-700 dark:hover:text-emerald-300"
                      >
                        <Printer className="h-4 w-4" /> Print (PDF)
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {config.settings.disclaimer && (
          <p className="mt-4 text-center text-xs text-slate-400">{config.settings.disclaimer}</p>
        )}
      </main>
      <Footer />
    </div>
  );
}

export default function EmiCalculatorClient({ config }: { config: EmiConfig }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center text-slate-500">
          Loading…
        </div>
      }
    >
      <EmiCalculatorContent config={config} />
    </Suspense>
  );
}
