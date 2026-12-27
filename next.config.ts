import type { NextConfig } from "next";

/**
 * Remote image allowlist for the Next.js image optimizer.
 *
 * Previously this was `**` for both http and https, which turns the
 * optimizer into an open image proxy for any host on the internet.
 * Now the allowed hosts come from the IMAGE_HOSTS environment
 * variable (comma-separated), e.g.:
 *
 *   IMAGE_HOSTS=cdn.example.com,*.example.com,http://legacy.example.com
 *
 * - Bare hostnames and `*.domain` wildcards are allowed over https.
 * - Prefix an entry with `http://` to allow plain http for that one
 *   host only (legacy image sources); https is the default.
 * - Setting IMAGE_HOSTS replaces the defaults below entirely; set it
 *   to an empty value for local images only (/uploads, /images need
 *   no remote pattern). `IMAGE_HOSTS=**,http://**` restores the old
 *   allow-everything behaviour as an explicit operator choice.
 * - When IMAGE_HOSTS is unset, the defaults are the external hosts
 *   this catalogue was imported from (see data/*-import.json source
 *   hosts), so existing product images hotlinked from them keep
 *   working. Any other external image URL stored in the database
 *   (admin-pasted product/banner/logo URLs) must be added via
 *   IMAGE_HOSTS or next/image will refuse to render it.
 *
 * Changing IMAGE_HOSTS requires a server restart (config is read at
 * startup, like every Next.js config value).
 */
const DEFAULT_IMAGE_HOSTS = [
  "www.startech.com.bd",
  "startech.com.bd",
  "www.digitalshopbd.com",
  "digitalshopbd.com",
  "www.camcornerbd.com",
  "camcornerbd.com",
];

type RemotePattern = { protocol: "http" | "https"; hostname: string };

function imageRemotePatterns(): RemotePattern[] {
  const raw = process.env.IMAGE_HOSTS;
  const entries =
    raw === undefined
      ? DEFAULT_IMAGE_HOSTS
      : raw.split(",").map((entry) => entry.trim()).filter(Boolean);

  const patterns: RemotePattern[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    let protocol: "http" | "https" = "https";
    let hostname = entry.toLowerCase();
    if (hostname.startsWith("http://")) {
      protocol = "http";
      hostname = hostname.slice("http://".length);
    } else if (hostname.startsWith("https://")) {
      hostname = hostname.slice("https://".length);
    }
    // Tolerate a pasted URL: drop any path/port, keep the host.
    hostname = hostname.split("/")[0].split(":")[0];
    if (!hostname) continue;
    const key = `${protocol}://${hostname}`;
    if (seen.has(key)) continue;
    seen.add(key);
    patterns.push({ protocol, hostname });
  }
  return patterns;
}

const nextConfig: NextConfig = {
  reactStrictMode: false,
  // @react-pdf/renderer is server-only (API routes via src/lib/pdf/server.ts;
  // no client component imports it). Keep it out of the server bundle and
  // require it from node_modules at runtime instead.
  serverExternalPackages: ["@react-pdf/renderer"],
  compress: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  compiler: {
    removeConsole:
      process.env.NODE_ENV === "production" ? { exclude: ["error", "warn"] } : false,
  },
  images: {
    minimumCacheTTL: 86400,
    // WebP only: AVIF encoding takes seconds per variant on a laptop CPU
    // (first hit in dev / after cache clear) for a small size saving.
    formats: ["image/webp"],
    // Fewer width variants = fewer optimizer cache misses. 1600 fills the
    // 1200->1920 jump (offer cover/popup on retina picked a full 1920 encode);
    // 160/480 match brand-logo/cart thumbs at 2x and product cards at 2x
    // (were rounding up to 256/640). Variants are only encoded on demand.
    deviceSizes: [640, 828, 1080, 1200, 1600, 1920],
    imageSizes: [64, 96, 128, 160, 256, 384, 480],
    // Env-configurable allowlist; see imageRemotePatterns above.
    remotePatterns: imageRemotePatterns(),
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    },
    optimizePackageImports: ["lucide-react"],
    staleTimes: { dynamic: 30, static: 180 },
  },
  async headers() {
    const immutable = [
      { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
    ];
    return [{source:"/:path*",headers:[{key:"X-Content-Type-Options",value:"nosniff"},{key:"X-Frame-Options",value:"SAMEORIGIN"},{key:"Referrer-Policy",value:"strict-origin-when-cross-origin"},{key:"Permissions-Policy",value:"camera=(), microphone=(), geolocation=()"}]},
      { source: "/uploads/:path*", headers: immutable },
      { source: "/images/:path*", headers: immutable },
    ];
  },
};

export default nextConfig;
