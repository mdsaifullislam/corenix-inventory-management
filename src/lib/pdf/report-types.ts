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

export interface PdfSection {
  heading?: string;
  columns: PdfColumn[];
  rows: string[][];
  /** Optional footer row (same length as columns), rendered bold. */
  totalsRow?: string[];
  emptyText?: string;
  /** Start this section on a new page, repeating the full report header. */
  pageBreakBefore?: boolean;
  /**
   * Per-section header overrides: when this section starts a page, the
   * repeated header shows these meta lines / subtitle instead of the
   * document-level ones (e.g. stock report: the specific category and
   * branch that page belongs to). Server-built documents only — the
   * generic client-report sanitizer strips these fields.
   */
  headerMeta?: PdfMetaLine[];
  headerSubtitle?: string;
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
}

export interface PdfInvoiceItem {
  name: string;
  detail?: string;
  warranty?: string;
  qty: number;
  unitPrice: number;
  total: number;
}

/** Invoice / receipt document (customer invoice, POS receipt, partner invoice). */
export interface PdfInvoiceData {
  title: string;
  docNumber: string;
  date: string;
  customerTitle?: string;
  customerLines: string[];
  meta?: PdfMetaLine[];
  items: PdfInvoiceItem[];
  totals: PdfTotalLine[];
  amountInWords?: string;
  notes?: string[];
  signatures?: string[];
  filename?: string;
}
