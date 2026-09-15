import { afterEach, describe, expect, it, vi } from "vitest";

describe("TOKEN_JOURNEY_STEPPED", () => {
  afterEach(() => {
    vi.resetModules();
    delete process.env.TOKEN_JOURNEY_STEPPED;
  });

  it("is false when the variable is unset", async () => {
    const mod = await import("./token-journey");
    expect(mod.TOKEN_JOURNEY_STEPPED).toBe(false);
  });

  it("is false for any value other than the exact string true", async () => {
    process.env.TOKEN_JOURNEY_STEPPED = "1";
    const mod = await import("./token-journey");
    expect(mod.TOKEN_JOURNEY_STEPPED).toBe(false);
  });

  it("is true only for the exact string true", async () => {
    process.env.TOKEN_JOURNEY_STEPPED = "true";
    const mod = await import("./token-journey");
    expect(mod.TOKEN_JOURNEY_STEPPED).toBe(true);
  });
});
