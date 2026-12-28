/**
 * Shared remote-image allowlist for next/image.
 *
 * next.config.ts builds `images.remotePatterns` from this module and
 * republishes the effective list as NEXT_PUBLIC_IMAGE_HOSTS, so
 * OptimizedImage (server + client) can tell whether the optimizer will
 * accept a given DB-stored URL. A URL whose host is not allowlisted
 * must never reach next/image: it throws "hostname is not configured"
 * and crashes the whole page (e.g. a brand logo pasted from
 * thumb.wikimedia.org). Such URLs render as a plain <img> instead —
 * unoptimized, but visible and crash-free. Adding the host to
 * IMAGE_HOSTS (and restarting) upgrades it to optimized variants.
 *
 * Pure module: no server imports, safe in next.config, server and
 * client components alike.
 */

export interface ImageHostEntry {
  protocol: 'http' | 'https';
  hostname: string;
}

/**
 * Hosts used when IMAGE_HOSTS is unset: the catalogue import sources,
 * plus Wikimedia (brand logos are commonly pasted from there).
 */
export const DEFAULT_IMAGE_HOSTS: readonly string[] = [
  'www.startech.com.bd',
  'startech.com.bd',
  'www.digitalshopbd.com',
  'digitalshopbd.com',
  'www.camcornerbd.com',
  'camcornerbd.com',
  'thumb.wikimedia.org',
  'upload.wikimedia.org',
];

/**
 * Parse an IMAGE_HOSTS value into allowlist entries.
 * - undefined (unset) -> DEFAULT_IMAGE_HOSTS
 * - '' (explicitly empty) -> no remote hosts, local images only
 * - comma-separated hosts; bare or `*.domain` means https,
 *   prefix `http://` to allow plain http for that one host only.
 *   A pasted URL is tolerated: path/port are dropped, host kept.
 */
const parseCache = new Map<string, ImageHostEntry[]>();
export function parseImageHosts(raw: string | undefined): ImageHostEntry[] {
  const cacheKey = raw ?? '\0unset';
  const hit = parseCache.get(cacheKey);
  if (hit) return hit;
  const list =
    raw === undefined
      ? [...DEFAULT_IMAGE_HOSTS]
      : raw.split(',').map((entry) => entry.trim()).filter(Boolean);

  const entries: ImageHostEntry[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    let protocol: 'http' | 'https' = 'https';
    let hostname = item.toLowerCase();
    if (hostname.startsWith('http://')) {
      protocol = 'http';
      hostname = hostname.slice('http://'.length);
    } else if (hostname.startsWith('https://')) {
      hostname = hostname.slice('https://'.length);
    }
    hostname = hostname.split('/')[0].split(':')[0];
    if (!hostname) continue;
    const key = `${protocol}://${hostname}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ protocol, hostname });
  }
  parseCache.set(cacheKey, entries);
  return entries;
}

/** Serialize entries back to IMAGE_HOSTS syntax (for NEXT_PUBLIC_IMAGE_HOSTS). */
export function serializeImageHosts(entries: ImageHostEntry[]): string {
  return entries
    .map((entry) =>
      entry.protocol === 'http' ? `http://${entry.hostname}` : entry.hostname
    )
    .join(',');
}

function hostnameMatches(pattern: string, hostname: string): boolean {
  if (pattern === '**') return true;
  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(1); // ".example.com"
    return hostname.length > suffix.length && hostname.endsWith(suffix);
  }
  if (pattern.includes('*')) {
    // Segment-wise wildcard, mirroring next/image remotePatterns.
    const patternParts = pattern.split('.');
    const hostParts = hostname.split('.');
    if (patternParts.length !== hostParts.length) return false;
    return patternParts.every((part, i) => part === '*' || part === hostParts[i]);
  }
  return pattern === hostname;
}

/**
 * True only when next/image will accept `src` without throwing:
 * local paths, and http(s) URLs whose protocol+host match the
 * allowlist. Everything else (unknown host, data:/blob:, SVG,
 * malformed or scheme-relative-to-unknown-host URLs) returns false
 * and must render as a plain <img>.
 */
export function canOptimizeImageSrc(
  src: string | null | undefined,
  rawHosts: string | undefined
): boolean {
  if (!src || typeof src !== 'string') return false;
  const value = src.trim();
  if (!value) return false;
  if (/^(data|blob):/i.test(value)) return false;

  // Local path (/uploads, /images, /api/media/...): always fine.
  if (value.startsWith('/') && !value.startsWith('//')) {
    return !/\.svg(\?|#|$)/i.test(value);
  }
  // Bare relative path without a leading slash: next/image rejects it.
  if (!/^(https?:)?\/\//i.test(value)) return false;

  let url: URL;
  try {
    url = new URL(value.startsWith('//') ? `https:${value}` : value);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  // The optimizer refuses SVG unless dangerouslyAllowSVG is set.
  if (/\.svg$/i.test(url.pathname)) return false;

  const protocol = url.protocol === 'http:' ? 'http' : 'https';
  const hostname = url.hostname.toLowerCase();
  return parseImageHosts(rawHosts).some(
    (entry) => entry.protocol === protocol && hostnameMatches(entry.hostname, hostname)
  );
}
