import { defineConfig, devices } from "@playwright/test";

// This suite publishes prompts and deletes its own case. Only point it at a
// disposable seeded target, with a separately supplied admin session and samples.
if (process.env.AI_TEST_E2E_ISOLATED !== "true")
  throw new Error(
    "Set AI_TEST_E2E_ISOLATED=true for a disposable seeded target.",
  );
for (const key of [
  "AI_TEST_E2E_URL",
  "AI_TEST_E2E_STORAGE_STATE",
  "AI_TEST_E2E_BANK_PDF",
  "AI_TEST_E2E_CARD_PDF",
  "AI_TEST_E2E_CIS_PDF",
])
  if (!process.env[key]) throw new Error(`Missing ${key}`);

export default defineConfig({
  testDir: "e2e",
  testMatch: "admin-ai-testing.e2e.ts",
  workers: 1,
  retries: 0,
  timeout: 900_000,
  expect: { timeout: 30_000 },
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.AI_TEST_E2E_URL,
    storageState: process.env.AI_TEST_E2E_STORAGE_STATE,
    trace: "retain-on-failure",
  },
});
