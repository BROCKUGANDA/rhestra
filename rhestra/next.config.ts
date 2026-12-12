import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // This app dir is the workspace root (repo root has unrelated lockfiles
  // that make Next's inference warn and risk tracing the wrong tree in
  // Docker). process.cwd() is the app dir in both local and image runs.
  outputFileTracingRoot: process.cwd(),
  // RHESTRA runs as a single-origin application: pages, API and the SSE feed
  // are all served from the same port, same as the protocol design intends.
  devIndicators: false,
  poweredByHeader: false,
  compress: true,
  productionBrowserSourceMaps: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
