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
        @keyframes emi-rise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes emi-bar { from { width: 0; } }
        .emi-rise { animation: emi-rise .4s cubic-bezier(.22,1,.36,1) both; }
        .emi-bar { animation: emi-bar .6s cubic-bezier(.22,1,.36,1) both; }
      `}</style>
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-3">
        {!config.settings.enabled || !bank ? (
          <div className="rounded-3xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            EMI is not available right now. Please contact the store for payment options.
          </div>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[370px_minmax(0,1fr)]">
            {/* LEFT: header + inputs */}
            <div className="emi-rise">
              <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-600 to-sky-700 px-5 py-3.5 text-white shadow-lg shadow-emerald-600/20">
                <div className="pointer-events-none absolute -right-10 -top-14 h-36 w-36 rounded-full bg-white/10" />
                <div className="relative flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/20 backdrop-blur">
                    <Calculator className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <h1 className="text-xl font-extrabold leading-tight tracking-tight">EMI Calculator</h1>
                    <p className="text-xs text-emerald-50/90">Amount + bank, every monthly plan instantly.</p>
                  </div>
                </div>
                {productTitle && (
                  <span className="relative mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-semibold backdrop-blur">
                    <Sparkles className="h-3 w-3 shrink-0" />
                    <span className="truncate">{productTitle}</span>
                  </span>
                )}
              </div>

              <div className="mt-3 rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200" htmlFor="emi-amount">
                  <Wallet className="h-4 w-4 text-emerald-600" /> Amount
                  <span className="ml-auto text-[11px] font-medium text-slate-400">EMI from {tk(config.settings.minPrice)}</span>
                </label>
                <div className="mt-1.5 flex items-center gap-2 rounded-2xl border-2 border-slate-200 bg-slate-50 px-3.5 transition-colors focus-within:border-emerald-500 focus-within:bg-white dark:border-slate-700 dark:bg-slate-800/60 dark:focus-within:border-emerald-500 dark:focus-within:bg-slate-900">
                  <span className="text-lg font-extrabold text-emerald-600">৳</span>
                  <input
                    id="emi-amount" type="number" min={0} step={500} value={amount} placeholder="32,000"
                    onChange={(e) => { setAmount(e.target.value); clearResult(); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleCalculate(); }}
                    className="w-full bg-transparent py-2 text-xl font-extrabold tabular-nums text-slate-900 outline-none placeholder:text-slate-300 dark:text-white dark:placeholder:text-slate-600"
                  />
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {QUICK_AMOUNTS.map((value) => (
                    <button key={value} type="button" onClick={() => { setAmount(String(value)); clearResult(); }}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors ${Number(amount) === value ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-emerald-50 hover:text-emerald-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-emerald-900/40 dark:hover:text-emerald-300'}`}>
                      {tk(value)}
                    </button>
                  ))}
                </div>

                <p className="mt-3 flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
                  <Landmark className="h-4 w-4 text-emerald-600" /> Bank / Card
                </p>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Bank">
                  {banks.map((b, index) => {
                    const selected = b.id === selectedBank;
                    return (
                      <button key={b.id} type="button" role="radio" aria-checked={selected}
                        onClick={() => { setSelectedBank(b.id); clearResult(); }}
                        className={`relative flex items-center gap-2 rounded-xl border-2 px-2 py-1.5 text-left transition-all ${selected ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600 dark:hover:bg-slate-800'}`}>
                        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-xs font-extrabold text-white ${BANK_GRADIENTS[index % BANK_GRADIENTS.length]}`}>{b.shortName.charAt(0)}</span>
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-bold leading-tight text-slate-800 dark:text-slate-100">{b.shortName}</span>
                          <span className="block text-[10px] font-medium leading-tight text-slate-400">Up to {b.maxTenure} mo</span>
                        </span>
                        {selected && (<span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-2.5 w-2.5" strokeWidth={3.5} /></span>)}
                      </button>
                    );
                  })}
                </div>

                <button type="button" onClick={handleCalculate}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 py-2.5 text-base font-extrabold text-white shadow-lg shadow-emerald-500/30 transition-all hover:from-emerald-400 hover:to-teal-500 active:scale-[0.99]">
                  <CreditCard className="h-5 w-5" /> Calculate
                </button>

                {error && (
                  <p className="emi-rise mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-semibold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>
                )}
                {config.settings.disclaimer && (
                  <p className="mt-3 text-center text-[11px] leading-snug text-slate-400">{config.settings.disclaimer}</p>
                )}
              </div>
            </div>

            {/* RIGHT: results / placeholder, same height, no jump */}
            <div className="emi-rise rounded-3xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900" style={{ animationDelay: '60ms' }}>
              {!calculated || !calculatedBank ? (
                <div className="flex min-h-[430px] flex-col items-center justify-center text-center lg:min-h-[512px]">
                  <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/30">
                    <BadgePercent className="h-8 w-8" />
                  </span>
                  <p className="mt-4 text-lg font-extrabold text-slate-800 dark:text-slate-100">Your EMI plans will appear here</p>
                  <p className="mt-1 max-w-xs text-sm text-slate-400">Enter an amount, pick your bank and press Calculate — month, charges, installment and overall cost, all in this window.</p>
                  <div className="mt-5 flex gap-1.5">
                    {[3, 6, 9, 12, 18, 24, 36].map((m) => (
                      <span key={m} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-extrabold tabular-nums text-slate-500 dark:bg-slate-800 dark:text-slate-400">{m} mo</span>
                    ))}
                  </div>
                </div>
              ) : rows.length === 0 ? (
                <p className="flex min-h-[430px] items-center justify-center text-sm text-slate-500 dark:text-slate-400 lg:min-h-[512px]">
                  No EMI tenure is available for {calculatedBank.shortName}.
                </p>
              ) : (
                <div className="emi-rise" key={`${calculated.amount}-${calculated.bankId}`}>
                  {/* Summary strip */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-2xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                      <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400"><Wallet className="h-3 w-3" /> Amount</p>
                      <p className="truncate text-base font-extrabold tabular-nums text-slate-900 dark:text-white">{tk(calculated.amount)}</p>
                      <p className="truncate text-[10px] font-medium text-slate-400">{calculatedBank.shortName}</p>
                    </div>
                    <div className="rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 px-3 py-2 text-white shadow-md shadow-emerald-500/25">
                      <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-emerald-100"><BadgePercent className="h-3 w-3" /> Lowest EMI</p>
                      <p className="truncate text-base font-extrabold tabular-nums">{lowestRow ? `${tk(lowestRow.installment)}/mo` : '—'}</p>
                      <p className="truncate text-[10px] font-medium text-emerald-100">{lowestRow ? `for ${lowestRow.months} months` : ''}</p>
                    </div>
                    <div className="rounded-2xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
                      <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-slate-400"><CalendarRange className="h-3 w-3" /> Max Tenure</p>
                      <p className="truncate text-base font-extrabold tabular-nums text-slate-900 dark:text-white">{calculatedBank.maxTenure} months</p>
                      <p className="truncate text-[10px] font-medium text-slate-400">{rows.length} plan{rows.length === 1 ? '' : 's'} available</p>
                    </div>
                  </div>

                  {/* Compact result table: 8 rows fit */}
                  <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full min-w-[480px] border-collapse text-sm">
                      <thead>
                        <tr className="bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                          <th className="px-3 py-2 font-bold">Month</th>
                          <th className="px-3 py-2 font-bold">Charges</th>
                          <th className="px-3 py-2 text-right font-bold">Installment</th>
                          <th className="px-3 py-2 text-right font-bold">Overall Cost</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row, index) => {
                          const isLowest = lowestRow?.months === row.months;
                          return (
                            <tr key={row.months} style={{ animationDelay: `${index * 35}ms` }}
                              className={`emi-rise border-t border-slate-100 dark:border-slate-800 ${isLowest ? 'bg-emerald-50/80 dark:bg-emerald-900/20' : index % 2 ? 'bg-slate-50/50 dark:bg-slate-800/30' : ''}`}>
                              <td className="px-3 py-1.5">
                                <span className={`inline-flex min-w-9 items-center justify-center rounded-full px-2 py-0.5 text-[13px] font-extrabold tabular-nums ${isLowest ? 'bg-emerald-500 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>{row.months}</span>
                              </td>
                              <td className="px-3 py-1.5">
                                <span className="font-semibold tabular-nums text-slate-800 dark:text-slate-100">{tk(row.charge)}</span>
                                <span className="ml-1.5 inline-flex rounded-full bg-sky-100 px-1.5 py-px text-[10px] font-bold tabular-nums text-sky-700 dark:bg-sky-900/40 dark:text-sky-300">{pct(row.chargePercent)}</span>
                                <span className="mt-1 block h-1 w-20 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                  <span className="emi-bar block h-full rounded-full bg-gradient-to-r from-sky-400 to-blue-500" style={{ width: `${Math.max(4, (row.chargePercent / maxChargePercent) * 100)}%`, animationDelay: `${index * 35}ms` }} />
                                </span>
                              </td>
                              <td className="px-3 py-1.5 text-right">
                                <span className="text-[15px] font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400">{tk(row.installment)}</span>
                                <span className="text-[11px] font-medium text-slate-400">/mo</span>
                                {isLowest && <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide text-emerald-600 dark:text-emerald-400">Lowest</span>}
                              </td>
                              <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-slate-700 dark:text-slate-200">{tk(row.overallCost)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-3 flex items-center justify-between">
                    <p className="text-[11px] text-slate-400">Installment rounded to nearest taka; overall cost exact.</p>
                    <button type="button" onClick={handlePrint}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-[13px] font-bold text-slate-600 transition-colors hover:border-emerald-300 hover:text-emerald-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-emerald-700 dark:hover:text-emerald-300">
                      <Printer className="h-4 w-4" /> Print (PDF)
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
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
