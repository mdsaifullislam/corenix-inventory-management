'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Plus, Search, X, Printer, Eye, Trash2, RefreshCw, Pencil,
  Scale, Truck, CheckCircle2, Barcode,
} from 'lucide-react';
import { showToast, confirmDialog } from '@/components/Toast';
import { useSiteName } from '@/components/SiteNameProvider';
import { useFeatures } from '@/components/FeatureProvider';
import { formatMoney, formatDate, currencySymbol, formatConfigFromSettings, setActiveFormat } from '@/lib/format';
import { fetchSiteSettings } from '@/lib/site';
import { canManagePurchases, canPurchaseProducts } from '@/lib/permissions';
import { isApprovalExemptAdmin } from '@/lib/approvals-shared';
import { fetchAuthSession } from '@/lib/auth-session-client';
import { postPdfInBrowser } from '@/lib/pdf/open-pdf';
import { useProductSearch } from '@/components/admin/useProductSearch';
import { EditRecordModal } from '@/components/admin/lazy-admin';

// ---------------------------------------------------------------------------
// Purchases & Procurement — rebuilt on the invoice-header model.
// partner_invoices is the money record; line items hang off it; the ledger
// is derived from invoices + payments only, so it always foots.
// ---------------------------------------------------------------------------

type House = {
  id: number; name: string; code?: string; contact_person?: string; phone?: string; address?: string; notes?: string;
  credit_days?: number;
  total_purchase_amount?: number; total_purchase_paid?: number; total_lend_due?: number;
  total_sales_amount?: number; total_sales_paid?: number; total_sales_due?: number;
  total_purchase_invoices?: number; total_sales_invoices?: number; total_transactions?: number;
  unregistered?: boolean;
};
type Line = {
  id: number; product_id?: number | null; product_name: string; product_brand?: string;
  product_category?: string; product_model?: string; serial_number: string; quantity: number;
  unit_cost?: number | string; total_cost?: number | string; cost_price?: number | string;
  unit_price?: number | string; total_amount?: number | string; status?: string; warranty_period?: string;
};
type Invoice = {
  id: number; invoice_no: string; type: 'purchase' | 'sale'; house_name: string;
  house_contact?: string; house_phone?: string; house_address?: string; branch_id: number;
  total_amount: number | string; paid_amount: number | string; due_amount: number | string;
  is_lend: number; payment_status: string; payment_method?: string; notes?: string;
  approval_status?: string; approval_note?: string;
  created_at: string; lines: Line[]; line_count: number;
};
type Payment = {
  id: number; type: string; reference_no?: string; amount: number | string;
  payment_method?: string; payment_reference?: string; notes?: string;
  created_at: string; payment_date?: string | null; received_by_name?: string; product_name?: string;
};
type StockItem = {
  id: number; invoice_no: string; product_id?: number | null; product_name: string;
  product_brand?: string; product_category?: string; product_model?: string;
  serial_number: string; quantity: number; unit_cost: number | string; branch_id: number; house_name: string;
};
type FormLine = {
  productId: number | null; productName: string; brand: string; category: string; model: string; barcode?: string; sku?: string;
  serials: string[]; quantity: number; unitCost: number; unitPrice: number; costPrice: number; warranty: string;
};

