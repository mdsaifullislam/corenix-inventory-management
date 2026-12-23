'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { postPdfInBrowser } from '@/lib/pdf/open-pdf';
import { showToast } from '@/components/Toast';
import { calculateEmi, type EmiScheme } from '@/lib/emi';

const PARTNER_BANKS = [
  { id: 'city-amex', name: 'City Bank PLC', shortName: 'City Amex / Visa', cards: 'American Express & City Visa/Mastercard', maxTenure: 36, typicalFee: 0 },
  { id: 'brac', name: 'BRAC Bank PLC', shortName: 'BRAC Bank', cards: 'Visa, Mastercard & Diners Club', maxTenure: 24, typicalFee: 0 },
  { id: 'ebl', name: 'Eastern Bank PLC (EBL)', shortName: 'Eastern Bank', cards: 'EBL Visa & Mastercard (0% Zip EMI)', maxTenure: 24, typicalFee: 0 },
  { id: 'scb', name: 'Standard Chartered Bank', shortName: 'SCB (Kuch Bhi EMI)', cards: 'Standard Chartered Credit Cards', maxTenure: 24, typicalFee: 0 },
  { id: 'dbbl', name: 'Dutch-Bangla Bank (DBBL)', shortName: 'DBBL Nexus / Visa', cards: 'DBBL Credit Cards', maxTenure: 12, typicalFee: 0 },
  { id: 'prime', name: 'Prime Bank PLC', shortName: 'Prime Bank', cards: 'Prime Bank Credit Cards', maxTenure: 18, typicalFee: 0 },
  { id: 'mtb', name: 'Mutual Trust Bank (MTB)', shortName: 'MTB Card', cards: 'MTB Credit Cards', maxTenure: 24, typicalFee: 0 },
  { id: 'dhaka-bank', name: 'Dhaka Bank PLC', shortName: 'Dhaka Bank', cards: 'Dhaka Bank Cards', maxTenure: 18, typicalFee: 0 },
];

const TENURES = [3, 6, 9, 12, 18, 24, 36];
const DOWN_PERCENTS = [0, 10, 20, 30, 50];
const tk = (n: number) => '৳' + Math.round(n).toLocaleString('en-IN');

const labelCls = 'text-sm text-slate-500 dark:text-slate-400';
const fieldCls =
  'w-full rounded-lg border border-slate-200 bg-transparent px-3 py-2.5 text-base text-slate-900 outline-none focus:border-slate-400 dark:border-slate-700 dark:text-white dark:focus:border-slate-500';

