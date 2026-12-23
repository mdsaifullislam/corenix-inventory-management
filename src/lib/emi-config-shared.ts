import { calculateEmiCharges, type EmiScheme } from './emi';

/**
 * EMI calculator configuration shared by the storefront calculator, the
 * public/admin APIs and the admin settings page. Pure module (no DB
 * imports) so the client bundle and the unit tests can use it directly.
 * The server-side storage lives in emi-config.ts.
 */

export interface EmiBankConfig {
  id: string;
  name: string;
  shortName: string;
  /** Card types accepted, shown in the PDF plan (may be empty). */
  cards: string;
  maxTenure: number;
  /** One-time processing fee, percent of financed principal. */
  feePercent: number;
  /** Default annual interest rate percent (ignored for 0% scheme). */
  interestRatePercent: number;
  scheme: EmiScheme;
  /**
   * EMI charge percent per tenure in months (key = months, e.g. "12").
   * This is what the calculator table uses: charge = amount * %,
   * overall = amount + charge. feePercent / interestRatePercent /
   * scheme are legacy fields kept for stored-config compatibility and
   * are NOT added on top (no double counting).
   */
  charges: Record<string, number>;
  enabled: boolean;
  sortOrder: number;
}

export interface EmiSettings {
  enabled: boolean;
  /** Minimum product price (taka) for EMI to be offered. */
  minPrice: number;
  defaultTenure: number;
  allowedTenures: number[];
  disclaimer: string;
}

export interface EmiConfig {
  settings: EmiSettings;
  banks: EmiBankConfig[];
}

/** Default charge % per tenure (months), editable per bank in admin. */
export const DEFAULT_EMI_CHARGES: Record<string, number> = {
  '3': 5.2,
  '6': 6.85,
  '9': 9.14,
  '12': 11.52,
  '18': 15.31,
  '24': 20.76,
  '30': 22.21,
  '36': 26.76,
};

export const DEFAULT_EMI_DISCLAIMER =
  'Estimate only — subject to bank approval and card eligibility.';

/**
 * Seed config: exactly the banks/tenures/fees that were hardcoded in the
 * calculator before it became admin-customizable (all 0% EMI, no fee).
 */
export const DEFAULT_EMI_CONFIG: EmiConfig = {
  settings: {
    enabled: true,
    minPrice: 5000,
    defaultTenure: 12,
    allowedTenures: [3, 6, 9, 12, 18, 24, 30, 36],
    disclaimer: DEFAULT_EMI_DISCLAIMER,
  },
  banks: ([
    { id: 'city-amex', name: 'City Bank PLC', shortName: 'City Amex / Visa', cards: 'American Express & City Visa/Mastercard', maxTenure: 36, feePercent: 0, interestRatePercent: 0, scheme: 'zero_percent', enabled: true, sortOrder: 0 },
    { id: 'brac', name: 'BRAC Bank PLC', shortName: 'BRAC Bank', cards: 'Visa, Mastercard & Diners Club', maxTenure: 24, feePercent: 0, interestRatePercent: 0, scheme: 'zero_percent', enabled: true, sortOrder: 1 },
    { id: 'ebl', name: 'Eastern Bank PLC (EBL)', shortName: 'Eastern Bank', cards: 'EBL Visa & Mastercard (0% Zip EMI)', maxTenure: 24, feePercent: 0, interestRatePercent: 0, scheme: 'zero_percent', enabled: true, sortOrder: 2 },
    { id: 'scb', name: 'Standard Chartered Bank', shortName: 'SCB (Kuch Bhi EMI)', cards: 'Standard Chartered Credit Cards', maxTenure: 24, feePercent: 0, interestRatePercent: 0, scheme: 'zero_percent', enabled: true, sortOrder: 3 },
    { id: 'dbbl', name: 'Dutch-Bangla Bank (DBBL)', shortName: 'DBBL Nexus / Visa', cards: 'DBBL Credit Cards', maxTenure: 12, feePercent: 0, interestRatePercent: 0, scheme: 'zero_percent', enabled: true, sortOrder: 4 },
    { id: 'prime', name: 'Prime Bank PLC', shortName: 'Prime Bank', cards: 'Prime Bank Credit Cards', maxTenure: 18, feePercent: 0, interestRatePercent: 0, scheme: 'zero_percent', enabled: true, sortOrder: 5 },
    { id: 'mtb', name: 'Mutual Trust Bank (MTB)', shortName: 'MTB Card', cards: 'MTB Credit Cards', maxTenure: 24, feePercent: 0, interestRatePercent: 0, scheme: 'zero_percent', enabled: true, sortOrder: 6 },
    { id: 'dhaka-bank', name: 'Dhaka Bank PLC', shortName: 'Dhaka Bank', cards: 'Dhaka Bank Cards', maxTenure: 18, feePercent: 0, interestRatePercent: 0, scheme: 'zero_percent', enabled: true, sortOrder: 7 },
  ] as Omit<EmiBankConfig, 'charges'>[]).map((b) => ({
    ...b,
    charges: { ...DEFAULT_EMI_CHARGES },
  })),
};

