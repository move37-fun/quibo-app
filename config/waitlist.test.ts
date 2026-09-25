import { afterEach, describe, expect, it, vi } from "vitest";
import { waitlistHomepageEnabled, waitlistOnlyMode } from "./waitlist";

afterEach(() => vi.unstubAllEnvs());

describe("waitlist environment switches", () => {
  it("forces the waitlist home when production-only mode is set by itself", () => {
    vi.stubEnv("WAITLIST_HOME_ENABLED", "false");
    vi.stubEnv("WAITLIST_ONLY_MODE", "true");
    expect(waitlistOnlyMode()).toBe(true);
    expect(waitlistHomepageEnabled()).toBe(true);
  });
});
