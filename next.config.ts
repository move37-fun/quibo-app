import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The local Questions preview is also shared via 127.0.0.1. Next dev must
  // accept its HMR origin or the page renders without interactive controls.
  allowedDevOrigins: ["127.0.0.1"],
  // Pin the file-tracing root to this project: a stray lockfile in $HOME
  // otherwise makes Next infer the wrong workspace root.
  outputFileTracingRoot: __dirname,
  // Allow Unsplash images used by Shadcn Studio-generated components/blocks
  // (their registry embeds images.unsplash.com URLs) so next/image doesn't reject them.
  images: {
    remotePatterns: [{ protocol: "https", hostname: "images.unsplash.com" }],
  },
};

export default nextConfig;

// Enable OpenNext's Cloudflare dev bindings when running `next dev` locally so
// `getCloudflareContext()` works without a full `wrangler` build.
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

initOpenNextCloudflareForDev();
