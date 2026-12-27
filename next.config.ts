import type { NextConfig } from "next";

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
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
      {
        protocol: "http",
        hostname: "**",
      },
    ],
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
