/**
 * SAMPLE DATA for the admin chart showcase pages.
 * Deterministic (seeded PRNG, fixed dates) — no Math.random, so server and
 * client renders agree and screenshots stay stable. Replace with real API
 * data when wiring these charts to live metrics.
 */

export const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** mulberry32 — tiny deterministic PRNG. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (n: number) => Math.round(n);

/** `count` values wandering between min..max around a gentle wave. */
export function seededSeries(
  seed: number,
  count: number,
  min: number,
  max: number
): number[] {
  const rand = rng(seed);
  const mid = (min + max) / 2;
  const amp = (max - min) / 2;
  return Array.from({ length: count }, (_, i) => {
    const wave = Math.sin((i / Math.max(count - 1, 1)) * Math.PI * 1.6 + seed) * amp * 0.55;
    return round(mid + wave + (rand() - 0.5) * amp * 0.9);
  });
}

export interface TimePoint {
  x: number;
  y: number;
}

const DAY = 24 * 60 * 60 * 1000;

/** Daily random-walk series ending 2025-12-31 (fixed, deterministic). */
export function dailySeries(seed: number, days: number, base: number, vol: number): TimePoint[] {
  const rand = rng(seed);
  const end = Date.UTC(2025, 11, 31);
  let value = base;
  return Array.from({ length: days }, (_, i) => {
    value = Math.max(base * 0.35, value + (rand() - 0.47) * vol);
    return { x: end - (days - 1 - i) * DAY, y: round(value) };
  });
}

/** Points at irregular intervals (gaps of 1–9 days). */
export function irregularSeries(seed: number, count: number, base: number, vol: number): TimePoint[] {
  const rand = rng(seed);
  let ts = Date.UTC(2025, 0, 6);
  let value = base;
  return Array.from({ length: count }, () => {
    ts += (1 + Math.floor(rand() * 9)) * DAY;
    value = Math.max(base * 0.3, value + (rand() - 0.46) * vol);
    return { x: ts, y: round(value) };
  });
}

export interface Candle {
  x: number;
  y: [number, number, number, number]; // open, high, low, close
}

/** Daily OHLC candles ending 2025-12-31. */
export function candlestickSeries(seed: number, days: number, base: number): Candle[] {
  const rand = rng(seed);
  const end = Date.UTC(2025, 11, 31);
  let close = base;
  return Array.from({ length: days }, (_, i) => {
    const open = close;
    close = Math.max(base * 0.4, open + (rand() - 0.47) * base * 0.045);
    const high = Math.max(open, close) + rand() * base * 0.018;
    const low = Math.min(open, close) - rand() * base * 0.018;
    return {
      x: end - (days - 1 - i) * DAY,
      y: [round(open), round(high), round(low), round(close)],
    };
  });
}

/** Heatmap rows: one series per weekday, one point per hour bucket. */
export function heatmapSeries(seed: number) {
  const rand = rng(seed);
  const hours = ['12a', '2a', '4a', '6a', '8a', '10a', '12p', '2p', '4p', '6p', '8p', '10p'];
  return WEEKDAYS.map((day, d) => ({
    name: day,
    data: hours.map((hour, h) => {
      const peak = Math.exp(-Math.pow(h - 7, 2) / 9) * 70;
      const weekendDip = d >= 5 ? 0.45 : 1;
      return { x: hour, y: round((peak + rand() * 28) * weekendDip) };
    }),
  }));
}