export function cloneDefaultEmiConfig(): EmiConfig {
  return JSON.parse(JSON.stringify(DEFAULT_EMI_CONFIG)) as EmiConfig;
}

const SCHEMES: EmiScheme[] = ['zero_percent', 'reducing_balance', 'flat_rate'];

function fail(message: string): never {
  throw new Error(message);
}

function asRecord(value: unknown, label: string): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${label} must be an object.`);
  }
  return value as Record<string, any>;
}

function cleanText(value: unknown, label: string, max: number, required = false): string {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (required && !text) fail(`${label} is required.`);
  if (text.length > max) fail(`${label} must be ${max} characters or less.`);
  return text;
}

function cleanNumber(
  value: unknown,
  label: string,
  min: number,
  max: number,
  integer = false
): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) fail(`${label} must be a number.`);
  if (integer && !Number.isInteger(num)) fail(`${label} must be a whole number.`);
  if (num < min || num > max) fail(`${label} must be between ${min} and ${max}.`);
  return num;
}

function slugifyId(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'bank';
}

/**
 * Normalize a bank's per-tenure charge percents. Missing/invalid shape
 * (legacy saved config) fills the defaults; provided values are kept
 * (validated 0-100), and any allowed tenure without a value falls back
 * to the default percent for that tenure, else 0.
 */
function cleanCharges(
  value: unknown,
  bankName: string,
  allowedTenures: number[]
): Record<string, number> {
  const charges: Record<string, number> = { ...DEFAULT_EMI_CHARGES };
  if (value !== undefined && value !== null) {
    const raw = asRecord(value, `Bank "${bankName}" charges`);
    for (const [key, v] of Object.entries(raw)) {
      const months = cleanNumber(key, `Bank "${bankName}" charge tenure`, 1, 60, true);
      charges[String(months)] = cleanNumber(
        v,
        `Bank "${bankName}" charge % for ${months} months`,
        0,
        100
      );
    }
  }
  for (const months of allowedTenures) {
    if (!(String(months) in charges)) charges[String(months)] = 0;
  }
  return charges;
}

/**
 * Validate + normalize an EMI config from the admin API / stored JSON.
 * Throws Error with a human-readable message on the first problem.
 * Banks come back sorted by sortOrder with sortOrder renumbered 0..n-1.
 */
export function validateEmiConfig(input: unknown): EmiConfig {
  const root = asRecord(input, 'EMI config');
  const rawSettings = asRecord(root.settings ?? {}, 'EMI settings');

  const allowedRaw = rawSettings.allowedTenures;
  if (!Array.isArray(allowedRaw) || allowedRaw.length === 0 || allowedRaw.length > 20) {
    fail('Allowed tenures must be a list of 1 to 20 values.');
  }
  let allowedTenures = [
    ...new Set(
      allowedRaw.map((v, i) => cleanNumber(v, `Allowed tenure #${i + 1}`, 1, 60, true))
    ),
  ].sort((a, b) => a - b);

  // Migration: configs saved before per-tenure charges existed used the
  // old default tenure list without 30 months. If the list is exactly
  // that old default and no bank carries charges yet, add 30 so the
  // charge table matches the standard rows. Customized lists are
  // left untouched.
  const rawBanksForMigration = Array.isArray(root.banks) ? root.banks : [];
  const isLegacyConfig = rawBanksForMigration.some(
    (b: any) => !b || typeof b !== 'object' || !('charges' in b)
  );
  if (
    isLegacyConfig &&
    JSON.stringify(allowedTenures) === JSON.stringify([3, 6, 9, 12, 18, 24, 36])
  ) {
    allowedTenures = [3, 6, 9, 12, 18, 24, 30, 36];
  }

  const settings: EmiSettings = {
    enabled: rawSettings.enabled !== false,
    minPrice: cleanNumber(rawSettings.minPrice ?? 0, 'Minimum EMI price', 0, 100_000_000),
    defaultTenure: cleanNumber(rawSettings.defaultTenure ?? 12, 'Default tenure', 1, 60, true),
    allowedTenures,
    disclaimer: cleanText(rawSettings.disclaimer ?? '', 'Disclaimer', 500),
  };
  if (!allowedTenures.includes(settings.defaultTenure)) {
    fail('Default tenure must be one of the allowed tenures.');
  }

  if (!Array.isArray(root.banks) || root.banks.length === 0 || root.banks.length > 50) {
    fail('Banks must be a list of 1 to 50 entries.');
  }

  const usedIds = new Set<string>();
  const banks: EmiBankConfig[] = root.banks.map((raw: unknown, i: number) => {
    const b = asRecord(raw, `Bank #${i + 1}`);
    const name = cleanText(b.name, `Bank #${i + 1} name`, 120, true);
    let id = cleanText(b.id ?? '', `Bank "${name}" id`, 60);
    if (!id) id = slugifyId(name);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      fail(`Bank "${name}" id may only contain lowercase letters, numbers and hyphens.`);
    }
    if (usedIds.has(id)) {
      // Auto-created rows can collide on name; suffix instead of failing.
      let n = 2;
      while (usedIds.has(`${id}-${n}`)) n++;
      id = `${id}-${n}`;
    }
    usedIds.add(id);

    const scheme = String(b.scheme ?? 'zero_percent') as EmiScheme;
    if (!SCHEMES.includes(scheme)) {
      fail(`Bank "${name}" scheme must be 0% EMI, reducing balance or flat rate.`);
    }

    return {
      id,
      name,
      shortName: cleanText(b.shortName ?? name, `Bank "${name}" short name`, 120, true),
      cards: cleanText(b.cards ?? '', `Bank "${name}" cards`, 200),
      maxTenure: cleanNumber(b.maxTenure, `Bank "${name}" max tenure`, 1, 60, true),
      feePercent: cleanNumber(b.feePercent ?? 0, `Bank "${name}" processing fee %`, 0, 100),
      interestRatePercent: cleanNumber(
        b.interestRatePercent ?? 0,
        `Bank "${name}" interest rate %`,
        0,
        100
      ),
      scheme,
      charges: cleanCharges(b.charges, name, allowedTenures),
      enabled: b.enabled !== false,
      sortOrder: Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : i,
    };
  });

  banks.sort((a, b) => a.sortOrder - b.sortOrder);
  banks.forEach((b, i) => {
    b.sortOrder = i;
  });

  if (settings.enabled && !banks.some((b) => b.enabled)) {
    fail('Enable at least one bank, or turn the EMI calculator off.');
  }

  return { settings, banks };
}

