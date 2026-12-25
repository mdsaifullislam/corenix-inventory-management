/**
 * PC Builder PDF quote — the ONE place to edit shop details.
 *
 * Change shopName / address / phones / terms / validityDays here and every
 * generated quote follows. The shop name defaults to the site name from
 * Admin → Site Settings at request time (see /api/quote/pdf); set
 * `shopName` to a non-empty string to override it.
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
  address: 'Shop 1: Sector 3, Uttara Model Town, Dhaka-1230 · Shop 2: Road 27, Dhanmondi, Dhaka-1209',
  phones: ['+880 1700-000000'],
  website: 'corenix.com.bd',
  email: '',
  brandGreen: '#16a34a',
  quotePrefix: 'PIT',
  fileNamePrefix: '',
  validityDays: 3,
  showUnselected: false,
  terms: [
    'Prices may change without notice. This quote is valid until the date shown above.',
    'Warranty: official brand/importer warranty applies per component, as stated on the invoice.',
    'Prices are in BDT and include VAT where applicable.',
  ],
  paymentMethods: 'Cash, bank transfer, bKash/Nagad, and card payments are accepted.',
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

/** South Asian (lakh/crore) amount in words, e.g. "Five Thousand Five Hundred Taka Only". */
export function amountInWords(num: number): string {
  const n = Math.floor(Math.abs(num));
  if (n === 0) return 'Zero Taka Only';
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
  return words.trim() + ' Taka Only';
}
