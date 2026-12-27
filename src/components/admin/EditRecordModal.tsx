'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, Copy, Plus, Search, Trash2, X } from 'lucide-react';
import { showToast } from '@/components/Toast';
import { useProductSearch, type PickerProduct } from '@/components/admin/useProductSearch';
import { validateNewPassword } from '@/lib/password';

export type EditKind = 'edit_purchase' | 'edit_sale' | 'edit_transfer' | 'edit_user';

type Option = { value: any; label: string };
type Raw = Record<string, any>;

/**
 * Full-access admin edit modal for purchase / sale / transfer / user.
 *
 * Loads `full: { header, lines, options: { branches, houses, roles } }`
 * from GET /api/admin/approvals/edit and saves
 * `wanted: { full: { header, lines } }`. Legacy `current` / `meta`
 * responses (and the `options` prop for branches / roles / houses) are
 * still accepted as a fallback so callers keep working either way.
 *
 * Every header / line key the backend sends is preserved verbatim on
 * save; the editor only overlays the fields it renders (plus canonical
 * aliases for new lines), so fields this UI does not know about still
 * round-trip instead of being dropped. Stock and ledger entries are
 * reconciled by the backend when the edit applies.
 */

// ---------------------------------------------------------------- labels

const FIELD_LABELS: Record<string, string> = {
  houseName: 'Partner house',
  house_name: 'Partner house',
  houseContact: 'House contact',
  housePhone: 'House phone',
  houseAddress: 'House address',
  branchId: 'Branch',
  fromBranchId: 'From branch',
  toBranchId: 'To branch',
  roleId: 'Role',
  name: 'Name',
  email: 'Email',
  phone: 'Phone',
  status: 'Status',
  approvalStatus: 'Approval',
  addToInventory: 'Add stock to inventory',
  receivedDate: 'Received date',
  orderStatus: 'Sale status',
  paymentStatus: 'Payment',
  paymentMethod: 'Payment method',
  paymentReference: 'Payment reference',
  paymentNotes: 'Payment notes',
  paidAmount: 'Paid (৳)',
  discountAmount: 'Discount (৳)',
  shippingFee: 'Shipping fee (৳)',
  taxAmount: 'Tax (৳)',
  customerName: 'Customer name',
  customerPhone: 'Customer phone',
  customerAddress: 'Customer address',
  customerEmail: 'Customer email',
  invoiceNo: 'Invoice number',
  orderNumber: 'Order number',
  transferNumber: 'Transfer number',
  isLend: 'Due / lend',
  isActive: 'Active',
  orderType: 'Order type',
  couponCode: 'Coupon code',
  notes: 'Notes',
  createdAt: 'Date / time',
  date: 'Date',
  receivedAt: 'Received at',
  newPassword: 'New password',
};

function labelFor(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  const words = key
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\bId\b/g, 'ID')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Header keys never rendered as inputs: identity / audit / secrets, and
// derived money totals (shown in the summary, recomputed on save).
const HIDDEN_HEADER = new Set([
  'id', 'recordId', 'type', 'source', 'approval_status', 'roleName', 'discount', 'tax', 'createdAt',
  'createdBy', 'created_by', 'updatedAt', 'updated_at',
  'password', 'passwordHash', 'password_hash', 'avatar',
  'totalAmount', 'total_amount', 'dueAmount', 'due_amount',
  'subtotal', 'grossProfit', 'gross_profit', 'cogsTotal', 'cogs_total',
]);

const TEXTAREA_KEYS = /notes|address|description/i;
const DATE_KEYS = /(date|At)$/i;
const NUMERIC_KEYS = /(amount|price|cost|fee|tax|discount|paid|qty|quantity|Id$|_id$)/i;

// Preferred header order; unknown keys follow in backend order, notes last.
const HEADER_ORDER = [
  'invoiceNo', 'orderNumber', 'transferNumber', 'createdAt', 'date',
  'houseName', 'houseContact', 'housePhone', 'houseAddress',
  'customerName', 'customerPhone', 'customerEmail', 'customerAddress',
  'name', 'email', 'phone', 'newPassword',
  'branchId', 'fromBranchId', 'toBranchId', 'roleId',
  'approvalStatus', 'status', 'orderStatus', 'paymentStatus', 'addToInventory', 'paymentMethod', 'paymentReference',
  'isLend', 'isActive', 'orderType', 'couponCode',
  'discountAmount', 'shippingFee', 'taxAmount', 'paidAmount',
  'receivedAt', 'paymentNotes', 'notes',
];

const ENUM_OPTIONS: Record<string, string[]> = {
  status: ['pending', 'in_transit', 'received', 'completed', 'delivered', 'cancelled', 'returned', 'active', 'inactive', 'suspended', 'in_stock', 'sold'],
  orderStatus: ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'],
  paymentStatus: ['unpaid', 'paid', 'partially_paid', 'refunded', 'lend', 'due'],
  paymentMethod: ['cash', 'cash_pos', 'cod', 'bkash', 'nagad', 'card', 'bank', 'sslcommerz', 'emi'],
  orderType: ['pos', 'online'],
  approvalStatus: ['approved', 'pending', 'rejected'],
};

type EditTab = 'basic' | 'items' | 'payment' | 'advanced';

const BASIC_KEYS = new Set([
  'houseName','house_name','houseContact','housePhone','houseAddress',
  'customerName','customerPhone','customerEmail','customerAddress',
  'name','email','phone','newPassword','roleId','role_id',
  'branchId','branch_id','fromBranchId','toBranchId','date','receivedDate','receivedAt','notes','status',
]);
const PAYMENT_KEYS = new Set([
  'paidAmount','paid_amount','paymentMethod','paymentReference','paymentNotes','paymentStatus',
  'discountAmount','discount_amount','shippingFee','shipping_fee','taxAmount','tax_amount','isLend',
]);
function tabForHeaderKey(key: string, isUser: boolean): EditTab {
  if (isUser) return BASIC_KEYS.has(key) ? 'basic' : 'advanced';
  if (PAYMENT_KEYS.has(key)) return 'payment';
  if (BASIC_KEYS.has(key)) return 'basic';
  return 'advanced';
}
const fmtVal = (v: any): string => {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v).replace(/_/g, ' ');
};

// ---------------------------------------------------------------- helpers

