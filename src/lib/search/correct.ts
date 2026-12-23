/**
 * Vocabulary-first query correction, applied before the SQL search engine.
 * Pure (no DB imports): the engine passes in a catalogue vocabulary built
 * from brands/categories/product words; FALLBACK_VOCABULARY below keeps
 * correction working before/without the database.
 *
 * Pipeline: pre-clean -> phrase aliases -> filler/price intent ->
 * join/split spacing fixes -> per-token correction scored by weighted
 * edit distance (QWERTY neighbours cheaper, first-letter mismatch extra)
 * + Double Metaphone + phonetic skeleton + trigram similarity +
 * popularity. Above the confidence threshold a token is auto-corrected;
 * below it, candidates become did-you-mean suggestions only.
 *
 * Never corrected: valid vocabulary terms, SKUs, model numbers.
 * Model-number confusions (407O -> 4070) resolve only into a real
 * number shape, never into a different model.
 */
import { BANGLA_TERM_MAP, stemWord, stripAccents } from './normalize';
import { AMBIGUOUS_ALIASES, PHRASE_ALIASES, SYNONYM_GROUPS } from './synonyms';
import { consonantSkeleton, doubleMetaphone, phoneticKey, trigramSimilarity } from './phonetic';
import { areKeyboardNeighbours, banglaGibberishToLatin, latinGibberishToBangla } from './keyboard';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** word -> popularity weight (higher = more likely intended). */
export type Vocabulary = Map<string, number>;

const FALLBACK_BRANDS = [
  'asus', 'corsair', 'logitech', 'samsung', 'lenovo', 'kingston', 'hyperx',
  'razer', 'hp', 'dell', 'xiaomi', 'msi', 'gigabyte', 'intel', 'amd',
  'nvidia', 'apple', 'iphone', 'playstation', 'microsoft', 'acer', 'lg',
  'sony', 'canon', 'epson', 'tplink', 'netgear', 'dlink', 'hikvision',
  'dahua', 'zkteco', 'fantech', 'havit', 'a4tech', 'bloody', 'redragon',
  'steelseries', 'crucial', 'seagate', 'toshiba', 'sandisk', 'lexar',
  'teamgroup', 'gskill', 'thermaltake', 'deepcool', 'nzxt', 'antec',
  'huntkey', 'walton', 'adata', 'transcend', 'ugreen', 'baseus', 'anker',
  'jbl', 'philips', 'brother', 'viewsonic', 'benq', 'aoc', 'zotac',
  'palit', 'pny', 'galax', 'colorful', 'asrock', 'biostar', 'sapphire',
  'powercolor', 'xfx', 'evga', 'cooler', 'master', 'rog', 'tuf', 'aorus',
  'alienware', 'predator', 'nitro', 'ideapad', 'thinkpad', 'pavilion',
  'inspiron', 'vivobook', 'zenbook', 'macbook', 'ipad', 'galaxy', 'redmi',
  'realme', 'vivo', 'oppo', 'oneplus', 'nokia', 'huawei', 'honor',
];

