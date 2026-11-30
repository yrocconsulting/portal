import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page depends on the signed-in user, so pages render per request (no prerendering).
  // Client sheet uploads (.xlsx) can be a few MB.
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
  // Client reports are also shown at yrocconsulting.com/reports/ (the website fetches /r/<token>), so its
  // fonts load from here cross-origin.
  async headers() {
    return [{ source: "/_next/static/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
