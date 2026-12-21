'use client';

/**
 * Recent orders table — REAL rows only (never fabricates orders).
 * Client-side search, sortable amount/date/status columns, 5 rows per page.
 */

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Search,
  ShoppingCart,
} from 'lucide-react';
import type { RecentOrder } from './types';
import {
  formatBDT,
  formatDateTimeShort,
  initialsOf,
  tintForName,
  toNumber,
} from './format';

const PAGE_SIZE = 5;

type SortKey = 'date' | 'amount' | 'status';
type SortDir = 'asc' | 'desc';

function statusTint(status: string): { bg: string; fg: string } {
  const s = status.toLowerCase();
  if (/(delivered|completed|paid|confirmed)/.test(s))
    return { bg: 'var(--pa-success-soft)', fg: 'var(--pa-success)' };
  if (/(cancel|refund|failed|returned)/.test(s))
    return { bg: 'var(--pa-danger-soft)', fg: 'var(--pa-danger)' };
  if (/(pending|processing|on.?hold)/.test(s))
    return { bg: 'var(--pa-warning-soft)', fg: 'var(--pa-warning)' };
  if (/(shipped|dispatched|out for)/.test(s))
    return { bg: 'var(--pa-info-soft)', fg: 'var(--pa-info)' };
  return { bg: 'var(--pa-surface-2)', fg: 'var(--pa-text-2)' };
}

