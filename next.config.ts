import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.WORKERS_BUILD === "1" || process.env.WORKERS_CI === "1"
    ? { output: "export" as const, images: { unoptimized: true } }
    : { cacheComponents: true, partialPrefetching: true }),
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
