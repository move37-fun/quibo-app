import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

export default defineCloudflareConfig({
  // The trade pages are statically prerendered from the `[slug]` dynamic route
  // with `dynamicParams = false`. On Cloudflare, OpenNext serves prerendered
  // pages through the incremental cache — WITHOUT one, every request is a cache
  // miss and Next refuses to regenerate a `dynamicParams:false` page at runtime,
  // so `/plumber-tax-calculator` (and every other trade) 404s while the static
  // `/` route still renders. The static-assets cache serves the prerendered
  // HTML straight from Workers static assets — no R2/KV/D1 needed, which suits
  // this app (no ISR/revalidation; lead capture is the only dynamic bit and it
  // POSTs to an API route).
  incrementalCache: staticAssetsIncrementalCache,
});
