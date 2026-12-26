import React from 'react';
import { NextResponse } from 'next/server';
import { renderToBuffer } from '@react-pdf/renderer';
import { quoteConfig } from '@/lib/quote-config';
import { getSiteName, DEFAULT_SITE_NAME } from '@/lib/site-settings';
import { settingValue, type SiteSettingsMap } from '@/lib/site';
import { query } from '@/lib/db';
import { ReportDocument, InvoiceDocument, PdfConfig } from '@/components/pdf/PdfShell';
import { StockReportDocument, type StockReportPdfData } from '@/components/pdf/StockReportDocument';
import { RmaReceiptDocument, type RmaReceiptData } from '@/components/pdf/RmaReceiptDocument';
import type { PdfReportData, PdfInvoiceData, PdfSection } from './report-types';

/**
 * Direct site_settings read for PDF/quote details (phone, website,
 * address, email, terms…). The generic getSiteSettings() helper is
 * owned elsewhere; until it lands this reads the table directly and
 * treats a missing table/key as blank — never a placeholder.
 */
export async function readPdfSiteSettings(): Promise<SiteSettingsMap> {
  try {
    const rows = await query<any[]>(`SELECT key, value FROM site_settings`);
    const map: SiteSettingsMap = {};
    for (const r of rows || []) map[String(r.key)] = String(r.value ?? '').trim();
    return map;
  } catch {
    return {};
  }
}

function parseTerms(raw: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((t) => String(t).trim()).filter(Boolean);
  } catch { /* plain text: one term per line */ }
  return raw.split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
}

/** Branded config with the live shop name, same as the quote PDF. */
export async function pdfConfig(): Promise<PdfConfig> {
  const shopName = quoteConfig.shopName || (await getSiteName().catch(() => DEFAULT_SITE_NAME));
  const settings = await readPdfSiteSettings();
  // Branch boxes in the invoice header come from the live branches table
  // (current store name/settings, never a hard-coded other shop). Order:
  // warehouse/head office, retail shops, then RMA — three boxes like the
  // reference printed invoice.
  let branches: PdfConfig['branches'];
  try {
    const rows = await query<any[]>(
      `SELECT name, code, type, address, phone FROM branches
       WHERE COALESCE(is_active, 1) = 1
       ORDER BY CASE type WHEN 'warehouse' THEN 0 WHEN 'shop' THEN 1 WHEN 'rma_center' THEN 2 ELSE 3 END, id ASC
       LIMIT 3`
    );
    branches = (rows || []).map((b) => ({
      label:
        b.type === 'warehouse'
          ? 'Head Office'
          : b.type === 'rma_center'
            ? 'RMA & Service Center'
            : 'Retail Branch',
      name: b.name || undefined,
      address: b.address || undefined,
      phone: b.phone || undefined,
    }));
  } catch {
    branches = undefined;
  }
  // Shop details from site_settings; address/phone fall back to the
  // live branches table. Anything unset stays blank and the PDF
  // shell hides it — no placeholder phone/website/address prints.
  const branchAddress = (branches || [])
    .map((b) => b.address)
    .filter(Boolean)
    .join(' · ');
  const branchPhones = (branches || []).map((b) => b.phone).filter(Boolean) as string[];
  const phone = settingValue(settings, 'phone', 'hotline', 'contact_phone');
  const validity = Number(settingValue(settings, 'quote_validity_days'));
  return {
    ...quoteConfig,
    shopName,
    branches,
    address:
      quoteConfig.address ||
      settingValue(settings, 'address', 'contact_address', 'shop_address') ||
      branchAddress,
    phones: quoteConfig.phones.length
      ? quoteConfig.phones
      : phone
        ? [phone]
        : branchPhones.slice(0, 1),
    website: quoteConfig.website || settingValue(settings, 'website', 'site_url'),
    email: quoteConfig.email || settingValue(settings, 'email', 'contact_email'),
    terms: quoteConfig.terms.length
      ? quoteConfig.terms
      : parseTerms(settingValue(settings, 'quote_terms', 'terms')),
    paymentMethods:
      quoteConfig.paymentMethods || settingValue(settings, 'payment_methods', 'quote_payment_methods'),
    validityDays:
      Number.isFinite(validity) && validity > 0 ? Math.floor(validity) : quoteConfig.validityDays,
  };
}

export const fmtPdfDateTime = (d: Date | string) =>
  new Date(d).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Dhaka',
  });

export const fmtPdfDate = (d: Date | string) =>
  new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

function safeFilename(name: string): string {
  const clean = name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean || 'document'}.pdf`;
}

/**
 * 'attachment' (default) for POST/blob flows — the client opens the blob in
 * the browser viewer itself and only uses the filename for the popup-blocked
 * download fallback. 'inline' for plain GET links (e.g. Voucher No links
 * inside the ledger PDF) so the browser PDF viewer opens it instead of a
 * download manager intercepting it. Standing rule: PDFs open in the
 * browser viewer first.
 */
export type PdfDisposition = 'inline' | 'attachment';

async function pdfResponse(
  element: React.ReactElement,
  filename: string,
  disposition: PdfDisposition = 'attachment'
) {
  const buffer = await renderToBuffer(element as React.ReactElement<any>);
  return pdfBufferResponse(buffer, filename, {}, disposition);
}

export function pdfBufferResponse(
  buffer: Buffer,
  filename: string,
  extraHeaders: Record<string, string> = {},
  disposition: PdfDisposition = 'attachment'
) {
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="${safeFilename(filename)}"`,
      ...extraHeaders,
    },
  });
}