const FALLBACK_TERMS = [
  'laptop', 'keyboard', 'mouse', 'mousepad', 'monitor', 'motherboard',
  'graphics', 'card', 'processor', 'ram', 'memory', 'ssd', 'hdd', 'nvme',
  'power', 'supply', 'casing', 'case', 'chassis', 'cooler', 'cooling',
  'fan', 'headphone', 'earbuds', 'earphone', 'headset', 'speaker',
  'router', 'printer', 'mobile', 'phone', 'smartphone', 'tablet', 'watch',
  'smartwatch', 'camera', 'webcam', 'charger', 'adapter', 'cable',
  'pendrive', 'gaming', 'game', 'rgb', 'wireless', 'bluetooth',
  'mechanical', 'membrane', 'switch', 'desktop', 'computer', 'television',
  'tv', 'notebook', 'wifi', 'office', 'windows', 'antivirus', 'chair',
  'desk', 'table', 'bag', 'backpack', 'controller', 'gamepad', 'joystick',
  'ups', 'ips', 'aio', 'liquid', 'thermal', 'paste', 'tshirt', 'gpu',
  'cpu', 'psu', 'mobo', 'vga', 'usb', 'hdmi', 'displayport', 'ethernet',
  'lan', 'gigabit', 'dual', 'band', 'antenna', 'battery', 'backup', 'ink',
  'toner', 'cartridge', 'scanner', 'projector', 'drone', 'portable',
  'external', 'internal', 'optical', 'laser', 'wired', 'pro', 'max',
  'ultra', 'plus', 'mini', 'slim', 'prime', 'display', 'screen', 'panel',
  'storage', 'drive', 'disk', 'hard', 'solid', 'state', 'flash', 'micro',
  'sd', 'sim', 'network', 'server', 'rack', 'access', 'point', 'hub',
  'docking', 'station', 'stand', 'arm', 'mount', 'holder', 'cover',
  'protector', 'glass', 'film', 'skin', 'sleeve', 'hub', 'splitter',
  'converter', 'extension', 'strip', 'surge', 'voltage', 'stabilizer',
  'inverter', 'solar', 'cctv', 'dvr', 'nvr', 'poe', 'sfp', 'transceiver',
  'fibre', 'fiber', 'patch', 'cord', 'jack', 'plug', 'socket', 'bulb',
  'light', 'led', 'strip', 'smart', 'home', 'door', 'lock', 'alarm',
  'sensor', 'motion', 'smoke', 'water', 'purifier', 'air', 'conditioner',
  'fridge', 'washing', 'machine', 'microwave', 'oven', 'blender', 'iron',
  'heater', 'geyser', 'kettle', 'toaster', 'juicer', 'grinder', 'rice',
  'cooker', 'pressure', 'vacuum', 'cleaner', 'trimmer', 'shaver', 'dryer',
  'straightener', 'scale', 'weight', 'blood', 'oximeter', 'thermometer',
  'nebulizer', 'massager', 'treadmill', 'dumbbell', 'yoga', 'mat',
  'inch', 'rtx', 'gtx', 'ddr4', 'ddr5', 'ddr3', 'am4', 'am5', 'xbox',
  'email', 'gb', 'tb', 'mb', 'mhz', 'ghz', 'hz', 'mah', 'mp', 'mm', 'cm',
  'bicycle', 'helmet', 'gloves', 'jacket', 'shoes', 'sneakers', 'watch',
  'sunglasses', 'wallet', 'belt', 'cap', 'toy', 'doll', 'puzzle', 'book',
  'pen', 'pencil', 'notebook', 'diary', 'calculator', 'lamp', 'torch',
  'fan', 'heater', 'cooler', 'purifier', 'humidifier', 'dehumidifier',
];

export function buildFallbackVocabulary(): Vocabulary {
  const vocab: Vocabulary = new Map();
  for (const brand of FALLBACK_BRANDS) vocab.set(brand, 10);
  for (const term of FALLBACK_TERMS) {
    if (!vocab.has(term)) vocab.set(term, 6);
  }
  for (const group of SYNONYM_GROUPS) {
    for (const term of group) {
      for (const word of term.split(' ')) {
        if (!vocab.has(word)) vocab.set(word, 5);
      }
    }
  }
  return vocab;
}

export const FALLBACK_VOCABULARY: Vocabulary = buildFallbackVocabulary();

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TokenCorrection {
  original: string;
  corrected: string;
  /** 0..1 confidence of the correction (1 = already correct). */
  confidence: number;
  /** How it was resolved: exact, alias, bangla, layout, typo, phonetic... */
  method: string;
  /** Runner-up candidates with scores (did-you-mean material). */
  alternatives: Array<{ word: string; score: number }>;
}

export interface CorrectedQuery {
  original: string;
  /** Corrected query string fed to the SQL engine. */
  correctedQuery: string;
  tokens: string[];
  corrections: TokenCorrection[];
  /** True when any token changed. */
  wasCorrected: boolean;
  /** Low-confidence alternatives for the whole query (did-you-mean). */
  suggestions: string[];
  /** Price intent parsed from the query ("under 80000"). */
  maxPrice?: number;
  minPrice?: number;
  /** "cheap"/"best price" style hint. */
  sortHint?: 'price_asc';
}

/** Edit budget for correction: 3-4 chars = 1, 5-8 = 2, 9+ = 3. */
export function correctionBudget(word: string): number {
  const len = word.length;
  if (len < 3) return 0;
  if (len <= 4) return 1;
  if (len <= 8) return 2;
  return 3;
}

/** Minimum confidence to auto-correct instead of only suggesting. */
export const AUTO_CORRECT_THRESHOLD = 0.6;

