import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

const url = new URL(process.env.BROWSER_TEST_URL ?? "http://localhost:3000");
if (
  url.protocol !== "http:" ||
  !["localhost", "127.0.0.1"].includes(url.hostname) ||
  url.username ||
  url.password ||
  url.pathname !== "/" ||
  url.search ||
  url.hash
)
  throw new Error("The public Edge E2E suite requires a local HTTP origin.");

/** Opt-in Edge coverage; CI's default suite keeps its bundled Chromium browser. */
export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: url.origin },
  webServer: {
    ...base.webServer,
    command: `npm run dev -- --port ${url.port || "80"}`,
    url: url.origin,
  },
  projects: [
    { name: "edge", use: { ...devices["Desktop Edge"], channel: "msedge" } },
  ],
});
