/**
 * Shared shapes for every PDF document in the store (reports, invoices,
 * challans, calculator sheets). Client pages send these as JSON to the
 * /api/pdf/* routes; the server renders them with the branded shell in
 * src/components/pdf/PdfShell.tsx.
 */

export interface PdfMetaLine {
  label: string;
  value: string;
}

export interface PdfColumn {
  label: string;
  align?: 'left' | 'center' | 'right';
  /** Relative width weight (default 1). */
  width?: number;
}

/** A report cell: plain text, or a clickable link (server-generated only —
 *  sanitizeReport strips client-supplied cells back to plain strings). */
export type PdfCell = string | { text: string; href: string };

export interface PdfSection {
  heading?: string;
  /** Suppress the automatic "- N Record(s)" suffix on the heading
   *  (summary sections whose rows are not records). */
  hideHeadingCount?: boolean;
  columns: PdfColumn[];
  rows: PdfCell[][];
  /** Row indexes rendered bold (e.g. an opening-balance row). */
  boldRowIndexes?: number[];
  /** Optional footer row (same length as columns), rendered bold. */
  totalsRow?: string[];
  /** Small note line printed under the table. */
  note?: string;
  /** Keep heading + table on one page (short summary sections). */
  keepTogether?: boolean;
  emptyText?: string;
  /** Start this section on a new page, repeating the full report header. */
  pageBreakBefore?: boolean;
}

export interface PdfTotalLine {
  label: string;
  value: string;
  bold?: boolean;
  green?: boolean;
}

/** Generic tabular report (sales report, EMI schedule, UPS load sheet…). */
export interface PdfReportData {
  title: string;
  subtitle?: string;
  /** Right-aligned meta block under the header. */
  meta?: PdfMetaLine[];
  /** Meta block alignment in the header title box (default centered,
   *  photo format; 'left' for label : value party details). */
  metaAlign?: 'center' | 'left';
  /** Hide the automatic "As On …" line in the header title box (when
   *  the meta already carries a From–To period). */
  hideAsOn?: boolean;
  /** Left info box lines (customer / party / route…). */
  infoLines?: string[];
  infoTitle?: string;
  sections: PdfSection[];
  totals?: PdfTotalLine[];
  amountInWords?: string;
  notes?: string[];
  /** Signature captions rendered as blank lines, e.g. ['Received By', 'For Bytex']. */
  signatures?: string[];
  landscape?: boolean;
  filename?: string;
  /** Staff name for the photo footer 'By :' (server-set, never client). */
  printedBy?: string;
}

export interface PdfInvoiceItem {
  name: string;
  detail?: string;
  sku?: string;
  warranty?: string;
  serials?: string[];
  qty: number;
  unit?: string;
  unitPrice: number;
  discount?: number;
  total: number;
  /** Display overrides for quotation lines (e.g. Price on request / TBA). */
  unitPriceLabel?: string;
  totalLabel?: string;
}

export interface PdfInvoiceParty {
  name?: string;
  contact?: string;
  address?: string;
  salesPerson?: string;
}

/** Invoice / receipt document (customer invoice, POS receipt, partner invoice). */
export interface PdfInvoiceData {
  title: string;
  docNumber: string;
  date: string;
  customerTitle?: string;
  customerLines: string[];
  party?: PdfInvoiceParty;
  status?: string;
  approvedBy?: string;
  billedBy?: string;
  challanNo?: string;
  salesMode?: string;
  printedBy?: string;
  hideMoney?: boolean;
  meta?: PdfMetaLine[];
  items: PdfInvoiceItem[];
  totals: PdfTotalLine[];
  amountInWords?: string;
  notes?: string[];
  signatures?: string[];
  filename?: string;
}
