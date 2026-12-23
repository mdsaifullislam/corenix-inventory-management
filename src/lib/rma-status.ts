// Single source of truth for RMA statuses: the exact values allowed by
// the rma_cases_status_check constraint (Dec-3 dump), their labels, and
// how each maps onto the 6 public tracking stages. Used by the public
// tracking page, the admin RMA page, and the admin API validation so
// they can never disagree. No DB import — safe in client components.

export const RMA_STATUSES = [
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
  'closed',
] as const;

export type RmaStatus = (typeof RMA_STATUSES)[number];

export const RMA_STATUS_LABELS: Record<RmaStatus, string> = {
  received: 'Received',
  inspection: 'Visual Inspection',
  diagnosis: 'Hardware Diagnosis',
  repair: 'Component Repair',
  vendor: 'Sent to Vendor',
  waiting_vendor: 'Waiting for Vendor',
  replacement: 'Replacement',
  refund: 'Refund',
  ready_for_customer: 'QC Passed & Ready',
  delivered: 'Returned to Customer',
  closed: 'Closed',
};

export const RMA_STEPS = [
  { key: 'received', label: 'Received at Hub' },
  { key: 'inspection', label: 'Visual Inspection' },
  { key: 'diagnosis', label: 'Hardware Diagnosis' },
  { key: 'repair', label: 'Component Repair / Vendor' },
  { key: 'ready_for_customer', label: 'QC Passed & Ready' },
  { key: 'delivered', label: 'Returned to Customer' },
] as const;

/** Status -> index into RMA_STEPS (vendor/replacement/refund sit on stage 4). */
export const RMA_STATUS_STEP: Record<string, number> = {
  received: 0,
  inspection: 1,
  diagnosis: 2,
  repair: 3,
  vendor: 3,
  waiting_vendor: 3,
  replacement: 3,
  refund: 3,
  ready_for_customer: 4,
  delivered: 5,
  closed: 5,
};

export function isRmaStatus(value: unknown): value is RmaStatus {
  return typeof value === 'string' && (RMA_STATUSES as readonly string[]).includes(value);
}

export function rmaStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  return RMA_STATUS_LABELS[status as RmaStatus] || status.replace(/_/g, ' ');
}

/** Terminal statuses: case no longer active in the hub. */
export function isRmaTerminal(status: string | null | undefined): boolean {
  return status === 'delivered' || status === 'closed';
}
