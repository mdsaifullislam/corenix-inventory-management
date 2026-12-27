export interface FormatConfig {
  currencyCode: string;
  currencySymbol: string;
  currencyName: string;
  numberLocale: string;
  dateLocale: string;
  timeZone: string;
  language: string;
  country: string;
  taxLabel: string;
}

/** Defaults preserve the original Bangladesh behaviour exactly. */
export const DEFAULT_FORMAT: FormatConfig = {
  currencyCode: 'BDT',
  currencySymbol: '\u09f3',
  currencyName: 'Taka',
  numberLocale: 'en-IN',
  dateLocale: 'en-GB',
  timeZone: 'Asia/Dhaka',
  language: 'en',
  country: 'Bangladesh',
  taxLabel: 'VAT',
};

let active: FormatConfig = { ...DEFAULT_FORMAT };

export function setActiveFormat(c: Partial<FormatConfig>) {
  active = {
    ...active,
    ...Object.fromEntries(Object.entries(c).filter(([, v]) => v)),
  } as FormatConfig;
}

export function getActiveFormat() {
  return active;
}

export function formatConfigFromSettings(s: Record<string, string>): FormatConfig {
  return {
    currencyCode: s.currency_code || DEFAULT_FORMAT.currencyCode,
    currencySymbol: s.currency_symbol || DEFAULT_FORMAT.currencySymbol,
    currencyName: s.currency_name || DEFAULT_FORMAT.currencyName,
    numberLocale: s.number_locale || DEFAULT_FORMAT.numberLocale,
    dateLocale: s.date_locale || DEFAULT_FORMAT.dateLocale,
    timeZone: s.time_zone || DEFAULT_FORMAT.timeZone,
    language: s.language || DEFAULT_FORMAT.language,
    country: s.country || DEFAULT_FORMAT.country,
    taxLabel: s.tax_label || DEFAULT_FORMAT.taxLabel,
  };
}

/** Configured currency symbol for labels such as `Amount (<symbol>)`. */
export function currencySymbol() {
  return active.currencySymbol;
}

/** Configured ISO currency code, e.g. for JSON-LD `priceCurrency`. */
export function currencyCode() {
  return active.currencyCode;
}

/** Configured currency name, e.g. for amount-in-words. */
export function currencyName() {
  return active.currencyName;
}

function grouped(absValue: number, decimals: number, locale: string): string {
  try {
    return absValue.toLocaleString(locale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  } catch {
    return absValue.toLocaleString(DEFAULT_FORMAT.numberLocale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
}

/**
 * Plain grouped number in the configured number locale (default en-IN
 * lakh/crore grouping), no currency symbol. For counts, quantities and
 * table cells whose header already carries the symbol/code.
 */
export function formatNumber(
  n: number | string | null | undefined,
  opts?: { decimals?: number; config?: FormatConfig }
): string {
  const c = opts?.config || active;
  const v = Number(n) || 0;
  const sign = v < 0 ? '-' : '';
  return `${sign}${grouped(Math.abs(v), opts?.decimals ?? 0, c.numberLocale)}`;
}

/**
 * Money in the configured currency: `<symbol> <grouped amount>`, whole
 * units by default (default: taka symbol with en-IN lakh grouping). Pass
 * { symbol: false } for plain amounts, { decimals: 2 } for ledger/PDF
 * figures that print two decimals.
 */
export function formatMoney(
  n: number | string | null | undefined,
  opts?: { symbol?: boolean; decimals?: number; config?: FormatConfig }
): string {
  const c = opts?.config || active;
  const v = Number(n) || 0;
  const sign = v < 0 ? '-' : '';
  const g = grouped(Math.abs(v), opts?.decimals ?? 0, c.numberLocale);
  return opts?.symbol === false ? `${sign}${g}` : `${sign}${c.currencySymbol} ${g}`;
}

/**
 * Date/time in the configured date locale and time zone (default en-GB,
 * Asia/Dhaka). Pass the same Intl options the call site used before
 * (day/month/year/hour/… or dateStyle/timeStyle).
 */
export function formatDate(
  v: Date | string | number,
  opts?: Intl.DateTimeFormatOptions & { config?: FormatConfig }
): string {
  const { config, ...intlOpts } = opts || {};
  const c = config || active;
  try {
    return new Intl.DateTimeFormat(c.dateLocale, {
      timeZone: c.timeZone,
      ...intlOpts,
    }).format(new Date(v));
  } catch {
    try {
      return new Intl.DateTimeFormat(DEFAULT_FORMAT.dateLocale, {
        timeZone: DEFAULT_FORMAT.timeZone,
        ...intlOpts,
      }).format(new Date(v));
    } catch {
      return new Intl.DateTimeFormat(DEFAULT_FORMAT.dateLocale, {
        timeZone: DEFAULT_FORMAT.timeZone,
      }).format(new Date(v));
    }
  }
}

export const FEATURE_KEYS = [
  'pc_builder',
  'compare',
  'wishlist',
  'reviews',
  'rma',
  'complaint',
  'emi',
  'newsletter',
  'popup',
  'visitor_analytics',
  'partner_purchasing',
  'approvals',
  'offers',
  'pos',
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export function parseFeatureToggles(raw?: string | null): Record<FeatureKey, boolean> {
  let o: any = {};
  try {
    o = JSON.parse(raw || '{}');
  } catch {}
  return Object.fromEntries(FEATURE_KEYS.map((k) => [k, o[k] !== false])) as Record<
    FeatureKey,
    boolean
  >;
}

export function featureEnabled(raw: string | null | undefined, k: FeatureKey) {
  return parseFeatureToggles(raw)[k];
}
