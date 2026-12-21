/**
 * Phonetic keys for sounds-like search correction. Pure, no DB imports.
 *
 * doubleMetaphone() is a compact hand-written Double-Metaphone-style
 * encoder (primary code only, tuned for English + Banglish brand names):
 * it is deliberately simpler than the full algorithm, but captures the
 * equivalences that matter here (ph=f, c=k=s, x=ks/s, sh/ch, silent
 * letters, vowel dropping after the first letter).
 *
 * phoneticKey() is an even more aggressive skeleton used as a secondary
 * signal: korsair/corsear/corsair, shaomi/shiomi/zaomi/xiaomi and
 * razor/razer all collapse to the same key.
 */

const VOWELS = 'aeiouy';

function isVowel(ch: string): boolean {
  return VOWELS.includes(ch);
}

/** Compact Double-Metaphone-style primary code, e.g. corsair -> KRSR. */
export function doubleMetaphone(word: string): string {
  let w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  // Initial silent / special clusters.
  w = w
    .replace(/^(kn|gn|pn|wr)/, (m) => m[1])
    .replace(/^x/, 's')
    .replace(/^wh/, 'w');
  let out = '';
  let i = 0;
  const push = (code: string) => {
    if (code && out[out.length - 1] !== code) out += code;
  };
  while (i < w.length) {
    const ch = w[i];
    const next = w[i + 1] || '';
    const pair = ch + next;
    if (isVowel(ch)) {
      if (i === 0) push('A');
      i++;
      continue;
    }
    switch (ch) {
      case 'b':
        if (!(i === w.length - 1 && w[i - 1] === 'm')) push('P');
        i++;
        break;
      case 'c':
        if (pair === 'ch') { push('X'); i += 2; }
        else if ('iey'.includes(next)) { push('S'); i++; }
        else { push('K'); i += next === 'c' ? 2 : 1; }
        break;
      case 'd':
        push('T');
        i += next === 'd' ? 2 : 1;
        break;
      case 'f':
        push('F');
        i += next === 'f' ? 2 : 1;
        break;
      case 'g':
        if (pair === 'gh') { i += 2; }
        else if (pair === 'gn' && i === w.length - 2) { i += 2; }
        else if ('iey'.includes(next)) { push('J'); i++; }
        else { push('K'); i += next === 'g' ? 2 : 1; }
        break;
      case 'h':
        if (i === 0 || (isVowel(w[i - 1] || '') && !isVowel(next))) push('H');
        i++;
        break;
      case 'j':
        push('J');
        i++;
        break;
      case 'k':
        if (w[i - 1] !== 'c') push('K');
        i += next === 'k' ? 2 : 1;
        break;
      case 'l':
        push('L');
        i += next === 'l' ? 2 : 1;
        break;
      case 'm':
        push('M');
        i += next === 'm' ? 2 : 1;
        break;
      case 'n':
        push('N');
        i += next === 'n' ? 2 : 1;
        break;
      case 'p':
        if (pair === 'ph') { push('F'); i += 2; }
        else { push('P'); i += next === 'p' ? 2 : 1; }
        break;
      case 'q':
        push('K');
        i++;
        break;
      case 'r':
        push('R');
        i += next === 'r' ? 2 : 1;
        break;
      case 's':
        if (pair === 'sh') { push('X'); i += 2; }
        else if (pair === 'sc' && 'iey'.includes(w[i + 2] || '')) { push('S'); i += 2; }
        else { push('S'); i += next === 's' ? 2 : 1; }
        break;
      case 't':
        if (pair === 'th') { push('0'); i += 2; }
        else if (pair === 'tch') { push('X'); i += 3; }
        else { push('T'); i += next === 't' ? 2 : 1; }
        break;
      case 'v':
        push('F');
        i++;
        break;
      case 'w':
        if (isVowel(next)) push('W');
        i++;
        break;
      case 'x':
        push('K');
        push('S');
        i++;
        break;
      case 'z':
        push('S');
        i += next === 'z' ? 2 : 1;
        break;
      default:
        i++;
    }
  }
  return out.slice(0, 6);
}

/**
 * Aggressive sounds-like skeleton: fold equivalent consonants, drop
 * vowels (keeping a leading vowel), collapse repeats.
 *   corsair/korsair/corsear -> krsr    xiaomi/shaomi/zaomi -> sm
 *   asus/aesus/asoos/ayzus  -> ss      razor/razer        -> rsr
 */
export function phoneticKey(word: string): string {
  let w = String(word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return '';
  w = w
    .replace(/^x/, 's')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'c')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'k')
    .replace(/c(?=[iey])/g, 's')
    .replace(/c/g, 'k')
    .replace(/z/g, 's')
    .replace(/j/g, 'g')
    .replace(/v/g, 'f')
    .replace(/h/g, '');
  const first = w[0];
  const rest = w.slice(1).replace(/[aeiouy]/g, '');
  const key = (isVowel(first) ? '' : first) + rest;
  return key.replace(/(.)\1+/g, '$1');
}

/** Consonant skeleton for dropped-vowel typing: samsung/smsng -> smsng. */
export function consonantSkeleton(word: string): string {
  return String(word || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/[aeiou]/g, '')
    .replace(/(.)\1+/g, '$1');
}

/** Trigram set similarity (0..1), mirrors pg_trgm roughly. */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const padded = `  ${s} `;
    const set = new Set<string>();
    for (let i = 0; i + 3 <= padded.length; i++) set.add(padded.slice(i, i + 3));
    return set;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return shared / (ga.size + gb.size - shared);
}
