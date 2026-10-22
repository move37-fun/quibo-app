import { chmodSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Own one isolated case and restore the prompt through a saved comparison.
// This authorized check is staging-only; it never targets production.
if (process.env.AI_TEST_E2E_TARGET !== "staging")
  throw new Error(
    "Set AI_TEST_E2E_TARGET=staging for the authorized staging check.",
  );
for (const key of [
  "AI_TEST_E2E_URL",
  "AI_TEST_E2E_STORAGE_STATE",
  "AI_TEST_E2E_BANK_PDF",
  "AI_TEST_E2E_CARD_PDF",
  "AI_TEST_E2E_CIS_PDF",
])
  if (!process.env[key]) throw new Error(`Missing ${key}`);
if (
  !["localhost", "127.0.0.1", "staging.quibo.co.uk"].includes(
    new URL(process.env.AI_TEST_E2E_URL as string).hostname,
  )
)
  throw new Error("Only staging or its local development host is supported.");

// These traces can retain admin cookies; keep them out of shareable public test artifacts.
const outputDir = resolve(".superpowers/browser-testing/admin-ai-results");
process.umask(0o077);
mkdirSync(outputDir, { recursive: true, mode: 0o700 });
chmodSync(outputDir, 0o700);

export default defineConfig({
  testDir: "e2e",
  testMatch: "admin-ai-testing.e2e.ts",
  workers: 1,
  retries: 0,
  timeout: 900_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  outputDir,
  use: {
    ...devices["Desktop Chrome"],
    ...(process.env.BROWSER_CHANNEL === "msedge"
      ? { channel: "msedge" as const }
      : {}),
    baseURL: process.env.AI_TEST_E2E_URL,
    storageState: process.env.AI_TEST_E2E_STORAGE_STATE,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
