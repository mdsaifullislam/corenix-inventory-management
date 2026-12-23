'use client';

/**
 * Invoice PDF viewer page — the target of Voucher No links inside the
 * Ledger Statement PDF.
 *
 * Why not link straight to /api/pdf/purchase?invoiceNo=... ? Download
 * managers (IDM-style browser extensions) intercept direct PDF responses
 * and pop their download dialog even when Content-Disposition is inline.
 * This page fetches the PDF as a blob and renders it from an object URL
 * in an iframe, which download managers don't intercept. Downloading is
 * still available from the Download button (that click may legitimately
 * be picked up by a download manager — expected).
 *
 * Staff-only: middleware guards /admin/*, the admin layout re-verifies
 * the session, and the PDF endpoint itself requires purchase permission.
 */

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, Download, FileWarning, Loader2 } from 'lucide-react';

function InvoiceViewer() {
  const searchParams = useSearchParams();
  const invoiceNo = (searchParams.get('no') || '').trim();

  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [filename, setFilename] = useState('invoice.pdf');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (invoiceNo) document.title = `Invoice ${invoiceNo} — Bytex Admin`;
  }, [invoiceNo]);

  useEffect(() => {
    if (!invoiceNo) {
      setError('No invoice number given. Open this page from a ledger voucher link.');
      return;
    }
    let cancelled = false;
    let url: string | null = null;

    (async () => {
      try {
        const res = await fetch(
          `/api/pdf/purchase?invoiceNo=${encodeURIComponent(invoiceNo)}`,
          { credentials: 'same-origin', cache: 'no-store' }
        );
        if (!res.ok) {
          const data = await res.json().catch(() => ({} as any));
          throw new Error(
            data?.error ||
              (res.status === 401 || res.status === 403
                ? 'Please log in as staff with purchase permission to view this invoice.'
                : `Could not load the invoice PDF (HTTP ${res.status}).`)
          );
        }
        const blob = await res.blob();
        if (cancelled) return;
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^";]+)"?/);
        if (match) setFilename(match[1]);
        url = URL.createObjectURL(
          blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' })
        );
        setObjectUrl(url);
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Could not load the invoice PDF.');
      }
    })();

    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [invoiceNo]);

  return (
    // Fixed overlay: full-screen viewer over the admin shell.
    <div className="fixed inset-0 z-[200] flex flex-col bg-slate-100 dark:bg-navy-950">
      <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-navy-900">
        <Link
          href="/admin/purchases"
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Purchases
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900 dark:text-white">
          Invoice {invoiceNo || '—'}
        </h1>
        {objectUrl && (
          <a
            href={objectUrl}
            download={filename}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
          >
            <Download className="h-4 w-4" />
            Download
          </a>
        )}
      </header>

      {error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <FileWarning className="h-10 w-10 text-rose-500" />
          <p className="max-w-md text-sm text-slate-600 dark:text-slate-300">{error}</p>
          <Link
            href="/admin/purchases"
            className="text-sm font-semibold text-emerald-700 hover:underline dark:text-emerald-400"
          >
            Back to Purchases
          </Link>
        </div>
      ) : objectUrl ? (
        <iframe
          src={objectUrl}
          title={`Invoice ${invoiceNo}`}
          className="min-h-0 w-full flex-1 border-0 bg-white"
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-slate-500 dark:text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="text-sm">Loading invoice {invoiceNo}…</p>
        </div>
      )}
    </div>
  );
}

export default function InvoiceViewPage() {
  return (
    <Suspense
      fallback={
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-100 text-sm text-slate-500 dark:bg-navy-950 dark:text-slate-400">
          Loading invoice…
        </div>
      }
    >
      <InvoiceViewer />
    </Suspense>
  );
}