// Abbreviations expanded to their canonical term (aliases.json groups
// still drive synonym expansion in the SQL engine afterwards).
const ABBREVIATIONS: Record<string, string> = {
  mb: 'motherboard',
  mobo: 'motherboard',
  gpu: 'graphics card',
  psu: 'power supply',
  kb: 'keyboard',
  ram: 'memory',
  cpu: 'processor',
  tv: 'television',
  aio: 'liquid cooler',
};

// Filler words that carry no product meaning. Price-ish ones also set a
// sort hint. Banglish fillers included (kinbo = "will buy").
const FILLER = new Set([
  'best', 'cheap', 'cheapest', 'new', 'buy', 'price', 'bd', 'bangladesh',
  'in', 'the', 'a', 'an', 'for', 'of', 'with', 'and', 'or', 'to', 'me',
  'please', 'show', 'find', 'want', 'need', 'looking', 'sale', 'offer',
  'discount', 'online', 'shop', 'store', 'near', 'delivery', 'kinbo',
  'kinte', 'chai', 'dam', 'koto', 'lagbe', 'dorkar', 'ase', 'ache',
  'hobe', 'korbo', 'dekhte', 'product', 'products', 'item', 'items',
]);
const PRICE_HINT_WORDS = new Set(['cheap', 'cheapest', 'price', 'budget', 'low']);

// Known hyphenated compounds written as one word.
const COMPOUNDS: Record<string, string> = {
  't-shirt': 'tshirt',
  'wi-fi': 'wifi',
  'hyper-x': 'hyperx',
  'e-mail': 'email',
  'x-box': 'xbox',
  'play-station': 'playstation',
};

// ---------------------------------------------------------------------------
// Pre-clean
// ---------------------------------------------------------------------------

/**
 * Strip copy-paste junk (emoji, quotes, zero-width, NBSP, invisible
 * chars), lowercase, normalize punctuation and unit/model spacing.
 */
export function preclean(raw: string): string {
  let s = String(raw || '')
    .replace(/[​-‏⁠﻿­]/g, '') // zero-width / invisible
    .replace(/ /g, ' ') // NBSP
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ') // emoji
    .replace(/["'`“”‘’]/g, (m, offset, whole) => {
      // Keep a quote that means inches: 27" -> 27 inch (handled below).
      return /\d$/.test(whole.slice(0, offset)) && m === '"' ? '"' : ' ';
    });
  s = stripAccents(s).toLowerCase();
  // Inches: 27" / 27in / 27inch / 27 inch -> "27 inch"
  s = s.replace(/(\d+(?:\.\d+)?)\s*(?:"|inch\b|in\b)/g, '$1 inch');
  // Capacity units glued or spaced: 16 gb -> 16gb (spec values use 16GB).
  s = s.replace(/(\d+(?:\.\d+)?)\s*(gb|tb|mb|mhz|ghz|hz|w|mah|mp|mm|cm|kg|g)\b/g, '$1$2');
  // Known compounds first, then generic hyphen/dot handling.
  for (const [from, to] of Object.entries(COMPOUNDS)) {
    s = s.split(from).join(to);
  }
  // i-7 -> i7, rtx-4070 -> rtx 4070, i7-12700 -> i7 12700
  s = s.replace(/\b([a-z])-(\d)\b/g, '$1$2');
  s = s.replace(/([a-z])-+(\d)/g, '$1 $2');
  s = s.replace(/(\d)-+(\d)/g, '$1 $2');
  s = s.replace(/-/g, ' ');
  // Dots: keep m.2, drop others (s.t. -> st, trailing dots).
  s = s.replace(/\.(?!\d)/g, ' ').replace(/(?<!\d)\./g, ' ');
  s = s.replace(/[^\p{L}\p{M}\p{N}\s+]/gu, ' ');
  // Split glued letter+digit model tokens: rtx4070 -> rtx 4070,
  // gtx1660 -> gtx 1660. Short prefixes (i7, ddr5, m2) stay glued.
  s = s.replace(/\b(rtx|gtx|rx|arc|uhd|iris)(\d{3,4}[a-z]*)\b/g, '$1 $2');
  return s.replace(/\s+/g, ' ').trim().slice(0, 100);
}

// ---------------------------------------------------------------------------
// Weighted edit distance
// ---------------------------------------------------------------------------

const PHONETIC_SUBS = new Set([
  'ck', 'kc', 'cq', 'qc', 'kq', 'qk', 'sz', 'zs', 'cs', 'sc', 'iy', 'yi',
  'uo', 'ou', 'gj', 'jg', 'fv', 'vf', 'bp', 'pb', 'dt', 'td',
]);

function substitutionCost(a: string, b: string, index: number): number {
  if (a === b) return 0;
  let cost: number;
  if (areKeyboardNeighbours(a, b)) cost = 0.4;
  else if (PHONETIC_SUBS.has(a + b)) cost = 0.5;
  else if ('aeiou'.includes(a) && 'aeiou'.includes(b)) cost = 0.6;
  else cost = 1;
  // First-letter mismatch costs extra, unless it is a neighbour or
  // phonetic swap (korsair, aeus are still cheap).
  if (index === 0 && cost >= 1) cost += 0.8;
  return cost;
}

/** Damerau-Levenshtein with keyboard/phonetic-aware substitution costs. */
export function weightedEditDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => {
    const row = new Array(n + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const sub = d[i - 1][j - 1] + substitutionCost(a[i - 1], b[j - 1], Math.min(i, j) - 1);
      // Deleting a doubled letter is a cheap, common typo.
      const delCost = a[i - 1] === a[i - 2] ? 0.5 : 1;
      const insCost = b[j - 1] === b[j - 2] ? 0.5 : 1;
      let best = Math.min(d[i - 1][j] + delCost, d[i][j - 1] + insCost, sub);
      // Transposition (swapped letters) is one cheap operation.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, d[i - 2][j - 2] + 0.6);
      }
      d[i][j] = best;
    }
  }
  return d[m][n];
}

