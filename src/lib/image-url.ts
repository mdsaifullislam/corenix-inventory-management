// Normalize a pasted image link. Admins paste bare domains
// (www.example.com/a.jpg), scheme-relative CDN links (//cdn.../a.jpg)
// and very long signed URLs — all must survive save instead of being
// silently dropped or truncated. Returns null for empty input and
// undefined for a non-empty value that is not a usable image URL.
export function normalizeImageUrl(v: unknown): string | null | undefined {
  let raw = String(v ?? '').trim();
  if (!raw) return null;
  if (raw.startsWith('data:image/')) return raw.length <= 1000000 ? raw : undefined;
  if (raw.startsWith('//')) raw = `https:${raw}`;
  else if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(raw)) raw = `https://${raw}`;
  if (raw.startsWith('/')) return raw.length <= 2000 ? raw : undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (!url.hostname.includes('.')) return undefined;
    return raw.length <= 2000 ? raw : undefined;
  } catch {
    return undefined;
  }
}
