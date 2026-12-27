/**
 * PC Builder PDF quote — structural defaults only.
 *
 * Shop details (name, address, phone, website, email, terms, payment
 * methods) come from Admin → Site Settings / the branches table at
 * request time (see src/lib/pdf/server.ts pdfConfig); they are blank
 * here so nothing invented or placeholder ever prints. Set a value
 * here only as an explicit override.
 */
export interface QuoteConfig {
  /** Override shop name. Empty = use site name from settings. */
  shopName: string;
  /** Big logo text on the left of the header. Empty = shop name. */
  logoText: string;
  /** Optional logo image path/URL (PNG/JPG). Empty = text logo. */
  logoPath: string;
  address: string;
  phones: string[];
  website: string;
  email: string;
  /** Brand accent (the only colour in the PDF). */
  brandGreen: string;
  /** Quote number prefix, e.g. PIT-20261221-0001. */
  quotePrefix: string;
  /** Download filename prefix. Empty = derived from shop name. */
  fileNamePrefix: string;
  validityDays: number;
  /** Show unselected components as muted "Not selected" rows. */
  showUnselected: boolean;
  terms: string[];
  paymentMethods: string;
  footerNote: string;
}

export const quoteConfig: QuoteConfig = {
  shopName: '',
  logoText: '',
  logoPath: '',
  address: '',
  phones: [],
  website: '',
  email: '',
  brandGreen: '#16a34a',
  quotePrefix: '', // blank = derived from the shop name at request time
  fileNamePrefix: '',
  validityDays: 3,
  showUnselected: false,
  terms: [], // from site_settings quote_terms (one term per line)
  paymentMethods: '', // from site_settings payment_methods
  footerNote: 'Thank you for choosing us.',
};

export interface QuoteItem {
  component: string;
  productName: string | null; // null = not selected
  unitPrice: number | null; // null/0 = price on request
  qty: number;
  sku?: string;
  warranty?: string;
}

export interface QuoteData {
  quoteNumber: string;
  date: string; // display string
  validUntil: string;
  customer?: { name?: string; phone?: string; email?: string };
  items: QuoteItem[];
  discount?: number;
  delivery?: number;
  compatibilityNote?: string;
  config: QuoteConfig & { shopName: string };
}

export function quoteTotals(items: QuoteItem[], discount = 0, delivery = 0) {
  const subtotal = items.reduce(
    (sum, i) => sum + (i.unitPrice && i.unitPrice > 0 ? i.unitPrice * i.qty : 0),
    0
  );
  const grandTotal = Math.max(0, subtotal - (discount || 0) + (delivery || 0));
  return { subtotal, grandTotal };
}

// Single implementation lives in lib/pricing; re-exported for quote/PDF callers.
export { formatTaka } from './pricing';
import { currencyName } from './format';

/** South Asian (lakh/crore) amount in words with the configured currency name, e.g. "Five Thousand Five Hundred Taka Only" by default. */
export function amountInWords(num: number): string {
  const n = Math.floor(Math.abs(num));
  if (n === 0) return `Zero ${currencyName()} Only`;
  const units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x: number) => (x < 20 ? units[x] : tens[Math.floor(x / 10)] + (x % 10 ? ' ' + units[x % 10] : ''));
  const three = (x: number) =>
    ((x >= 100 ? units[Math.floor(x / 100)] + ' Hundred ' : '') + (x % 100 ? two(x % 100) : '')).trim();
  let words = '';
  const crore = Math.floor(n / 10000000);
  const lakh = Math.floor((n % 10000000) / 100000);
  const thousand = Math.floor((n % 100000) / 1000);
  const rest = n % 1000;
  if (crore) words += three(crore) + ' Crore ';
  if (lakh) words += two(lakh) + ' Lakh ';
  if (thousand) words += two(thousand) + ' Thousand ';
  if (rest) words += three(rest) + ' ';
  return `${words.trim()} ${currencyName()} Only`;
}