/** Render the standard Category & Brand Wise stock report to a buffer. */
export async function renderStockReportPdf(
  data: StockReportPdfData,
  filename: string
): Promise<{ buffer: Buffer; filename: string }> {
  const config = await pdfConfig();
  const buffer = await renderToBuffer(
    React.createElement(StockReportDocument, { data, config }) as React.ReactElement<any>
  );
  return { buffer, filename };
}

/** RMA Product Received Receipt (staff POST/blob flow, opens in viewer). */
export async function rmaReceiptPdfResponse(
  data: RmaReceiptData,
  disposition: PdfDisposition = 'attachment'
) {
  const config = await pdfConfig();
  return pdfResponse(
    React.createElement(RmaReceiptDocument, { data, config }),
    `RMA-Received-Receipt-${data.rmaNumber}`,
    disposition
  );
}

/** Render a report to a buffer (for callers that cache the result). */
export async function renderReportPdf(
  data: PdfReportData
): Promise<{ buffer: Buffer; filename: string }> {
  const config = await pdfConfig();
  const buffer = await renderToBuffer(
    React.createElement(ReportDocument, { data, config }) as React.ReactElement<any>
  );
  return { buffer, filename: data.filename || data.title };
}

export async function reportPdfResponse(
  data: PdfReportData,
  disposition: PdfDisposition = 'attachment'
) {
  const config = await pdfConfig();
  return pdfResponse(
    React.createElement(ReportDocument, { data, config }),
    data.filename || data.title,
    disposition
  );
}

export async function invoicePdfResponse(
  data: PdfInvoiceData,
  disposition: PdfDisposition = 'attachment'
) {
  const config = await pdfConfig();
  return pdfResponse(
    React.createElement(InvoiceDocument, { data, config }),
    data.filename || `${data.title}-${data.docNumber}`,
    disposition
  );
}

const MAX_SECTIONS = 6;
const MAX_ROWS = 2000;
const MAX_COLS = 14;
const MAX_CELL = 400;

const str = (v: unknown, max = MAX_CELL) => String(v ?? '').slice(0, max);

/**
 * Validate + cap a client-sent generic report so the public calculator
 * endpoint can't be used to render unbounded documents.
 * Returns null when the payload is unusable.
 */
export function sanitizeReport(body: any): PdfReportData | null {
  if (!body || typeof body !== 'object') return null;
  const title = str(body.title, 120).trim();
  if (!title) return null;
  const rawSections = Array.isArray(body.sections) ? body.sections.slice(0, MAX_SECTIONS) : [];
  const sections: PdfSection[] = [];
  let rowBudget = MAX_ROWS;
  for (const raw of rawSections) {
    const columns = (Array.isArray(raw?.columns) ? raw.columns : [])
      .slice(0, MAX_COLS)
      .map((c: any) => ({
        label: str(c?.label, 60),
        align: ['left', 'center', 'right'].includes(c?.align) ? c.align : undefined,
        width: Math.min(6, Math.max(0.2, Number(c?.width) || 1)),
      }));
    if (!columns.length) continue;
    const rows = (Array.isArray(raw?.rows) ? raw.rows : [])
      .slice(0, rowBudget)
      .map((r: any) =>
        columns.map((_c: unknown, i: number) => str(Array.isArray(r) ? r[i] : ''))
      );
    rowBudget -= rows.length;
    sections.push({
      heading: raw?.heading ? str(raw.heading, 120) : undefined,
      columns,
      rows,
      totalsRow: Array.isArray(raw?.totalsRow)
        ? columns.map((_c: unknown, i: number) => str(raw.totalsRow[i]))
        : undefined,
      emptyText: raw?.emptyText ? str(raw.emptyText, 160) : undefined,
    });
  }
  if (!sections.length) return null;
  return {
    title,
    subtitle: body.subtitle ? str(body.subtitle, 200) : undefined,
    meta: (Array.isArray(body.meta) ? body.meta : [])
      .slice(0, 8)
      .map((m: any) => ({ label: str(m?.label, 40), value: str(m?.value, 120) })),
    infoTitle: body.infoTitle ? str(body.infoTitle, 60) : undefined,
    infoLines: (Array.isArray(body.infoLines) ? body.infoLines : [])
      .slice(0, 8)
      .map((l: any) => str(l, 200)),
    sections,
    totals: (Array.isArray(body.totals) ? body.totals : [])
      .slice(0, 10)
      .map((t: any) => ({
        label: str(t?.label, 60),
        value: str(t?.value, 60),
        bold: !!t?.bold,
        green: !!t?.green,
      })),
    amountInWords: body.amountInWords ? str(body.amountInWords, 200) : undefined,
    notes: (Array.isArray(body.notes) ? body.notes : [])
      .slice(0, 10)
      .map((n: any) => str(n, 300)),
    signatures: (Array.isArray(body.signatures) ? body.signatures : [])
      .slice(0, 4)
      .map((n: any) => str(n, 60)),
    landscape: !!body.landscape,
    filename: body.filename ? str(body.filename, 120) : undefined,
  };
}

// Simple in-memory rate limit for the public generic report endpoint.
const hits = new Map<string, number[]>();
export function pdfRateLimited(ip: string, limit = 30): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > limit;
}
