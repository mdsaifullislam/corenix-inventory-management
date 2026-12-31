import React from 'react';
import { menuAccessDenied } from '@/components/admin/MenuAccessGate';
import Link from 'next/link';
import PageHeader from '@/components/layout/PageHeader';
import { getProductHistory, searchHistoryProducts } from '@/lib/product-history';
import {
  HISTORY_EVENT_TYPES,
  eventsForSerial,
  resolveSerialCandidate,
  serialEventHeadline,
  type HistoryEvent,
} from '@/lib/product-history-shared';
import { formatTaka } from '@/lib/pricing';
import { sortSerials } from '@/lib/serial-sort-shared';

export const dynamic = 'force-dynamic';

const inputCls =
  'px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-navy-900 text-[13px] text-slate-800 dark:text-slate-100';
const labelCls = 'text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400';

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

const TYPE_LABEL: Record<string, string> = Object.fromEntries(
  HISTORY_EVENT_TYPES.map((t) => [t.key, t.label])
);

function EventRow({ e }: { e: HistoryEvent }) {
  const money: string[] = [];
  if (e.unitPrice !== null) money.push(`Unit ${formatTaka(e.unitPrice)}`);
  if (e.totalAmount !== null) money.push(`Total ${formatTaka(e.totalAmount)}`);
  if (e.paidAmount !== null) money.push(`Paid ${formatTaka(e.paidAmount)}`);
  if (e.dueAmount !== null && e.dueAmount > 0) money.push(`Due ${formatTaka(e.dueAmount)}`);
  if (e.profit !== null) money.push(`Profit ${formatTaka(e.profit)}`);
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800/60 align-top">
      <td className="px-4 py-3 whitespace-nowrap text-slate-600 dark:text-slate-300">{fmtDate(e.date)}</td>
      <td className="px-4 py-3">
        <div className="font-semibold text-slate-900 dark:text-white">{e.title}</div>
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {TYPE_LABEL[e.type]}
          {e.status ? ` · ${e.status}` : ''}
          {e.paymentStatus ? ` · payment: ${e.paymentStatus}` : ''}
          {e.paymentMethod ? ` (${e.paymentMethod})` : ''}
        </div>
        {e.serials.length > 0 && (
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 break-all">
            Serial: {e.serials.join(', ')}
          </div>
        )}
        {e.notes && <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">{e.notes}</div>}
      </td>
      <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
        {e.party || '—'}
        {e.partyPhone && <div className="text-xs text-slate-500 dark:text-slate-400">{e.partyPhone}</div>}
      </td>
      <td className="px-4 py-3 text-slate-700 dark:text-slate-200 whitespace-nowrap">
        {e.branchName || '—'}
        {e.toBranchName ? ` → ${e.toBranchName}` : ''}
      </td>
      <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
        <span className={e.qtyDelta > 0 ? 'text-emerald-600 font-semibold' : e.qtyDelta < 0 ? 'text-red-600 font-semibold' : 'text-slate-600 dark:text-slate-300'}>
          {e.qtyDelta > 0 ? `+${e.qtyDelta}` : e.qtyDelta < 0 ? `${e.qtyDelta}` : e.quantity}
        </span>
      </td>
      <td className="px-4 py-3 text-right text-slate-700 dark:text-slate-200 whitespace-nowrap">
        {money.length ? money.map((m) => <div key={m}>{m}</div>) : '—'}
      </td>
      <td className="px-4 py-3 whitespace-nowrap">
        {e.reference && e.href ? (
          <Link href={e.href} className="text-brand-600 dark:text-brand-400 font-semibold hover:underline">
            {e.reference}
          </Link>
        ) : (
          e.reference || '—'
        )}
      </td>
    </tr>
  );
}

const REFERENCE_LABEL: Record<string, string> = {
  house_purchase: 'Invoice',
  house_sale: 'Invoice',
  pos_sale: 'Order',
  online_order: 'Order',
  po_receipt: 'PO',
  transfer: 'Transfer',
  rma: 'RMA',
  adjustment: 'Reference',
};

