// Single source of truth for RMA statuses, their labels, and how each
// maps onto the 7 public tracking stages. Used by the public tracking
// page, the admin RMA page, and the admin API validation so they can
// never disagree. No DB import — safe in client components.
//
// Lifecycle: a customer warranty request starts as 'requested' (not yet
// approved, product not yet received). Staff approve/receive it
// (-> 'received', received_at stamped, serial marked 'rma') or reject
// it (-> 'rejected', reason shown to the customer, serial untouched).
// 'requested'/'rejected' need the widened rma_cases_status_check
// constraint — see ensureRmaStatusConstraint() in src/lib/rma-db.ts and
// scripts/add-rma-requested-status.sql.

export const RMA_STATUSES = [
  'requested',
  'received',
  'inspection',
  'diagnosis',
  'repair',
  'vendor',
  'waiting_vendor',
  'replacement',
  'refund',
  'ready_for_customer',
  'delivered',
  'rejected',
  'closed',
] as const;

export type RmaStatus = (typeof RMA_STATUSES)[number];

export const RMA_STATUS_LABELS: Record<RmaStatus, string> = {
  requested: 'Requested for Warranty',
  received: 'Received Product',
  inspection: 'Visual Inspection',
  diagnosis: 'Hardware Diagnosis',
  repair: 'Component Repair',
  vendor: 'Sent to Vendor',
  waiting_vendor: 'Waiting for Vendor',
  replacement: 'Replacement',
  refund: 'Refund',
  ready_for_customer: 'QC Passed & Ready',
  delivered: 'Returned to Customer',
  rejected: 'Rejected',
  closed: 'Closed',
};

export const RMA_STEPS = [
  { key: 'requested', label: 'Requested for Warranty' },
  { key: 'received', label: 'Received Product' },
  { key: 'inspection', label: 'Visual Inspection' },
  { key: 'diagnosis', label: 'Hardware Diagnosis' },
  { key: 'repair', label: 'Component Repair / Vendor' },
  { key: 'ready_for_customer', label: 'QC Passed & Ready' },
  { key: 'delivered', label: 'Returned to Customer' },
] as const;

/**
 * Status -> index into RMA_STEPS (vendor/replacement/refund sit on the
 * repair stage). 'rejected' never progressed past the request stage.
 */
export const RMA_STATUS_STEP: Record<string, number> = {
  requested: 0,
  rejected: 0,
  received: 1,
  inspection: 2,
  diagnosis: 3,
  repair: 4,
  vendor: 4,
  waiting_vendor: 4,
  replacement: 4,
  refund: 4,
  ready_for_customer: 5,
  delivered: 6,
  closed: 6,
};

export function isRmaStatus(value: unknown): value is RmaStatus {
  return typeof value === 'string' && (RMA_STATUSES as readonly string[]).includes(value);
}

export function rmaStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return RMA_STATUS_LABELS[status as RmaStatus] || status.replace(/_/g, ' ');
}

/** Terminal statuses: case no longer active. 'requested' IS active. */
export function isRmaTerminal(status: string | null | undefined): boolean {
  return status === 'delivered' || status === 'closed' || status === 'rejected';
}

export function isRmaActive(status: string | null | undefined): boolean {
  return !!status && !isRmaTerminal(status);
}

/**
 * Statuses where the physical unit is in the hub's hands: entering one
 * stamps received_at (if unset) and marks the serial 'rma'. 'requested'
 * and terminal statuses do the opposite (serial restored, see admin API).
 */
export function isRmaInHub(status: string | null | undefined): boolean {
  return (
    status === 'received' ||
    status === 'inspection' ||
    status === 'diagnosis' ||
    status === 'repair' ||
    status === 'vendor' ||
    status === 'waiting_vendor' ||
    status === 'replacement' ||
    status === 'refund' ||
    status === 'ready_for_customer'
  );
}