function EmiCalculatorContent() {
  const searchParams = useSearchParams();
  const [productPrice, setProductPrice] = useState(75000);
  const [downPercent, setDownPercent] = useState(0);
  const [tenureMonths, setTenureMonths] = useState(12);
  const [selectedBank, setSelectedBank] = useState('city-amex');
  const [scheme, setScheme] = useState<EmiScheme>('zero_percent');
  const [interestRate, setInterestRate] = useState(0);
  const [feePercent, setFeePercent] = useState(0);
  const [productTitle, setProductTitle] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const bank = PARTNER_BANKS.find((b) => b.id === selectedBank) || PARTNER_BANKS[0];
  const downPayment = Math.round((productPrice * downPercent) / 100);

  useEffect(() => {
    const amt = searchParams.get('amount') || searchParams.get('price');
    const title = searchParams.get('title') || searchParams.get('name');
    if (amt) {
      const parsed = parseFloat(amt);
      if (!isNaN(parsed) && parsed > 0) setProductPrice(Math.round(parsed));
    }
    if (title) setProductTitle(decodeURIComponent(title));
  }, [searchParams]);

  useEffect(() => {
    if (tenureMonths > bank.maxTenure) setTenureMonths(bank.maxTenure);
  }, [bank.maxTenure, tenureMonths]);

  const result = useMemo(
    () =>
      calculateEmi({
        price: productPrice,
        downPayment,
        months: Math.min(tenureMonths, bank.maxTenure),
        scheme,
        annualRatePercent: interestRate,
        feePercent,
      }),
    [productPrice, downPayment, tenureMonths, bank.maxTenure, scheme, interestRate, feePercent]
  );

  const handleBankChange = (id: string) => {
    const next = PARTNER_BANKS.find((b) => b.id === id) || PARTNER_BANKS[0];
    setSelectedBank(next.id);
    setScheme('zero_percent');
    setInterestRate(0);
    setFeePercent(next.typicalFee);
    if (tenureMonths > next.maxTenure) setTenureMonths(next.maxTenure);
  };

  const handleSchemeChange = (next: EmiScheme) => {
    setScheme(next);
    if (next === 'zero_percent') setInterestRate(0);
    else if (interestRate === 0) setInterestRate(next === 'flat_rate' ? 7.0 : 9.5);
  };

  const handlePrint = () => {
    if (result.principal <= 0 || result.schedule.length === 0) {
      showToast('Enter a product price first to print an EMI plan.', 'warning');
      return;
    }
    const schemeLabel =
      scheme === 'zero_percent'
        ? '0% Interest EMI'
        : scheme === 'flat_rate'
          ? `Flat Rate (${interestRate}% p.a.)`
          : `Reducing Balance (${interestRate}% p.a.)`;
    postPdfInBrowser('/api/pdf/report', {
      scope: 'public',
      report: {
        title: 'EMI Payment Plan',
        subtitle: productTitle || undefined,
        meta: [
          { label: 'Bank / Card', value: `${bank.name} (${bank.cards})` },
          { label: 'Scheme', value: schemeLabel },
          { label: 'Tenure', value: `${tenureMonths} months` },
          { label: 'Date', value: new Date().toLocaleDateString('en-GB') },
        ],
        sections: [
          {
            heading: 'Plan Summary',
            columns: [
              { label: 'Item', width: 2 },
              { label: 'Amount', align: 'right', width: 1.2 },
            ],
            rows: [
              ['Product Price', tk(productPrice)],
              ['Down Payment', tk(downPayment)],
              ['Principal (Financed)', tk(result.principal)],
              ['Monthly EMI', tk(result.monthlyEmi)],
              ['Total Interest', tk(result.totalInterest)],
              ...(result.fee > 0 ? [['Bank Processing Fee', tk(result.fee)]] : []),
              ['Total Payable', tk(result.totalPayable)],
            ],
          },
          {
            heading: 'Monthly Schedule',
            columns: [
              { label: 'Month', align: 'center', width: 0.7 },
              { label: 'Beginning Balance', align: 'right', width: 1.4 },
              { label: 'EMI', align: 'right', width: 1.1 },
              { label: 'Principal', align: 'right', width: 1.1 },
              { label: 'Interest', align: 'right', width: 1.1 },
              { label: 'Ending Balance', align: 'right', width: 1.4 },
            ],
            rows: result.schedule.map((row) => [
              String(row.month),
              tk(row.beginningBalance),
              tk(row.emi),
              tk(row.principal),
              tk(row.interest),
              tk(row.endingBalance),
            ]),
          },
        ],
        notes: [
          'EMI availability, tenure and processing fees are subject to bank approval and card eligibility.',
          'This plan is an estimate generated from the EMI calculator; final terms are confirmed at checkout.',
        ],
        filename: 'EMI-Plan',
      },
    }).catch((e) => showToast(e.message || 'Could not generate the EMI plan PDF.', 'error'));
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-800 dark:bg-navy-950 dark:text-slate-100">
      <Navbar />
      <main className="mx-auto w-full max-w-xl flex-1 px-4 py-12 sm:py-16">
        <h1 className="text-xl font-semibold text-slate-900 dark:text-white">EMI Calculator</h1>
        {productTitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{productTitle}</p>}

        <div className="mt-8 space-y-6 rounded-2xl border border-slate-200 p-6 dark:border-slate-800 sm:p-8">
          <div className="space-y-2">
            <label className={labelCls} htmlFor="emi-price">Product price</label>
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 dark:border-slate-700">
              <span className="text-slate-400">৳</span>
              <input
                id="emi-price"
                type="number" min={0} step={500} value={productPrice}
                onChange={(e) => setProductPrice(Math.max(0, parseInt(e.target.value) || 0))}
                className="w-full bg-transparent py-2.5 text-lg font-semibold text-slate-900 outline-none dark:text-white"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className={labelCls} htmlFor="emi-bank">Bank / card</label>
            <select id="emi-bank" value={selectedBank} onChange={(e) => handleBankChange(e.target.value)} className={fieldCls}>
              {PARTNER_BANKS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.shortName} — up to {b.maxTenure} months
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <p className={labelCls}>Tenure</p>
            <div className="flex flex-wrap gap-2">
              {TENURES.map((months) => {
                const disabled = months > bank.maxTenure;
                return (
                  <button
                    key={months}
                    disabled={disabled}
                    title={disabled ? `${bank.shortName} allows up to ${bank.maxTenure} months` : undefined}
                    onClick={() => setTenureMonths(months)}
                    className={`rounded-full px-3.5 py-1.5 text-sm ${
                      tenureMonths === months
                        ? 'bg-slate-900 font-semibold text-force-white dark:bg-white dark:text-slate-900'
                        : disabled
                          ? 'cursor-not-allowed text-slate-300 dark:text-slate-600'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {months}M
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <p className={labelCls}>
              Down payment{downPayment > 0 ? ` — ${tk(downPayment)}` : ''}
            </p>
            <div className="flex flex-wrap gap-2">
              {DOWN_PERCENTS.map((pct) => (
                <button
                  key={pct}
                  onClick={() => setDownPercent(pct)}
                  className={`rounded-full px-3.5 py-1.5 text-sm ${
                    downPercent === pct
                      ? 'bg-slate-900 font-semibold text-force-white dark:bg-white dark:text-slate-900'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {pct === 0 ? 'None' : `${pct}%`}
                </button>
              ))}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-6 dark:border-slate-800">
            <p className={labelCls}>Monthly EMI · {tenureMonths} months</p>
            <p className="mt-1 text-5xl font-bold tracking-tight text-slate-900 dark:text-white">
              {tk(result.monthlyEmi)}
              <span className="ml-1 text-base font-normal text-slate-400">/mo</span>
            </p>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              Total payable {tk(result.totalPayable)} · Interest + fee {tk(result.totalInterest + result.fee)}
            </p>
          </div>

          {showAdvanced && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {([
                  ['zero_percent', '0% EMI'],
                  ['reducing_balance', 'Reducing'],
                  ['flat_rate', 'Flat rate'],
                ] as [EmiScheme, string][]).map(([value, text]) => (
                  <button
                    key={value}
                    onClick={() => handleSchemeChange(value)}
                    className={`rounded-full px-3.5 py-1.5 text-sm ${
                      scheme === value
                        ? 'bg-slate-900 font-semibold text-force-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {text}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-4">
                {scheme !== 'zero_percent' && (
                  <div className="space-y-2">
                    <label className={labelCls} htmlFor="emi-rate">Interest (% / year)</label>
                    <input
                      id="emi-rate"
                      type="number" min={0} max={30} step={0.5} value={interestRate}
                      onChange={(e) => setInterestRate(Math.max(0, parseFloat(e.target.value) || 0))}
                      className={fieldCls}
                    />
                  </div>
                )}
                <div className="space-y-2">
                  <label className={labelCls} htmlFor="emi-fee">Bank fee (%)</label>
                  <input
                    id="emi-fee"
                    type="number" min={0} max={10} step={0.5} value={feePercent}
                    onChange={(e) => setFeePercent(Math.max(0, parseFloat(e.target.value) || 0))}
                    className={fieldCls}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between text-sm">
            <button
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              {showAdvanced ? 'Hide advanced' : 'Advanced'}
            </button>
            <button onClick={handlePrint} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
              Print plan (PDF)
            </button>
          </div>
        </div>

        <p className="mt-4 text-center text-xs text-slate-400">
          Estimate only — subject to bank approval and card eligibility.
        </p>
      </main>
      <Footer />
    </div>
  );
}

export default function EmiCalculatorPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-slate-500">Loading…</div>}>
      <EmiCalculatorContent />
    </Suspense>
  );
}
