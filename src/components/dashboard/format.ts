/** Formatting helpers shared by the dashboard widgets. */

/** Coerce Postgres numeric/count values (often strings) to a finite number. */
export function toNumber(value: number | string | null | undefined): number {
  const n = typeof value === 'string' ? Number(value) : value ?? 0;
  return Number.isFinite(n) ? n : 0;
}

/** Full taka amount, e.g. ৳1,234,567. Locale pinned to avoid hydration drift. */
export function formatBDT(value: number | string | null | undefined): string {
  return `৳${Math.round(toNumber(value)).toLocaleString('en-US')}`;
}

/** Compact taka amount for chart axes, e.g. ৳120K / ৳1.2M. */
export function formatBDTCompact(value: number): string {
  if (!Number.isFinite(value)) return '৳0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `৳${trimZero(value / 1_000_000)}M`;
  if (abs >= 1_000) return `৳${trimZero(value / 1_000)}K`;
  return `৳${Math.round(value)}`;
}

function trimZero(n: number): string {
  return n.toFixed(1).replace(/\.0$/, '');
}

export function formatCount(value: number | string | null | undefined): string {
  return Math.round(toNumber(value)).toLocaleString('en-US');
}

/** e.g. "21 Dec 2026, 3:04 PM" — locale pinned for SSR/client agreement. */
export function formatDateTime(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/** e.g. "21 Dec, 3:04 PM" */
export function formatDateTimeShort(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/** Chart series colours, aligned with the --pa-* tokens (ApexCharts needs hex). */
export const CHART_COLORS = [
  '#4f46e5', // primary-600
  '#16a34a', // success
  '#d97706', // warning
  '#0284c7', // info
  '#7c3aed', // violet
  '#0d9488', // teal
  '#dc2626', // danger
  '#db2777', // pink
] as const;

/** Soft tint pairs (CSS vars, so they follow light/dark scheme). */
export const SOFT_TINTS = [
  { bg: 'var(--pa-primary-soft)', fg: 'var(--pa-primary)' },
  { bg: 'var(--pa-success-soft)', fg: 'var(--pa-success)' },
  { bg: 'var(--pa-warning-soft)', fg: 'var(--pa-warning)' },
  { bg: 'var(--pa-info-soft)', fg: 'var(--pa-info)' },
  { bg: 'var(--pa-danger-soft)', fg: 'var(--pa-danger)' },
] as const;

/** Deterministic tint for a name (avatar initials etc.). */
export function tintForName(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return SOFT_TINTS[hash % SOFT_TINTS.length];
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
