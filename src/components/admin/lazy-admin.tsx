'use client';

/**
 * Lazy wrappers for heavy admin-only components (perf round 5).
 *
 * These chunks used to be statically imported by their host pages, so e.g.
 * opening Orders also downloaded the 1,400-line EditRecordModal and opening
 * the product form downloaded the media picker, rich-text editor, options
 * manager and special-prices editor before any tab/modal was touched.
 *
 * React.lazy (not next/dynamic) on purpose: the import() only fires when
 * the wrapper first renders, which for every component here is after the
 * user opens the modal/tab — no preload of unopened UI. Callers keep the
 * exact same props; type-only imports below are erased at build time.
 *
 * preload* helpers let a host warm a chunk on hover/focus intent so the
 * first open still feels instant.
 */

import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type EditRecordModalType from './EditRecordModal';
import type MediaPickerType from './MediaPicker';
import type RichTextEditorType from './RichTextEditor';
import type ProductOptionsManagerType from './ProductOptionsManager';
import type ProductSpecialPricesType from './ProductSpecialPrices';

function ModalFallback({ zClass }: { zClass: string }) {
  return (
    <div
      className={`fixed inset-0 ${zClass} flex items-center justify-center bg-black/50 p-4`}
      role="status"
      aria-label="Loading"
    >
      <span className="flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-lg dark:bg-navy-900 dark:text-slate-200">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading…
      </span>
    </div>
  );
}

function InlineFallback({ minHeight = 120 }: { minHeight?: number }) {
  return (
    <div
      className="flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-6 text-xs font-semibold text-slate-400"
      style={{ minHeight }}
      role="status"
      aria-label="Loading"
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      Loading…
    </div>
  );
}

// --- EditRecordModal: rendered only while an edit target is set. -----------
const EditRecordModalInner = lazy(() => import('./EditRecordModal'));
export const preloadEditRecordModal = () => {
  void import('./EditRecordModal');
};
export function EditRecordModal(props: React.ComponentProps<typeof EditRecordModalType>) {
  return (
    <Suspense fallback={<ModalFallback zClass="z-[80]" />}>
      <EditRecordModalInner {...props} />
    </Suspense>
  );
}

// --- MediaPicker: hosts keep it mounted with open=false, and its folder /
// search state survives close→reopen. Preserve that exactly: mount on
// first open, then stay mounted (chunk fetched once, on first open). ------
const MediaPickerInner = lazy(() => import('./MediaPicker'));
export const preloadMediaPicker = () => {
  void import('./MediaPicker');
};
export function MediaPicker(props: React.ComponentProps<typeof MediaPickerType>) {
  const [mounted, setMounted] = useState(props.open);
  useEffect(() => {
    if (props.open) setMounted(true);
  }, [props.open]);
  if (!mounted) return null;
  return (
    <Suspense fallback={props.open ? <ModalFallback zClass="z-[90]" /> : null}>
      <MediaPickerInner {...props} />
    </Suspense>
  );
}

// --- Product-form tab editors: rendered only on their tab. ------------------
const RichTextEditorInner = lazy(() => import('./RichTextEditor'));
export const preloadRichTextEditor = () => {
  void import('./RichTextEditor');
};
export function RichTextEditor(props: React.ComponentProps<typeof RichTextEditorType>) {
  return (
    <Suspense fallback={<InlineFallback minHeight={360} />}>
      <RichTextEditorInner {...props} />
    </Suspense>
  );
}

const ProductOptionsManagerInner = lazy(() => import('./ProductOptionsManager'));
export const preloadProductOptionsManager = () => {
  void import('./ProductOptionsManager');
};
export function ProductOptionsManager(
  props: React.ComponentProps<typeof ProductOptionsManagerType>
) {
  return (
    <Suspense fallback={<InlineFallback />}>
      <ProductOptionsManagerInner {...props} />
    </Suspense>
  );
}

const ProductSpecialPricesInner = lazy(() => import('./ProductSpecialPrices'));
export const preloadProductSpecialPrices = () => {
  void import('./ProductSpecialPrices');
};
export function ProductSpecialPrices(
  props: React.ComponentProps<typeof ProductSpecialPricesType>
) {
  return (
    <Suspense fallback={<InlineFallback minHeight={80} />}>
      <ProductSpecialPricesInner {...props} />
    </Suspense>
  );
}

// --- DbTablesViewer: rendered only after the password gate unlocks. --------
const DbTablesViewerInner = lazy(() => import('./DbTablesViewer'));
export function DbTablesViewer() {
  return (
    <Suspense fallback={<InlineFallback minHeight={200} />}>
      <DbTablesViewerInner />
    </Suspense>
  );
}