const tk = (n: any) => formatMoney(n);
const tk2 = (n: any) => formatMoney(n, { decimals: 2 });
const fmtDate = (d: any) => (d ? formatDate(d, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtStmtDate = (d: any) => {
  if (!d) return '—';
  const dt = new Date(d);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(dt.getDate()).padStart(2, '0')}-${months[dt.getMonth()]}-${String(dt.getFullYear()).slice(2)}`;
};

// A purchase line holds its quantity plus every unit's serial as a list.
// Expand that field for display: a stored list, a range (GEN-X-001-010),
// or a single serial.
function expandSerials(serialField: string | null | undefined, qty: number): string[] {
  const raw = String(serialField || '').trim();
  if (!raw) return [];
  if (raw.includes(',')) return raw.split(',').map((s) => s.trim()).filter(Boolean);
  const m = raw.match(/^(.*-)(\d+)-(\d+)$/);
  if (m) {
    const start = parseInt(m[2], 10);
    const end = parseInt(m[3], 10);
    if (end - start + 1 === qty && qty > 1) {
      const width = m[2].length;
      return Array.from({ length: qty }, (_, i) => `${m[1]}${String(start + i).padStart(width, '0')}`);
    }
  }
  return [raw];
}

// Due is always derived from the header (total - paid), never the stored
// due_amount, which can go stale. Negative = overpaid = advance.
const invDue = (inv: Invoice) => Number(inv.total_amount || 0) - Number(inv.paid_amount || 0);
const isApprovedInv = (inv: Invoice) => !inv.approval_status || inv.approval_status === 'approved';
// Ledger amounts are plain 2-decimal figures (no currency symbol), as in
// the printed party-ledger format. Zero balance carries no Dr/Cr suffix.
const amt2 = (n: any) => formatMoney(n, { symbol: false, decimals: 2 });
const fmtBalance = (n: any) => {
  const v = Number(n || 0);
  return Math.abs(v) < 0.005 ? amt2(0) : `${amt2(Math.abs(v))} ${v > 0 ? 'Dr' : 'Cr'}`;
};
// Credit-summary side label: API may send 'payable'/'advance' or 'Dr'/'Cr';
// fall back to the sign of the amount when it sends neither.
const sideLabel = (side: any, amount: any) => {
  const s = String(side || '').trim();
  if (s) return s.length <= 2 ? s : s.charAt(0).toUpperCase() + s.slice(1);
  if (Math.abs(Number(amount || 0)) < 0.005) return '';
  return Number(amount || 0) < 0 ? 'Advance' : 'Payable';
};
const ledgerTh = 'sticky top-0 z-10 border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 font-semibold';
const ledgerTd = 'border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 align-top';
const summaryTh = 'border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 font-semibold';
const summaryTd = 'border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 align-top';

const blankLine = (): FormLine => ({
  productId: null, productName: '', brand: '', category: '', model: '', barcode: '', sku: '', serials: [''],
  quantity: 1, unitCost: 0, unitPrice: 0, costPrice: 0, warranty: '1 Year Official Warranty',
});

// Approval state is always shown (legacy rows with no approval_status are
// approved by default), separately from the payment status below it.
function ApprovalBadge({ status, note }: { status?: string; note?: string }) {
  if (status === 'pending') return <span className="px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">Pending approval</span>;
  if (status === 'rejected') return <span className="px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300" title={note || ''}>Rejected</span>;
  return <span className="px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap border border-emerald-300 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300">✓ Approved</span>;
}

function StatusPill({ inv }: { inv: Invoice }) {
  const due = invDue(inv);
  const payment = due < -0.005
    ? <span className="px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300">Advance {tk(Math.abs(due))}</span>
    : due <= 0.005
    ? <span className="px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">Paid</span>
    : Number(inv.paid_amount) > 0
      ? <span className="px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">Partial</span>
      : <span className="px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300">Lend / Due</span>;
  return (
    <span className="flex flex-col items-start gap-1">
      <ApprovalBadge status={inv.approval_status} note={inv.approval_note} />
      {payment}
    </span>
  );
}

export default function PurchasesPage({ initialTab = 'purchases', ledgerOnly = false }: { initialTab?: 'purchases' | 'sales' | 'houses' | 'ledger' | 'pos'; ledgerOnly?: boolean }) {
  const [, setFormatTick] = useState(0);
  useEffect(() => { fetchSiteSettings().then((s) => { setActiveFormat(formatConfigFromSettings(s)); setFormatTick((x) => x + 1); }).catch(() => undefined); }, []);
  const siteName = useSiteName();
  const features = useFeatures();
  const partnerOn = features.partner_purchasing;
  const [user, setUser] = useState<any>(null);
  const [tab, setTab] = useState<'purchases' | 'sales' | 'houses' | 'ledger' | 'pos'>(partnerOn || ledgerOnly ? initialTab : 'pos');
  const [loading, setLoading] = useState(true);
  const [houses, setHouses] = useState<House[]>([]);
  const [purchaseInvoices, setPurchaseInvoices] = useState<Invoice[]>([]);
  const [saleInvoices, setSaleInvoices] = useState<Invoice[]>([]);
  const [stock, setStock] = useState<StockItem[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [pos, setPos] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [search, setSearch] = useState('');

  // modals
  const [formMode, setFormMode] = useState<'purchase' | 'sale' | null>(null);
  const [formHouse, setFormHouse] = useState('');
  const [payFor, setPayFor] = useState<Invoice | null>(null);
  const [editFor, setEditFor] = useState<Invoice | null>(null);
  const [housePayFor, setHousePayFor] = useState<{ name: string; payable: number; receivable: number } | null>(null);
  const [viewInvoice, setViewInvoice] = useState<{ invoice: Invoice; lines: Line[]; payments: Payment[] } | null>(null);
  const [houseForm, setHouseForm] = useState(false);
  const [busyAction, setBusyAction] = useState(''); // in-flight delete/print, blocks double-submit

  // ledger
  const [ledgerHouse, setLedgerHouse] = useState('');
  const [ledgerFrom, setLedgerFrom] = useState('');
  const [ledgerTo, setLedgerTo] = useState('');
  const [ledgerData, setLedgerData] = useState<any>(null);
  // What the loaded statement was actually requested for, so changing the
  // controls afterwards does not relabel the statement still on screen.
  const [ledgerLoaded, setLedgerLoaded] = useState<{ house: string; from: string; to: string } | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const ledgerEndRef = useRef<HTMLTableRowElement>(null);

  // Ledger reads first-to-last (chronological); after it loads, scroll to
  // the closing row so the latest entry (e.g. a payment just recorded) is
  // visible without hunting to the bottom of a long list.
  useEffect(() => {
    if (tab !== 'ledger' || !ledgerData) return;
    const raf = requestAnimationFrame(() => {
      ledgerEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
    return () => cancelAnimationFrame(raf);
  }, [ledgerData, tab]);

  const canManage = user ? canManagePurchases(user) : false;
  const canBuy = user ? canPurchaseProducts(user) : false;
  const canEdit = isApprovalExemptAdmin(user); // only admin can edit

  const loadAll = useCallback(async () => {
    try {
      if (!partnerOn) {
        // Partner purchasing off: distributor POs only, no partner APIs.
        const poRes = await fetch('/api/admin/purchases', { cache: 'no-store' });
        const po = await poRes.json();
        if (po.success) { setPos(po.purchaseOrders || []); setSuppliers(po.suppliers || []); if (po.branches?.length) setBranches(po.branches); }
        else showToast(`Failed to load purchase orders: ${po.error || poRes.status}`, 'error');
        return;
      }
      const [hRes, pRes, sRes, poRes] = await Promise.all([
        fetch('/api/admin/partner-houses', { cache: 'no-store' }),
        fetch('/api/admin/purchases/other-house', { cache: 'no-store' }),
        fetch('/api/admin/purchases/other-house/sales', { cache: 'no-store' }),
        fetch('/api/admin/purchases', { cache: 'no-store' }),
      ]);
      const [h, p, s, po] = await Promise.all([hRes.json(), pRes.json(), sRes.json(), poRes.json()]);
      if (h.success) setHouses(h.houses || []);
      if (p.success) { setPurchaseInvoices(p.invoices || []); if (p.branches?.length) setBranches(p.branches); }
      if (s.success) { setSaleInvoices(s.invoices || []); setStock(s.stock || []); if (s.branches?.length) setBranches(s.branches); }
      if (po.success) { setPos(po.purchaseOrders || []); setSuppliers(po.suppliers || []); if (po.branches?.length) setBranches(po.branches); }
      // Surface failures instead of silently showing an empty page.
      const failed = [
        !h.success && `partner houses: ${h.error || hRes.status}`,
        !p.success && `purchases: ${p.error || pRes.status}`,
        !s.success && `sales: ${s.error || sRes.status}`,
        !po.success && `purchase orders: ${po.error || poRes.status}`,
      ].filter(Boolean);
      if (failed.length) showToast(`Failed to load ${failed.join('; ')}`, 'error');
    } catch {
      showToast('Failed to load purchases data', 'error');
    } finally {
      setLoading(false);
    }
  }, [partnerOn]);

  useEffect(() => {
    fetchAuthSession().then((d) => setUser(d.user || null)).catch(() => {});
    loadAll();
  }, [loadAll]);

  const openInvoiceByNo = async (invoiceNo: string) => {
    if (!invoiceNo) return;
    try {
      const r = await fetch(`/api/admin/purchases/other-house/invoice?no=${encodeURIComponent(invoiceNo)}`, { cache: 'no-store' });
      const d = await r.json();
      if (!d.success) { showToast(d.error || 'Failed to load invoice', 'error'); return; }
      setViewInvoice({ invoice: d.invoice, lines: d.lines || [], payments: d.payments || [] });
    } catch { showToast('Failed to load invoice', 'error'); }
  };

  const openInvoice = async (inv: Invoice) => openInvoiceByNo(inv.invoice_no);

  const deleteInvoice = async (inv: Invoice) => {
    if (busyAction) return;
    const ok = await confirmDialog(`Delete invoice ${inv.invoice_no} (${inv.house_name})? Its products and payments will be removed and stock restored. This cannot be undone.`);
    if (!ok) return;
    setBusyAction(`delete-invoice-${inv.invoice_no}`);
    try {
      const base = inv.type === 'purchase' ? '/api/admin/purchases/other-house' : '/api/admin/purchases/other-house/sales';
      const r = await fetch(`${base}?invoice_no=${encodeURIComponent(inv.invoice_no)}`, { method: 'DELETE' });
      const d = await r.json();
      if (d.success) { showToast(d.message || 'Invoice deleted', 'success'); setViewInvoice(null); loadAll(); }
      else showToast(d.error || 'Delete failed', 'error');
    } catch { showToast('Delete failed — could not reach the server', 'error'); }
    finally { setBusyAction(''); }
  };

  const loadLedger = async (house?: string) => {
    const h = house != null ? house : ledgerHouse;
    setLedgerLoading(true);
    try {
      const qs = new URLSearchParams();
      if (h) qs.set('house_name', h);
      if (ledgerFrom) qs.set('from_date', ledgerFrom);
      if (ledgerTo) qs.set('to_date', ledgerTo);
      const r = await fetch(`/api/admin/purchases/other-house/ledger?${qs.toString()}`);
      const d = await r.json();
      if (!d.success) { setLedgerData(null); showToast(d.error || 'Failed to load the ledger — please try again', 'error'); return; }
      setLedgerLoaded({ house: h, from: ledgerFrom, to: ledgerTo });
      setLedgerData(d);
    } catch {
      setLedgerData(null);
      showToast('Failed to load the ledger — please try again', 'error');
    } finally { setLedgerLoading(false); }
  };

  // Print = server-generated PDF opened instantly in the browser viewer.
  const doPrint = (doc: any) => {
    if (busyAction === 'print') return;
    const body =
      doc?.kind === 'ledger'
        ? { kind: 'ledger', houseName: doc.houseName || '', from: doc.from || '', to: doc.to || '' }
        : { kind: 'invoice', invoiceNo: doc?.invoice?.invoice_no || '' };
    if (body.kind === 'invoice' && !body.invoiceNo) {
      showToast('No invoice selected to print.', 'warning');
      return;
    }
    setBusyAction('print');
    postPdfInBrowser('/api/pdf/purchase', body)
      .catch((e) => showToast(e.message || 'Could not generate the PDF.', 'error'))
      .finally(() => setBusyAction(''));
  };

  // Open = due > 0; clamp per invoice so an overpaid (negative-due) row
  // can never shrink what other houses are still owed.
  const grossDue = (invs: Invoice[]) => invs.filter(isApprovedInv).reduce((s, i) => s + Math.max(0, invDue(i)), 0);
  const grossAdvance = (invs: Invoice[]) => invs.filter(isApprovedInv).reduce((s, i) => s + Math.max(0, -invDue(i)), 0);
  const totalPayable = grossDue(purchaseInvoices);
  const totalReceivable = grossDue(saleInvoices);
  const advancePaid = grossAdvance(purchaseInvoices); // overpaid purchases: house holds our advance
  const advanceCollected = grossAdvance(saleInvoices); // overpaid sales: we hold the house's advance
  // Net position: positive = houses owe us net, negative = we owe net.
  const netPosition = totalReceivable - totalPayable + advancePaid - advanceCollected;
  const openCount = (invs: Invoice[]) => invs.filter((i) => isApprovedInv(i) && invDue(i) > 0.005).length;

  const q = search.trim().toLowerCase();
  const matchSearch = (inv: Invoice) =>
    !q || inv.invoice_no.toLowerCase().includes(q) ||
    inv.house_name.toLowerCase().includes(q) ||
    (inv.lines || []).some((l) =>
      l.product_name.toLowerCase().includes(q) ||
      String(l.serial_number || '').toLowerCase().includes(q));
  const filteredHouses = houses.filter((h) =>
    !q || h.name.toLowerCase().includes(q) ||
    String(h.contact_person || '').toLowerCase().includes(q) ||
    String(h.phone || '').toLowerCase().includes(q));

  const branchName = (id: number) => branches.find((b) => b.id === id)?.name || `Branch ${id}`;

  // House-level dues derived from invoice headers (total - paid, clamped
  // per invoice) — the same figures the server allocates against FIFO.
  const houseDues = (name: string) => {
    const key = name.replace(/\s+/g, ' ').trim().toLowerCase();
    const mine = (invs: Invoice[]) => invs
      .filter(isApprovedInv)
      .filter((i) => i.house_name.replace(/\s+/g, ' ').trim().toLowerCase() === key);
    const dueOf = (invs: Invoice[]) => mine(invs).reduce((sum, i) => sum + Math.max(0, invDue(i)), 0);
    const advOf = (invs: Invoice[]) => mine(invs).reduce((sum, i) => sum + Math.max(0, -invDue(i)), 0);
    const payable = dueOf(purchaseInvoices);
    const receivable = dueOf(saleInvoices);
    const advPaid = advOf(purchaseInvoices);
    const advCollected = advOf(saleInvoices);
    return { payable, receivable, advPaid, advCollected, net: receivable - payable + advPaid - advCollected };
  };
  const openHousePayment = (name: string) => setHousePayFor({ name, ...houseDues(name) });

  // Party-ledger statement fields. Every new field is optional: older API
  // responses (no house/period/summaries, snake_case totals only) still
  // render, with dashes where the data is not there.
  const ledgerHouseInfo = ledgerData?.house || {};
  const ledgerDirectoryHouse = houses.find((h) => h.name === (ledgerLoaded ? ledgerLoaded.house : ledgerHouse));
  const ledgerPartyName = ledgerHouseInfo.name || ledgerData?.house_name || ledgerLoaded?.house || 'All Houses';
  const ledgerIsAllHouses = ledgerPartyName === 'All Houses' || (!ledgerHouseInfo.name && !ledgerLoaded?.house);
  const ledgerPeriodFrom = ledgerData?.period?.from || ledgerLoaded?.from || '';
  const ledgerPeriodTo = ledgerData?.period?.to || ledgerLoaded?.to || '';
  const ledgerOpening = ledgerData?.opening_balance ?? ledgerData?.opening ?? 0;
  const ledgerTotalDebit = ledgerData?.total_debit ?? ledgerData?.total?.debit ?? ledgerData?.totals?.debit ?? 0;
  const ledgerTotalCredit = ledgerData?.total_credit ?? ledgerData?.total?.credit ?? ledgerData?.totals?.credit ?? 0;
  const ledgerClosing = ledgerData?.closing_balance ?? ledgerData?.closing ?? 0;
  const txnSummary = ledgerData?.transaction_summary || null;
  const txnSummaryRows: any[] = txnSummary
    ? [txnSummary.selective || { label: 'Selective', range_label: '' }, ...(Array.isArray(txnSummary.months) ? txnSummary.months.slice(0, 3) : [])].filter(Boolean)
    : [{ label: 'Selective', range_label: '' }];
  const creditSummary = ledgerData?.credit_summary || null;
  const creditAllowedDays = creditSummary?.credit_allowed_days ?? ledgerHouseInfo.credit_days ?? ledgerDirectoryHouse?.credit_days ?? null;

  if (loading) {
    return <div className="p-8 text-slate-500 dark:text-slate-400 flex items-center gap-2"><RefreshCw className="animate-spin" size={18} /> Loading Purchases & Procurement…</div>;
  }

  return (
    <div id="pp-page-root" className={`${tab === 'ledger' ? 'p-0 space-y-2' : 'p-4 md:p-5 space-y-3'} text-slate-900 dark:text-slate-100`}>
      {/* Summary */}
      {!ledgerOnly && partnerOn && <div className="flex flex-nowrap items-baseline gap-x-4 overflow-x-auto whitespace-nowrap text-[13px]">
        <span>We owe <strong className="text-red-600 dark:text-red-400">{tk(totalPayable)}</strong> <span className="text-slate-400">({openCount(purchaseInvoices)} open)</span></span>
        <span>Owes us <strong className="text-emerald-600">{tk(totalReceivable)}</strong> <span className="text-slate-400">({openCount(saleInvoices)} open)</span></span>
        <span>Net position: {Math.abs(netPosition) < 0.005
          ? <strong>Settled</strong>
          : netPosition > 0
            ? <>Owes us <strong className="text-emerald-600">{tk(netPosition)}</strong></>
            : <>We owe <strong className="text-red-600 dark:text-red-400">{tk(Math.abs(netPosition))}</strong></>}
          <span className="text-slate-400"> (gross all-time dues above, not netted)</span></span>
        {advancePaid > 0.005 && <span>Advance paid <strong className="text-sky-600">{tk(advancePaid)}</strong></span>}
        {advanceCollected > 0.005 && <span>Advance collected <strong className="text-sky-600">{tk(advanceCollected)}</strong></span>}
        <span className="text-slate-500 dark:text-slate-400">{houses.length} partner houses · {stock.length} products in partner stock</span>
        <span className="text-slate-500 dark:text-slate-400">{purchaseInvoices.length + saleInvoices.length} invoices ({purchaseInvoices.length} purchases · {saleInvoices.length} sales)</span>
      </div>}

      {/* Tabs */}
      {!ledgerOnly && <div className="flex flex-wrap items-center gap-x-1 gap-y-2 border-b border-slate-200 dark:border-slate-800">
        {([
          ...(partnerOn ? [
            ['purchases', `Purchases (${purchaseInvoices.length})`],
            ['sales', `Sales to Houses (${saleInvoices.length})`],
            ['houses', `Partner Houses (${houses.length})`],
            ...(canManage ? [['ledger', 'Ledger']] as const : []),
          ] as const : []),
          ['pos', `Distributor POs (${pos.length})`],
        ] as const).map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`px-3 py-2 -mb-px border-b-2 text-sm whitespace-nowrap ${tab === key ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400 font-semibold' : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'}`}>
            {label}
          </button>
        ))}
        <div className="flex-1" />
        {tab !== 'ledger' && (
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tab === 'houses' ? 'Search house, contact, phone…' : tab === 'pos' ? 'Search PO, supplier, status…' : 'Search invoice, house, product, serial…'}
              className="pl-9 pr-3 py-1.5 mb-1.5 border border-slate-200 dark:border-slate-800 rounded-md text-sm w-56 xl:w-72 bg-white dark:bg-navy-900" />
          </div>
        )}
        {tab === 'purchases' && canBuy && (
          <button onClick={() => { setFormHouse(''); setFormMode('purchase'); }} className="px-3 py-1.5 mb-1.5 rounded-md bg-emerald-600 text-white text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap"><Plus size={16} /> New Purchase</button>
        )}
        {tab === 'sales' && canBuy && (
          <button onClick={() => { setFormHouse(''); setFormMode('sale'); }} className="px-3 py-1.5 mb-1.5 rounded-md bg-emerald-600 text-white text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap"><Plus size={16} /> Sell to House</button>
        )}
        {tab === 'houses' && canManage && (
          <button onClick={() => setHouseForm(true)} className="px-3 py-1.5 mb-1.5 rounded-md bg-emerald-600 text-white text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap"><Plus size={16} /> Add House</button>
        )}
      </div>}

      {/* Invoice tables */}
      {(tab === 'purchases' || tab === 'sales') && (
        <div className="bg-white dark:bg-navy-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1240px] table-fixed text-sm">
              <colgroup><col className="w-[92px]" /><col className="w-[168px]" /><col className="w-[180px]" /><col className="w-[210px]" /><col className="w-[112px]" /><col className="w-[104px]" /><col className="w-[112px]" /><col className="w-[152px]" /><col className="w-[110px]" /></colgroup>
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60 text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="px-3 py-2 font-semibold">Date</th>
                  <th className="px-3 py-2 font-semibold">Invoice</th>
                  <th className="px-3 py-2 font-semibold">House</th>
                  <th className="px-3 py-2 font-semibold">Products</th>
                  <th className="px-3 py-2 font-semibold text-right">Total</th>
                  <th className="px-3 py-2 font-semibold text-right">Paid</th>
                  <th className="px-3 py-2 font-semibold text-right">Due</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(tab === 'purchases' ? purchaseInvoices : saleInvoices).filter(matchSearch).map((inv) => (
                  <tr key={inv.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800">
                    <td className="px-3 py-2 whitespace-nowrap text-slate-500 dark:text-slate-400">{fmtDate(inv.created_at)}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <button onClick={() => openInvoice(inv)} title={inv.invoice_no} className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline whitespace-nowrap">{inv.invoice_no}</button>
                      <div className="text-xs text-slate-400 truncate" title={branchName(inv.branch_id)}>{branchName(inv.branch_id)}</div>
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-700 dark:text-slate-200 truncate" title={inv.house_name}>{inv.house_name}</td>
                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400 overflow-hidden">
                      <span className="whitespace-nowrap">{inv.line_count} product{inv.line_count === 1 ? '' : 's'}</span>
                      <div className="text-xs text-slate-400 truncate" title={[...new Set((inv.lines || []).map((l) => l.product_name))].join(', ')}>{[...new Set((inv.lines || []).map((l) => l.product_name))].join(', ')}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold whitespace-nowrap tabular-nums">{tk(inv.total_amount)}</td>
                    <td className="px-3 py-2 text-right text-emerald-600 whitespace-nowrap tabular-nums">{tk(inv.paid_amount)}</td>
                    <td className={`px-3 py-2 text-right font-semibold whitespace-nowrap tabular-nums ${invDue(inv) < -0.005 ? 'text-sky-600' : invDue(inv) > 0.005 ? 'text-red-600 dark:text-red-400' : 'text-slate-400'}`}>{invDue(inv) < -0.005 ? `Advance ${tk(Math.abs(invDue(inv)))}` : tk(Math.max(0, invDue(inv)))}</td>
                    <td className="px-3 py-2 whitespace-nowrap"><StatusPill inv={inv} /></td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <button onClick={() => openInvoice(inv)} title="View invoice" className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"><Eye size={16} /></button>
                                                {canEdit && (
                          <button onClick={() => setEditFor(inv)} title={`Edit ${inv.type}`} className="p-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"><Pencil size={16} /></button>
                        )}
                        {invDue(inv) > 0.005 && canManage && isApprovedInv(inv) && (
                          <button onClick={() => setPayFor(inv)} title={inv.type === 'purchase' ? 'Pay House' : 'Collect'}
                            className="px-2 py-1 rounded-md bg-emerald-600 text-white text-xs font-semibold">
                            {inv.type === 'purchase' ? 'Pay House' : 'Collect'}
                          </button>
                        )}
                        {canManage && (
                          <button onClick={() => deleteInvoice(inv)} disabled={!!busyAction} title="Delete invoice" className="p-1.5 rounded-md hover:bg-red-50 dark:bg-red-950/40 text-red-500 disabled:opacity-40"><Trash2 size={16} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {(tab === 'purchases' ? purchaseInvoices : saleInvoices).filter(matchSearch).length === 0 && (
                  <tr><td colSpan={9} className="px-3 py-8 text-center text-slate-400">{q ? `No invoices match “${search.trim()}”.` : `No ${tab === 'purchases' ? 'purchase' : 'sale'} invoices yet.`}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Partner Houses */}
      {tab === 'houses' && (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filteredHouses.map((h) => (
            <div key={h.id} className="bg-white dark:bg-navy-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-800 dark:text-slate-100">{h.name}
                    {h.unregistered && <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300 text-[10px] font-semibold align-middle">Not in directory</span>}
                  </div>
                  <div className="text-xs text-slate-400">{h.contact_person || '—'} · {h.phone || '—'}</div>
                  <div className="text-xs text-slate-400">{h.address || ''}</div>
                </div>
                {canManage && (
                  <div className="flex flex-col gap-1.5 shrink-0">
                    <button onClick={() => { setTab('ledger'); setLedgerHouse(h.name); setLedgerData(null); setTimeout(() => loadLedger(h.name), 30); }}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold flex items-center gap-1"><Scale size={13} /> Ledger</button>
                    {canBuy && (
                      <button onClick={() => { setFormHouse(h.name); setFormMode('sale'); }} title="Sell our stock to this house (recorded in the ledger as receivable)"
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">Sell to House</button>
                    )}
                    {(() => { const d = houseDues(h.name); return d.payable > 0 || d.receivable > 0; })() && (
                      <button onClick={() => openHousePayment(h.name)} title="Record a payment for this house (allocated oldest invoice first)"
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">Record Payment</button>
                    )}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2">
                  <div className="text-[11px] uppercase tracking-wide text-slate-400">Purchases ({h.total_purchase_invoices || 0})</div>
                  <div className="font-semibold">{tk(h.total_purchase_amount)}</div>
                  <div className="text-xs text-red-600 dark:text-red-400">We owe {tk(houseDues(h.name).payable)}</div>
                  {houseDues(h.name).advPaid > 0.005 && <div className="text-xs text-sky-600">Advance paid {tk(houseDues(h.name).advPaid)}</div>}
                </div>
                <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg p-2">
                  <div className="text-[11px] uppercase tracking-wide text-slate-400">Sales ({h.total_sales_invoices || 0})</div>
                  <div className="font-semibold">{tk(h.total_sales_amount)}</div>
                  <div className="text-xs text-emerald-600">Owes us {tk(houseDues(h.name).receivable)}</div>
                  {houseDues(h.name).advCollected > 0.005 && <div className="text-xs text-sky-600">Advance collected {tk(houseDues(h.name).advCollected)}</div>}
                </div>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Net position: {Math.abs(houseDues(h.name).net) < 0.005
                ? <b>Settled</b>
                : houseDues(h.name).net > 0
                  ? <>Owes us <b className="text-emerald-600">{tk(houseDues(h.name).net)}</b></>
                  : <>We owe <b className="text-red-600 dark:text-red-400">{tk(Math.abs(houseDues(h.name).net))}</b></>}</div>
              {canManage && !h.unregistered && (
                <button disabled={!!busyAction} onClick={async () => {
                  if (busyAction) return;
                  const ok = await confirmDialog(`Delete partner house "${h.name}"? Houses with invoices cannot be deleted.`);
                  if (!ok) return;
                  setBusyAction(`delete-house-${h.id}`);
                  try {
                    const r = await fetch(`/api/admin/partner-houses?id=${h.id}`, { method: 'DELETE' });
                    const d = await r.json();
                    if (d.success) { showToast('House deleted', 'success'); loadAll(); } else showToast(d.error || 'Delete failed', 'error');
                  } catch { showToast('Delete failed — could not reach the server', 'error'); }
                  finally { setBusyAction(''); }
                }} className="text-xs text-red-500 hover:underline disabled:opacity-40">Delete house</button>
              )}
            </div>
          ))}
          {filteredHouses.length === 0 && <div className="text-slate-400 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center col-span-full">{q ? `No partner houses match “${search.trim()}”.` : 'No partner houses yet.'}</div>}
        </div>
      )}

      {/* Ledger */}
      {tab === 'ledger' && (
        <div className="space-y-2">
          <div className="bg-white dark:bg-navy-900 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm flex-1 min-w-[260px] max-w-md">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">Partner House</span>
              <select value={ledgerHouse} onChange={(e) => setLedgerHouse(e.target.value)} className="h-9 w-full min-w-0 border border-slate-200 dark:border-slate-800 rounded-md px-2.5 text-sm bg-white dark:bg-navy-900">
                <option value="">All Houses</option>
                {houses.map((h) => <option key={h.id} value={h.name}>{h.name}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">From</span>
              <input type="date" value={ledgerFrom} onChange={(e) => setLedgerFrom(e.target.value)} className="h-9 w-[150px] border border-slate-200 dark:border-slate-800 rounded-md px-2.5 text-sm bg-white dark:bg-navy-900" />
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">To</span>
              <input type="date" value={ledgerTo} onChange={(e) => setLedgerTo(e.target.value)} className="h-9 w-[150px] border border-slate-200 dark:border-slate-800 rounded-md px-2.5 text-sm bg-white dark:bg-navy-900" />
            </label>
            <button onClick={() => loadLedger()} disabled={ledgerLoading} className="h-9 px-3 rounded-md bg-emerald-600 text-white text-sm font-semibold whitespace-nowrap disabled:opacity-50">
              {ledgerLoading ? 'Loading…' : 'Show Ledger'}
            </button>
            {canBuy && (
              <button onClick={() => { setFormHouse(ledgerHouse); setFormMode('sale'); }} title="Sell our stock to a house — sale and due appear in this ledger"
                className="h-9 px-3 rounded-md bg-emerald-600 text-white text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap"><Plus size={15} /> Sell to House</button>
            )}
            {canManage && ledgerHouse && (houseDues(ledgerHouse).payable > 0.005 || houseDues(ledgerHouse).receivable > 0.005) && (
              <button onClick={() => openHousePayment(ledgerHouse)} title="Record a payment for this house (allocated oldest invoice first)"
                className="h-9 px-3 rounded-md bg-emerald-600 text-white text-sm font-semibold whitespace-nowrap">Record Payment</button>
            )}
            {ledgerData && (
              <button onClick={() => doPrint({ kind: 'ledger', data: ledgerData, houseName: ledgerHouse, from: ledgerFrom, to: ledgerTo })}
                className="h-9 px-3 rounded-md bg-slate-800 text-white text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap"><Printer size={15} /> Print Statement</button>
            )}
          </div>

          {ledgerData && (
            <>
              {/* Statement header: shop on the left, party on the right */}
              <div className="bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 px-3 py-2.5 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="text-lg font-bold leading-tight">{siteName}</div>
                <div className="text-[13px] leading-snug sm:text-right">
                  <div className="text-[15px] font-bold">Party Ledger of {ledgerPartyName}</div>
                  <div><span className="text-slate-500 dark:text-slate-400">Code:</span> {ledgerHouseInfo.code || ledgerDirectoryHouse?.code || '—'}</div>
                  <div><span className="text-slate-500 dark:text-slate-400">Phone:</span> {ledgerHouseInfo.phone || ledgerDirectoryHouse?.phone || '—'}</div>
                  <div><span className="text-slate-500 dark:text-slate-400">Address:</span> {ledgerHouseInfo.address || ledgerDirectoryHouse?.address || '—'}</div>
                  <div><span className="text-slate-500 dark:text-slate-400">Sales person:</span> {ledgerHouseInfo.contact_person || ledgerDirectoryHouse?.contact_person || '—'}</div>
                  <div><span className="text-slate-500 dark:text-slate-400">From:</span> {ledgerPeriodFrom ? fmtStmtDate(ledgerPeriodFrom) : '—'} <span className="text-slate-500 dark:text-slate-400">To:</span> {ledgerPeriodTo ? fmtStmtDate(ledgerPeriodTo) : '—'}</div>
                </div>
              </div>

              <div className="bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 overflow-hidden">
                <div className="overflow-auto h-[calc(100dvh-470px)] min-h-[220px]">
                  <table className="w-full min-w-[900px] border-collapse text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        <th className={ledgerTh}>Date</th>
                        <th className={ledgerTh}>Transaction Type</th>
                        <th className={ledgerTh}>Particular</th>
                        <th className={ledgerTh}>Transaction No.</th>
                        <th className={`${ledgerTh} text-right`}>Dr</th>
                        <th className={`${ledgerTh} text-right`}>Cr</th>
                        <th className={`${ledgerTh} text-right`}>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="bg-slate-50/60 dark:bg-slate-800/40">
                        <td className={`${ledgerTd} whitespace-nowrap text-slate-500 dark:text-slate-400`}>{ledgerPeriodFrom ? fmtStmtDate(ledgerPeriodFrom) : '—'}</td>
                        <td className={`${ledgerTd} font-medium`}>Opening Balance</td>
                        <td className={`${ledgerTd} text-slate-400`}>—</td>
                        <td className={`${ledgerTd} text-slate-400`}>—</td>
                        <td className={`${ledgerTd} text-right text-slate-400`}>—</td>
                        <td className={`${ledgerTd} text-right text-slate-400`}>—</td>
                        <td className={`${ledgerTd} text-right font-semibold whitespace-nowrap tabular-nums`}>{fmtBalance(ledgerOpening)}</td>
                      </tr>
                      {(ledgerData.activities || []).map((a: any, i: number) => {
                        const extra = [a.payment_method, a.payment_reference, a.notes]
                          .filter(Boolean)
                          .filter((x: string) => !String(a.particular || '').includes(x))
                          .join(' · ');
                        return (
                          <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                            <td className={`${ledgerTd} whitespace-nowrap text-slate-500 dark:text-slate-400`}>{fmtStmtDate(a.date)}</td>
                            <td className={`${ledgerTd} font-medium whitespace-nowrap`}>{a.type_display || '—'}</td>
                            <td className={ledgerTd}>
                              <div>{a.particular || extra || '—'}</div>
                              {a.particular && extra && <div className="text-xs text-slate-400">{extra}</div>}
                              {ledgerIsAllHouses && a.house_name && (
                                <div className="text-xs text-slate-500 dark:text-slate-400">{a.house_name}</div>
                              )}
                            </td>
                            <td className={`${ledgerTd} whitespace-nowrap`}>
                              {(a.invoice_no || a.type === 'sale_invoice' || a.type === 'purchase_invoice') ? (
                                <button
                                  type="button"
                                  title="View invoice"
                                  className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium cursor-pointer"
                                  onClick={() => openInvoiceByNo(a.invoice_no || a.doc_no)}
                                >{a.doc_no || a.invoice_no}</button>
                              ) : <span className="text-slate-600 dark:text-slate-300">{a.doc_no || '—'}</span>}
                            </td>
                            <td className={`${ledgerTd} text-right whitespace-nowrap tabular-nums`}>{Number(a.debit) ? amt2(a.debit) : '—'}</td>
                            <td className={`${ledgerTd} text-right whitespace-nowrap tabular-nums`}>{Number(a.credit) ? amt2(a.credit) : '—'}</td>
                            <td className={`${ledgerTd} text-right font-medium whitespace-nowrap tabular-nums`}>{fmtBalance(a.balance)}</td>
                          </tr>
                        );
                      })}
                      {(ledgerData.activities || []).length === 0 && (
                        <tr><td colSpan={7} className={`${ledgerTd} px-3 py-8 text-center text-slate-400`}>No transactions recorded for the selected house and date period</td></tr>
                      )}
                      <tr ref={ledgerEndRef} className="sticky bottom-0 font-bold">
                        <td className={`${ledgerTd} border-t-2 bg-slate-50 dark:bg-slate-800 text-right`} colSpan={4}>Total (s)</td>
                        <td className={`${ledgerTd} border-t-2 bg-slate-50 dark:bg-slate-800 text-right whitespace-nowrap tabular-nums`}>{amt2(ledgerTotalDebit)}</td>
                        <td className={`${ledgerTd} border-t-2 bg-slate-50 dark:bg-slate-800 text-right whitespace-nowrap tabular-nums`}>{amt2(ledgerTotalCredit)}</td>
                        <td className={`${ledgerTd} border-t-2 bg-slate-50 dark:bg-slate-800 text-right whitespace-nowrap tabular-nums`}>{fmtBalance(ledgerClosing)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid gap-2 lg:grid-cols-[minmax(0,1fr)_360px] items-start">
                {/* Transaction summary: selective period + last 3 months */}
                <div className="bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700 overflow-x-auto">
                  <div className="px-2.5 py-1.5 font-bold text-sm border-b border-slate-300 dark:border-slate-700">Transaction Summary</div>
                  <table className="w-full min-w-[640px] border-collapse text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-slate-600 dark:text-slate-300">
                        <th className={summaryTh}>Period</th>
                        <th className={`${summaryTh} text-right`}>Sales</th>
                        <th className={`${summaryTh} text-right`}>Collection</th>
                        <th className={`${summaryTh} text-right`}>Purchase</th>
                        <th className={`${summaryTh} text-right`}>Purchase Return</th>
                        <th className={`${summaryTh} text-right`}>Payment</th>
                      </tr>
                    </thead>
                    <tbody>
                      {txnSummaryRows.map((row: any, i: number) => (
                        <tr key={i}>
                          <td className={`${summaryTd} font-medium whitespace-nowrap`}>
                            {row.label || (i === 0 ? 'Selective' : '—')}
                            {row.range_label && <div className="text-xs font-normal text-slate-400">{row.range_label}</div>}
                          </td>
                          {['sales', 'collection', 'purchase', 'purchase_return', 'payment'].map((k) => (
                            <td key={k} className={`${summaryTd} text-right whitespace-nowrap tabular-nums`}>
                              {txnSummary && row[k] != null ? amt2(row[k]) : '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Credit limit summary */}
                <div className="bg-white dark:bg-navy-900 border border-slate-300 dark:border-slate-700">
                  <div className="px-2.5 py-1.5 font-bold text-sm border-b border-slate-300 dark:border-slate-700">Credit Limit Summary</div>
                  <table className="w-full border-collapse text-sm">
                    <tbody>
                      <tr>
                        <td className={summaryTd}>Net Payable / Advance</td>
                        <td className={`${summaryTd} text-right font-semibold whitespace-nowrap tabular-nums`}>
                          {creditSummary?.net_payable_advance != null
                            ? `${amt2(Math.abs(Number(creditSummary.net_payable_advance)))} ${sideLabel(creditSummary.net_side, creditSummary.net_payable_advance)}`
                            : '—'}
                        </td>
                      </tr>
                      <tr>
                        <td className={summaryTd}>Unsettled Order Balance</td>
                        <td className={`${summaryTd} text-right font-semibold whitespace-nowrap tabular-nums`}>
                          {creditSummary?.unsettled_order_balance != null ? amt2(creditSummary.unsettled_order_balance) : '—'}
                        </td>
                      </tr>
                      <tr>
                        <td className={summaryTd}>Net Considering Unsettled</td>
                        <td className={`${summaryTd} text-right font-semibold whitespace-nowrap tabular-nums`}>
                          {creditSummary?.net_considering_unsettled != null
                            ? `${amt2(Math.abs(Number(creditSummary.net_considering_unsettled)))} ${sideLabel(creditSummary.net_considering_side, creditSummary.net_considering_unsettled)}`
                            : '—'}
                        </td>
                      </tr>
                      <tr>
                        <td className={summaryTd}>Credit Allowed Days</td>
                        <td className={`${summaryTd} text-right font-semibold whitespace-nowrap tabular-nums`}>
                          {creditAllowedDays != null ? creditAllowedDays : '—'}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
          {!ledgerData && !ledgerLoading && (
            <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-center text-slate-400">Choose a house and press “Show Ledger”.</div>
          )}
        </div>
      )}

      {/* Distributor POs */}
      {tab === 'pos' && (
        <PoSection pos={pos} suppliers={suppliers} branches={branches} canManage={canManage} canBuy={canBuy} userBranchId={user?.branch_id || null} search={q} reload={loadAll} />
      )}

      {/* Modals */}
      {formMode && (
        <InvoiceFormModal
          mode={formMode}
          houses={houses}
          branches={branches}
          stock={stock}
          initialHouse={formHouse}
          onClose={() => setFormMode(null)}
          onSaved={() => { setFormMode(null); loadAll(); if (tab === 'ledger') loadLedger(); }}
        />
      )}
      {viewInvoice && (
        <InvoiceViewModal
          data={viewInvoice}
          siteName={siteName}
          canManage={canManage}
          onClose={() => setViewInvoice(null)}
          onPay={() => { setPayFor(viewInvoice.invoice); }}
          onDelete={() => deleteInvoice(viewInvoice.invoice)}
          onPrint={() => doPrint({ kind: 'invoice', ...viewInvoice })}
        />
      )}
{editFor && (
        <EditRecordModal
          kind={editFor.type === 'purchase' ? 'edit_purchase' : 'edit_sale'}
          source="partner"
          recordId={editFor.id}
          options={{
            branchId: branches.map((b: any) => ({ value: b.id, label: b.name })),
            houseName: houses.map((h) => ({ value: h.name, label: h.name })),
          }}
          onClose={() => setEditFor(null)}
          onSaved={loadAll}
        />
      )}
      {payFor && (
        <PaymentModal
          invoice={payFor}
          onClose={() => setPayFor(null)}
          onSaved={() => { setPayFor(null); setViewInvoice(null); loadAll(); }}
        />
      )}
      {housePayFor && (
        <HousePaymentModal
          house={housePayFor}
          onClose={() => setHousePayFor(null)}
          onSaved={() => { setHousePayFor(null); loadAll(); if (tab === 'ledger' && ledgerHouse) loadLedger(); }}
        />
      )}
      {houseForm && (
        <HouseFormModal onClose={() => setHouseForm(false)} onSaved={() => { setHouseForm(false); loadAll(); }} />
      )}

    </div>
  );
}

// ---------------------------------------------------------------------------
// Invoice view modal
// ---------------------------------------------------------------------------
function InvoiceViewModal({ data, siteName, canManage, onClose, onPay, onDelete, onPrint }: any) {
  const inv: Invoice = data.invoice;
  const lines: Line[] = data.lines || [];
  const payments: Payment[] = data.payments || [];
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-start justify-center overflow-y-auto p-4 print:hidden">
      <div className="bg-white dark:bg-navy-900 rounded-xl w-full max-w-3xl my-6 shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div>
            <div className="font-bold text-lg">{inv.type === 'purchase' ? 'Purchase' : 'Sale'} Invoice {inv.invoice_no}</div>
            <div className="text-xs text-slate-400">{fmtDate(inv.created_at)} · {inv.house_name}</div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"><X size={18} /></button>
        </div>
        <div className="px-5 py-4 space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div><div className="text-xs text-slate-400">House</div><div className="font-semibold">{inv.house_name}</div></div>
            <div><div className="text-xs text-slate-400">Contact</div><div>{inv.house_contact || '—'} {inv.house_phone ? `· ${inv.house_phone}` : ''}</div></div>
            <div><div className="text-xs text-slate-400">Status</div><StatusPill inv={inv} /></div>
            <div><div className="text-xs text-slate-400">Type</div><div>{Number(inv.is_lend) === 1 ? 'Lend (Credit)' : 'Cash'}</div></div>
          </div>
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60 text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="px-3 py-2 font-semibold">Product</th>
                  <th className="px-3 py-2 font-semibold text-right">Qty</th>
                  <th className="px-3 py-2 font-semibold text-right">Unit</th>
                  <th className="px-3 py-2 font-semibold text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  const serials = expandSerials(l.serial_number, Number(l.quantity || 1));
                  const unit = Number(l.unit_cost != null ? l.unit_cost : l.unit_price || 0);
                  const amount = Number(l.total_cost != null ? l.total_cost : l.total_amount || 0);
                  return (
                    <tr key={l.id} className="border-t border-slate-100 dark:border-slate-800 align-top">
                      <td className="px-3 py-2">
                        <div className="font-medium">{l.product_name}</div>
                        <div className="text-xs text-slate-400">{[l.product_brand, l.product_category, l.product_model].filter(Boolean).join(' · ')}</div>
                        {serials.length > 0 && (
                          <div className="mt-1 space-y-0.5">
                            {serials.map((s, si) => (
                              <div key={si} className="text-xs text-slate-500 dark:text-slate-400">Serial {si + 1}: <span className="font-mono">{s}</span></div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">{l.quantity}</td>
                      <td className="px-3 py-2 text-right">{tk(unit)}</td>
                      <td className="px-3 py-2 text-right font-semibold">{tk(amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end">
            <div className="w-64 space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-slate-500 dark:text-slate-400">Total</span><b>{tk2(inv.total_amount)}</b></div>
              <div className="flex justify-between"><span className="text-slate-500 dark:text-slate-400">Paid</span><span className="text-emerald-600 font-semibold">{tk2(inv.paid_amount)}</span></div>
              <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-1"><span className="text-slate-500 dark:text-slate-400">{invDue(inv) < -0.005 ? 'Advance' : 'Due'}</span><span className={`font-bold ${invDue(inv) < -0.005 ? 'text-sky-600' : 'text-red-600 dark:text-red-400'}`}>{tk2(Math.abs(invDue(inv)))}</span></div>
            </div>
          </div>
          {payments.length > 0 && (
            <div>
              <div className="text-sm font-semibold mb-1.5">Payment History</div>
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map((p) => (
                  <div key={p.id} className="px-3 py-2 text-sm flex justify-between gap-3">
                    <span className="text-slate-500 dark:text-slate-400">{fmtDate(p.payment_date || p.created_at)} · {p.type === 'sale_collection' ? 'Collection' : 'Payment'} · {p.payment_method || 'Cash'}{p.payment_reference ? ` · ${p.payment_reference}` : ''}</span>
                    <b>{tk2(p.amount)}</b>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap justify-end gap-2">
          {canManage && <button onClick={onDelete} className="px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-sm font-semibold mr-auto">Delete Invoice</button>}
          <button onClick={onPrint} className="px-3.5 py-2 rounded-lg bg-slate-800 text-white text-sm font-semibold flex items-center gap-1.5"><Printer size={15} /> Print Invoice</button>
          {invDue(inv) > 0.005 && canManage && isApprovedInv(inv) && (
            <button onClick={onPay} className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold">
              {inv.type === 'purchase' ? 'Pay House' : 'Collect'}
            </button>
          )}
          <button onClick={onClose} className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-sm font-semibold">Close</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settle / Collect modal
// ---------------------------------------------------------------------------
function PaymentModal({ invoice, onClose, onSaved }: any) {
  const inv: Invoice = invoice;
  const due = Math.max(0, invDue(inv));
  const [amount, setAmount] = useState(''); // blank: never prefill full due (accidental full payment)
  const [method, setMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const isPurchase = inv.type === 'purchase';

  const submit = async () => {
    if (saving) return;
    const amt = Number(amount);
    if (!amt || amt <= 0) { showToast('Enter a valid amount', 'error'); return; }
    if (amt > due + 0.001) { showToast('Amount exceeds the invoice due', 'error'); return; }
    setSaving(true);
    try {
      const r = await fetch(isPurchase ? '/api/admin/purchases/other-house' : '/api/admin/purchases/other-house/sales', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: isPurchase ? 'settle_payment' : 'collect_payment',
          invoiceNo: inv.invoice_no, amount: amt,
          paymentMethod: method, paymentReference: reference, notes,
        }),
      });
      const d = await r.json();
      if (d.success) { showToast(isPurchase ? 'Payment recorded' : 'Collection recorded', 'success'); onSaved(); }
      else showToast(d.error || 'Failed to record payment', 'error');
    } catch { showToast('Failed to record payment', 'error'); }
    setSaving(false);
  };

  return (
    // z-[70]: above InvoiceViewModal (z-50) — Settle is opened from inside it
    <div className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4 print:hidden">
      <div className="bg-white dark:bg-navy-900 rounded-xl w-full max-w-md shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="font-bold">{isPurchase ? 'Pay House' : 'Collect'} — {inv.invoice_no}</div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"><X size={18} /></button>
        </div>
        <div className="px-5 py-4 space-y-3 text-sm">
          <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg p-3 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">{inv.house_name}</span>
            <span>{isPurchase ? 'We owe' : 'Owes us'}: <b className="text-red-600 dark:text-red-400">{tk2(due)}</b></span>
          </div>
          <label className="block">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Amount ({currencySymbol()})</span>
            <div className="mt-1 flex gap-2">
              <input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Enter amount" className="w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2" />
              <button type="button" onClick={() => setAmount(String(due))} className="shrink-0 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold">Full due</button>
            </div>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Method</span>
              <select value={method} onChange={(e) => setMethod(e.target.value)} className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                <option>Cash</option><option>Bank Transfer</option><option>bKash</option><option>Nagad</option><option>Cheque</option><option>Card</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Reference</span>
              <input value={reference} onChange={(e) => setReference(e.target.value)} className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2" placeholder="Txn / cheque no" />
            </label>
          </div>
          <label className="block">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Notes</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2" />
          </label>
        </div>
        <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">
          <button onClick={onClose} className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-sm font-semibold">Cancel</button>
          <button onClick={submit} disabled={saving} className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50">
            {saving ? 'Saving…' : isPurchase ? 'Record Payment' : 'Record Collection'}
          </button>
        </div>
      </div>
    </div>
  );
}


// ---------------------------------------------------------------------------
// House-level payment modal — pay/collect a house without picking an
// invoice; the server allocates FIFO across its open invoices.
// ---------------------------------------------------------------------------
function HousePaymentModal({ house, onClose, onSaved }: any) {
  const payable = Number(house.payable || 0);
  const receivable = Number(house.receivable || 0);
  const bothOpen = payable > 0 && receivable > 0;
  const [direction, setDirection] = useState<'pay' | 'collect'>(payable > 0 ? 'pay' : 'collect');
  const due = direction === 'pay' ? payable : receivable;
  const [amount, setAmount] = useState(''); // blank: never prefill full due (accidental full payment)
  const [method, setMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const today = new Date();
  const [date, setDate] = useState(
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  );
  const [saving, setSaving] = useState(false);

  // Toggling direction preserves any amount already typed.
  const pickDirection = (d: 'pay' | 'collect') => setDirection(d);

  const submit = async () => {
    if (saving) return;
    const amt = Number(amount);
    if (!amt || amt <= 0) { showToast('Enter a valid amount', 'error'); return; }
    if (amt > due + 0.001) { showToast(`Amount exceeds the house's total due of ${tk2(due)}`, 'error'); return; }
    if (!date) { showToast('Pick a payment date', 'error'); return; }
    setSaving(true);
    try {
      const r = await fetch('/api/admin/purchases/other-house/house-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          houseName: house.name, direction, amount: amt,
          paymentMethod: method, paymentReference: reference, notes, date,
        }),
      });
      const d = await r.json();
      if (d.success) {
        const allocs = (d.allocations || []).map((a: any) => `${a.invoice_no} ${tk(a.amount)}`).join(', ');
        showToast(`${direction === 'pay' ? 'Payment' : 'Collection'} recorded — ${allocs}`, 'success');
        onSaved();
      } else showToast(d.error || 'Failed to record house payment', 'error');
    } catch { showToast('Failed to record house payment', 'error'); }
    setSaving(false);
  };

  return (
    // z-[70]: above the invoice/house modals (z-50), same as PaymentModal
    <div className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-4 print:hidden">
      <div className="bg-white dark:bg-navy-900 rounded-xl w-full max-w-md shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="font-bold">Record Payment — {house.name}</div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"><X size={18} /></button>
        </div>
        <div className="px-5 py-4 space-y-3 text-sm">
          {bothOpen ? (
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => pickDirection('pay')}
                className={`px-3 py-2 rounded-lg text-sm font-semibold border ${direction === 'pay' ? 'bg-emerald-600 text-white border-emerald-600' : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'}`}>
                Pay House<div className="text-xs font-normal opacity-80">We owe {tk2(payable)}</div>
              </button>
              <button onClick={() => pickDirection('collect')}
                className={`px-3 py-2 rounded-lg text-sm font-semibold border ${direction === 'collect' ? 'bg-emerald-600 text-white border-emerald-600' : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'}`}>
                Collect<div className="text-xs font-normal opacity-80">Owes us {tk2(receivable)}</div>
              </button>
            </div>
          ) : (
            <div className="bg-slate-50 dark:bg-slate-800/60 rounded-lg p-3 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">{direction === 'pay' ? 'Pay House — We owe' : 'Collect — Owes us'}</span>
              <span>Total due: <b className="text-red-600 dark:text-red-400">{tk2(due)}</b></span>
            </div>
          )}
          <p className="text-xs text-slate-400">Allocated to the oldest open {direction === 'pay' ? 'purchase' : 'sale'} invoices first.</p>
          <label className="block">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Amount ({currencySymbol()})</span>
            <div className="mt-1 flex gap-2">
              <input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Enter amount" className="w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2" />
              <button type="button" onClick={() => setAmount(String(due))} className="shrink-0 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-semibold">Full due</button>
            </div>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Method</span>
              <select value={method} onChange={(e) => setMethod(e.target.value)} className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
                <option>Cash</option><option>Bank Transfer</option><option>bKash</option><option>Nagad</option><option>Cheque</option><option>Card</option>
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Date</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2" />
            </label>
          </div>
          <label className="block">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Reference</span>
            <input value={reference} onChange={(e) => setReference(e.target.value)} className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2" placeholder="Txn / cheque no" />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Notes</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2" />
          </label>
        </div>
        <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">
          <button onClick={onClose} className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-sm font-semibold">Cancel</button>
          <button onClick={submit} disabled={saving || due <= 0} className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50">
            {saving ? 'Saving…' : direction === 'pay' ? 'Record Payment' : 'Record Collection'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add partner house modal
// ---------------------------------------------------------------------------
function HouseFormModal({ onClose, onSaved }: any) {
  const [f, setF] = useState({ name: '', contactPerson: '', phone: '', address: '', notes: '', creditDays: '' });
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (saving) return;
    if (!f.name.trim()) { showToast('House name is required', 'error'); return; }
    const creditDays = f.creditDays.trim() === '' ? undefined : Number(f.creditDays);
    if (creditDays != null && (!Number.isInteger(creditDays) || creditDays < 0)) {
      showToast('Credit Allowed Days must be a whole number of days (0 or more)', 'error');
      return;
    }
    setSaving(true);
    try {
      const r = await fetch('/api/admin/partner-houses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...f, creditDays }) });
      const d = await r.json();
      if (d.success) { showToast('Partner house added', 'success'); onSaved(); }
      else showToast(d.error || 'Failed to add house', 'error');
    } catch { showToast('Failed to add house', 'error'); }
    setSaving(false);
  };
  const field = (key: keyof typeof f, label: string, ph = '') => (
    <label className="block">
      <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">{label}</span>
      <input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} placeholder={ph} className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm" />
    </label>
  );
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 print:hidden">
      <div className="bg-white dark:bg-navy-900 rounded-xl w-full max-w-md shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="font-bold">Add Partner House</div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"><X size={18} /></button>
        </div>
        <div className="px-5 py-4 space-y-3">
          {field('name', 'House Name *', 'e.g. Ryans Computers Ltd (IDB Bhaban)')}
          {field('contactPerson', 'Contact Person')}
          {field('phone', 'Phone')}
          {field('address', 'Address')}
          <label className="block">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Credit Allowed Days</span>
            <input type="number" min={0} step={1} inputMode="numeric" value={f.creditDays}
              onChange={(e) => setF({ ...f, creditDays: e.target.value })} placeholder="e.g. 30"
              className="mt-1 w-full border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm" />
          </label>
          {field('notes', 'Notes')}
        </div>
        <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">
          <button onClick={onClose} className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-sm font-semibold">Cancel</button>
          <button onClick={submit} disabled={saving} className="px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50">{saving ? 'Saving…' : 'Add House'}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// New purchase / sale invoice form
// ---------------------------------------------------------------------------
function InvoiceFormModal({ mode, houses, branches, stock, initialHouse, onClose, onSaved }: any) {
  const isPurchase = mode === 'purchase';
  const [houseMode, setHouseMode] = useState<'existing' | 'new'>('existing');
  const [houseName, setHouseName] = useState(initialHouse || '');
  const [newHouse, setNewHouse] = useState({ name: '', contactPerson: '', phone: '', address: '' });
  const [contact, setContact] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [branchId, setBranchId] = useState<number>(branches[0]?.id || 1);
  const [lines, setLines] = useState<FormLine[]>([blankLine()]);
  const [isLend, setIsLend] = useState(true);
  const [paidAmount, setPaidAmount] = useState('');
  const [method, setMethod] = useState('Cash');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [pickerFor, setPickerFor] = useState<number | null>(null);
  const [scanCode, setScanCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const scanInputRef = useRef<HTMLInputElement | null>(null);
  const [ownSerials, setOwnSerials] = useState<Record<number, string[]>>({});
  // Product suggestions search the server as you type (staff list mode:
  // purchase_cost prefills unit cost, drafts included — same rows the old
  // whole-catalogue download filtered client-side). One picker is open at
  // a time, so one search state serves every line; picked name/cost are
  // copied into the line itself and survive further searching.
  const picker = useProductSearch({ variant: 'list', pageSize: 20, requireTerm: true });

  useEffect(() => { if (initialHouse) pickHouse(initialHouse); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const pickHouse = (name: string) => {
    setHouseName(name);
    const h = houses.find((x: House) => x.name === name);
    if (h) { setContact(h.contact_person || ''); setPhone(h.phone || ''); setAddress(h.address || ''); }
  };

  const setLine = (i: number, patch: Partial<FormLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const lineTotal = (l: FormLine) => (isPurchase ? l.unitCost : l.unitPrice) * l.quantity;
  const invoiceTotal = lines.reduce((s, l) => s + lineTotal(l), 0);

  const loadOwnSerials = async (i: number, productId: number, branch: number) => {
    try {
      const r = await fetch(`/api/admin/purchases/other-house/sales?product_id=${productId}&branch_id=${branch}`, { cache: 'no-store' });
      const d = await r.json();
      if (d.success) setOwnSerials((m) => ({ ...m, [i]: (d.serials || []).map((x: any) => x.serial_number) }));
    } catch { /* manual serial entry still works */ }
  };

  const pickProduct = (i: number, p: any) => {
    setLine(i, {
      productId: p.id, productName: p.name, brand: p.brand_name || '', category: p.category_name || '',
      model: p.model || '', barcode: p.barcode || '', sku: p.sku || '', unitCost: Number(p.purchase_cost || p.selling_price || 0),
      costPrice: Number(p.purchase_cost || 0),
      unitPrice: Number(p.selling_price || p.purchase_cost || 0),
    });
    if (!isPurchase) loadOwnSerials(i, p.id, branchId);
    setPickerFor(null);
    picker.setSearch('');
  };

  const pickStock = (i: number, s: StockItem) => {
    setLine(i, {
      productId: s.product_id || null, productName: s.product_name, brand: s.product_brand || '',
      category: s.product_category || '', model: s.product_model || '', serials: [s.serial_number],
      quantity: 1, costPrice: Number(s.unit_cost || 0),
    });
    setBranchId(s.branch_id);
  };

  const focusSerial = (lineIndex: number, serialIndex: number) => {
    window.setTimeout(() => {
      document.getElementById(`purchase-serial-${lineIndex}-${serialIndex}`)?.focus();
    }, 50);
  };

  // Barcode purchase flow: every scan is one more unit. A new product gets
  // its own product line + serial section; scanning the same product again
  // raises that line's quantity and appends another serial input in its
  // section, so serials never mix between products. After a scan, focus
  // jumps to the new serial box — scan/type that unit's serial, press
  // Enter, and focus returns here for the next product scan.
  const handleBarcodeScan = async () => {
    const code = scanCode.trim();
    if (!code || scanning) return;
    setScanning(true);
    try {
      const r = await fetch(`/api/products?fields=list&limit=20&q=${encodeURIComponent(code)}`, { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Barcode lookup failed');
      const rows: any[] = Array.isArray(d.products) ? d.products : [];
      const key = code.toLowerCase();
      const product = rows.find((x) =>
        [x.barcode, x.sku, x.model].some((v) => String(v || '').trim().toLowerCase() === key)
      ) || (rows.length === 1 ? rows[0] : null);
      if (!product) {
        showToast(`No product found for barcode ${code}. Set the product barcode in Admin > Products, or add it manually.`, 'error');
        scanInputRef.current?.select();
        return;
      }
      const existingIndex = lines.findIndex((l) => l.productId === Number(product.id));
      if (existingIndex >= 0) {
        const line = lines[existingIndex];
        const quantity = line.quantity + 1;
        const serials = Array.from({ length: quantity }, (_, k) => line.serials[k] || '');
        setLine(existingIndex, { quantity, serials });
        setScanCode('');
        showToast(`${product.name} — quantity ${quantity}, new serial section added`, 'success');
        focusSerial(existingIndex, quantity - 1);
        return;
      }
      const blankIndex = lines.findIndex((l) => !l.productId && !l.productName.trim() && !l.serials.some((x) => x.trim()));
      const targetIndex = blankIndex >= 0 ? blankIndex : lines.length;
      const newLine: FormLine = {
        ...blankLine(),
        productId: Number(product.id), productName: product.name,
        brand: product.brand_name || '', category: product.category_name || '',
        model: product.model || '', barcode: product.barcode || code, sku: product.sku || '',
        serials: [''], quantity: 1,
        unitCost: Number(product.purchase_cost || product.selling_price || 0),
        costPrice: Number(product.purchase_cost || 0),
        unitPrice: Number(product.selling_price || product.purchase_cost || 0),
      };
      setLines(blankIndex >= 0 ? lines.map((l, j) => (j === blankIndex ? newLine : l)) : [...lines, newLine]);
      setScanCode('');
      showToast(`${product.name} added — scan its serial next`, 'success');
      focusSerial(targetIndex, 0);
    } catch (e: any) {
      showToast(e?.message || 'Barcode lookup failed', 'error');
    } finally {
      setScanning(false);
    }
  };

  const usedSerials = new Set(lines.flatMap((l) => l.serials).filter(Boolean));

  const submit = async () => {
    if (saving) return;
    let finalHouse = houseName;
    let hc = contact, hp = phone, ha = address;
    if (houseMode === 'new') {
      if (!newHouse.name.trim()) { showToast('Enter the new house name', 'error'); return; }
      finalHouse = newHouse.name.trim(); hc = newHouse.contactPerson; hp = newHouse.phone; ha = newHouse.address;
    }
    if (!finalHouse) { showToast('Select a partner house', 'error'); return; }
    if (lines.some((l) => !l.productName.trim())) {
      showToast('Every product needs a name', 'error'); return;
    }
    for (const [index, l] of lines.entries()) {
      const serials = l.serials.map((s) => s.trim());
      if (serials.length !== l.quantity || serials.some((s) => !s)) {
        showToast(`Product ${index + 1} (${l.productName}): quantity is ${l.quantity}, so its serial section needs ${l.quantity} serial number(s) — one per unit`, 'error');
        return;
      }
    }
    {
      const seen = new Set<string>();
      for (const l of lines) {
        for (const serial of l.serials.map((s) => s.trim())) {
          const key = serial.toLowerCase();
          if (seen.has(key)) {
            showToast(`Serial number ${serial} appears more than once on this invoice`, 'error');
            return;
          }
          seen.add(key);
        }
      }
    }
    if (lines.some((l) => (isPurchase ? l.unitCost : l.unitPrice) <= 0)) {
      showToast(`Every product needs a ${isPurchase ? 'unit cost' : 'sale price'} above 0`, 'error'); return;
    }
    if (isLend && (Number(paidAmount) || 0) > invoiceTotal + 0.001) {
      showToast('Paid amount exceeds the invoice total', 'error'); return;
    }
    setSaving(true);
    try {
      if (houseMode === 'new') {
        // Registering the house needs canManagePurchases; a Store Manager
        // can still record the invoice, the house just stays unregistered
        // (it still shows, flagged, in the Partner Houses tab). A 409 means
        // it already exists — fine either way, but say so for real failures.
        try {
          const hr = await fetch('/api/admin/partner-houses', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newHouse),
          });
          const hd = await hr.json().catch(() => ({}));
          if (!hd.success && hr.status !== 409) {
            showToast(`House not added to directory (${hd.error || hr.status}) — invoice will still be recorded`, 'warning');
          }
        } catch {
          showToast('House not added to directory (network) — invoice will still be recorded', 'warning');
        }
      }
      const body = {
        houseName: finalHouse, houseContact: hc, housePhone: hp, houseAddress: ha,
        branchId, isLend, paidAmount: isLend ? Number(paidAmount) || 0 : invoiceTotal,
        paymentMethod: method, paymentReference: reference, paymentNotes: '', notes,
        items: lines.map((l) => ({
          productId: l.productId, productName: l.productName, productBrand: l.brand,
          productCategory: l.category, productModel: l.model, serialNumber: l.serials[0] || '', serialNumbers: l.serials.map((s) => s.trim()),
          quantity: l.quantity, unitCost: l.unitCost, unitPrice: l.unitPrice, costPrice: l.costPrice,
          warrantyPeriod: l.warranty,
        })),
      };
      const r = await fetch(isPurchase ? '/api/admin/purchases/other-house' : '/api/admin/purchases/other-house/sales', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const d = await r.json();
      if (d.success) { showToast(d.message || 'Invoice recorded', 'success'); onSaved(); }
      else showToast(d.error || 'Failed to save invoice', 'error');
    } catch { showToast('Failed to save invoice', 'error'); }
    setSaving(false);
  };

  const inputCls = 'w-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded-lg px-3 py-2 text-sm';
  const labelCls = 'block text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-start justify-center overflow-y-auto p-4 print:hidden">
      <div className="bg-white dark:bg-navy-900 rounded-xl w-full max-w-4xl my-6 shadow-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="font-bold text-lg">{isPurchase ? 'New Purchase Invoice' : 'Sell to House'}</div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400"><X size={18} /></button>
        </div>
        <div className="px-5 py-4 space-y-4">
          {/* House + branch */}
          <div className="grid md:grid-cols-3 gap-3">
            <div>
              <span className={labelCls}>Partner House *</span>
              {houseMode === 'existing' ? (
                <select value={houseName} onChange={(e) => {
                  if (e.target.value === '__new__') { setHouseMode('new'); setHouseName(''); }
                  else pickHouse(e.target.value);
                }} className={inputCls}>
                  <option value="">— Choose from Registered Houses ({houses.length}) —</option>
                  {houses.map((h: House) => <option key={h.id} value={h.name}>{h.name}</option>)}
                  <option value="__new__">+ Add New House</option>
                </select>
              ) : (
                <div className="space-y-2">
                  <input value={newHouse.name} onChange={(e) => setNewHouse({ ...newHouse, name: e.target.value })} placeholder="New house name *" className={inputCls} />
                  <button onClick={() => setHouseMode('existing')} className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline">← Back to registered houses</button>
                </div>
              )}
            </div>
            {houseMode === 'new' ? (
              <>
                <div><span className={labelCls}>Contact Person</span><input value={newHouse.contactPerson} onChange={(e) => setNewHouse({ ...newHouse, contactPerson: e.target.value })} className={inputCls} /></div>
                <div><span className={labelCls}>Phone</span><input value={newHouse.phone} onChange={(e) => setNewHouse({ ...newHouse, phone: e.target.value })} className={inputCls} /></div>
              </>
            ) : (
              <>
                <div><span className={labelCls}>Contact Person</span><input value={contact} onChange={(e) => setContact(e.target.value)} className={inputCls} /></div>
                <div><span className={labelCls}>Phone</span><input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} /></div>
              </>
            )}
          </div>
          <div className="grid md:grid-cols-3 gap-3">
            <div className="md:col-span-2"><span className={labelCls}>Address</span>
              <input value={houseMode === 'new' ? newHouse.address : address} onChange={(e) => houseMode === 'new' ? setNewHouse({ ...newHouse, address: e.target.value }) : setAddress(e.target.value)} className={inputCls} /></div>
            <div><span className={labelCls}>Branch</span>
              <select value={branchId} onChange={(e) => { const b = Number(e.target.value); setBranchId(b); if (!isPurchase) lines.forEach((l, i) => { if (l.productId) loadOwnSerials(i, l.productId, b); }); }} className={inputCls}>
                {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select></div>
          </div>

          {isPurchase && (
            <div className="border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20 rounded-xl p-3">
              <label className={labelCls}>Scan product barcode — each scan adds one unit + its own serial section</label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Barcode size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-700 dark:text-emerald-400" />
                  <input ref={scanInputRef} value={scanCode} autoFocus
                    onChange={(e) => setScanCode(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleBarcodeScan(); } }}
                    placeholder="Scan barcode / SKU / model, then scan that unit's serial…"
                    className={`${inputCls} pl-10 font-mono`} />
                </div>
                <button type="button" onClick={handleBarcodeScan} disabled={scanning || !scanCode.trim()}
                  className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50">
                  {scanning ? 'Scanning…' : 'Add scan'}
                </button>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                Same product scanned again = quantity +1 and another serial box in that product's section. Different product = new product section.
              </p>
            </div>
          )}

          {/* Lines */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-bold">Products on this Invoice</span>
              <button onClick={() => setLines([...lines, blankLine()])} className="text-sm text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1"><Plus size={15} /> Add Another Product</button>
            </div>
            <div className="space-y-3">
              {lines.map((l, i) => (
                <div key={i} className="border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2 bg-slate-50/50">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-400">#{i + 1}</span>
                    {!isPurchase && (
                      <select value="" onChange={(e) => {
                        const s = stock.find((x: StockItem) => String(x.id) === e.target.value);
                        if (s) pickStock(i, s);
                      }} className="flex-1 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1.5 text-xs bg-white dark:bg-navy-900">
                        <option value="">Pick from partner stock (in-stock serials)…</option>
                        {stock.filter((s: StockItem) => !usedSerials.has(s.serial_number) || s.serial_number === l.serials[0]).map((s: StockItem) => (
                          <option key={s.id} value={s.id}>{s.product_name} — SN: {s.serial_number} (from {s.house_name})</option>
                        ))}
                      </select>
                    )}
                    {lines.length > 1 && (
                      <button onClick={() => setLines(lines.filter((_, j) => j !== i))} className="p-1.5 rounded-md hover:bg-red-50 dark:bg-red-950/40 text-red-500 ml-auto"><Trash2 size={15} /></button>
                    )}
                  </div>
                  {!isPurchase && l.productId && (ownSerials[i] || []).length > 0 && (
                    <select value="" onChange={(e) => {
                      const sn = e.target.value; if (!sn) return;
                      const serials = l.serials.filter(Boolean).includes(sn) ? l.serials : [...l.serials.filter(Boolean), sn];
                      setLine(i, { serials, quantity: serials.length });
                    }} className="w-full border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1.5 text-xs bg-white dark:bg-navy-900">
                      <option value="">Pick serial from our stock at this branch ({(ownSerials[i] || []).filter((sn) => !usedSerials.has(sn)).length} available)…</option>
                      {(ownSerials[i] || []).filter((sn) => !usedSerials.has(sn)).map((sn) => (
                        <option key={sn} value={sn}>SN: {sn}</option>
                      ))}
                    </select>
                  )}
                  <div className="grid md:grid-cols-12 gap-2">
                    <div className="md:col-span-5 relative">
                      <input value={l.productName} placeholder="Product name *"
                        onChange={(e) => { setLine(i, { productName: e.target.value, productId: null, barcode: '', sku: '' }); setPickerFor(i); picker.setSearch(e.target.value); }}
                        onFocus={() => { setPickerFor(i); picker.setSearch(l.productName); }} className={inputCls} />
                      {pickerFor === i && l.productName.trim() && (
                        <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg max-h-56 overflow-auto">
                          {picker.search !== l.productName || (picker.searching && picker.products.length === 0) ? (
                            <div className="px-3 py-2 text-xs text-slate-400">Searching…</div>
                          ) : picker.searchError ? (
                            <div className="px-3 py-2 text-xs text-red-500">{picker.searchError}</div>
                          ) : picker.products.length === 0 ? (
                            <div className="px-3 py-2 text-xs text-slate-400">No products match “{l.productName.trim()}”</div>
                          ) : (
                            <>
                              {picker.products.slice(0, 8).map((p: any) => (
                                <button key={p.id} onClick={() => pickProduct(i, p)} className="block w-full text-left px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                                  <span className="font-medium">{p.name}</span>
                                  <span className="block text-xs text-slate-400">{p.brand_name} · {p.category_name} · {isPurchase ? `Cost ${tk(p.purchase_cost || p.selling_price)}` : `Price ${tk(p.selling_price)}`}</span>
                                </button>
                              ))}
                              {picker.searching && <div className="px-3 py-2 text-xs text-slate-400">Searching…</div>}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    {isPurchase ? (
                      <input value={l.barcode || l.sku || ''} placeholder="Barcode / SKU" readOnly title="Product barcode / SKU"
                        className="md:col-span-3 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm font-mono bg-slate-100/70 dark:bg-slate-800/60" />
                    ) : (
                      <input value={l.serials[0] || ''} placeholder="Serial number *" onChange={(e) => setLine(i, { serials: [e.target.value] })} className="md:col-span-3 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm" />
                    )}
                    <input type="number" min={1} value={l.quantity} onChange={(e) => {
                      const q = Math.max(1, Number(e.target.value) || 1);
                      const serials = Array.from({ length: q }, (_, k) => l.serials[k] || '');
                      setLine(i, { quantity: q, serials });
                    }} className="md:col-span-1 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm" title="Quantity" />
                    {isPurchase ? (
                      <input type="number" min={0} value={l.unitCost || ''} placeholder="Unit cost" onChange={(e) => setLine(i, { unitCost: Number(e.target.value) || 0 })} className="md:col-span-2 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm" />
                    ) : (
                      <input type="number" min={0} value={l.unitPrice || ''} placeholder="Sale price" onChange={(e) => setLine(i, { unitPrice: Number(e.target.value) || 0 })} className="md:col-span-2 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm" />
                    )}
                    <div className="md:col-span-1 self-center text-right font-semibold text-sm">{tk(lineTotal(l))}</div>
                  </div>
                  {(isPurchase || l.quantity > 1) && (
                    <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          Serial section{l.productName ? ` — ${l.productName}` : ''}: {l.serials.filter((s) => s.trim()).length}/{l.quantity} serial(s), one per unit
                        </span>
{isPurchase && (<button type="button" onClick={() => {
                          const code = (l.productName || 'ITEM').replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).join('-').toUpperCase() || 'ITEM';
                          const serials = Array.from({ length: l.quantity }, (_, k) => `GEN-${code}-${String(k + 1).padStart(3, '0')}`);
                          setLine(i, { serials });
                        }} className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline">Generate serials</button>)}
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                        {l.serials.map((s, k) => (
                          <input key={k} id={isPurchase ? `purchase-serial-${i}-${k}` : undefined} value={s} placeholder={`Serial ${k + 1} *`}
                            onChange={(e) => {
                              const serials = [...l.serials]; serials[k] = e.target.value; setLine(i, { serials });
                            }}
                            onKeyDown={(e) => {
                              if (isPurchase && e.key === 'Enter') {
                                e.preventDefault();
                                const serial = s.trim();
                                if (!serial) return;
                                const duplicate = lines.some((other, oi) =>
                                  other.serials.some((x, ok) => !(oi === i && ok === k) && x.trim().toLowerCase() === serial.toLowerCase())
                                );
                                if (duplicate) {
                                  showToast(`Serial number ${serial} is already used on this invoice`, 'error');
                                  e.currentTarget.select();
                                  return;
                                }
                                scanInputRef.current?.focus();
                                scanInputRef.current?.select();
                              }
                            }}
                            className="border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1.5 text-xs font-mono" />
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="grid md:grid-cols-3 gap-2">
                    <input value={l.brand} placeholder="Brand" onChange={(e) => setLine(i, { brand: e.target.value })} className="border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-1.5 text-xs" />
                    <input value={l.category} placeholder="Category" onChange={(e) => setLine(i, { category: e.target.value })} className="border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-1.5 text-xs" />
                    <input value={l.warranty} placeholder="Warranty" onChange={(e) => setLine(i, { warranty: e.target.value })} className="border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-1.5 text-xs" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Payment */}
          <div className="grid md:grid-cols-4 gap-3 items-end">
            <label className="flex items-center gap-2 text-sm font-medium pb-2">
              <input type="checkbox" checked={isLend} onChange={(e) => setIsLend(e.target.checked)} className="w-4 h-4" />
              On Lend (credit)
            </label>
            <div><span className={labelCls}>{isPurchase ? `Paid Now (${currencySymbol()})` : `Collected Now (${currencySymbol()})`}</span>
              <input type="number" min={0} value={paidAmount} disabled={!isLend} placeholder={isLend ? '0' : 'Full payment'} onChange={(e) => setPaidAmount(e.target.value)} className={inputCls} /></div>
            <div><span className={labelCls}>Method</span>
              <select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
                <option>Cash</option><option>Bank Transfer</option><option>bKash</option><option>Nagad</option><option>Cheque</option><option>Card</option>
              </select></div>
            <div><span className={labelCls}>Reference</span>
              <input value={reference} onChange={(e) => setReference(e.target.value)} className={inputCls} placeholder="Txn / cheque no" /></div>
          </div>
          <div><span className={labelCls}>Notes</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} /></div>

          <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800/60 rounded-xl px-3 py-2">
            <div className="text-sm">Invoice Total: <b className="text-lg">{tk(invoiceTotal)}</b>
              {isLend && <span className="text-slate-500 dark:text-slate-400"> · Due after this payment: <b className="text-red-600 dark:text-red-400">{tk(Math.max(0, invoiceTotal - (Number(paidAmount) || 0)))}</b></span>}
            </div>
            <div className="flex gap-2">
              <button onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-sm font-semibold">Cancel</button>
              <button onClick={submit} disabled={saving} className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50">
                {saving ? 'Saving…' : isPurchase ? 'Record Purchase' : 'Record Sale to House'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Distributor purchase orders (existing /api/admin/purchases route)
// ---------------------------------------------------------------------------
function PoSection({ pos, suppliers, branches, canManage, canBuy, userBranchId, search, reload }: any) {
  const [form, setForm] = useState({ supplierId: '', branchId: '', totalAmount: '', paidAmount: '', transportCost: '', notes: '' });
  const [items, setItems] = useState<{ productId: number | null; productName: string; quantity: number; unitCost: number }[]>([]);
  const [saving, setSaving] = useState(false);
  const [statusBusy, setStatusBusy] = useState<number | null>(null);
  const [pickerFor, setPickerFor] = useState<number | null>(null);
  const picker = useProductSearch({ variant: 'list', pageSize: 20, requireTerm: true });

  // Store/Shop Managers may create POs (canPurchaseProducts) but only for
  // their own branch — the API forces it, so lock the picker to match.
  const branchLocked = !canManage && !!userBranchId;
  const effectiveBranchId = branchLocked ? String(userBranchId) : form.branchId;
  const itemsTotal = items.reduce((sum, it) => sum + it.quantity * it.unitCost, 0);

  const create = async () => {
    if (saving) return;
    if (!form.supplierId || !effectiveBranchId) { showToast('Supplier and branch are required', 'error'); return; }
    if (items.length) {
      if (items.some((it) => !it.productId)) { showToast('Pick a product for every PO item (or remove the item)', 'error'); return; }
      if (items.some((it) => it.quantity < 1 || it.unitCost <= 0)) { showToast('Every PO item needs a quantity and a unit cost above 0', 'error'); return; }
    } else if (!(Number(form.totalAmount) > 0)) {
      showToast('Enter a total amount, or add items and the total is computed for you', 'error'); return;
    }
    const paid = Number(form.paidAmount) || 0;
    const transport = Number(form.transportCost) || 0;
    const total = items.length ? itemsTotal : Number(form.totalAmount);
    if (paid < 0 || transport < 0) { showToast('Paid amount and transport cost cannot be negative', 'error'); return; }
    if (paid > total + transport + 0.001) { showToast('Paid amount exceeds the PO total (including transport)', 'error'); return; }
    setSaving(true);
    try {
      const r = await fetch('/api/admin/purchases', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId: Number(form.supplierId), branchId: Number(effectiveBranchId),
          // With items the server recomputes the total from qty × unit cost.
          totalAmount: items.length ? undefined : total,
          items: items.length ? items.map((it) => ({ productId: it.productId, quantity: it.quantity, unitCost: it.unitCost })) : undefined,
          paidAmount: paid, transportCost: transport, notes: form.notes,
        }),
      });
      const d = await r.json();
      if (d.success) {
        showToast(`Purchase order ${d.poNumber} created (${tk(d.totalAmount ?? total)})`, 'success');
        setForm({ supplierId: '', branchId: '', totalAmount: '', paidAmount: '', transportCost: '', notes: '' });
        setItems([]);
        reload();
      } else showToast(d.error || 'Failed to create PO', 'error');
    } catch { showToast('Failed to create PO — could not reach the server', 'error'); }
    setSaving(false);
  };

  // Valid next statuses mirror the API/DB (partial, not partially_received).
  const NEXT: Record<string, string[]> = {
    draft: ['requested', 'cancelled'],
    requested: ['approved', 'cancelled'],
    approved: ['ordered', 'cancelled'],
    ordered: ['partial', 'received', 'cancelled'],
    partial: ['received'],
    received: [],
    cancelled: [],
  };
  const LABEL: Record<string, string> = {
    draft: 'Draft', requested: 'Requested', approved: 'Approved', ordered: 'Ordered',
    partial: 'Partially Received', received: 'Received', cancelled: 'Cancelled',
  };
  const normStatus = (st: string) => (st === 'partially_received' ? 'partial' : st);

  const setStatus = async (po: any, status: string) => {
    if (statusBusy != null || status === normStatus(po.status)) return;
    if (status === 'received' && Number(po.item_count || 0) > 0) {
      const remaining = Number(po.ordered_qty || 0) - Number(po.received_qty || 0);
      const ok = await confirmDialog(`Mark ${po.po_number} received? ${remaining} remaining unit(s) will be added to ${po.branch_name} stock. This cannot be undone.`);
      if (!ok) return;
    }
    if (status === 'cancelled') {
      const ok = await confirmDialog(`Cancel ${po.po_number}?`);
      if (!ok) return;
    }
    setStatusBusy(po.id);
    try {
      const r = await fetch('/api/admin/purchases', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: po.id, status }) });
      const d = await r.json();
      if (d.success) { showToast(d.message || 'PO status updated', 'success'); reload(); }
      else showToast(d.error || 'Update failed', 'error');
    } catch { showToast('Update failed — could not reach the server', 'error'); }
    finally { setStatusBusy(null); }
  };

  const visible = pos.filter((po: any) =>
    !search ||
    String(po.po_number || '').toLowerCase().includes(search) ||
    String(po.supplier_name || '').toLowerCase().includes(search) ||
    String(po.branch_name || '').toLowerCase().includes(search) ||
    (LABEL[normStatus(po.status)] || po.status || '').toLowerCase().includes(search));
  const poDue = (po: any) => Math.max(0,
    Number(po.total_amount || 0) + Number(po.transport_cost || 0) + Number(po.other_cost || 0) - Number(po.paid_amount || 0));

  const inputCls = 'w-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white rounded-lg px-3 py-2 text-sm';
  return (
    <div className="space-y-3">
      {canBuy && (
        <div className="bg-white dark:bg-navy-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
          <div className="font-bold mb-3 flex items-center gap-2"><Truck size={16} /> New Distributor Purchase Order</div>
          <div className="grid md:grid-cols-6 gap-3">
            <select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} className={inputCls}>
              <option value="">Supplier…</option>
              {suppliers.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select value={effectiveBranchId} disabled={branchLocked} onChange={(e) => setForm({ ...form, branchId: e.target.value })} className={inputCls} title={branchLocked ? 'Locked to your branch' : undefined}>
              <option value="">Branch…</option>
              {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <input type="number" min={0} placeholder={items.length ? `Total ${tk(itemsTotal)} (from items)` : 'Total amount'} value={items.length ? '' : form.totalAmount} disabled={items.length > 0} onChange={(e) => setForm({ ...form, totalAmount: e.target.value })} className={inputCls} />
            <input type="number" min={0} placeholder="Paid amount" value={form.paidAmount} onChange={(e) => setForm({ ...form, paidAmount: e.target.value })} className={inputCls} />
            <input type="number" min={0} placeholder="Transport cost" value={form.transportCost} onChange={(e) => setForm({ ...form, transportCost: e.target.value })} className={inputCls} />
            <button onClick={create} disabled={saving} className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-50">{saving ? 'Saving…' : 'Create PO'}</button>
          </div>

          {/* Optional line items: with items, the total is computed
              server-side and marking Received adds them to stock. */}
          <div className="mt-3 space-y-2">
            {items.map((it, i) => (
              <div key={i} className="grid md:grid-cols-12 gap-2 items-center">
                <div className="md:col-span-6 relative">
                  <input value={it.productName} placeholder="Search product…"
                    onChange={(e) => {
                      setItems(items.map((x, j) => (j === i ? { ...x, productName: e.target.value, productId: null } : x)));
                      setPickerFor(i); picker.setSearch(e.target.value);
                    }}
                    onFocus={() => { setPickerFor(i); picker.setSearch(it.productName); }} className={inputCls} />
                  {pickerFor === i && it.productName.trim() && !it.productId && (
                    <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg max-h-56 overflow-auto">
                      {picker.search !== it.productName || (picker.searching && picker.products.length === 0) ? (
                        <div className="px-3 py-2 text-xs text-slate-400">Searching…</div>
                      ) : picker.searchError ? (
                        <div className="px-3 py-2 text-xs text-red-500">{picker.searchError}</div>
                      ) : picker.products.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-slate-400">No products match “{it.productName.trim()}”</div>
                      ) : picker.products.slice(0, 8).map((prod: any) => (
                        <button key={prod.id} onClick={() => {
                          setItems(items.map((x, j) => (j === i ? { ...x, productId: prod.id, productName: prod.name, unitCost: x.unitCost || Number(prod.purchase_cost || 0) } : x)));
                          setPickerFor(null); picker.setSearch('');
                        }} className="block w-full text-left px-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                          <span className="font-medium">{prod.name}</span>
                          <span className="block text-xs text-slate-400">{prod.brand_name} · {prod.category_name} · Cost {tk(prod.purchase_cost || prod.selling_price)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <input type="number" min={1} value={it.quantity} title="Quantity"
                  onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) } : x)))}
                  className="md:col-span-2 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm" />
                <input type="number" min={0} value={it.unitCost || ''} placeholder="Unit cost"
                  onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unitCost: Number(e.target.value) || 0 } : x)))}
                  className="md:col-span-2 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 text-sm" />
                <div className="md:col-span-1 text-right font-semibold text-sm">{tk(it.quantity * it.unitCost)}</div>
                <button onClick={() => setItems(items.filter((_, j) => j !== i))} title="Remove item" className="md:col-span-1 p-1.5 rounded-md hover:bg-red-50 dark:bg-red-950/40 text-red-500 justify-self-end"><Trash2 size={15} /></button>
              </div>
            ))}
            <button onClick={() => setItems([...items, { productId: null, productName: '', quantity: 1, unitCost: 0 }])}
              className="text-sm text-emerald-700 dark:text-emerald-400 font-semibold flex items-center gap-1"><Plus size={15} /> Add Item</button>
            {items.length > 0 && <span className="text-xs text-slate-400 ml-2">Total {tk(itemsTotal)} computed from items; stock is added when the PO is marked Received.</span>}
          </div>

          <input placeholder="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={`${inputCls} mt-3`} />
          {suppliers.length === 0 && <div className="text-xs text-amber-600 mt-2">No active suppliers — add one under Suppliers before creating a PO.</div>}
        </div>
      )}
      <div className="bg-white dark:bg-navy-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-800/60 text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <th className="px-3 py-2 font-semibold">PO No</th>
                <th className="px-3 py-2 font-semibold">Supplier</th>
                <th className="px-3 py-2 font-semibold">Branch</th>
                <th className="px-3 py-2 font-semibold text-right">Total</th>
                <th className="px-3 py-2 font-semibold text-right">Paid</th>
                <th className="px-3 py-2 font-semibold text-right">Due</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold">Date</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((po: any) => {
                const st = normStatus(po.status);
                const next = NEXT[st] || [];
                return (
                <tr key={po.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-3 py-2">
                    <div className="font-semibold">{po.po_number}</div>
                    {Number(po.item_count || 0) > 0 && (
                      <div className="text-xs text-slate-400">{po.item_count} item{Number(po.item_count) === 1 ? '' : 's'} · {po.received_qty}/{po.ordered_qty} units received</div>
                    )}
                  </td>
                  <td className="px-3 py-2">{po.supplier_name}</td>
                  <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{po.branch_name}</td>
                  <td className="px-3 py-2 text-right font-semibold">{tk(po.total_amount)}</td>
                  <td className="px-3 py-2 text-right text-emerald-600">{tk(po.paid_amount)}</td>
                  <td className="px-3 py-2 text-right text-red-600 dark:text-red-400 font-semibold">{tk(poDue(po))}</td>
                  <td className="px-3 py-2">
                    <span className="flex flex-col items-start gap-1">
                      <ApprovalBadge status={po.approval_status} note={po.approval_note} />
                      {po.approval_status !== 'pending' && po.approval_status !== 'rejected' && canManage && next.length > 0 ? (
                        <select value={st} disabled={statusBusy != null} onChange={(e) => setStatus(po, e.target.value)} className="border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1 text-xs disabled:opacity-50">
                          <option value={st}>{LABEL[st] || st}</option>
                          {next.map((n) => <option key={n} value={n}>{LABEL[n]}</option>)}
                        </select>
                      ) : (
                        <span className={`px-2 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap ${st === 'received' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : st === 'cancelled' ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400' : st === 'partial' ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' : 'bg-blue-100 text-blue-700'}`}>
                          {LABEL[st] || st}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-500 dark:text-slate-400">{fmtDate(po.created_at)}</td>
                </tr>
                );
              })}
              {visible.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                  {search ? 'No purchase orders match your search.' : 'No distributor purchase orders yet.'}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
