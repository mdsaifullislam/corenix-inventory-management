/**
 * Editable synonym groups for product search.
 *
 * Each group lists terms that mean the same thing in this store. Searching
 * any term also searches the others (expansion works both ways), e.g.
 * "gpu" finds "graphics card" and "graphics card" finds "gpu".
 *
 * To add a synonym, add a term to an existing group or add a new group.
 * Terms are matched after normalization (lowercase, plural-stemmed), so
 * write them lowercase and singular. Multi-word terms are allowed.
 */
export const SYNONYM_GROUPS: string[][] = [
  ['tv', 'television'],
  ['gpu', 'graphics card', 'vga'],
  ['mobo', 'motherboard', 'mainboard'],
  ['psu', 'power supply'],
  ['ssd', 'solid state drive'],
  ['hdd', 'hard disk', 'hard drive'],
  ['ram', 'memory'],
  ['pc', 'computer', 'desktop'],
  ['notebook', 'laptop'],
  ['earbud', 'earphone', 'headphone', 'headset'],
  ['wifi', 'wireless', 'wi-fi'],
  ['cpu', 'processor'],
  ['casing', 'case', 'chassis'],
  ['pendrive', 'usb drive', 'flash drive'],
  ['mobile', 'phone', 'smartphone'],
  ['monitor', 'display'],
  ['keyboard', 'kb'],
  ['mouse', 'mice'],
  ['cooler', 'cooling'],
  ['fan', 'cooling fan'],
  ['ups', 'ips', 'backup power'],
  ['router', 'wifi router'],
  ['printer', 'printing'],
  ['camera', 'webcam'],
  ['speaker', 'sound box'],
  ['charger', 'adapter'],
  ['cable', 'cord'],
  ['tablet', 'tab'],
  ['watch', 'smartwatch'],
  ['gamepad', 'controller', 'joystick'],
  ['chair', 'gaming chair'],
  ['desk', 'table'],
  ['bag', 'backpack'],
  ['nvme', 'm.2'],
  ['aio', 'liquid cooler'],
  ['thermal paste', 'thermal compound'],
  ['antivirus', 'security software'],
  ['office', 'microsoft office'],
  ['windows', 'operating system'],
];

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
  return tokens.map((token) => [token, ...synonymsFor(token)]);
}
