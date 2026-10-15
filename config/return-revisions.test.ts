import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});
it("keeps revisions closed unless explicitly enabled", async () => {
  vi.stubEnv("RETURN_REVISIONS_ENABLED", "");
  expect((await import("./return-revisions")).RETURN_REVISIONS_ENABLED).toBe(
    false,
  );
});
it("opens only for the exact true value", async () => {
  vi.stubEnv("RETURN_REVISIONS_ENABLED", "true");
  expect((await import("./return-revisions")).RETURN_REVISIONS_ENABLED).toBe(
    true,
  );
});