// ---------------------------------------------------------------------------
// Token correction
// ---------------------------------------------------------------------------

interface Candidate {
  word: string;
  score: number;
  method: string;
}

function scoreCandidate(token: string, word: string, popularity: number): Candidate | null {
  const budget = correctionBudget(token);
  const dist = weightedEditDistance(token, word);
  const skeletonMatch = consonantSkeleton(token) === consonantSkeleton(word);
  const phoneticMatch =
    phoneticKey(token) !== '' && phoneticKey(token) === phoneticKey(word);
  const metaphoneMatch =
    doubleMetaphone(token) !== '' && doubleMetaphone(token) === doubleMetaphone(word);
  // Allow the edit budget, or a strong phonetic/skeleton match slightly
  // beyond it (dropped vowels: smsng -> samsung is 3 insertions).
  const lengthGap = Math.abs(word.length - token.length);
  const withinBudget =
    dist <= budget + 0.5 ||
    (skeletonMatch && dist <= budget + lengthGap + 0.5) ||
    (phoneticMatch && dist <= budget + lengthGap + 0.5);
  if (!withinBudget) return null;
  const maxLen = Math.max(token.length, word.length);
  let score = 1 - dist / maxLen;
  if (phoneticMatch) score += 0.08;
  if (metaphoneMatch) score += 0.05;
  if (skeletonMatch) score += 0.15;
  // Dropped-vowel typing keeps the token as a subsequence of the word.
  if (token.length >= 3 && isSubsequence(token, word)) score += 0.1;
  score += trigramSimilarity(token, word) * 0.1;
  if (word.startsWith(token) || token.startsWith(word)) score += 0.04;
  score += Math.min(popularity, 12) * 0.004;
  const method = phoneticMatch && dist > budget ? 'phonetic' : skeletonMatch && dist > budget ? 'dropped-vowels' : 'typo';
  return { word, score: Math.min(score, 0.99), method };
}

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (const ch of haystack) if (ch === needle[i]) i++;
  return i === needle.length;
}

function findCandidates(token: string, vocab: Vocabulary): Candidate[] {
  const out: Candidate[] = [];
  for (const [word, popularity] of vocab) {
    if (Math.abs(word.length - token.length) > correctionBudget(token) + 2) continue;
    const cand = scoreCandidate(token, word, popularity);
    if (cand) out.push(cand);
  }
  out.sort((x, y) => y.score - x.score);
  return out.slice(0, 4);
}

const MODEL_TOKEN = /^[a-z]{0,4}\d[\da-z]*$/i;

function isModelOrSku(token: string, vocab: Vocabulary): boolean {
  if (/^\d+$/.test(token)) return true; // pure number: never mutate
  if (MODEL_TOKEN.test(token) && /\d/.test(token)) {
    // i7, ddr5, rtx4070-style, 12700k: model numbers stay untouched.
    return true;
  }
  return vocab.has(token);
}

