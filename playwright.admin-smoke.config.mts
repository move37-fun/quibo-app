import { chmodSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { loadTestingTarget } from "./scripts/browser-testing/config.mjs";

const target = loadTestingTarget();
const outputDir = resolve(".superpowers/browser-testing/admin-smoke-results");
// Authenticated traces contain cookies and private data. Protect files from creation.
process.umask(0o077);
mkdirSync(outputDir, { recursive: true, mode: 0o700 });
chmodSync(outputDir, 0o700);

/** Read-only admin navigation; requires browser:admin for this exact origin first. */
export default defineConfig({
  testDir: "e2e",
  testMatch: "admin-navigation.e2e.ts",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: "list",
  outputDir,
  use: {
    ...devices["Desktop Edge"],
    channel: "msedge",
    baseURL: target.origin,
    storageState: target.statePath,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
