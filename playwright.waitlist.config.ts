import { defineConfig, devices } from "@playwright/test";

/** Separate app process: the standard E2E suite intentionally keeps the old home. */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/waitlist.e2e.ts",
  reporter: "list",
  use: { baseURL: "http://localhost:3017" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev -- --port 3017",
    url: "http://localhost:3017",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { WAITLIST_HOME_ENABLED: "true", WAITLIST_ONLY_MODE: "false" },
  },
});
