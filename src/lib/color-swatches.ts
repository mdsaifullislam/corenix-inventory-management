/** Colour option swatches: admin-customised hex per value, with a
    name-based fallback palette so existing Color values get a dot
    before anyone sets a hex. */

export function isColorGroup(name: string): boolean {
  return /colou?r/i.test(String(name || ''));
}

/** Normalise to #RRGGBB, or null when not a valid hex colour. */
export function cleanColorHex(v: unknown): string | null {
  const raw = String(v ?? '').trim();
  const m = raw.match(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!m) return null;
  let hex = m[1].toUpperCase();
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return `#${hex}`;
}

const NAME_COLORS: Record<string, string> = {
  black: '#111111', 'jet black': '#111111', 'matte black': '#1F2937',
  white: '#FFFFFF', 'pearl white': '#F8FAFC', 'snow white': '#FFFFFF',
  silver: '#C0C6CE', grey: '#9CA3AF', gray: '#9CA3AF', 'space grey': '#6B7280', 'space gray': '#6B7280',
  burgundy: '#6D1F2C', maroon: '#7F1D1D', red: '#DC2626', crimson: '#BE123C',
  glacier: '#C7CDD4', 'glacier blue': '#A8C3D8', blue: '#2563EB', 'navy blue': '#1E3A8A', navy: '#1E3A8A',
  'sky blue': '#7DD3FC', teal: '#0F766E', cyan: '#06B6D4',
  green: '#16A34A', 'dark green': '#14532D', mint: '#6EE7B7', olive: '#65A30D',
  pink: '#EC4899', 'rose gold': '#E7B4A2', rose: '#F43F5E', magenta: '#D946EF',
  purple: '#7C3AED', violet: '#8B5CF6', lavender: '#C4B5FD',
  orange: '#EA580C', yellow: '#EAB308', gold: '#C9A227', golden: '#C9A227',
  brown: '#92400E', beige: '#D6C7AE', cream: '#FFF7E0', tan: '#D2B48C',
  bronze: '#A97142', copper: '#B87333', champagne: '#E7CE8C',
  transparent: '#E5E7EB', clear: '#E5E7EB',
};

/** Admin hex wins; otherwise match the label (whole, then any word). */
export function swatchColor(label: string, customHex?: string | null): string {
  const custom = cleanColorHex(customHex);
  if (custom) return custom;
  const key = String(label || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (NAME_COLORS[key]) return NAME_COLORS[key];
  for (const word of key.split(/[\s/-]+/)) {
    if (NAME_COLORS[word]) return NAME_COLORS[word];
  }
  // Two-word tails like "glacier blue" inside a longer label
  const words = key.split(/[\s/-]+/);
  for (let i = 0; i + 1 < words.length; i++) {
    const pair = `${words[i]} ${words[i + 1]}`;
    if (NAME_COLORS[pair]) return NAME_COLORS[pair];
  }
  return '#CBD5E1';
}
