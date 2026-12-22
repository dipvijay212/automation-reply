import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    // Next.js Image Optimization. Set IMAGE_OPTIMIZATION=off where the host or
    // plan doesn't provide it (static export, quota exhausted): images are
    // then served as uploaded, which the admin's upload compression keeps small.
    unoptimized: process.env.IMAGE_OPTIMIZATION === "off",
    // Published product images, served from the private bucket by
    // app/media/product-images. No query strings allowed.
    localPatterns: [{ pathname: "/media/product-images/**", search: "" }],
    // Keep optimized copies briefly so an unpublished product's image stops
    // being served within minutes (the source route also caches for 5 min).
    minimumCacheTTL: 300,
    remotePatterns: [
      // Cloudinary product image storage
      { protocol: "https", hostname: "res.cloudinary.com" },
      // Instagram / Meta CDN media
      { protocol: "https", hostname: "*.cdninstagram.com" },
      { protocol: "https", hostname: "*.fbcdn.net" },
    ],
  },
  async redirects() {
    return [{ source: "/admin", destination: "/admin/dashboard", permanent: false }];
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
