'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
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
 */

const tk = (n: number) => '৳' + Math.round(n).toLocaleString('en-IN');
const pct = (n: number) => `${n.toFixed(2)}%`;

const labelCls = 'text-sm text-slate-500 dark:text-slate-400';
const fieldCls =
  'w-full rounded-lg border border-slate-200 bg-transparent px-3 py-2.5 text-base text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:text-white dark:focus:border-slate-500';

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

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-800 dark:bg-navy-950 dark:text-slate-100">
      <Navbar />
      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12 sm:py-16">
        <h1 className="text-xl font-semibold text-slate-900 dark:text-white">EMI Calculator</h1>
        {productTitle && (
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{productTitle}</p>
        )}

        {!config.settings.enabled || !bank ? (
          <div className="mt-8 rounded-2xl border border-slate-200 p-6 text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400 sm:p-8">
            EMI is not available right now. Please contact the store for payment options.
          </div>
        ) : (
          <div className="mt-8 rounded-2xl border border-slate-200 p-6 dark:border-slate-800 sm:p-8">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label className={labelCls} htmlFor="emi-amount">Amount</label>
                <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 dark:border-slate-700">
                  <span className="text-slate-400">৳</span>
                  <input
                    id="emi-amount"
                    type="number"
                    min={0}
                    step={500}
                    value={amount}
                    placeholder="32,000"
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setCalculated(null);
                      setError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCalculate();
                    }}
                    className="w-full bg-transparent py-2.5 text-lg font-semibold text-slate-900 outline-none dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className={labelCls} htmlFor="emi-bank">Bank</label>
                <select
                  id="emi-bank"
                  value={selectedBank}
                  onChange={(e) => {
                    setSelectedBank(e.target.value);
                    setCalculated(null);
                    setError('');
                  }}
                  className={fieldCls}
                >
                  {banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.shortName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCalculate}
              className="mt-5 w-full rounded-lg bg-slate-900 py-3 text-base font-semibold text-force-white transition-colors hover:bg-slate-700 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200 sm:w-auto sm:px-10"
            >
              Calculate
            </button>

            {error && <p className="mt-4 text-sm text-rose-600">{error}</p>}

            {calculated && calculatedBank && (
              <div className="mt-8">
                {rows.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    No EMI tenure is available for {calculatedBank.shortName}.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px] border-collapse text-center text-[15px]">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-700 dark:border-slate-700 dark:text-slate-200">
                          <th className="px-3 py-3 font-semibold">Month</th>
                          <th className="px-3 py-3 font-semibold">Charges</th>
                          <th className="px-3 py-3 font-semibold">Installment</th>
                          <th className="px-3 py-3 font-semibold">Overall Cost</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row) => (
                          <tr
                            key={row.months}
                            className="border-b border-slate-100 text-slate-800 last:border-0 dark:border-slate-800 dark:text-slate-100"
                          >
                            <td className="px-3 py-3">{row.months}</td>
                            <td className="px-3 py-3">
                              {tk(row.charge)}{' '}
                              <span className="text-xs text-sky-600 dark:text-sky-400">
                                [{pct(row.chargePercent)}]
                              </span>
                            </td>
                            <td className="px-3 py-3">{tk(row.installment)}</td>
                            <td className="px-3 py-3">{tk(row.overallCost)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {rows.length > 0 && (
                  <div className="mt-4 text-right">
                    <button
                      type="button"
                      onClick={handlePrint}
                      className="text-sm text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      Print (PDF)
                    </button>
                  </div>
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
