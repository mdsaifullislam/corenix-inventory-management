'use client';

import React, { useState } from 'react';
import Navbar from '@/components/layout/Navbar';
import Footer from '@/components/layout/Footer';
import { ShieldCheck, Search, CheckCircle2, Clock, Wrench, Truck, AlertCircle } from 'lucide-react';
import { RMA_STEPS, RMA_STATUS_STEP, rmaStatusLabel } from '@/lib/rma-status';

export default function RmaTrackingPage() {
  const [rmaQuery, setRmaQuery] = useState('');
  const [searchedCase, setSearchedCase] = useState<any | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  // Sample submission form states
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [problem, setProblem] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newRmaNumber, setNewRmaNumber] = useState<string | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [isTracking, setIsTracking] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitNote, setSubmitNote] = useState<string | null>(null);

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rmaQuery.trim()) return;
    setHasSearched(true);
    setIsTracking(true);
    setTrackError(null);
    setSearchedCase(null);
    try {
      const res = await fetch(`/api/rma?q=${encodeURIComponent(rmaQuery.trim())}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.case) {
        setSearchedCase(data.case);
      } else {
        setTrackError(data.error || 'RMA tracking is temporarily unavailable. Please contact the shop.');
      }
    } catch {
      setTrackError('RMA tracking is temporarily unavailable. Please contact the shop for your service status.');
    } finally {
      setIsTracking(false);
    }
  };

  const handleCreateRma = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitError(null);
    setSubmitNote(null);
    try {
      const res = await fetch('/api/rma', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerName, phone, serialNumber, problem }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.rmaNumber) {
        setNewRmaNumber(data.rmaNumber);
        if (data.message) setSubmitNote(data.message);
      } else {
        setSubmitError(data.error || 'Could not create the ticket. Please contact the shop.');
      }
    } catch {
      setSubmitError('Could not create the ticket. Please contact the shop to open a service case.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const steps = RMA_STEPS;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-800 dark:bg-navy-950 dark:text-slate-100 font-sans transition-colors duration-200">
      <Navbar />

      <main className="flex-1 max-w-7xl mx-auto px-4 py-8 w-full space-y-12">
        {/* Banner */}
        <div className="p-8 sm:p-10 rounded-3xl bg-white dark:bg-gradient-to-r dark:from-navy-900 dark:via-slate-900 dark:to-navy-900 border border-slate-200/80 dark:border-slate-800 text-center max-w-3xl mx-auto space-y-4 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-sky-50 dark:bg-cyan-950 border border-sky-200 dark:border-brand-500/30 flex items-center justify-center mx-auto text-sky-600 dark:text-brand-400">
            <ShieldCheck className="w-8 h-8" />
          </div>
          <h1 className="text-3xl font-black text-slate-900 dark:text-white">
            CORENIX RMA & Service Center Hub
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            Track a warranty/service case by its RMA number or product serial. Status shown here comes from our service records; if tracking is unavailable, please contact the shop.
          </p>

          {/* Tracking Input Form */}
          <form onSubmit={handleTrack} className="flex gap-2 max-w-lg mx-auto pt-2">
            <input
              type="text"
              value={rmaQuery}
              onChange={(e) => setRmaQuery(e.target.value)}
              placeholder="Enter RMA Number (e.g. RMA-2026-1042) or product serial"
              className="flex-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-4 py-3 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-sky-500 dark:focus:border-brand-500 font-mono"
            />
            <button
              type="submit"
              className="px-6 py-3 rounded-xl bg-sky-600 hover:bg-sky-500 dark:bg-brand-500 dark:hover:bg-brand-400 text-white dark:text-navy-950 font-bold text-xs flex items-center gap-1.5 transition-colors shadow-sm"
            >
              <Search className="w-4 h-4" />
              <span>{isTracking ? 'Tracking...' : 'Track'}</span>
            </button>
          </form>
        </div>

        {/* Search Results Display */}
        {hasSearched && searchedCase && (
          <div className="max-w-4xl mx-auto p-6 sm:p-8 rounded-3xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-8 shadow-xl">
            <div className="flex items-center justify-between flex-wrap gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold block">RMA Tracking ID</span>
                <span className="text-xl font-black text-sky-600 dark:text-brand-400 font-mono">{searchedCase.rma_number}</span>
              </div>
              <div className="text-right">
                <span className="text-xs text-slate-500 dark:text-slate-400 font-semibold block">Status</span>
                <span className={`px-3 py-1 rounded-full border text-xs font-bold uppercase tracking-wider ${searchedCase.status === 'rejected' ? 'bg-rose-50 dark:bg-rose-950 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-500/40' : searchedCase.status === 'requested' ? 'bg-amber-50 dark:bg-amber-950 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-500/40' : 'bg-sky-50 dark:bg-cyan-950 text-sky-700 dark:text-cyan-300 border-sky-200 dark:border-brand-500/40'}`}>
                  {rmaStatusLabel(searchedCase.status)}
                </span>
              </div>
            </div>

            {searchedCase.status === 'requested' && (
              <p className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-200 text-xs font-medium">
                Warranty requested — awaiting approval. Please wait for our confirmation before dropping off or couriering the product.
              </p>
            )}
            {searchedCase.status === 'rejected' && (
              <p className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-500/40 text-rose-800 dark:text-rose-200 text-xs font-medium">
                This warranty request was rejected.{searchedCase.notes ? ` Reason: ${searchedCase.notes}` : ''} Please contact the shop if you believe this is a mistake.
              </p>
            )}

            {/* Stepper Timeline */}
            <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 pt-2">
              {steps.map((st, idx) => {
                const currentIdx = RMA_STATUS_STEP[searchedCase.status] ?? 0;
                const isPassed = searchedCase.status === 'rejected' ? idx === 0 : idx <= currentIdx;
                const isCurrent = idx === currentIdx;
                return (
                  <div key={st.key} className="text-center space-y-2">
                    <div className={`w-8 h-8 rounded-full mx-auto flex items-center justify-center text-xs font-bold ${
                      isCurrent
                        ? 'bg-sky-600 text-white dark:bg-brand-500 dark:text-navy-950 ring-4 ring-sky-500/20 dark:ring-brand-500/20'
                        : isPassed
                        ? 'bg-sky-50 dark:bg-slate-800 text-sky-600 dark:text-brand-400 border border-sky-200 dark:border-slate-700'
                        : 'bg-slate-100 dark:bg-slate-900 text-slate-400 dark:text-slate-600 border border-slate-200 dark:border-slate-800'
                    }`}>
                      {isPassed ? <CheckCircle2 className="w-4 h-4" /> : idx + 1}
                    </div>
                    <span className={`text-[11px] font-semibold block leading-tight ${
                      isCurrent ? 'text-sky-600 dark:text-brand-300 font-bold' : isPassed ? 'text-slate-800 dark:text-slate-200' : 'text-slate-400 dark:text-slate-500'
                    }`}>
                      {st.label}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Hardware Information Table */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-slate-50 dark:bg-slate-900/60 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Product:</span>
                <span className="text-slate-900 dark:text-white font-bold">{searchedCase.product_name}</span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Serial Number:</span>
                <span className="text-slate-900 dark:text-white font-mono">{searchedCase.serial_number}</span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">{searchedCase.received_at ? 'Received:' : 'Requested:'}</span>
                <span className="text-slate-800 dark:text-white font-medium">{(searchedCase.received_at || searchedCase.created_at) ? new Date(searchedCase.received_at || searchedCase.created_at).toLocaleDateString() : '—'}</span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block">Reported Problem:</span>
                <span className="text-slate-700 dark:text-slate-300">{searchedCase.problem_description}</span>
              </div>
              {searchedCase.notes && (
                <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500 dark:text-slate-400 block">Service Notes:</span>
                  <p className="text-sky-700 dark:text-brand-300 font-medium mt-0.5">{searchedCase.notes}</p>
                </div>
              )}
            </div>
          </div>
        )}

        {hasSearched && !searchedCase && !isTracking && (
          <div className="p-8 text-center text-slate-500 dark:text-slate-400 max-w-md mx-auto bg-white dark:bg-navy-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs">
            <AlertCircle className="w-8 h-8 text-amber-500 mx-auto mb-2" />
            <p className="text-xs">{trackError || `No RMA record found matching "${rmaQuery}". Please verify the RMA number or serial from your service receipt, or contact the shop.`}</p>
          </div>
        )}

        {/* Submit New Service Request Form */}
        <div className="max-w-2xl mx-auto p-6 sm:p-8 rounded-3xl bg-white dark:bg-navy-900 border border-slate-200/80 dark:border-slate-800 space-y-6 shadow-xs">
          <div className="space-y-1">
            <span className="text-xs font-bold uppercase tracking-wider text-sky-600 dark:text-brand-400">Need Service?</span>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Request Warranty Service</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Submit the serial number from your product/box. If it matches our records a warranty request is created (status: Requested for Warranty); our team will approve it and confirm drop-off or courier instructions, and verify warranty at inspection.
            </p>
          </div>

          {newRmaNumber ? (
            <div className="p-5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-500/40 text-center space-y-3">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{submitNote ? 'Service Case Already Open' : 'Warranty Requested'}</h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {submitNote ? `${submitNote} ` : ''}Your tracking number is: <strong className="font-mono text-sky-600 dark:text-brand-400 text-sm">{newRmaNumber}</strong>
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Keep this number for tracking. Status starts as Requested for Warranty — please wait for approval before dropping off the product; warranty is verified at inspection.</p>
              <button
                onClick={() => { setNewRmaNumber(null); setSubmitNote(null); }}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-white font-bold text-xs rounded-xl transition-colors"
              >
                Submit Another Request
              </button>
            </div>
          ) : (
            <form onSubmit={handleCreateRma} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 mb-1 font-semibold">Your Name *</label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-sky-500 dark:focus:border-brand-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 dark:text-slate-400 mb-1 font-semibold">Contact Phone *</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-sky-500 dark:focus:border-brand-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1 font-semibold">Product Serial Number (Found on Box / Component) *</label>
                <input
                  type="text"
                  required
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  placeholder="Serial exactly as printed on the box / product"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-white font-mono focus:outline-none focus:border-sky-500 dark:focus:border-brand-500"
                />
              </div>

              <div>
                <label className="block text-slate-600 dark:text-slate-400 mb-1 font-semibold">Issue / Problem Description *</label>
                <textarea
                  required
                  rows={3}
                  value={problem}
                  onChange={(e) => setProblem(e.target.value)}
                  placeholder="Describe the exact fault, symptoms, and when it happens..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-900 dark:text-white focus:outline-none focus:border-sky-500 dark:focus:border-brand-500"
                />
              </div>

              {submitError && (
                <p className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-200">{submitError}</p>
              )}
              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full py-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 dark:bg-brand-500 dark:hover:bg-brand-400 text-white dark:text-navy-950 font-bold text-xs shadow-lg shadow-sky-600/20 dark:shadow-cyan-500/20 transition-all hover:scale-102 disabled:opacity-50"
              >
                {isSubmitting ? 'Submitting...' : 'Request Warranty Service'}
              </button>
            </form>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