/** Public shape: enabled banks only, in display order. */
export function publicEmiConfig(config: EmiConfig): EmiConfig {
  return {
    settings: { ...config.settings, allowedTenures: [...config.settings.allowedTenures] },
    banks: config.banks
      .filter((b) => b.enabled)
      .map((b) => ({ ...b, charges: { ...b.charges } })),
  };
}

/**
 * Storefront surface helpers — every place that mentions EMI (product
 * cards, checkout, PC Builder, header) gates/labels through these so
 * the admin settings are the single source of truth.
 */

/** EMI can be offered for this amount: on, a bank enabled, >= minimum. */
export function emiAvailable(config: EmiConfig, amount: number): boolean {
  return (
    config.settings.enabled &&
    amount > 0 &&
    amount >= config.settings.minPrice &&
    config.banks.some((b) => b.enabled)
  );
}

/**
 * True only when some enabled bank really charges 0% for at least one
 * allowed tenure within its max — the only case a surface may say
 * "0% EMI". With the seeded charge table this is false.
 */
export function hasZeroChargeEmi(config: EmiConfig): boolean {
  if (!config.settings.enabled) return false;
  return config.banks.some(
    (bank) =>
      bank.enabled &&
      config.settings.allowedTenures.some(
        (months) => months <= bank.maxTenure && (bank.charges[String(months)] ?? 0) === 0
      )
  );
}

export interface LowestEmi {
  installment: number;
  months: number;
  bankShortName: string;
  chargePercent: number;
}

/**
 * Lowest monthly installment across enabled banks / allowed tenures
 * (each capped by the bank max), using the per-tenure charges.
 * Null when EMI is unavailable for the amount.
 */
export function lowestEmiMonthly(config: EmiConfig, amount: number): LowestEmi | null {
  if (!emiAvailable(config, amount)) return null;
  let best: LowestEmi | null = null;
  for (const bank of config.banks) {
    if (!bank.enabled) continue;
    const tenures = config.settings.allowedTenures.filter((m) => m <= bank.maxTenure);
    for (const row of calculateEmiCharges(amount, tenures, bank.charges)) {
      if (!best || row.installment < best.installment) {
        best = {
          installment: row.installment,
          months: row.months,
          bankShortName: bank.shortName,
          chargePercent: row.chargePercent,
        };
      }
    }
  }
  return best;
}