function prettyStatus(status: string): string {
  return status.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function RecentOrdersTable({ orders }: { orders: RecentOrder[] }) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = q
      ? orders.filter((o) =>
          [
            o.order_number,
            o.customer_name ?? '',
            o.branch_name ?? '',
            o.order_status,
            o.payment_status ?? '',
            o.payment_method ?? '',
          ]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : [...orders];

    const dir = sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (sortKey === 'amount')
        return (toNumber(a.total_amount) - toNumber(b.total_amount)) * dir;
      if (sortKey === 'status')
        return a.order_status.localeCompare(b.order_status) * dir;
      return (
        (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()) * dir
      );
    });
    return rows;
  }, [orders, query, sortKey, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const from = filtered.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const to = Math.min(safePage * PAGE_SIZE, filtered.length);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'status' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const sortHeader = (label: string, key: SortKey, alignRight = false) => {
    const active = sortKey === key;
    return (
      <button
        type="button"
        onClick={() => toggleSort(key)}
        className={`paces-focus inline-flex items-center gap-1 uppercase tracking-wider ${
          alignRight ? 'flex-row-reverse' : ''
        }`}
        style={{ color: active ? 'var(--pa-primary)' : undefined }}
        aria-label={`Sort by ${label}`}
      >
        {label}
        {active ? (
          sortDir === 'asc' ? (
            <ArrowUp className="h-3 w-3" />
          ) : (
            <ArrowDown className="h-3 w-3" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 opacity-50" />
        )}
      </button>
    );
  };

  const thClass = 'px-4 py-3 text-[11px] font-semibold';
  const thStyle: React.CSSProperties = { color: 'var(--pa-text-muted)' };

  return (
    <div className="paces-card h-full">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-5">
        <div className="flex items-center gap-2">
          <h3 className="paces-card-title">Recent Orders</h3>
          <span
            className="paces-badge paces-tabular"
            style={{ background: 'var(--pa-primary-soft)', color: 'var(--pa-primary)' }}
          >
            {orders.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <label className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--pa-text-muted)' }}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search orders…"
              aria-label="Search recent orders"
              className="paces-input w-48 py-1.5 pl-8 pr-3 text-[13px] sm:w-56"
            />
          </label>
          <Link
            href="/admin/orders"
            className="paces-focus text-[13px] font-semibold hover:underline"
            style={{ color: 'var(--pa-primary)' }}
          >
            View all
          </Link>
        </div>
      </div>

      {orders.length === 0 ? (
        <div className="px-5 pb-10 pt-4 text-center">
          <ShoppingCart
            className="mx-auto h-8 w-8"
            style={{ color: 'var(--pa-text-muted)' }}
          />
          <p className="mt-2 text-sm font-medium" style={{ color: 'var(--pa-text)' }}>
            No orders yet
          </p>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--pa-text-muted)' }}>
            New orders will appear here as they come in.
          </p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-[13px]">
              <thead>
                <tr
                  className="border-y"
                  style={{
                    borderColor: 'var(--pa-border)',
                    background: 'var(--pa-surface-2)',
                  }}
                >
                  <th className={thClass} style={thStyle} aria-sort={sortKey === 'date' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {sortHeader('Order', 'date')}
                  </th>
                  <th className={`${thClass} uppercase tracking-wider`} style={thStyle}>
                    Customer
                  </th>
                  <th className={`${thClass} uppercase tracking-wider`} style={thStyle}>
                    Payment
                  </th>
                  <th className={thClass} style={thStyle} aria-sort={sortKey === 'status' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {sortHeader('Status', 'status')}
                  </th>
                  <th className={`${thClass} text-right`} style={thStyle} aria-sort={sortKey === 'amount' ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {sortHeader('Amount', 'amount', true)}
                  </th>
                  <th className={thClass} style={thStyle}>
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((order) => {
                  const customer = order.customer_name?.trim() || 'Walk-in / Online';
                  const tint = tintForName(customer);
                  const pill = statusTint(order.order_status);
                  return (
                    <tr
                      key={order.id}
                      className="border-b transition-colors last:border-b-0 hover:bg-[var(--pa-surface-2)]"
                      style={{ borderColor: 'var(--pa-border)' }}
                    >
                      <td className="px-4 py-3">
                        <span
                          className="font-mono text-xs font-bold"
                          style={{ color: 'var(--pa-primary)' }}
                        >
                          {order.order_number}
                        </span>
                        <span
                          className="block text-[11px]"
                          style={{ color: 'var(--pa-text-muted)' }}
                        >
                          {formatDateTimeShort(order.created_at)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
                            style={{ background: tint.bg, color: tint.fg }}
                            aria-hidden="true"
                          >
                            {initialsOf(customer)}
                          </span>
                          <span className="min-w-0">
                            <span
                              className="block max-w-[160px] truncate font-medium"
                              style={{ color: 'var(--pa-text)' }}
                              title={customer}
                            >
                              {customer}
                            </span>
                            {order.branch_name ? (
                              <span
                                className="block max-w-[160px] truncate text-[11px]"
                                style={{ color: 'var(--pa-text-muted)' }}
                              >
                                {order.branch_name}
                              </span>
                            ) : null}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className="paces-badge uppercase"
                          style={{
                            background: 'var(--pa-surface-2)',
                            color: 'var(--pa-text-2)',
                          }}
                        >
                          {order.payment_method || '—'}
                        </span>
                        {order.payment_status ? (
                          <span
                            className="mt-0.5 block text-[11px] capitalize"
                            style={{ color: 'var(--pa-text-muted)' }}
                          >
                            {prettyStatus(order.payment_status)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className="paces-badge"
                          style={{ background: pill.bg, color: pill.fg }}
                        >
                          {prettyStatus(order.order_status)}
                        </span>
                      </td>
                      <td
                        className="paces-tabular px-4 py-3 text-right font-bold"
                        style={{ color: 'var(--pa-text)' }}
                      >
                        {formatBDT(order.total_amount)}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <Link
                          href="/admin/orders"
                          aria-label={`Open order ${order.order_number} in orders`}
                          className="paces-focus inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-[var(--pa-primary-soft)]"
                          style={{ color: 'var(--pa-text-muted)' }}
                        >
                          <ArrowUpRight className="h-4 w-4" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
                {pageRows.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-[13px]"
                      style={{ color: 'var(--pa-text-muted)' }}
                    >
                      No orders match “{query}”.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3 text-xs"
            style={{ borderColor: 'var(--pa-border)', color: 'var(--pa-text-muted)' }}
          >
            <span className="paces-tabular">
              Showing {from}–{to} of {filtered.length} orders
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                aria-label="Previous page"
                className="paces-focus flex h-7 w-7 items-center justify-center disabled:opacity-40"
                style={{
                  border: '1px solid var(--pa-border)',
                  borderRadius: 'var(--pa-radius-control)',
                  color: 'var(--pa-text-2)',
                }}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              {Array.from({ length: pageCount }, (_, i) => i + 1).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPage(p)}
                  aria-current={p === safePage ? 'page' : undefined}
                  className="paces-focus paces-tabular h-7 min-w-7 px-1.5 font-semibold"
                  style={{
                    border: '1px solid var(--pa-border)',
                    borderRadius: 'var(--pa-radius-control)',
                    background: p === safePage ? 'var(--pa-primary)' : 'transparent',
                    color: p === safePage ? 'var(--pa-on-primary)' : 'var(--pa-text-2)',
                  }}
                >
                  {p}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={safePage >= pageCount}
                aria-label="Next page"
                className="paces-focus flex h-7 w-7 items-center justify-center disabled:opacity-40"
                style={{
                  border: '1px solid var(--pa-border)',
                  borderRadius: 'var(--pa-radius-control)',
                  color: 'var(--pa-text-2)',
                }}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