/** Simplified one-unit timeline: only events containing this exact serial. */
function SerialTimeline({ events }: { events: HistoryEvent[] }) {
  if (events.length === 0) {
    return (
      <div className="px-4 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
        No purchase, sale, transfer or RMA record found for this serial yet.
      </div>
    );
  }
  return (
    <ol className="divide-y divide-slate-100 dark:divide-slate-800/60">
      {events.map((e) => (
        <li key={e.id} className="px-4 py-3 flex gap-4 flex-wrap sm:flex-nowrap">
          <div className="w-40 shrink-0 text-[13px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {fmtDate(e.date)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-sm text-slate-900 dark:text-white">{serialEventHeadline(e)}</div>
            <div className="text-[13px] text-slate-600 dark:text-slate-300">
              {[
                e.partyPhone || null,
                e.branchName ? `${e.branchName}${e.toBranchName ? ` → ${e.toBranchName}` : ''}` : null,
                e.unitPrice !== null ? formatTaka(e.unitPrice) : null,
                e.dueAmount !== null && e.dueAmount > 0 ? `Due ${formatTaka(e.dueAmount)}` : null,
                e.status || null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
            {e.notes && <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{e.notes}</div>}
          </div>
          <div className="shrink-0 text-[13px] whitespace-nowrap">
            {e.reference && e.href ? (
              <Link href={e.href} className="text-brand-600 dark:text-brand-400 font-semibold hover:underline">
                {REFERENCE_LABEL[e.type] || 'Reference'}: {e.reference}
              </Link>
            ) : (
              e.reference || ''
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export default async function ProductHistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const menuDenied = await menuAccessDenied(['/admin/product-history']);
  if (menuDenied) return menuDenied;
  const sp = await searchParams;
  const q = (sp.q || '').trim();
  const productId = Number(sp.productId) || 0;

  let matches = q && !productId ? await searchHistoryProducts(q).catch(() => []) : [];
  // Exact serial match (even beside other text matches) or a single
  // match: open its history directly.
  const exactSerialMatches = matches.filter(
    (m) => m.matchedSerial && m.matchedSerial.toLowerCase() === q.toLowerCase()
  );
  const autoMatch =
    !productId && exactSerialMatches.length === 1
      ? exactSerialMatches[0]
      : !productId && matches.length === 1
        ? matches[0]
        : null;
  const autoId = autoMatch?.id || 0;
  const detailId = productId || autoId;
  // Serial candidate for the simplified one-unit view. Falls back to the
  // raw query when search auto-opened a product without matchedSerial
  // (e.g. barcode/text hit); the exact-unit check below gates it, so a
  // product-name search never opens the serial view.
  const serialCandidate = resolveSerialCandidate({
    q,
    serialParam: sp.serial,
    matchedSerial: autoMatch?.matchedSerial,
    autoOpened: Boolean(autoId),
  });
  const hasOtherFilters = Boolean(
    (sp.type && sp.type !== 'all') || sp.from || sp.to || sp.branchId || sp.party
  );
  const detail = detailId
    ? await getProductHistory(detailId, {
        type: sp.type,
        from: sp.from,
        to: sp.to,
        branchId: sp.branchId,
        party: sp.party,
        serial: sp.serial && hasOtherFilters ? sp.serial : undefined,
      }).catch(() => null)
    : null;
  if (detail) matches = [];

  const p = detail?.product;
  const s = detail?.summary;

  // Simplified serial view only when the candidate is a real exact unit
  // of this product (registered serial or an event carrying it exactly).
  const serialUnit =
    detail && serialCandidate
      ? detail.serials.find((u) => u.serial.toLowerCase() === serialCandidate.toLowerCase()) || null
      : null;
  const serialEvents = detail && serialCandidate ? eventsForSerial(detail.events, serialCandidate) : [];
  const serialView =
    Boolean(detail && p && serialCandidate && !hasOtherFilters) &&
    (serialUnit !== null || serialEvents.length > 0);
  const displaySerial = serialUnit?.serial || serialCandidate;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Product History"
        breadcrumb={[{ label: 'Admin', href: '/admin' }, { label: 'Product History' }]}
      />
      <p className="text-[13px] text-slate-500 dark:text-slate-400 -mt-3">
        Advanced search: product name, SKU, model or serial number. Shows where and when it was
        purchased, sold to which customer or house, transferred and serviced.
      </p>

      <form method="get" action="/admin/product-history" className="flex items-center gap-2 flex-wrap">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Search name, SKU, model or serial number…"
          className={`${inputCls} w-96 max-w-full`}
          autoFocus={!detail}
        />
        <button type="submit" className="px-4 py-1.5 rounded-lg bg-brand-600 text-white text-[13px] font-semibold">
          Search
        </button>
        {(q || detail) && (
          <Link href="/admin/product-history" className="text-[13px] text-slate-500 hover:underline">
            Clear
          </Link>
        )}
      </form>

      {q && !detail && (
        <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <th className="px-4 py-3 font-semibold">Product</th>
                <th className="px-4 py-3 font-semibold">Matched serial</th>
                <th className="px-4 py-3 font-semibold text-right">Stock</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {matches.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                    No product or serial matches “{q}”.
                  </td>
                </tr>
              ) : (
                matches.map((m) => (
                  <tr key={m.id} className="border-b border-slate-100 dark:border-slate-800/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 dark:text-white">{m.name}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {m.sku ? `SKU: ${m.sku}` : 'No SKU'}
                        {m.model ? ` · Model: ${m.model}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-200">{m.matchedSerial || '—'}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{m.stockQty}</td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/admin/product-history?productId=${m.id}${m.matchedSerial ? `&serial=${encodeURIComponent(m.matchedSerial)}` : ''}`}
                        className="text-brand-600 dark:text-brand-400 font-semibold hover:underline"
                      >
                        {m.matchedSerial && m.matchedSerial.toLowerCase() === q.toLowerCase()
                          ? 'View serial history'
                          : 'View history'}
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {serialView && detail && p && (
        <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex gap-4 flex-wrap items-start">
            {p.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.image} alt="" className="h-14 w-14 object-contain rounded border border-slate-100 dark:border-slate-800 bg-white" />
            )}
            <div className="min-w-0 flex-1">
              <div className="font-bold text-slate-900 dark:text-white">{p.name}</div>
              <div className="text-[13px] text-slate-600 dark:text-slate-300 mt-0.5">
                Serial: <b className="font-mono">{displaySerial}</b>
                {' · '}Status: <b>{serialUnit?.status || 'not in serial registry'}</b>
                {serialUnit?.branchName ? ` · Branch: ${serialUnit.branchName}` : ''}
                {serialUnit?.soldAt ? ` · Sold ${fmtDate(serialUnit.soldAt)}` : ''}
              </div>
              <div className="text-[13px] mt-1">
                <Link
                  href={`/admin/product-history?productId=${p.id}`}
                  className="text-brand-600 dark:text-brand-400 font-semibold hover:underline"
                >
                  View full product history
                </Link>
              </div>
            </div>
          </div>
          <SerialTimeline events={serialEvents} />
          {detail.warnings.length > 0 && (
            <p className="px-4 pb-3 text-xs text-amber-700 dark:text-amber-300">
              Some sources unavailable: {detail.warnings.join('; ')}
            </p>
          )}
        </div>
      )}

      {detail && p && s && !serialView && (
        <>
          <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <div className="flex gap-4 flex-wrap">
              {p.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.image} alt="" className="h-16 w-16 object-contain rounded border border-slate-100 dark:border-slate-800 bg-white" />
              )}
              <div className="min-w-0">
                <div className="font-bold text-slate-900 dark:text-white">{p.name}</div>
                <div className="text-[13px] text-slate-500 dark:text-slate-400">
                  {p.sku ? `SKU: ${p.sku} · ` : ''}
                  {p.model ? `Model: ${p.model} · ` : ''}
                  {p.brandName || ''}{p.categoryName ? ` · ${p.categoryName}` : ''}
                </div>
                <div className="text-[13px] text-slate-600 dark:text-slate-300 mt-1">
                  Website: <b>{p.websiteStatus}</b> ({p.synced ? 'synced with website' : `not synced, manual: ${p.manualStatus || '—'}${p.customStockQty !== null ? `, custom qty ${p.customStockQty}` : ''}`})
                  {' · '}Price {formatTaka(p.sellingPrice)} · Cost {formatTaka(p.purchaseCost)}
                  {' · '}Views {p.viewsCount.toLocaleString()} · Sales count {p.salesCount}
                </div>
                <div className="text-[13px] mt-1 flex gap-4">
                  <Link href={`/admin/products/${p.id}/edit`} className="text-brand-600 dark:text-brand-400 font-semibold hover:underline">Edit product</Link>
                  {p.slug && (
                    <Link href={`/${p.slug}`} className="text-brand-600 dark:text-brand-400 font-semibold hover:underline">View on website</Link>
                  )}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-4 text-[13px]">
              <div>
                <div className={labelCls}>Current stock by branch</div>
                {detail.stockByBranch.length === 0 ? (
                  <div className="mt-1 text-slate-500">No inventory rows</div>
                ) : (
                  detail.stockByBranch.map((b) => (
                    <div key={b.branchId} className="mt-1 text-slate-700 dark:text-slate-200">
                      {b.branchName}: <b className="tabular-nums">{b.available}</b> available
                      {b.reserved ? ` (${b.quantity} total, ${b.reserved} reserved)` : ''}
                    </div>
                  ))
                )}
              </div>
              <div>
                <div className={labelCls}>Purchased</div>
                <div className="mt-1 text-slate-700 dark:text-slate-200">
                  {s.purchasedQty} pc · {formatTaka(s.purchasedValue)}
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  House due {formatTaka(Math.max(0, s.houseDue))}
                </div>
              </div>
              <div>
                <div className={labelCls}>Sold</div>
                <div className="mt-1 text-slate-700 dark:text-slate-200">
                  {s.soldQty} pc · {formatTaka(s.soldValue)}
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Profit {formatTaka(s.profit)} ({s.profitKnownSales} sales with cost)
                  {s.customerDue > 0 ? ` · Customer due ${formatTaka(s.customerDue)}` : ''}
                </div>
              </div>
              <div>
                <div className={labelCls}>Movement</div>
                <div className="mt-1 text-slate-700 dark:text-slate-200">
                  {s.transfers} transfers · {s.rmaCases} RMA
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  {s.firstEvent ? `${fmtDate(s.firstEvent)} → ${fmtDate(s.lastEvent)}` : 'No events yet'}
                </div>
              </div>
            </div>
            {detail.serials.length > 0 && (
              <div className="mt-4">
                <div className={labelCls}>Serial units ({detail.serials.length})</div>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {sortSerials(detail.serials).map((u) => (
                    <Link
                      key={u.serial}
                      href={`/admin/product-history?productId=${p.id}&serial=${encodeURIComponent(u.serial)}`}
                      className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      title={`${u.branchName || ''} ${u.soldAt ? `sold ${fmtDate(u.soldAt)}` : ''}`}
                    >
                      {u.serial} · {u.status}
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>

          <form method="get" action="/admin/product-history" className="flex items-end gap-2 flex-wrap">
            <input type="hidden" name="productId" value={p.id} />
            <label className="flex flex-col gap-1">
              <span className={labelCls}>Event</span>
              <select name="type" defaultValue={sp.type || 'all'} className={inputCls}>
                {HISTORY_EVENT_TYPES.map((t) => (
                  <option key={t.key} value={t.key}>{t.label}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelCls}>From</span>
              <input type="date" name="from" defaultValue={sp.from || ''} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelCls}>To</span>
              <input type="date" name="to" defaultValue={sp.to || ''} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelCls}>Branch</span>
              <select name="branchId" defaultValue={sp.branchId || ''} className={inputCls}>
                <option value="">All branches</option>
                {detail.branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelCls}>House / customer</span>
              <input type="search" name="party" defaultValue={sp.party || ''} placeholder="Name or phone" className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={labelCls}>Serial</span>
              <input type="search" name="serial" defaultValue={sp.serial || ''} placeholder="Serial number" className={inputCls} />
            </label>
            <button type="submit" className="px-4 py-1.5 rounded-lg bg-brand-600 text-white text-[13px] font-semibold">
              Filter
            </button>
            <Link href={`/admin/product-history?productId=${p.id}`} className="text-[13px] text-slate-500 hover:underline pb-1.5">
              Reset
            </Link>
          </form>

          <div className="bg-white dark:bg-navy-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-3 font-semibold">Date</th>
                  <th className="px-4 py-3 font-semibold">Event</th>
                  <th className="px-4 py-3 font-semibold">House / customer</th>
                  <th className="px-4 py-3 font-semibold">Branch</th>
                  <th className="px-4 py-3 font-semibold text-right">Qty</th>
                  <th className="px-4 py-3 font-semibold text-right">Money</th>
                  <th className="px-4 py-3 font-semibold">Reference</th>
                </tr>
              </thead>
              <tbody>
                {detail.events.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-slate-500 dark:text-slate-400">
                      No history events match these filters. Purchases, sales, transfers and RMA
                      for this product will appear here as they happen.
                    </td>
                  </tr>
                ) : (
                  detail.events.map((e) => <EventRow key={e.id} e={e} />)
                )}
              </tbody>
            </table>
          </div>
          {detail.warnings.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Some sources unavailable: {detail.warnings.join('; ')}
            </p>
          )}
        </>
      )}

      {!q && !detail && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-5 text-sm text-slate-500 dark:text-slate-400 bg-white dark:bg-navy-900">
          Search a product or scan/type a serial number to see its full history: purchased from
          which house or supplier, sold to which customer, branch transfers, RMA and current stock.
        </div>
      )}
    </div>
  );
}
