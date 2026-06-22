import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({
  // No incremental cache / queue needed yet — the app is static + a stubbed
  // client-side lead store. Add R2/D1/KV bindings here when persistence lands.
});
