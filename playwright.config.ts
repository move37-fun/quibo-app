import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright E2E config — browser-level smoke tests (Chromium only).
 *
 * The tests deliberately run with NO Supabase env, so the app uses its in-memory
 * store stubs and the static `config/trades.ts` content fallback (see
 * lib/content/store.ts / lib/supabase/server.ts). That keeps E2E hermetic — no
 * database, no secrets — which is why `webServer.env` is left empty below.
 *
 * Test files are named `*.e2e.ts` (not `*.spec.ts`/`*.test.ts`) so Vitest's default
 * include never picks them up — the two runners stay fully separate.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  testIgnore: ["**/admin-ai-testing.e2e.ts", "**/admin-navigation.e2e.ts"],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["html", { open: "never" }], ["list"]] : "list",

  use: {
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  // Boot the app itself. `next dev` needs no prior build and, with no Supabase env,
  // falls back to in-memory stubs + config trades. First compile can be slow, so the
  // startup timeout is generous. Locally we reuse an already-running dev server.
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {},
  },
});
