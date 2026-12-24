'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Printer } from 'lucide-react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { postPdfInBrowser } from '@/lib/pdf/open-pdf';
import { showToast } from '@/components/Toast';
import { calculateEmiCharges } from '@/lib/emi';
import type { EmiConfig } from '@/lib/emi-config-shared';

/**
 * EMI calculator: amount input + bank select, and the table of
 * Month | Charges | Installment | Overall Cost updates live as soon
 * as a valid amount and a bank are chosen — no Calculate button.
 * Every allowed tenure up to the bank's maximum is shown.
 * Charge % per tenure per bank is edited in Admin → EMI Calculator.
 */

const tk = (n: number) => '৳' + Math.round(n).toLocaleString('en-IN');
const pct = (n: number) => `${n.toFixed(2)}%`;

function EmiCalculatorContent({ config }: { config: EmiConfig }) {
  const searchParams = useSearchParams();
  const banks = config.banks;
  const [amount, setAmount] = useState('');
  const [selectedBank, setSelectedBank] = useState('');
  const [productTitle, setProductTitle] = useState('');

  useEffect(() => {
    const amt = searchParams.get('amount') || searchParams.get('price');
    const title = searchParams.get('title') || searchParams.get('name');
    if (amt) {
      const parsed = parseFloat(amt);
      if (!isNaN(parsed) && parsed > 0) setAmount(String(Math.round(parsed)));
    }
    if (title) setProductTitle(decodeURIComponent(title));
  }, [searchParams]);

  // No bank is pre-selected: undefined until the user picks one.
  const bank = banks.find((b) => b.id === selectedBank);

  // Live calculation: valid amount + selected bank => table, instantly.
  const amountValue = Math.round(parseFloat(amount) || 0);
  const isValidAmount = amountValue >= config.settings.minPrice;

  const rows = useMemo(() => {
    if (!isValidAmount || !bank) return [];
    const tenures = config.settings.allowedTenures.filter(
      (months) => months <= bank.maxTenure
    );
    return calculateEmiCharges(amountValue, tenures, bank.charges);
  }, [isValidAmount, amountValue, bank, config.settings.allowedTenures]);

  const lowestRow = useMemo(
    () =>
      rows.length
        ? rows.reduce((best, row) => (row.installment < best.installment ? row : best), rows[0])
        : null,
    [rows]
  );
  const handlePrint = () => {
    if (!isValidAmount || !bank || rows.length === 0) return;
    postPdfInBrowser('/api/pdf/report', {
      scope: 'public',
      report: {
        title: 'EMI Calculator',
        subtitle: productTitle || undefined,
        meta: [
          { label: 'Amount', value: tk(amountValue) },
          {
            label: 'Bank / Card',
            value: bank.cards ? `${bank.name} (${bank.cards})` : bank.name,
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
    <div className="flex min-h-screen flex-col bg-[#f2f4f8] text-gray-800 dark:bg-navy-950 dark:text-slate-100">
      <Navbar />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-4">
        {!config.settings.enabled || banks.length === 0 ? (
          <div className="border border-gray-200 bg-white p-5 text-sm text-gray-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
            EMI is not available right now. Please contact the store for payment options.
          </div>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
            {/* Left: inputs */}
            <div className="border border-gray-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <h1 className="text-xl font-semibold text-gray-900 dark:text-white">EMI Calculator</h1>
              {productTitle && (
                <p className="mt-1 text-[13px] text-gray-500 dark:text-slate-400">{productTitle}</p>
              )}

              <label className="mt-4 block text-sm font-medium text-gray-700 dark:text-slate-200" htmlFor="emi-amount">
                Amount (৳)
              </label>
              <input
                id="emi-amount" type="number" min={0} step={500} value={amount} placeholder="e.g. 32000"
                onChange={(e) => setAmount(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                className="mt-1 w-full rounded border border-gray-300 px-3 py-2 text-[15px] tabular-nums text-gray-900 outline-none focus:border-primary dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <p className="mt-1 text-xs text-gray-500 dark:text-slate-400">EMI available from {tk(config.settings.minPrice)}</p>

              <label className="mt-4 block text-sm font-medium text-gray-700 dark:text-slate-200" htmlFor="emi-bank">
                Bank / Card
              </label>
              <select
                id="emi-bank" value={selectedBank}
                onChange={(e) => setSelectedBank(e.target.value)}
                className="mt-1 w-full rounded border border-gray-300 bg-white px-3 py-2 text-[15px] text-gray-900 outline-none focus:border-primary dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="" disabled>
                  Select Bank
                </option>
                {banks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.cards ? `${b.name} (${b.cards})` : b.name} — up to {b.maxTenure} months
                  </option>
                ))}
              </select>


              {config.settings.disclaimer && (
                <p className="mt-3 text-xs leading-relaxed text-gray-500 dark:text-slate-400">{config.settings.disclaimer}</p>
              )}
            </div>

            {/* Right: results */}
            <div className="border border-gray-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              {!isValidAmount || !bank ? (
                <div className="flex min-h-[320px] items-center justify-center lg:min-h-[380px]">
                  <p className="max-w-sm text-center text-sm text-gray-500 dark:text-slate-400">
                    {!isValidAmount && amountValue > 0
                      ? `EMI is available for products from ${tk(config.settings.minPrice)}.`
                      : !isValidAmount
                        ? 'Enter the amount and select your bank to see the monthly installment plans.'
                        : 'Select your bank to see the monthly installment plans.'}
                  </p>
                </div>
              ) : rows.length === 0 ? (
                <p className="flex min-h-[320px] items-center justify-center text-sm text-gray-500 dark:text-slate-400 lg:min-h-[380px]">
                  No EMI tenure is available for {bank.shortName}.
                </p>
              ) : (
                <div>
                  <p className="text-sm text-gray-700 dark:text-slate-200">
                    Amount: <strong className="tabular-nums">{tk(amountValue)}</strong>
                    {'  |  '}Bank: <strong>{bank.name}</strong>
                    {lowestRow && (
                      <>{'  |  '}Lowest EMI: <strong className="tabular-nums">{tk(lowestRow.installment)}/month</strong> ({lowestRow.months} months)</>
                    )}
                  </p>

                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[480px] border-collapse border border-gray-200 text-sm dark:border-slate-700">
                      <thead>
                        <tr className="bg-gray-100 text-gray-700 dark:bg-slate-800 dark:text-slate-200">
                          <th className="border-b border-gray-200 px-3 py-2 text-center font-semibold dark:border-slate-700">Month</th>
                          <th className="border-b border-gray-200 px-3 py-2 text-right font-semibold dark:border-slate-700">Charges</th>
                          <th className="border-b border-gray-200 px-3 py-2 text-right font-semibold dark:border-slate-700">Installment</th>
                          <th className="border-b border-gray-200 px-3 py-2 text-right font-semibold dark:border-slate-700">Overall Cost</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row, index) => {
                          const isLowest = lowestRow?.months === row.months;
                          return (
                            <tr key={row.months}
                              className={`${index % 2 ? 'bg-gray-50 dark:bg-slate-800/40' : ''} ${isLowest ? 'font-semibold text-gray-900 dark:text-white' : 'text-gray-700 dark:text-slate-200'}`}>
                              <td className="border-b border-gray-100 px-3 py-1.5 text-center tabular-nums dark:border-slate-800">{row.months}</td>
                              <td className="border-b border-gray-100 px-3 py-1.5 text-right tabular-nums dark:border-slate-800">{tk(row.charge)} [{pct(row.chargePercent)}]</td>
                              <td className="border-b border-gray-100 px-3 py-1.5 text-right tabular-nums dark:border-slate-800">{tk(row.installment)}</td>
                              <td className="border-b border-gray-100 px-3 py-1.5 text-right tabular-nums dark:border-slate-800">{tk(row.overallCost)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-3">
                    <p className="text-xs text-gray-500 dark:text-slate-400">Installment is rounded to the nearest taka; overall cost is exact.</p>
                    <button type="button" onClick={handlePrint}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded border border-gray-300 px-3 py-1.5 text-[13px] font-medium text-gray-700 hover:bg-gray-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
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
