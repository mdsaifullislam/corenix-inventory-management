/**
 * Pure query normalization for product search. No database imports here so
 * this file can be unit-tested directly (see __tests__/run-tests.mjs).
 */

/**
 * Bangla script and common transliterated terms mapped to the English term
 * used in product names. Applied per token after normalization, so a query
 * like "ল্যাপটপ" or "lyaptop" searches for "laptop".
 */
export const BANGLA_TERM_MAP: Record<string, string> = {
  // Bangla script
  'ল্যাপটপ': 'laptop',
  'কম্পিউটার': 'computer',
  'মনিটর': 'monitor',
  'কীবোর্ড': 'keyboard',
  'কিবোর্ড': 'keyboard',
  'মাউস': 'mouse',
  'হেডফোন': 'headphone',
  'রাউটার': 'router',
  'প্রিন্টার': 'printer',
  'মোবাইল': 'mobile',
  'গেমিং': 'gaming',
  'ফোন': 'phone',
  'টিভি': 'tv',
  'ক্যামেরা': 'camera',
  'চার্জার': 'charger',
  'কেবল': 'cable',
  'স্পিকার': 'speaker',
  'ট্যাব': 'tablet',
  'ঘড়ি': 'watch',
  'প্রসেসর': 'processor',
  'মাদারবোর্ড': 'motherboard',
  'গ্রাফিক্স': 'graphics',
  'কার্ড': 'card',
  'র‌্যাম': 'ram',
  'হার্ডডিস্ক': 'hdd',
  'পেনড্রাইভ': 'pendrive',
  'কেসিং': 'casing',
  'কুলার': 'cooler',
  'ফ্যান': 'fan',
  // Bangla script brand names
  'অ্যাসুস': 'asus',
  'এসুস': 'asus',
  'আসুস': 'asus',
  'স্যামসাং': 'samsung',
  'শাওমি': 'xiaomi',
  'লেনোভো': 'lenovo',
  'করসেয়ার': 'corsair',
  'লজিটেক': 'logitech',
  'ডেল': 'dell',
  'এইচপি': 'hp',
  'এমএসআই': 'msi',
  'গিগাবাইট': 'gigabyte',
  'ইন্টেল': 'intel',
  'রেজার': 'razer',
  'কিংস্টন': 'kingston',
  'মাুস': 'mouse', // wrong-layout spelling of মাউস
  // Transliterated Bangla / common local spellings
  lyaptop: 'laptop',
  leptop: 'laptop',
  komputar: 'computer',
  kompiutar: 'computer',
  moniter: 'monitor',
  kibord: 'keyboard',
  keybord: 'keyboard',
  maus: 'mouse',
  hedphone: 'headphone',
  rautar: 'router',
  printar: 'printer',
  mobail: 'mobile',
  gamingg: 'gaming',
  camara: 'camera',
  charjar: 'charger',
  chorjar: 'charger',
  kebol: 'cable',
  spikar: 'speaker',
  prosesor: 'processor',
  madarbord: 'motherboard',
  pendraiv: 'pendrive',
  kesing: 'casing',
  kular: 'cooler',
};

/** Strip accents/diacritics: "café" -> "cafe". Bangla script is preserved. */
export function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
}

/**
 * Very small plural stemmer, tuned for product words:
 * laptops -> laptop, batteries -> battery, watches -> watch, glass -> glass.
 * Deliberately conservative: short words and model numbers are untouched.
 */
export function stemWord(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y';
  if (/(sses|shes|ches|xes|zes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/** Lowercase, trim, collapse whitespace, strip accents and punctuation. */
export function normalizeQuery(raw: string): string {
  return stripAccents(String(raw || ''))
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s+.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

/**
 * Split a raw query into search tokens: normalized, Bangla/transliteration
 * mapped, plural-stemmed. Model-ish tokens containing digits (rtx5060, i7,
 * ddr5) are kept as-is.
 */
export function tokenizeQuery(raw: string): string[] {
  const normalized = normalizeQuery(raw);
  if (!normalized) return [];
  const tokens: string[] = [];
  for (const part of normalized.split(' ')) {
    if (!part) continue;
    const mapped = BANGLA_TERM_MAP[part] || part;
    for (const piece of mapped.split(' ')) {
      const token = stemWord(piece);
      if (token && !tokens.includes(token)) tokens.push(token);
    }
  }
  return tokens.slice(0, 8);
}

/**
 * Typo budget by word length (the rule the engine's trigram thresholds
 * implement): no typos under 4 chars, 1 typo for 4-7, 2 typos for 8+.
 */
export function allowedTypos(word: string): number {
  const len = word.length;
  if (len < 4) return 0;
  if (len <= 7) return 1;
  return 2;
}

/**
 * Minimum pg_trgm word_similarity() for a fuzzy match, derived from the
 * typo budget. Returns null when fuzzy matching is not allowed at all
 * (short words match by exact/prefix only, which keeps "ram" from
 * fuzzy-matching "rom"/"arm").
 */
export function fuzzyThreshold(word: string): number | null {
  const budget = allowedTypos(word);
  if (budget === 0) return null;
  // 1 typo in a 4-7 letter word keeps word_similarity around 0.45-0.7;
  // 2 typos in a longer word can drop it towards 0.35.
  return budget === 1 ? 0.42 : 0.33;
}

/** Classic Levenshtein edit distance (used by tests and did-you-mean). */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    prev = cur;
  }
  return prev[n];
}

/**
 * Is `candidate` an acceptable typo variant of `word`? First character must
 * match (anchoring improves relevance: "xaptop" never matches "laptop"),
 * and edit distance must fit the typo budget for the word length.
 */
export function isTypoMatch(word: string, candidate: string): boolean {
  if (!word || !candidate) return false;
  if (word === candidate) return true;
  if (word[0] !== candidate[0]) return false;
  return editDistance(word, candidate) <= allowedTypos(word);
}
