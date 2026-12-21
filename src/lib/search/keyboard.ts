/**
 * Keyboard maps for search correction. Pure, no DB imports.
 *
 * 1. QWERTY neighbours: a substitution with a neighbouring key
 *    ("aeus" for asus, e/s are neighbours) costs less than a random one.
 * 2. Wrong-layout conversion: text typed while a Bangla (Bijoy) layout
 *    was active, or Bangla intended while an English layout was active.
 *    Conversion is only ever applied when the converted result hits the
 *    catalogue vocabulary, so a wrong guess here can never hurt a search.
 */

const QWERTY_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

const NEIGHBOURS = new Map<string, Set<string>>();
for (let r = 0; r < QWERTY_ROWS.length; r++) {
  const row = QWERTY_ROWS[r];
  for (let c = 0; c < row.length; c++) {
    const set = new Set<string>();
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const other = QWERTY_ROWS[r + dr]?.[c + dc];
        if (other) set.add(other);
      }
    }
    NEIGHBOURS.set(row[c], set);
  }
}

/** Are two characters neighbouring keys on a QWERTY keyboard? */
export function areKeyboardNeighbours(a: string, b: string): boolean {
  if (!a || !b || a === b) return false;
  return NEIGHBOURS.get(a.toLowerCase())?.has(b.toLowerCase()) ?? false;
}

/**
 * Bijoy Bangla layout: Latin key -> Bangla character produced.
 * Best-effort standard mapping (unshifted layer). Used both ways:
 * Bangla-looking gibberish -> the English keys that produced it, and
 * Latin gibberish -> the Bangla the user meant to type.
 */
export const BIJOY_KEY_TO_BANGLA: Record<string, string> = {
  q: 'ঙ', w: 'য', e: 'ড', r: 'প', t: 'ট', y: 'চ', u: 'জ', i: 'হ', o: 'গ', p: 'ড়',
  a: 'ৃ', s: 'ু', d: 'ি', f: 'া', g: '্', h: 'ব', j: 'ক', k: 'ত', l: 'দ', ';': 'ং',
  z: '্র', x: 'ও', c: 'ে', v: 'র', b: 'ন', n: 'স', m: 'ম', ',': 'য়', '.': '।',
};

const BANGLA_TO_KEY: Record<string, string> = {};
for (const [key, bn] of Object.entries(BIJOY_KEY_TO_BANGLA)) {
  if (bn.length === 1 && !BANGLA_TO_KEY[bn]) BANGLA_TO_KEY[bn] = key;
}

/**
 * Whole-token layout exceptions observed from real users where the
 * character stream does not map back key-by-key (different Bangla
 * layouts/IMEs compose differently). Only applied on exact match.
 */
export const LAYOUT_TOKEN_EXCEPTIONS: Record<string, string> = {
  'মেংং': 'asus',
};

/** Bangla gibberish typed for English -> the Latin keys, or null. */
export function banglaGibberishToLatin(token: string): string | null {
  if (LAYOUT_TOKEN_EXCEPTIONS[token]) return LAYOUT_TOKEN_EXCEPTIONS[token];
  if (!/[ঀ-৿]/.test(token)) return null;
  let out = '';
  for (const ch of token) {
    const key = BANGLA_TO_KEY[ch];
    if (!key) return null;
    out += key;
  }
  return out || null;
}

/** Latin gibberish typed for Bangla -> the Bangla text, or null. */
export function latinGibberishToBangla(token: string): string | null {
  if (!/^[a-z;,.]+$/.test(token)) return null;
  let out = '';
  for (const ch of token) {
    const bn = BIJOY_KEY_TO_BANGLA[ch];
    if (!bn) return null;
    out += bn;
  }
  return out || null;
}
