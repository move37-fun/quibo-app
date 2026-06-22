import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Trade pages are fully static — the only dynamic bit (lead capture) runs
  // client-side against a stubbed store, so the whole app prerenders.
  reactStrictMode: true,
  // Pin the file-tracing root to this project: a stray lockfile in $HOME
  // otherwise makes Next infer the wrong workspace root.
  outputFileTracingRoot: __dirname,
};

export default nextConfig;

// Enable OpenNext's Cloudflare dev bindings when running `next dev` locally so
// `getCloudflareContext()` works without a full `wrangler` build.
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
initOpenNextCloudflareForDev();
