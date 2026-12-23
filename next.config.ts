import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: false,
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
    // Fewer width variants = fewer optimizer cache misses.
    deviceSizes: [640, 828, 1080, 1200, 1920],
    imageSizes: [64, 96, 128, 256, 384],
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
    return [
      { source: "/uploads/:path*", headers: immutable },
      { source: "/images/:path*", headers: immutable },
    ];
  },
};

export default nextConfig;
