'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { useCart } from '@/context/CartContext';
import { postPdfInBrowser } from '@/lib/pdf/open-pdf';
import { showToast } from '@/components/Toast';
import { calculateEmi, type EmiScheme } from '@/lib/emi';
import { ChevronDown, Printer, Share2, ShoppingBag } from 'lucide-react';

interface BankPartner {
  id: string;
  name: string;
  shortName: string;
  cards: string;
  maxTenure: number;
  zeroPercentAvailable: boolean;
  typicalFee: number; // in percent
  badge: string;
}

const PARTNER_BANKS: BankPartner[] = [
  { id: 'city-amex', name: 'City Bank PLC', shortName: 'City Amex / Visa', cards: 'American Express & City Visa/Mastercard', maxTenure: 36, zeroPercentAvailable: true, typicalFee: 0, badge: 'Up to 36 Months' },
  { id: 'brac', name: 'BRAC Bank PLC', shortName: 'BRAC Bank', cards: 'Visa, Mastercard & Diners Club', maxTenure: 24, zeroPercentAvailable: true, typicalFee: 0, badge: 'Up to 24 Months' },
  { id: 'ebl', name: 'Eastern Bank PLC (EBL)', shortName: 'Eastern Bank', cards: 'EBL Visa & Mastercard (0% Zip EMI)', maxTenure: 24, zeroPercentAvailable: true, typicalFee: 0, badge: '0% Zip EMI' },
  { id: 'scb', name: 'Standard Chartered Bank', shortName: 'SCB (Kuch Bhi EMI)', cards: 'Standard Chartered Credit Cards', maxTenure: 24, zeroPercentAvailable: true, typicalFee: 0, badge: 'Kuch Bhi EMI' },
  { id: 'dbbl', name: 'Dutch-Bangla Bank (DBBL)', shortName: 'DBBL Nexus / Visa', cards: 'DBBL Credit Cards', maxTenure: 12, zeroPercentAvailable: true, typicalFee: 0, badge: 'Up to 12 Months' },
  { id: 'prime', name: 'Prime Bank PLC', shortName: 'Prime Bank', cards: 'Prime Bank Credit Cards', maxTenure: 18, zeroPercentAvailable: true, typicalFee: 0, badge: 'Up to 18 Months' },
  { id: 'mtb', name: 'Mutual Trust Bank (MTB)', shortName: 'MTB Card', cards: 'MTB Credit Cards', maxTenure: 24, zeroPercentAvailable: true, typicalFee: 0, badge: 'Up to 24 Months' },
  { id: 'dhaka-bank', name: 'Dhaka Bank PLC', shortName: 'Dhaka Bank', cards: 'Dhaka Bank Cards', maxTenure: 18, zeroPercentAvailable: true, typicalFee: 0, badge: 'Up to 18 Months' },
];

const TENURES = [3, 6, 9, 12, 18, 24, 36];
const tk = (n: number) => '৳' + Math.round(n).toLocaleString('en-IN');

const labelCls = 'text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300';
const inputBoxCls =
  'flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-navy-950 px-3 py-2';
const inputCls =
  'w-28 bg-transparent text-right text-sm font-extrabold text-slate-900 dark:text-white outline-none';

