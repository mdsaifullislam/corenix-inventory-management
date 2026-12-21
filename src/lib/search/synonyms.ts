/**
 * Editable synonym / alias groups for product search.
 *
 * The data lives in aliases.json (edit that file, not this one):
 *  - groups: terms that mean the same thing; expansion works both ways,
 *    e.g. "gpu" finds "graphics card" and vice versa.
 *  - ambiguous: never auto-corrected (ms could be many things), only
 *    offered as a did-you-mean suggestion.
 *  - phraseAliases: whole-phrase replacements ("hewlet packard" -> hp,
 *    "core sair" -> corsair) applied before token correction.
 *
 * Terms are matched after normalization (lowercase, plural-stemmed), so
 * write them lowercase and singular. Multi-word terms are allowed.
 */
import aliasesData from './aliases.json';

interface AliasesFile {
  groups: string[][];
  ambiguous: Record<string, string[]>;
  phraseAliases: Record<string, string>;
}

const aliases = aliasesData as AliasesFile;

export const SYNONYM_GROUPS: string[][] = aliases.groups;
export const AMBIGUOUS_ALIASES: Record<string, string[]> = aliases.ambiguous || {};
export const PHRASE_ALIASES: Record<string, string> = aliases.phraseAliases || {};

const synonymIndex = new Map<string, Set<string>>();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    if (!synonymIndex.has(term)) synonymIndex.set(term, new Set());
    for (const other of group) {
      if (other !== term) synonymIndex.get(term)!.add(other);
    }
  }
}

/** All synonym variants of one token (not including the token itself). */
export function synonymsFor(token: string): string[] {
  const set = synonymIndex.get(token);
  return set ? [...set] : [];
}

/**
 * Expand query tokens with synonyms. Returns one variant list per token:
 * [token, ...synonyms]. A multi-word synonym (e.g. "graphics card") stays
 * a single phrase variant so the engine can phrase-match it.
 */
export function expandTokens(tokens: string[]): string[][] {
  return tokens.map((token) => {
    const variants = [token, ...synonymsFor(token)];
    // Capacity equivalence: 1tb = 1000gb (both directions).
    const tb = token.match(/^(\d+(?:\.\d+)?)tb$/);
    if (tb) variants.push(`${Number(tb[1]) * 1000}gb`);
    const gb = token.match(/^(\d+)gb$/);
    if (gb && Number(gb[1]) >= 1000 && Number(gb[1]) % 1000 === 0) {
      variants.push(`${Number(gb[1]) / 1000}tb`);
    }
    return variants;
  });
}