const num = (v: any): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const money = (n: number) =>
  `৳${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const firstKey = (obj: Raw, keys: string[]) => keys.find((k) => k in obj);
const pick = (obj: Raw, keys: string[]) => {
  const k = firstKey(obj, keys);
  return k ? obj[k] : undefined;
};

function parseSerials(v: any): string[] {
  if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  return [];
}

/** Normalise branches/houses/roles from either {value,label} or {id,name}. */
function normOptions(rows: any, valueKey: 'id' | 'name'): Option[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((r) => {
      if (r == null) return null;
      if (typeof r !== 'object') return { value: r, label: String(r) };
      const value = r.value ?? (valueKey === 'name' ? r.name : r.id);
      const label = r.label ?? r.name ?? String(value ?? '');
      return value == null || value === '' ? null : { value, label: String(label) };
    })
    .filter(Boolean) as Option[];
}

// ---------------------------------------------------------------- lines

interface EditLine {
  _key: number;
  raw: Raw;
  id: any;
  productId: string;
  productName: string;
  quantity: string;
  receivedQty: string;
  price: string;
  cost: string;
  serialsText: string;
  warranty: string;
  sku: string;
  barcode: string;
  brand: string;
  category: string;
  model: string;
  sellingPrice: string;
  hasReceived: boolean;
  hasCost: boolean;
  hasWarranty: boolean;
  hasSku: boolean;
  hasBarcode: boolean;
}

let lineSeq = 1;

function toEditLine(rawIn: any, kind: EditKind): EditLine {
  const raw: Raw = rawIn && typeof rawIn === 'object' ? { ...rawIn } : {};
  const priceKeys = ['unitPrice', 'price', 'unit_price', 'sellingPrice', 'selling_price'];
  const costKeys = ['unitCost', 'costPrice', 'unit_cost', 'cost_price', 'purchaseCost'];
  // A purchase line's only money field is its cost; show it as the main
  // price field (labelled "Unit cost") instead of a second empty field.
  const priceVal = pick(raw, priceKeys);
  const costVal = pick(raw, costKeys);
  const mainVal = kind === 'edit_purchase' ? (costVal ?? priceVal) : (priceVal ?? costVal);
  const serials = parseSerials(
    pick(raw, ['serials', 'serialNumbers', 'serial_numbers']) ??
      (raw.serial_number || raw.serialNumber ? [raw.serial_number || raw.serialNumber] : [])
  );
  return {
    _key: lineSeq++,
    raw,
    id: raw.id ?? null,
    productId: pick(raw, ['productId', 'product_id']) ?? '',
    productName: pick(raw, ['productName', 'product_name', 'name']) ?? '',
    quantity: String(pick(raw, ['quantity', 'qty']) ?? 1),
    receivedQty: String(pick(raw, ['receivedQty', 'received_qty', 'received']) ?? ''),
    price: mainVal == null ? '' : String(mainVal),
    cost: costVal == null ? '' : String(costVal),
    serialsText: serials.join('\n'),
    warranty: pick(raw, ['warranty', 'warrantyPeriod', 'warranty_period', 'warrantyDetails', 'warranty_details']) ?? '',
    sku: raw.sku ?? '',
    barcode: raw.barcode ?? '',
    brand: raw.brand ?? '',
    category: raw.category ?? '',
    model: raw.model ?? '',
    sellingPrice: raw.sellingPrice == null ? '' : String(raw.sellingPrice),
    hasReceived: kind === 'edit_transfer' || firstKey(raw, ['receivedQty', 'received_qty', 'received']) != null,
    hasCost:
      kind !== 'edit_transfer' &&
      kind !== 'edit_purchase' &&
      firstKey(raw, costKeys) != null &&
      firstKey(raw, priceKeys) != null,
    hasWarranty: firstKey(raw, ['warranty', 'warrantyPeriod', 'warranty_period', 'warrantyDetails', 'warranty_details']) != null,
    hasSku: 'sku' in raw,
    hasBarcode: 'barcode' in raw,
  };
}

function blankLine(kind: EditKind, template?: EditLine): EditLine {
  const line = toEditLine({}, kind);
  // New lines get the optional fields the existing lines carry.
  if (template) {
    line.hasReceived = template.hasReceived;
    line.hasCost = template.hasCost;
    line.hasWarranty = template.hasWarranty;
    line.hasSku = template.hasSku;
    line.hasBarcode = template.hasBarcode;
  } else if (kind !== 'edit_transfer') {
    line.hasWarranty = true;
    line.hasSku = true;
  }
  line.quantity = '1';
  if (line.hasReceived) line.receivedQty = '0';
  return line;
}

/** Serialise one line: raw keys preserved, edited fields overlaid. */
function fromEditLine(line: EditLine, kind: EditKind): Raw {
  const out: Raw = { ...line.raw };
  const qty = Math.trunc(num(line.quantity));
  const price = num(line.price);
  const serials = parseSerials(line.serialsText);
  const set = (keys: string[], value: any, canonical: string) => {
    const present = keys.filter((k) => k in out);
    if (present.length) present.forEach((k) => { out[k] = value; });
    else out[canonical] = value;
  };

  if (line.id != null) out.id = line.id; else delete out.id;
  set(['productId', 'product_id'], line.productId === '' ? null : num(line.productId), 'productId');
  set(['productName', 'product_name', 'name'], line.productName.trim(), 'productName');
  set(['quantity', 'qty'], qty, 'quantity');
  if (line.hasReceived) {
    set(['receivedQty', 'received_qty', 'received'], Math.trunc(num(line.receivedQty)), 'receivedQty');
  }
  if (kind === 'edit_purchase') {
    set(['unitCost', 'costPrice', 'unit_cost', 'cost_price', 'purchaseCost', 'price'], price, 'unitCost');
  } else if (kind === 'edit_sale') {
    set(['unitPrice', 'price', 'unit_price', 'sellingPrice', 'selling_price'], price, 'unitPrice');
    if (line.hasCost) {
      set(['unitCost', 'costPrice', 'unit_cost', 'cost_price', 'purchaseCost'], num(line.cost), 'unitCost');
    }
  }
  set(['serials', 'serialNumbers', 'serial_numbers'], serials, 'serials');
  if ('serial_number' in out) out.serial_number = serials[0] || '';
  if ('serialNumber' in out) out.serialNumber = serials[0] || '';
  if (line.hasWarranty) {
    set(['warranty', 'warrantyPeriod', 'warranty_period', 'warrantyDetails', 'warranty_details'], line.warranty, 'warranty');
  }
  if ('brand' in out || line.brand) out.brand = line.brand;
  if ('category' in out || line.category) out.category = line.category;
  if ('model' in out || line.model) out.model = line.model;
  if (kind === 'edit_purchase' && ('sellingPrice' in out || line.sellingPrice !== '')) out.sellingPrice = num(line.sellingPrice);
  if (line.hasSku) out.sku = line.sku;
  if (line.hasBarcode) out.barcode = line.barcode;
  // Derived line totals, when the backend sent them, follow the edit.
  const lineTotal = Math.round(qty * price * 100) / 100;
  for (const k of ['totalAmount', 'total_amount', 'totalPrice', 'total_price', 'totalCost', 'total_cost', 'lineTotal']) {
    if (k in out) out[k] = lineTotal;
  }
  return out;
}


// ---------------------------------------------------------------- serial picker

interface SerialOption {
  serial: string;
  status: string;
  branchName?: string;
  barcode?: string;
  current: boolean;
  available: boolean;
}

/**
 * Checkbox picker for one line's serials. Lists serials available for
 * the product at the source branch (transfer From / sale branch /
 * purchase branch registry), with the line's current serials pinned
 * first and pre-checked even when they no longer sit available at
 * that branch (e.g. a received transfer's units now live at the
 * destination). Manual textarea entry stays available beside it.
 */
function SerialPicker({
  productId,
  productName,
  branchId,
  branchLabel,
  currentSerials,
  takenSerials,
  targetQty,
  onApply,
  onClose,
}: {
  productId: number;
  productName: string;
  branchId: number | null;
  branchLabel: string;
  currentSerials: string[];
  /** serial -> line number, for serials already used on other lines */
  takenSerials: Map<string, number>;
  targetQty: number;
  onApply: (serials: string[]) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<SerialOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [total, setTotal] = useState(0);
  const [checked, setChecked] = useState<Set<string>>(() => new Set(currentSerials));
  const currentSet = useMemo(() => new Set(currentSerials), [currentSerials.join('\n')]);

  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({
          productId: String(productId),
          status: 'available',
          limit: '200',
        });
        if (branchId) params.set('branchId', String(branchId));
        if (search.trim()) params.set('search', search.trim());
        const res = await fetch(`/api/admin/inventory/serials?${params.toString()}`, { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!data.success) { setError(data.error || 'Could not load serials.'); setRows([]); return; }
        const available: SerialOption[] = (Array.isArray(data.serials) ? data.serials : [])
          .map((r: any) => ({
            serial: String(r.serial_number || '').trim(),
            status: String(r.status || 'available'),
            branchName: r.branch_name || undefined,
            barcode: r.barcode || undefined,
            current: currentSet.has(String(r.serial_number || '').trim()),
            available: true,
          }))
          .filter((r: SerialOption) => r.serial);
        setTotal(num(data.total) || available.length);
        // Current serials first (even if not available here now),
        // then available serials in API order (available-first rank).
        const seen = new Set(available.map((r) => r.serial));
        const pinned: SerialOption[] = currentSerials
          .filter((sn) => !seen.has(sn))
          .filter((sn) => !search.trim() || sn.toLowerCase().includes(search.trim().toLowerCase()))
          .map((sn) => ({ serial: sn, status: 'current', current: true, available: false }));
        const currentAvailable = available.filter((r) => r.current);
        const rest = available.filter((r) => !r.current);
        setRows([...pinned, ...currentAvailable, ...rest]);
      } catch {
        if (alive) { setError('Could not reach the server.'); setRows([]); }
      } finally {
        if (alive) setLoading(false);
      }
    }, search ? 250 : 0);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, branchId, search]);

  const toggle = (serial: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(serial)) next.delete(serial); else next.add(serial);
      return next;
    });

  const selectFirstQty = () => {
    const picks: string[] = [];
    for (const r of rows) {
      if (picks.length >= Math.max(1, targetQty)) break;
      if (takenSerials.has(r.serial) && !currentSet.has(r.serial)) continue;
      picks.push(r.serial);
    }
    setChecked(new Set(picks));
  };

  return (
    <div className="mt-2 rounded-md border border-slate-200 dark:border-slate-800">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2 dark:border-slate-800">
        <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
          Select serials{branchLabel ? ` — available at ${branchLabel}` : ' — available in registry'}
        </span>
        <span className="text-xs text-slate-500">
          {checked.size} selected{targetQty > 0 ? ` · line qty ${targetQty}` : ''}
        </span>
        <span className="ml-auto flex gap-1">
          <button type="button" onClick={selectFirstQty}
            className="h-7 rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800">
            Select first {Math.max(1, targetQty)}
          </button>
          <button type="button" onClick={() => setChecked(new Set())}
            className="h-7 rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800">
            Clear
          </button>
          <button type="button" onClick={onClose}
            className="h-7 rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800">
            Cancel
          </button>
          <button type="button" onClick={() => onApply([...checked])}
            className="h-7 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white">
            Apply {checked.size} serial{checked.size === 1 ? '' : 's'}
          </button>
        </span>
      </div>
      <div className="relative border-b border-slate-100 px-3 py-2 dark:border-slate-800">
        <Search size={14} className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Search serials${productName ? ` for ${productName}` : ''}…`}
          className="h-8 w-full rounded-md border border-slate-200 bg-white pl-8 pr-2 font-mono text-sm text-slate-900 dark:border-slate-800 dark:bg-navy-950 dark:text-white"
        />
      </div>
      <div className="max-h-56 overflow-y-auto">
        {loading ? (
          <p className="px-3 py-3 text-sm text-slate-500">Loading serials…</p>
        ) : error ? (
          <p className="px-3 py-3 text-sm text-rose-600">{error}</p>
        ) : rows.length === 0 ? (
          <p className="px-3 py-3 text-sm text-slate-500">
            {search.trim()
              ? 'No serials match this search.'
              : `No available serials for this product${branchLabel ? ` at ${branchLabel}` : ''}. Type serials manually below.`}
          </p>
        ) : (
          rows.map((r) => {
            const takenBy = takenSerials.get(r.serial);
            const blocked = takenBy != null && !r.current;
            return (
              <label
                key={r.serial}
                className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-slate-50 dark:hover:bg-slate-800 ${blocked ? 'cursor-not-allowed opacity-50' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={checked.has(r.serial)}
                  disabled={blocked}
                  onChange={() => toggle(r.serial)}
                  className="h-4 w-4 shrink-0 accent-emerald-600"
                />
                <span className="font-mono text-slate-900 dark:text-white">{r.serial}</span>
                {r.current && (
                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                    Current
                  </span>
                )}
                <span className="text-xs text-slate-500">
                  {r.available ? 'Available' : 'Not available here now'}
                  {r.branchName ? ` · ${r.branchName}` : ''}
                  {blocked ? ` · already on line ${takenBy}` : ''}
                </span>
              </label>
            );
          })
        )}
      </div>
      {total > 200 && (
        <p className="border-t border-slate-100 px-3 py-1.5 text-xs text-slate-500 dark:border-slate-800">
          Showing first 200 of {total} available serials — search to narrow down.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- modal

export default function EditRecordModal({
  kind,
  recordId,
  source,
  options = {},
  onClose,
  onSaved,
}: {
  kind: EditKind;
  recordId: number;
  /** edit_sale only: 'partner' invoice vs 'pos' order (ids can collide). */
  source?: 'partner' | 'pos';
  options?: Record<string, { value: any; label: string }[]>;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [title, setTitle] = useState('Edit');
  const [header, setHeader] = useState<Raw>({});
  const [lines, setLines] = useState<EditLine[]>([]);
  const [fullOptions, setFullOptions] = useState<Raw>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<EditTab>('basic');
  const [confirming, setConfirming] = useState(false);
  const [expandedLines, setExpandedLines] = useState<Set<number>>(new Set());
  const originalRef = useRef<{ header: Raw; lines: EditLine[] } | null>(null);
  const [pickerFor, setPickerFor] = useState<number | null>(null);
  const [serialPickerFor, setSerialPickerFor] = useState<number | null>(null);
  // Transfer lines draw from the From branch and sale lines from the
  // sale branch: product search there must show only products actually
  // in stock at that branch, never total stock from other branches.
  // Purchase lines can pick any catalogue product (stock is arriving).
  const requiresBranchStock = kind === 'edit_transfer' || kind === 'edit_sale';
  const sourceBranchRaw =
    kind === 'edit_transfer'
      ? pick(header, ['fromBranchId', 'from_branch_id'])
      : pick(header, ['branchId', 'branch_id']);
  const sourceBranchId = num(sourceBranchRaw) > 0 ? Math.trunc(num(sourceBranchRaw)) : null;
  const picker = useProductSearch({
    variant: 'list',
    pageSize: 20,
    requireTerm: true,
    branchStockId: requiresBranchStock ? (sourceBranchId ?? 0) : null,
  });
  const pickerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isUser = kind === 'edit_user';
  const isTransfer = kind === 'edit_transfer';

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(
          `/api/admin/approvals/edit?kind=${kind}&recordId=${recordId}${source ? `&source=${source}` : ''}`,
          { cache: 'no-store' }
        );
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        if (!data.success) { setError(data.error || 'Could not load record.'); return; }
        setTitle(data.title || 'Edit');
        if (data.full && typeof data.full === 'object') {
          const h = { ...(data.full.header || {}) };
          const ls: EditLine[] = (Array.isArray(data.full.lines) ? data.full.lines : []).map((l: any) => toEditLine(l, kind));
          setHeader(h); setLines(ls);
          originalRef.current = { header: { ...h }, lines: ls.map((l) => ({ ...l })) };
          setFullOptions(data.full.options || {});
        } else {
          // Legacy current/meta fallback: header = current minus the
          // flattened linePrice:/itemQty: keys, lines from meta.
          const current: Raw = { ...(data.current || {}) };
          const legacyLines: any[] = data.meta?.lines || [];
          for (const k of Object.keys(current)) {
            if (k.startsWith('linePrice:') || k.startsWith('itemQty:')) delete current[k];
          }
          const ls: EditLine[] = legacyLines.map((l: any) => toEditLine(l, kind));
          setHeader(current); setLines(ls);
          originalRef.current = { header: { ...current }, lines: ls.map((l) => ({ ...l })) };
          setFullOptions({});
        }
      } catch {
        if (alive) setError('Could not reach the server.');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [kind, recordId, source]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Branches / houses / roles: full.options first, options prop fallback.
  const branchOptions = useMemo(() => {
    const fromFull = normOptions(fullOptions.branches, 'id');
    if (fromFull.length) return fromFull;
    return options.branchId || options.fromBranchId || options.toBranchId || [];
  }, [fullOptions, options]);
  const sourceBranchLabel =
    branchOptions.find((o) => Number(o.value) === sourceBranchId)?.label ||
    (sourceBranchId ? `Branch #${sourceBranchId}` : '');
  const houseOptions = useMemo(() => {
    const fromFull = normOptions(fullOptions.houses, 'name');
    return fromFull.length ? fromFull : options.houseName || [];
  }, [fullOptions, options]);
  const roleOptions = useMemo(() => {
    const fromFull = normOptions(fullOptions.roles, 'id');
    return fromFull.length ? fromFull : options.roleId || [];
  }, [fullOptions, options]);

  const headerKeys = useMemo(() => {
    const keys = Object.keys(header).filter(
      (k) => !HIDDEN_HEADER.has(k) && (header[k] == null || typeof header[k] !== 'object')
    );
    if (isUser && !keys.includes('newPassword')) keys.push('newPassword');
    const rank = (k: string) => {
      const i = HEADER_ORDER.indexOf(k);
      return i === -1 ? HEADER_ORDER.length : i;
    };
    return keys.sort((a, b) => rank(a) - rank(b));
  }, [header, isUser]);

  const setHeaderField = (key: string, value: any) =>
    setHeader((h) => ({ ...h, [key]: value }));
  const setLine = (i: number, patch: Partial<EditLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const pickProduct = (i: number, p: PickerProduct) => {
    const patch: Partial<EditLine> = {
      productId: String(p.id),
      productName: p.name,
      sku: p.sku || lines[i]?.sku || '',
      hasSku: true,
    };
    // Prefill money from the catalogue row when it carries one:
    // purchase lines take cost, sale lines take selling price.
    if (kind === 'edit_purchase' && num(p.purchase_cost) > 0) patch.price = String(p.purchase_cost);
    if (kind === 'edit_sale') {
      const sell = num(p.discount_price) > 0 ? num(p.discount_price) : num(p.selling_price);
      if (sell > 0) patch.price = String(sell);
      if (num(p.purchase_cost) > 0 && lines[i]?.hasCost) patch.cost = String(p.purchase_cost);
    }
    // Serials belong to the old product; clear them on a real replace
    // so the picker/manual list never carries another product's units.
    if (String(p.id) !== String(lines[i]?.productId || '')) patch.serialsText = '';
    setLine(i, patch);
    setPickerFor(null);
    setSerialPickerFor(null);
    picker.setSearch('');
  };

  const totals = useMemo(() => {
    const subtotal = lines.reduce((s, l) => s + Math.trunc(num(l.quantity)) * num(l.price), 0);
    const discount = num(pick(header, ['discountAmount', 'discount_amount']));
    const shipping = num(pick(header, ['shippingFee', 'shipping_fee']));
    const tax = num(pick(header, ['taxAmount', 'tax_amount']));
    const total = Math.round((subtotal - discount + shipping + tax) * 100) / 100;
    const paid = num(pick(header, ['paidAmount', 'paid_amount']));
    return {
      subtotal: Math.round(subtotal * 100) / 100,
      discount, shipping, tax, total, paid,
      due: Math.round((total - paid) * 100) / 100,
      qty: lines.reduce((s, l) => s + Math.trunc(num(l.quantity)), 0),
      received: lines.reduce((s, l) => s + Math.trunc(num(l.receivedQty)), 0),
    };
  }, [lines, header]);

  const originalTotals = useMemo(() => {
    const o = originalRef.current;
    if (!o) return totals;
    const subtotal = o.lines.reduce((sum, l) => sum + Math.trunc(num(l.quantity)) * num(l.price), 0);
    const total = Math.round((subtotal - num(pick(o.header, ['discountAmount','discount_amount'])) + num(pick(o.header, ['shippingFee','shipping_fee'])) + num(pick(o.header, ['taxAmount','tax_amount']))) * 100) / 100;
    const paid = num(pick(o.header, ['paidAmount','paid_amount']));
    return { ...totals, total, paid, due: Math.round((total - paid) * 100) / 100,
      qty: o.lines.reduce((sum, l) => sum + Math.trunc(num(l.quantity)), 0) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, header]);

  const changes = useMemo((): { tab: EditTab; text: string }[] => {
    const o = originalRef.current;
    if (!o) return [];
    const out: { tab: EditTab; text: string }[] = [];
    for (const k of headerKeys) {
      const before = o.header[k] ?? '';
      const after = header[k] ?? '';
      if (String(before) !== String(after)) {
        out.push({ tab: tabForHeaderKey(k, isUser),
          text: k === 'newPassword' ? 'Password will be changed' : `${labelFor(k)}: ${fmtVal(before)} → ${fmtVal(after)}` });
      }
    }
    if (!isUser) {
      const beforeIds = new Set(o.lines.map((l) => l.id).filter((x) => x != null));
      const afterIds = new Set(lines.map((l) => l.id).filter((x) => x != null));
      lines.forEach((l, i) => {
        if (l.id == null || !beforeIds.has(l.id)) {
          out.push({ tab: 'items', text: `Added item: ${l.productName || 'New item'} × ${Math.trunc(num(l.quantity))}` });
          return;
        }
        const before = o.lines.find((x) => x.id === l.id)!;
        const bits: string[] = [];
        if (before.productName !== l.productName) bits.push(`product ${before.productName || '—'} → ${l.productName || '—'}`);
        if (num(before.quantity) !== num(l.quantity)) bits.push(`qty ${before.quantity} → ${l.quantity}`);
        if (num(before.price) !== num(l.price)) bits.push(`price ${money(num(before.price))} → ${money(num(l.price))}`);
        if (before.serialsText !== l.serialsText) bits.push(`serials ${parseSerials(before.serialsText).length} → ${parseSerials(l.serialsText).length}`);
        if (before.receivedQty !== l.receivedQty) bits.push(`received ${before.receivedQty || 0} → ${l.receivedQty || 0}`);
        if (bits.length) out.push({ tab: 'items', text: `Item ${i + 1} (${l.productName || before.productName}): ${bits.join(', ')}` });
      });
      o.lines.forEach((l) => {
        if (l.id != null && !afterIds.has(l.id)) out.push({ tab: 'items', text: `Removed item: ${l.productName || 'Item'}` });
      });
      if (!isTransfer && originalTotals.total !== totals.total) {
        out.push({ tab: 'payment', text: `Total: ${money(originalTotals.total)} → ${money(totals.total)} · Due: ${money(originalTotals.due)} → ${money(totals.due)}` });
      }
    }
    return out;
  }, [header, lines, headerKeys, isUser, isTransfer, totals, originalTotals]);

  const validate = (): string => {
    if (isUser) {
      if ('name' in header && !String(header.name || '').trim()) return 'Name is required.';
      if (header.newPassword) {
        const passwordError = validateNewPassword(String(header.newPassword));
        if (passwordError) {
          return `${passwordError} Or leave it blank to keep the current one.`;
        }
      }
      return '';
    }
    if (!lines.length) return 'Add at least one line.';
    const seenSerials = new Set<string>();
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.productName.trim() && !l.productId) return `Line ${i + 1}: pick a product or enter a product name.`;
      if ((isTransfer || source === 'pos') && !l.productId) {
        return `Line ${i + 1}: pick a catalogue product (product ID is required here).`;
      }
      const qty = num(l.quantity);
      if (!Number.isInteger(qty) || qty < 1) return `Line ${i + 1}: quantity must be a whole number of at least 1.`;
      if (!isTransfer && num(l.price) < 0) return `Line ${i + 1}: price cannot be negative.`;
      if (l.hasReceived && num(l.receivedQty) < 0) return `Line ${i + 1}: received quantity cannot be negative.`;
      for (const s of parseSerials(l.serialsText)) {
        if (seenSerials.has(s)) return `Serial ${s} appears more than once.`;
        seenSerials.add(s);
      }
    }
    return '';
  };

  const buildHeader = (): Raw => {
    const out: Raw = {};
    for (const [k, v] of Object.entries(header)) {
      if (k === 'newPassword') {
        if (v) out[k] = v; // blank = keep current password
        continue;
      }
      if (HIDDEN_HEADER.has(k)) {
        if (k !== 'password' && k !== 'passwordHash' && k !== 'password_hash') out[k] = v;
        continue;
      }
      if (DATE_KEYS.test(k) && typeof v === 'string') {
        out[k] = v || null;
      } else if (typeof v === 'boolean' || k === 'isLend' || k === 'isActive') {
        const on = v === true || v === 1 || v === '1' || v === 'true';
        out[k] = typeof header[k] === 'boolean' ? on : on ? 1 : 0;
      } else if (NUMERIC_KEYS.test(k) || typeof v === 'number') {
        out[k] = v === '' || v == null ? (/(Id$|_id$)/.test(k) ? null : 0) : num(v);
      } else {
        out[k] = v === '' ? null : v;
      }
    }
    if (!isUser && !isTransfer) {
      // Derived totals follow the edited lines when backend sent them.
      if ('subtotal' in out) out.subtotal = totals.subtotal;
      if ('totalAmount' in out) out.totalAmount = totals.total;
      if ('total_amount' in out) out.total_amount = totals.total;
      if ('dueAmount' in out) out.dueAmount = totals.due;
      if ('due_amount' in out) out.due_amount = totals.due;
    }
    return out;
  };

  const save = async () => {
    const problem = validate();
    if (problem) { setError(problem); setConfirming(false); if (!isUser) setTab('items'); return; }
    if (!confirming) { setError(''); setConfirming(true); return; }
    setSaving(true);
    setError('');
    try {
      const wanted = {
        full: {
          header: buildHeader(),
          lines: isUser ? [] : lines.map((l) => fromEditLine(l, kind)),
        },
      };
      const res = await fetch('/api/admin/approvals/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, recordId, source, wanted }),
      });
      const data = await res.json().catch(() => ({}));
      if (!data.success) { setError(data.error || 'Could not save edit.'); return; }
      showToast(data.message || 'Edit saved.', 'success');
      onSaved?.();
      onClose();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  };

  // -------------------------------------------------------------- fields

  const inputCls =
    'h-9 w-full rounded-md border border-slate-200 bg-white px-2 text-sm text-slate-900 dark:border-slate-800 dark:bg-navy-950 dark:text-white';
  const labelCls = 'mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300';

  const selectOptionsFor = (key: string): Option[] | null => {
    if (key === 'branchId' || key === 'fromBranchId' || key === 'toBranchId' || key === 'branch_id') {
      return branchOptions.length ? branchOptions : null;
    }
    if (key === 'roleId' || key === 'role_id') return roleOptions.length ? roleOptions : null;
    if (key === 'houseName' || key === 'house_name') return houseOptions.length ? houseOptions : null;
    if (key === 'isLend' || key === 'isActive' || typeof header[key] === 'boolean') {
      return [
        { value: '1', label: key === 'isLend' ? 'Yes — lend / due' : 'Yes' },
        { value: '0', label: key === 'isLend' ? 'No — settled' : 'No' },
      ];
    }
    if (ENUM_OPTIONS[key]) {
      const values =
        key === 'status' && isUser
          ? ['active', 'inactive', 'suspended']
          : key === 'status' && isTransfer
            ? ['pending', 'in_transit', 'received', 'cancelled']
            : [...ENUM_OPTIONS[key]];
      const current = header[key];
      if (current && !values.includes(String(current))) values.unshift(String(current));
      return values.map((v) => ({ value: v, label: v.replace(/_/g, ' ') }));
    }
    return null;
  };

  const renderHeaderField = (key: string) => {
    const value = header[key];
    const opts = selectOptionsFor(key);
    const wide = TEXTAREA_KEYS.test(key);
    let control: React.ReactNode;
    if (opts) {
      const current =
        key === 'isLend' || key === 'isActive' || typeof value === 'boolean'
          ? value === true || value === 1 || value === '1' || value === 'true' ? '1' : '0'
          : value ?? '';
      control = (
        <select
          value={current}
          onChange={(e) => setHeaderField(key, e.target.value)}
          className={inputCls}
        >
          <option value="">—</option>
          {opts.map((o) => (
            <option key={String(o.value)} value={o.value}>{o.label}</option>
          ))}
        </select>
      );
    } else if (key === 'newPassword') {
      control = (
        <input
          type="password"
          autoComplete="new-password"
          value={value ?? ''}
          onChange={(e) => setHeaderField(key, e.target.value)}
          className={inputCls}
          placeholder="Leave blank to keep current (min 10 characters)"
        />
      );
    } else if (wide) {
      control = (
        <textarea
          value={value ?? ''}
          onChange={(e) => setHeaderField(key, e.target.value)}
          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-800 dark:bg-navy-950 dark:text-white"
          rows={2}
        />
      );
    } else if (DATE_KEYS.test(key)) {
      const raw = value ? String(value) : '';
      const hasTime = /T\d{2}:\d{2}/.test(raw) || /\d{2}:\d{2}/.test(raw.slice(10));
      const shown = hasTime ? raw.replace(' ', 'T').slice(0, 16) : raw.slice(0, 10);
      control = (
        <input
          type={hasTime ? 'datetime-local' : 'date'}
          value={shown}
          onChange={(e) => setHeaderField(key, e.target.value)}
          className={inputCls}
        />
      );
    } else {
      const numeric = NUMERIC_KEYS.test(key) || typeof value === 'number';
      control = (
        <input
          type={numeric ? 'number' : key === 'email' || key.endsWith('Email') ? 'email' : 'text'}
          step={numeric ? 'any' : undefined}
          min={numeric ? '0' : undefined}
          value={value ?? ''}
          onChange={(e) => setHeaderField(key, e.target.value)}
          className={inputCls}
        />
      );
    }
    return (
      <label key={key} className={wide ? 'block sm:col-span-2 lg:col-span-3' : 'block'}>
        <span className={labelCls}>{labelFor(key)}</span>
        {control}
      </label>
    );
  };

  const renderLine = (line: EditLine, i: number) => {
    const qty = Math.trunc(num(line.quantity));
    const serialCount = parseSerials(line.serialsText).length;
    const pickerOpen = pickerFor === i && picker.search.trim().length > 0;
    return (
      <div key={line._key} className="rounded-md border border-slate-200 p-3 dark:border-slate-800">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
            {i + 1}. {line.productName || 'New item'}
            {!isTransfer && <span className="ml-2 font-normal text-slate-500">{money(qty * num(line.price))}</span>}
          </span>
          <span className="flex gap-1">
            <button
              type="button"
              onClick={() => setExpandedLines((prev) => { const n = new Set(prev); if (n.has(line._key)) n.delete(line._key); else n.add(line._key); return n; })}
              className="flex h-7 items-center rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {expandedLines.has(line._key) ? 'Less' : 'More details'}
            </button>
            <button
              type="button"
              title="Duplicate line (serials cleared)"
              onClick={() =>
                setLines((ls) => {
                  const rawCopy: Raw = { ...ls[i].raw };
                  delete rawCopy.id;
                  delete rawCopy.serial_number;
                  delete rawCopy.serialNumber;
                  const copy: EditLine = {
                    ...ls[i], _key: lineSeq++, id: null, raw: rawCopy, serialsText: '',
                  };
                  return [...ls.slice(0, i + 1), copy, ...ls.slice(i + 1)];
                })
              }
              className="flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Copy size={13} /> Duplicate
            </button>
            <button
              type="button"
              title="Remove line"
              onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
              className="flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-slate-800 dark:hover:bg-rose-950/40"
            >
              <Trash2 size={13} /> Remove
            </button>
          </span>
        </div>

        <div className="relative mb-2">
          <span className={labelCls}>
            Product — search to replace
            {requiresBranchStock && sourceBranchLabel ? ` (in stock at ${sourceBranchLabel} only)` : ''}
          </span>
          <input
            value={pickerFor === i ? picker.search : ''}
            placeholder={
              line.productName
                ? `Current: ${line.productName}`
                : requiresBranchStock
                  ? sourceBranchLabel
                    ? `Search products in stock at ${sourceBranchLabel}…`
                    : 'Select the source branch first…'
                  : 'Search product name / SKU…'
            }
            onFocus={() => {
              if (pickerTimer.current) clearTimeout(pickerTimer.current);
              setPickerFor(i);
              picker.setSearch('');
            }}
            onBlur={() => {
              pickerTimer.current = setTimeout(() => setPickerFor((p) => (p === i ? null : p)), 150);
            }}
            onChange={(e) => { setPickerFor(i); picker.setSearch(e.target.value); }}
            className={inputCls}
          />
          {pickerOpen && (
            <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg dark:border-slate-800 dark:bg-navy-900">
              {picker.searching ? (
                <p className="px-3 py-2 text-sm text-slate-500">Searching…</p>
              ) : picker.searchError ? (
                <p className="px-3 py-2 text-sm text-rose-600">{picker.searchError}</p>
              ) : picker.products.length === 0 ? (
                <p className="px-3 py-2 text-sm text-slate-500">
                  {requiresBranchStock && !sourceBranchId
                    ? 'Select the source branch first.'
                    : requiresBranchStock
                      ? `No products in stock at ${sourceBranchLabel} match this search.`
                      : 'No products found.'}
                </p>
              ) : (
                picker.products.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onMouseDown={(e) => { e.preventDefault(); pickProduct(i, p); }}
                    className="block w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span className="block text-sm font-medium text-slate-900 dark:text-white">{p.name}</span>
                    <span className="block text-xs text-slate-500">
                      #{p.id}{p.sku ? ` · ${p.sku}` : ''}
                      {p.brand_name ? ` · ${p.brand_name}` : ''}
                      {num(p.selling_price) > 0 ? ` · Sell ${money(num(p.discount_price) > 0 ? num(p.discount_price) : num(p.selling_price))}` : ''}
                      {num(p.purchase_cost) > 0 ? ` · Cost ${money(num(p.purchase_cost))}` : ''}
                      {requiresBranchStock
                        ? ` · ${sourceBranchLabel} stock ${num(p.branch_stock)}`
                        : p.total_stock != null
                          ? ` · Stock ${p.total_stock}`
                          : ''}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <label className="col-span-2 block">
            <span className={labelCls}>Product name</span>
            <input
              value={line.productName}
              onChange={(e) => setLine(i, { productName: e.target.value })}
              className={inputCls}
            />
          </label>
          <label className={expandedLines.has(line._key) ? "block" : "hidden"}>
            <span className={labelCls}>Product ID</span>
            <input
              type="number"
              min="0"
              value={line.productId}
              onChange={(e) => setLine(i, { productId: e.target.value })}
              className={inputCls}
              placeholder="—"
            />
          </label>
          <label className="block">
            <span className={labelCls}>Quantity</span>
            <input
              type="number"
              min="1"
              step="1"
              value={line.quantity}
              onChange={(e) => setLine(i, { quantity: e.target.value })}
              className={inputCls}
            />
          </label>
          {line.hasReceived && (
            <label className="block">
              <span className={labelCls}>Received qty</span>
              <input
                type="number"
                min="0"
                step="1"
                value={line.receivedQty}
                onChange={(e) => setLine(i, { receivedQty: e.target.value })}
                className={inputCls}
              />
            </label>
          )}
          {!isTransfer && (
            <label className="block">
              <span className={labelCls}>{kind === 'edit_purchase' ? 'Unit cost (৳)' : 'Unit price (৳)'}</span>
              <input
                type="number"
                min="0"
                step="any"
                value={line.price}
                onChange={(e) => setLine(i, { price: e.target.value })}
                className={inputCls}
              />
            </label>
          )}
          {line.hasCost && (
            <label className={expandedLines.has(line._key) ? 'block' : 'hidden'}>
              <span className={labelCls}>Unit cost (৳)</span>
              <input
                type="number"
                min="0"
                step="any"
                value={line.cost}
                onChange={(e) => setLine(i, { cost: e.target.value })}
                className={inputCls}
              />
            </label>
          )}
          {line.hasSku && (
            <label className={expandedLines.has(line._key) ? "block" : "hidden"}>
              <span className={labelCls}>SKU</span>
              <input value={line.sku} onChange={(e) => setLine(i, { sku: e.target.value })} className={inputCls} />
            </label>
          )}
          {line.hasBarcode && (
            <label className={expandedLines.has(line._key) ? "block" : "hidden"}>
              <span className={labelCls}>Barcode</span>
              <input value={line.barcode} onChange={(e) => setLine(i, { barcode: e.target.value })} className={inputCls} />
            </label>
          )}
          {line.hasWarranty && (
            <label className={expandedLines.has(line._key) ? "block" : "hidden"}>
              <span className={labelCls}>Warranty</span>
              <input value={line.warranty} onChange={(e) => setLine(i, { warranty: e.target.value })} className={inputCls} />
            </label>
          )}
          {(kind === 'edit_purchase' || kind === 'edit_sale') && (
            <>
              <label className={expandedLines.has(line._key) ? "block" : "hidden"}><span className={labelCls}>Brand</span><input value={line.brand} onChange={(e) => setLine(i, { brand: e.target.value })} className={inputCls} /></label>
              <label className={expandedLines.has(line._key) ? "block" : "hidden"}><span className={labelCls}>Category</span><input value={line.category} onChange={(e) => setLine(i, { category: e.target.value })} className={inputCls} /></label>
              <label className={expandedLines.has(line._key) ? "block" : "hidden"}><span className={labelCls}>Model</span><input value={line.model} onChange={(e) => setLine(i, { model: e.target.value })} className={inputCls} /></label>
            </>
          )}
          {kind === 'edit_purchase' && (
            <label className={expandedLines.has(line._key) ? "block" : "hidden"}><span className={labelCls}>Selling price (৳)</span><input type="number" min="0" step="any" value={line.sellingPrice} onChange={(e) => setLine(i, { sellingPrice: e.target.value })} className={inputCls} /></label>
          )}
          {!isTransfer && (
            <div className="block">
              <span className={labelCls}>Line total</span>
              <p className="flex h-9 items-center text-sm font-semibold text-slate-900 dark:text-white">
                {money(qty * num(line.price))}
              </p>
            </div>
          )}
        </div>

        <div className="mt-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={labelCls + ' mb-0'}>
              Serials — select or type one per line
            </span>
            <button
              type="button"
              disabled={!num(line.productId)}
              title={!num(line.productId) ? 'Pick a catalogue product first' : 'Select serials available at the source branch'}
              onClick={() => setSerialPickerFor(serialPickerFor === i ? null : i)}
              className="flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <CheckSquare size={13} /> Select serials
            </button>
            {serialCount > 0 && (
              <span className={serialCount === qty ? 'text-xs text-slate-400' : 'text-xs font-semibold text-amber-600'}>
                {`${serialCount} serial${serialCount === 1 ? '' : 's'} for qty ${qty}${serialCount === qty ? '' : ' — counts differ'}`}
              </span>
            )}
          </div>
          {serialPickerFor === i && num(line.productId) > 0 && (
            <SerialPicker
              key={`${line._key}-${line.productId}-${sourceBranchId ?? 'any'}`}
              productId={Math.trunc(num(line.productId))}
              productName={line.productName}
              branchId={sourceBranchId}
              branchLabel={sourceBranchLabel}
              currentSerials={parseSerials(line.serialsText)}
              takenSerials={new Map(
                lines.flatMap((other, j) =>
                  j === i ? [] : parseSerials(other.serialsText).map((sn) => [sn, j + 1] as [string, number])
                )
              )}
              targetQty={qty}
              onClose={() => setSerialPickerFor(null)}
              onApply={(serials) => {
                const patch: Partial<EditLine> = { serialsText: serials.join('\n') };
                // Qty follows the selected units.
                if (serials.length > 0) {
                  patch.quantity = String(serials.length);
                  if (line.hasReceived) {
                    const received = Math.trunc(num(line.receivedQty));
                    const transferReceived =
                      isTransfer && String(pick(header, ['status']) || '') === 'received';
                    patch.receivedQty = String(
                      transferReceived ? serials.length : Math.min(received, serials.length)
                    );
                  }
                }
                setLine(i, patch);
                setSerialPickerFor(null);
              }}
            />
          )}
        </div>
        {serialCount > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {parseSerials(line.serialsText).map((sn) => (
              <span key={sn} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-200">{sn}</span>
            ))}
          </div>
        )}
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-semibold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300">
            Type serials manually
          </summary>
        <label className="mt-2 block">
          <span className={labelCls}>
            One serial per line or comma separated
          </span>
          <textarea
            value={line.serialsText}
            onChange={(e) => setLine(i, { serialsText: e.target.value })}
            className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-sm text-slate-900 dark:border-slate-800 dark:bg-navy-950 dark:text-white"
            rows={Math.min(6, Math.max(2, serialCount))}
            placeholder="SN-001&#10;SN-002"
          />
        </label>
        </details>
      </div>
    );
  };

  // ---------------------------------------------------------------- view

  const keysFor = (t: EditTab) => headerKeys.filter((k) => tabForHeaderKey(k, isUser) === t);
  const tabs: { id: EditTab; label: string }[] = [
    { id: 'basic', label: isUser ? 'User' : 'Basic' },
    ...(!isUser ? [{ id: 'items' as EditTab, label: `Items (${lines.length})` }] : []),
    ...(keysFor('payment').length ? [{ id: 'payment' as EditTab, label: 'Payment' }] : []),
    ...(keysFor('advanced').length ? [{ id: 'advanced' as EditTab, label: 'Advanced' }] : []),
  ];
  const who = pick(header, ['customerName', 'houseName', 'house_name', 'name']);
  const summaryBits = [
    who ? String(who) : '',
    isTransfer
      ? `${branchOptions.find((o) => Number(o.value) === num(pick(header, ['fromBranchId'])))?.label || ''} → ${branchOptions.find((o) => Number(o.value) === num(pick(header, ['toBranchId'])))?.label || ''}`.trim()
      : sourceBranchLabel,
    pick(header, ['date', 'receivedDate']) ? String(pick(header, ['date', 'receivedDate'])).slice(0, 10) : '',
    header.approvalStatus ? `Approval: ${fmtVal(header.approvalStatus)}` : '',
  ].filter(Boolean);

  const totalsBox = !isUser && (
    <section className="rounded-md border border-slate-200 px-3 py-2 dark:border-slate-800">
      {isTransfer ? (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-700 dark:text-slate-200">
          <span>Total qty: <strong>{totals.qty}</strong></span>
          <span>Received: <strong>{totals.received}</strong></span>
          <span>Remaining: <strong>{totals.qty - totals.received}</strong></span>
        </div>
      ) : (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm text-slate-700 dark:text-slate-200 sm:grid-cols-3">
          <div className="flex justify-between gap-2"><dt>Subtotal</dt><dd className="font-semibold">{money(totals.subtotal)}</dd></div>
          {totals.discount > 0 && <div className="flex justify-between gap-2"><dt>Discount</dt><dd className="font-semibold">−{money(totals.discount)}</dd></div>}
          {totals.shipping > 0 && <div className="flex justify-between gap-2"><dt>Shipping</dt><dd className="font-semibold">{money(totals.shipping)}</dd></div>}
          {totals.tax > 0 && <div className="flex justify-between gap-2"><dt>Tax</dt><dd className="font-semibold">{money(totals.tax)}</dd></div>}
          <div className="flex justify-between gap-2"><dt>Total</dt><dd className="font-semibold">{money(totals.total)}</dd></div>
          <div className="flex justify-between gap-2"><dt>Paid</dt><dd className="font-semibold">{money(totals.paid)}</dd></div>
          <div className="flex justify-between gap-2"><dt>Due</dt><dd className={`font-semibold ${totals.due < 0 ? 'text-rose-600' : ''}`}>{money(totals.due)}</dd></div>
        </dl>
      )}
      {!isTransfer && totals.due < 0 && (
        <p className="mt-1 text-xs text-rose-600">Paid is above the edited total — the server may reject this edit.</p>
      )}
    </section>
  );

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-3 sm:p-4" onClick={onClose}>
      <div
        className={`flex max-h-[92dvh] w-full flex-col rounded-lg bg-white dark:bg-navy-900 ${isUser ? 'max-w-3xl' : 'max-w-5xl'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="border-b border-slate-100 px-4 pt-3 dark:border-slate-800">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="truncate text-base font-bold text-slate-900 dark:text-white">{title}</h3>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {summaryBits.join(' · ') || 'Admin edit — applies immediately.'}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {!loading && !isUser && (
                <p className="text-right text-sm text-slate-600 dark:text-slate-300">
                  {isTransfer
                    ? <>Qty <strong className="text-slate-900 dark:text-white">{totals.qty}</strong></>
                    : <>Total <strong className="text-slate-900 dark:text-white">{money(totals.total)}</strong>
                        <span className="ml-2">Due <strong className={totals.due < 0 ? 'text-rose-600' : 'text-slate-900 dark:text-white'}>{money(totals.due)}</strong></span></>}
                </p>
              )}
              <button onClick={onClose} aria-label="Close" className="p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
                <X size={18} />
              </button>
            </div>
          </div>
          {!loading && !confirming && (
            <div className="mt-2 flex gap-4 overflow-x-auto" role="tablist">
              {tabs.map((t) => {
                const n = changes.filter((c) => c.tab === t.id).length;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    onClick={() => setTab(t.id)}
                    className={`-mb-px whitespace-nowrap border-b-2 pb-2 text-sm ${tab === t.id ? 'border-emerald-600 font-semibold text-emerald-700 dark:text-emerald-400' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}
                  >
                    {t.label}{n > 0 ? ` · ${n} changed` : ''}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {error && (
            <div className="mb-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </div>
          )}
          {loading ? (
            <p className="py-10 text-center text-sm text-slate-500">Loading record…</p>
          ) : confirming ? (
            <div className="space-y-3">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">Review changes before saving</h4>
              {changes.length === 0 ? (
                <p className="text-sm text-slate-500">Nothing changed. Save will keep the record as it is.</p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-200">
                  {changes.map((c, i) => <li key={i}>{c.text}</li>)}
                </ul>
              )}
              <p className="text-xs text-slate-500">
                {isUser
                  ? 'This applies immediately.'
                  : 'This applies immediately — stock, serials and ledger / due amounts will match the edited items.'}
              </p>
              {totalsBox}
            </div>
          ) : tab === 'items' && !isUser ? (
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Items</h4>
                <button
                  type="button"
                  onClick={() => setLines((ls) => [...ls, blankLine(kind, ls[0])])}
                  className="flex h-8 items-center gap-1 rounded-md border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Plus size={14} /> Add item
                </button>
              </div>
              {lines.length === 0 ? (
                <p className="rounded-md border border-dashed border-slate-200 px-3 py-4 text-center text-sm text-slate-500 dark:border-slate-800">
                  No items. Add an item to continue.
                </p>
              ) : (
                <div className="space-y-3">{lines.map(renderLine)}</div>
              )}
            </section>
          ) : (
            <div className="space-y-4">
              {tab === 'advanced' && (
                <p className="text-xs text-slate-500">
                  Everything else for this record — record number, approval and status controls. Change only if you are sure.
                </p>
              )}
              {keysFor(tab).length === 0 ? (
                <p className="text-sm text-slate-500">Nothing here for this record.</p>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {keysFor(tab).map(renderHeaderField)}
                </div>
              )}
              {tab === 'payment' && totalsBox}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
          <p className="text-xs text-slate-500">
            {loading ? '' : changes.length === 0 ? 'No changes yet' : `${changes.length} change${changes.length === 1 ? '' : 's'}`}
            {!loading && !isUser && !isTransfer && <span className="ml-2 font-semibold text-slate-700 dark:text-slate-200">Total {money(totals.total)} · Due {money(totals.due)}</span>}
            {!loading && isTransfer && <span className="ml-2 font-semibold text-slate-700 dark:text-slate-200">Qty {totals.qty} · Received {totals.received}</span>}
          </p>
          <div className="flex gap-2">
            <button
              onClick={confirming ? () => setConfirming(false) : onClose}
              className="h-9 rounded-md border border-slate-200 px-4 text-sm font-semibold text-slate-700 dark:border-slate-800 dark:text-slate-200"
            >
              {confirming ? 'Back to edit' : 'Cancel'}
            </button>
            <button
              disabled={saving || loading}
              onClick={save}
              className="h-9 rounded-md bg-emerald-600 px-4 text-sm font-semibold text-white disabled:opacity-50"
            >
              {saving ? 'Saving…' : confirming ? 'Confirm & save' : 'Review & save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