function EmiCalculatorContent() {
  const searchParams = useSearchParams();
  const { cartItems } = useCart();

  const [productPrice, setProductPrice] = useState(75000);
  const [downPayment, setDownPayment] = useState(0);
  const [tenureMonths, setTenureMonths] = useState(12);
  const [selectedBank, setSelectedBank] = useState('city-amex');
  const [scheme, setScheme] = useState<EmiScheme>('zero_percent');
  const [interestRate, setInterestRate] = useState(0);
  const [feePercent, setFeePercent] = useState(0);
  const [productTitle, setProductTitle] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [copied, setCopied] = useState(false);

  const bank = PARTNER_BANKS.find((b) => b.id === selectedBank) || PARTNER_BANKS[0];
  const cartTotal = useMemo(
    () => cartItems.reduce((acc, item) => acc + (item.price || 0) * item.quantity, 0),
    [cartItems]
  );

  useEffect(() => {
    const amt = searchParams.get('amount') || searchParams.get('price');
    const title = searchParams.get('title') || searchParams.get('name');
    if (amt) {
      const parsed = parseFloat(amt);
      if (!isNaN(parsed) && parsed > 0) setProductPrice(Math.round(parsed));
    }
    if (title) setProductTitle(decodeURIComponent(title));
  }, [searchParams]);

  // Tenure can never exceed the selected bank's maximum.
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
    if (next.zeroPercentAvailable) {
      setScheme('zero_percent');
      setInterestRate(0);
    }
    setFeePercent(next.typicalFee);
    if (tenureMonths > next.maxTenure) setTenureMonths(next.maxTenure);
  };

  const handleSchemeChange = (next: EmiScheme) => {
    setScheme(next);
    if (next === 'zero_percent') setInterestRate(0);
    else if (interestRate === 0) setInterestRate(next === 'flat_rate' ? 7.0 : 9.5);
  };

  const handleShare = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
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
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100">
      <Navbar />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 lg:py-10">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-3xl">
          EMI Calculator
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          {productTitle ? (
            <>Monthly installment for <strong className="text-slate-700 dark:text-slate-200">{productTitle}</strong></>
          ) : (
            'See your monthly installment on bank credit card EMI.'
          )}
        </p>

        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          {/* Inputs */}
          <section className="space-y-6 rounded-3xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-navy-900 sm:p-6 lg:col-span-3">
            {/* Price */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label className={labelCls}>Product price</label>
                <div className={inputBoxCls}>
                  <span className="text-xs font-bold text-slate-400">৳</span>
                  <input
                    type="number" min={0} step={500} value={productPrice}
                    onChange={(e) => setProductPrice(Math.max(0, parseInt(e.target.value) || 0))}
                    className={inputCls}
                  />
                </div>
              </div>
              <input
                type="range" min={5000} max={500000} step={1000}
                value={Math.min(500000, Math.max(5000, productPrice))}
                onChange={(e) => setProductPrice(parseInt(e.target.value))}
                className="w-full accent-purple-600"
              />
              {cartTotal > 0 && productPrice !== cartTotal && (
                <button
                  onClick={() => setProductPrice(cartTotal)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300"
                >
                  <ShoppingBag className="h-3.5 w-3.5" /> Use cart total: {tk(cartTotal)}
                </button>
              )}
            </div>

            {/* Down payment */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <label className={labelCls}>Down payment <span className="normal-case text-slate-400">(optional)</span></label>
                <div className={inputBoxCls}>
                  <span className="text-xs font-bold text-slate-400">৳</span>
                  <input
                    type="number" min={0} max={productPrice} step={500} value={downPayment}
                    onChange={(e) => setDownPayment(Math.min(productPrice, Math.max(0, parseInt(e.target.value) || 0)))}
                    className={inputCls}
                  />
                </div>
              </div>
              <input
                type="range" min={0} max={Math.max(0, productPrice)} step={1000}
                value={Math.min(downPayment, productPrice)}
                onChange={(e) => setDownPayment(parseInt(e.target.value))}
                className="w-full accent-purple-600"
              />
              <div className="flex flex-wrap gap-1.5">
                {[0, 10, 20, 30, 50].map((pct) => {
                  const value = Math.round((productPrice * pct) / 100);
                  return (
                    <button
                      key={pct}
                      onClick={() => setDownPayment(value)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                        downPayment === value
                          ? 'bg-purple-600 text-force-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {pct}%
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bank */}
            <div className="space-y-2">
              <label className={labelCls}>Bank / card</label>
              <select
                value={selectedBank}
                onChange={(e) => handleBankChange(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-purple-500 dark:border-slate-700 dark:bg-navy-950 dark:text-white"
              >
                {PARTNER_BANKS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.shortName} — {b.badge}
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-400">{bank.cards} · max {bank.maxTenure} months</p>
            </div>

            {/* Tenure */}
            <div className="space-y-2">
              <label className={labelCls}>Tenure</label>
              <div className="grid grid-cols-7 gap-1.5">
                {TENURES.map((months) => {
                  const disabled = months > bank.maxTenure;
                  return (
                    <button
                      key={months}
                      disabled={disabled}
                      title={disabled ? `${bank.shortName} allows up to ${bank.maxTenure} months` : undefined}
                      onClick={() => setTenureMonths(months)}
                      className={`rounded-xl border py-2 text-xs font-extrabold ${
                        tenureMonths === months
                          ? 'border-purple-600 bg-purple-600 text-force-white'
                          : disabled
                            ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-300 dark:border-slate-800 dark:bg-navy-950 dark:text-slate-600'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-purple-300 dark:border-slate-700 dark:bg-navy-950 dark:text-slate-200'
                      }`}
                    >
                      {months}M
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Advanced */}
            <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
              <button
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex items-center gap-1 text-xs font-bold text-purple-600 dark:text-purple-400"
              >
                Interest &amp; bank fee options
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAdvanced ? 'rotate-180' : ''}`} />
              </button>
              {showAdvanced && (
                <div className="mt-4 space-y-4">
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      ['zero_percent', '0% EMI'],
                      ['reducing_balance', 'Reducing'],
                      ['flat_rate', 'Flat rate'],
                    ] as [EmiScheme, string][]).map(([value, text]) => (
                      <button
                        key={value}
                        onClick={() => handleSchemeChange(value)}
                        className={`rounded-xl border py-2 text-xs font-extrabold ${
                          scheme === value
                            ? 'border-purple-600 bg-purple-600 text-force-white'
                            : 'border-slate-200 text-slate-700 hover:border-purple-300 dark:border-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    {scheme !== 'zero_percent' && (
                      <div className="space-y-1.5">
                        <label className={labelCls}>Interest (% / year)</label>
                        <div className={inputBoxCls}>
                          <input
                            type="number" min={0} max={30} step={0.5} value={interestRate}
                            onChange={(e) => setInterestRate(Math.max(0, parseFloat(e.target.value) || 0))}
                            className={`${inputCls} w-full`}
                          />
                          <span className="text-xs font-bold text-slate-400">%</span>
                        </div>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <label className={labelCls}>Bank fee (%)</label>
                      <div className={inputBoxCls}>
                        <input
                          type="number" min={0} max={10} step={0.5} value={feePercent}
                          onChange={(e) => setFeePercent(Math.max(0, parseFloat(e.target.value) || 0))}
                          className={`${inputCls} w-full`}
                        />
                        <span className="text-xs font-bold text-slate-400">%</span>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400">
                    Bank fee, if any, is spread across the installments.
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* Result */}
          <section className="lg:col-span-2">
            <div className="rounded-3xl bg-gradient-to-br from-purple-600 to-indigo-700 p-6 text-force-white shadow-lg lg:sticky lg:top-24">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-purple-200">
                Monthly EMI · {tenureMonths} months
              </p>
              <p className="mt-2 text-4xl font-black tracking-tight sm:text-5xl">
                {tk(result.monthlyEmi)}
                <span className="ml-1 text-sm font-semibold text-purple-200">/mo</span>
              </p>

              <dl className="mt-5 space-y-2 border-t border-white/15 pt-4 text-sm">
                <div className="flex justify-between"><dt className="text-purple-200">Product price</dt><dd className="font-bold">{tk(productPrice)}</dd></div>
                {downPayment > 0 && (
                  <div className="flex justify-between"><dt className="text-purple-200">Down payment</dt><dd className="font-bold">{tk(downPayment)}</dd></div>
                )}
                <div className="flex justify-between"><dt className="text-purple-200">Financed</dt><dd className="font-bold">{tk(result.principal)}</dd></div>
                <div className="flex justify-between">
                  <dt className="text-purple-200">Interest{result.fee > 0 ? ' + bank fee' : ''}</dt>
                  <dd className="font-bold">{tk(result.totalInterest + result.fee)}</dd>
                </div>
                <div className="flex justify-between border-t border-white/15 pt-2 text-base font-extrabold">
                  <dt>Total payable</dt><dd>{tk(result.totalPayable)}</dd>
                </div>
              </dl>

              <div className="mt-5 flex gap-2">
                <button
                  onClick={handlePrint}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/15 py-2.5 text-xs font-bold text-force-white hover:bg-white/25"
                >
                  <Printer className="h-3.5 w-3.5" /> Print plan (PDF)
                </button>
                <button
                  onClick={handleShare}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-white/15 py-2.5 text-xs font-bold text-force-white hover:bg-white/25"
                >
                  <Share2 className="h-3.5 w-3.5" /> {copied ? 'Link copied' : 'Share'}
                </button>
              </div>
            </div>
            <p className="mt-3 px-1 text-xs leading-relaxed text-slate-400">
              Estimate only. EMI availability, tenure and fees depend on your bank and card
              eligibility; the full amount is blocked from your card limit and released as you pay.
            </p>
          </section>
        </div>

        {/* Schedule, collapsed by default */}
        {result.schedule.length > 0 && (
          <section className="mt-6 rounded-3xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-navy-900">
            <button
              onClick={() => setShowSchedule(!showSchedule)}
              className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-bold text-slate-900 dark:text-white sm:px-6"
            >
              Monthly schedule ({result.schedule.length} installments)
              <ChevronDown className={`h-4 w-4 text-purple-600 transition-transform ${showSchedule ? 'rotate-180' : ''}`} />
            </button>
            {showSchedule && (
              <div className="overflow-x-auto px-5 pb-5 sm:px-6">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Month</th>
                      <th className="py-2 pr-3 text-right">EMI</th>
                      <th className="py-2 pr-3 text-right">Principal</th>
                      <th className="py-2 pr-3 text-right">Interest</th>
                      <th className="py-2 text-right">Balance left</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {result.schedule.map((row) => (
                      <tr key={row.month}>
                        <td className="py-2 pr-3 font-semibold text-slate-700 dark:text-slate-200">{row.month}</td>
                        <td className="py-2 pr-3 text-right font-bold text-purple-600 dark:text-purple-400">{tk(row.emi)}</td>
                        <td className="py-2 pr-3 text-right text-slate-600 dark:text-slate-300">{tk(row.principal)}</td>
                        <td className="py-2 pr-3 text-right text-slate-600 dark:text-slate-300">{tk(row.interest)}</td>
                        <td className="py-2 text-right text-slate-600 dark:text-slate-300">{tk(row.endingBalance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}

export default function EmiCalculatorPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-500 dark:bg-navy-950">Loading EMI Calculator…</div>}>
      <EmiCalculatorContent />
    </Suspense>
  );
}