/**
 * Resolve letter/digit confusion inside a model-ish token, only into a
 * clean number shape: 407O -> 4070, 127OO -> 12700. Never turns one
 * model into another (digits themselves are never changed).
 */
function fixDigitConfusion(token: string): string | null {
  if (!/\d/.test(token) || !/[olsb]/i.test(token)) return null;
  const fixed = token.replace(/o/gi, '0').replace(/l/gi, '1').replace(/s/gi, '5').replace(/b/gi, '8');
  // Only accept when the result is digits (optionally one trailing letter
  // like 12700k) and the original was mostly digits already.
  if (/^\d+[a-z]?$/.test(fixed) && token.replace(/[^0-9]/g, '').length >= 2) return fixed;
  return null;
}

// ---------------------------------------------------------------------------
// Price intent
// ---------------------------------------------------------------------------

export interface PriceIntent {
  /** Query with the price phrase removed. */
  text: string;
  minPrice?: number;
  maxPrice?: number;
}

const AMOUNT = String.raw`(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakh|lac)?`;
const CURRENCY = String.raw`(?:tk|taka|bdt|৳)`;
const NOT_UNIT = String.raw`(?!\s*(?:gb|tb|mb|inch|hz|mhz|ghz|mah|mp|mm|cm|kg)\b)`;

function toAmount(num: string, mult?: string): number {
  let amount = Number(num.replace(/,/g, ''));
  if (mult === 'k' || mult === 'thousand') amount *= 1000;
  if (mult === 'lakh' || mult === 'lac') amount *= 100000;
  return Math.round(amount);
}

/**
 * Parse price intent from the RAW query (before preclean, which strips
 * ৳/commas and splits "50000-80000"). A bare number is never a price:
 * model/storage numbers ("iphone 16 pro max 256", "rtx 4070") must stay
 * in the query. Price requires an explicit cue:
 *  - direction words: under/below/up to/within/less than/budget (max),
 *    over/above/more than/at least (min) — any amount;
 *  - bare "max"/"min" only with a large amount (>= 1000 after k/lakh)
 *    and never as a model suffix ("pro max 256" / "pro max 1024");
 *  - a range "50000-80000" / "50k to 80k" / "between 50k and 80k"
 *    (both ends >= 1000, or a currency marker present);
 *  - a currency-marked amount alone ("80000tk", "৳80000", "50k taka")
 *    read as a budget ceiling.
 */
export function parsePriceIntent(raw: string): PriceIntent {
  const text = String(raw || '').toLowerCase();
  const strip = (m: RegExpMatchArray) =>
    text.replace(m[0], ' ').replace(/\s+/g, ' ').trim();

  // Range first, so "50k to 80k" is not eaten as a single amount.
  const range = text.match(
    new RegExp(
      String.raw`(?:\bbetween\s+)?${CURRENCY}?\s*${AMOUNT}${NOT_UNIT}\s*(?:-|–|—|\bto\b|\band\b)\s*${CURRENCY}?\s*${AMOUNT}${NOT_UNIT}(?:\s*${CURRENCY})?\b`
    )
  );
  if (range) {
    const lo = toAmount(range[1], range[2]);
    const hi = toAmount(range[3], range[4]);
    const hasCurrency = /tk|taka|bdt|৳/.test(range[0]);
    const explicitBetween = range[0].trimStart().startsWith('between');
    if (lo > 0 && hi > lo && (lo >= 1000 || hasCurrency || explicitBetween)) {
      return { text: strip(range), minPrice: lo, maxPrice: hi };
    }
  }

  // Direction cue (+ optional currency either side of the amount).
  const cue = text.match(
    new RegExp(
      String.raw`\b(under|below|upto|up to|within|less than|at most|maximum|budget|over|above|more than|at least|minimum|max|min)\b\s*${CURRENCY}?\s*${AMOUNT}${NOT_UNIT}(?:\s*${CURRENCY})?\b`
    )
  );
  if (cue) {
    const amount = toAmount(cue[2], cue[3]);
    const word = cue[1];
    const bareMaxMin = word === 'max' || word === 'min';
    // "pro max" is a model suffix, never a price cue.
    const before = text.slice(0, cue.index).trimEnd();
    const modelSuffix = bareMaxMin && /\b(pro|ultra|plus)$/.test(before);
    if (amount > 0 && !modelSuffix && (!bareMaxMin || amount >= 1000)) {
      const isMin = ['over', 'above', 'more than', 'at least', 'minimum', 'min'].includes(word);
      return isMin
        ? { text: strip(cue), minPrice: amount }
        : { text: strip(cue), maxPrice: amount };
    }
    // Rejected cue (e.g. "pro max 256"): leave the whole query intact.
    return { text };
  }

  // Currency-marked amount alone = budget ceiling.
  const currencyOnly = text.match(
    new RegExp(
      String.raw`(?:${CURRENCY}\s*${AMOUNT}${NOT_UNIT}\b|\b${AMOUNT}${NOT_UNIT}\s*${CURRENCY}\b)`
    )
  );
  if (currencyOnly) {
    const amount = currencyOnly[1]
      ? toAmount(currencyOnly[1], currencyOnly[2])
      : toAmount(currencyOnly[3], currencyOnly[4]);
    if (amount >= 100) return { text: strip(currencyOnly), maxPrice: amount };
  }

  return { text };
}

// ---------------------------------------------------------------------------
// Main pipeline
// ---------------------------------------------------------------------------

export function correctQuery(
  raw: string,
  vocab: Vocabulary = FALLBACK_VOCABULARY
): CorrectedQuery {
  const original = String(raw || '');
  const price = parsePriceIntent(original);
  const maxPrice = price.maxPrice;
  const minPrice = price.minPrice;
  let text = preclean(price.text);

  // Phrase aliases (longest first): hewlet packard -> hp, core sair -> corsair.
  const phraseKeys = Object.keys(PHRASE_ALIASES).sort((a, b) => b.length - a.length);
  for (const phrase of phraseKeys) {
    if (text === phrase || text.includes(` ${phrase} `) || text.startsWith(`${phrase} `) || text.endsWith(` ${phrase}`)) {
      text = text.split(phrase).join(PHRASE_ALIASES[phrase]);
    }
  }

  let tokens = text.split(' ').filter(Boolean);

  // Join split words: "as us" -> asus, "sam sung" -> samsung,
  // "hyper x" -> hyperx, "mouse pad" -> mousepad. Join when the joined
  // form is vocabulary (or a known compound) and at least one part is
  // not a standalone vocabulary word.
  const joined: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const pair = i + 1 < tokens.length ? tokens[i] + tokens[i + 1] : '';
    if (
      pair &&
      vocab.has(pair) &&
      (!vocab.has(tokens[i]) || !vocab.has(tokens[i + 1]) || tokens[i].length <= 2 || tokens[i + 1].length <= 2)
    ) {
      joined.push(pair);
      i++;
    } else {
      joined.push(tokens[i]);
    }
  }
  tokens = joined;

  // Split glued words: corsairkeyboard -> corsair keyboard.
  const split: string[] = [];
  for (const token of tokens) {
    if (!vocab.has(token) && token.length >= 7 && !/\d/.test(token)) {
      let didSplit = false;
      for (let cut = 3; cut <= token.length - 3; cut++) {
        const left = token.slice(0, cut);
        const right = token.slice(cut);
        if (vocab.has(left) && vocab.has(right)) {
          split.push(left, right);
          didSplit = true;
          break;
        }
      }
      if (didSplit) continue;
    }
    split.push(token);
  }
  tokens = split;

  const corrections: TokenCorrection[] = [];
  const outTokens: string[] = [];
  const suggestions: string[] = [];
  let sortHint: 'price_asc' | undefined;

  for (const rawToken of tokens.slice(0, 8)) {
    let token = rawToken;

    // Filler removal (price words also hint cheapest-first sorting).
    if (FILLER.has(token)) {
      if (PRICE_HINT_WORDS.has(token)) sortHint = 'price_asc';
      corrections.push({
        original: rawToken, corrected: '', confidence: 1,
        method: 'filler-removed', alternatives: [],
      });
      continue;
    }

    // Bangla script / transliteration term map.
    if (BANGLA_TERM_MAP[token]) {
      const mapped = BANGLA_TERM_MAP[token];
      corrections.push({
        original: rawToken, corrected: mapped, confidence: 1,
        method: 'bangla-term', alternatives: [],
      });
      outTokens.push(...mapped.split(' '));
      continue;
    }

    // Wrong keyboard layout, Bangla gibberish -> Latin keys.
    if (/[ঀ-৿]/.test(token)) {
      const latin = banglaGibberishToLatin(token);
      if (latin && (vocab.has(latin) || findCandidates(latin, vocab)[0]?.score >= AUTO_CORRECT_THRESHOLD)) {
        token = latin;
      } else {
        // Unknown Bangla word: keep as-is for the SQL engine.
        corrections.push({
          original: rawToken, corrected: token, confidence: 1,
          method: 'bangla-kept', alternatives: [],
        });
        outTokens.push(token);
        continue;
      }
    }

    // Digit confusion inside model numbers: 407O -> 4070.
    const digitFixed = fixDigitConfusion(token);
    if (digitFixed) {
      corrections.push({
        original: rawToken, corrected: digitFixed, confidence: 0.95,
        method: 'digit-confusion', alternatives: [],
      });
      outTokens.push(digitFixed);
      continue;
    }

    // Abbreviations expand to the canonical term.
    if (ABBREVIATIONS[token]) {
      const expanded = ABBREVIATIONS[token];
      corrections.push({
        original: rawToken, corrected: expanded, confidence: 1,
        method: 'abbreviation', alternatives: [],
      });
      outTokens.push(...expanded.split(' '));
      continue;
    }

    // Ambiguous aliases: suggestion only, never auto-correct.
    if (AMBIGUOUS_ALIASES[token] && !vocab.has(token)) {
      for (const s of AMBIGUOUS_ALIASES[token]) suggestions.push(s);
      corrections.push({
        original: rawToken, corrected: token, confidence: 1,
        method: 'ambiguous-alias', alternatives: AMBIGUOUS_ALIASES[token].map((w) => ({ word: w, score: 0.5 })),
      });
      outTokens.push(token);
      continue;
    }

    // Valid vocabulary / model / SKU: never correct. Plural stemming
    // still applies (laptops -> laptop) when the stem is vocabulary.
    const stemmed = stemWord(token);
    if (vocab.has(token) || isModelOrSku(token, vocab)) {
      const finalToken = vocab.has(stemmed) && stemmed !== token ? stemmed : token;
      corrections.push({
        original: rawToken, corrected: finalToken, confidence: 1,
        method: finalToken === token ? 'exact' : 'plural', alternatives: [],
      });
      outTokens.push(finalToken);
      continue;
    }
    if (vocab.has(stemmed)) {
      corrections.push({
        original: rawToken, corrected: stemmed, confidence: 1,
        method: 'plural', alternatives: [],
      });
      outTokens.push(stemmed);
      continue;
    }

    // Wrong layout, Latin gibberish -> Bangla term.
    const asBangla = latinGibberishToBangla(token);
    if (asBangla && BANGLA_TERM_MAP[asBangla]) {
      const mapped = BANGLA_TERM_MAP[asBangla];
      corrections.push({
        original: rawToken, corrected: mapped, confidence: 0.9,
        method: 'layout', alternatives: [],
      });
      outTokens.push(mapped);
      continue;
    }

    // Scored typo/phonetic correction against the vocabulary.
    const candidates = findCandidates(token, vocab);
    const best = candidates[0];
    if (best && best.score >= AUTO_CORRECT_THRESHOLD) {
      corrections.push({
        original: rawToken, corrected: best.word, confidence: best.score,
        method: best.method,
        alternatives: candidates.slice(1).map((c) => ({ word: c.word, score: c.score })),
      });
      outTokens.push(best.word);
    } else {
      // Below threshold: keep the token, offer candidates as suggestions.
      for (const c of candidates.slice(0, 2)) {
        if (c.score >= 0.4) suggestions.push(c.word);
      }
      corrections.push({
        original: rawToken, corrected: token,
        confidence: best ? best.score : 0,
        method: 'kept-low-confidence',
        alternatives: candidates.map((c) => ({ word: c.word, score: c.score })),
      });
      outTokens.push(token);
    }
  }

  // Dedupe while keeping order, cap at 8 tokens.
  const finalTokens: string[] = [];
  for (const t of outTokens) {
    if (t && !finalTokens.includes(t)) finalTokens.push(t);
  }
  const capped = finalTokens.slice(0, 8);
  const correctedQuery = capped.join(' ');
  const wasCorrected =
    correctedQuery !== preclean(original).split(' ').filter((t) => !FILLER.has(t)).join(' ');

  return {
    original,
    correctedQuery,
    tokens: capped,
    corrections,
    wasCorrected,
    suggestions: [...new Set(suggestions)].slice(0, 4),
    maxPrice,
    minPrice,
    sortHint,
  };
}
