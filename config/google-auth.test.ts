import { afterEach, describe, expect, it, vi } from "vitest";

// GOOGLE_AUTH_ENABLED is a module-level constant computed once from readEnv, so
// driving it needs a fresh module registry per test via dynamic import — same
// shape as config/auth-surface.test.ts.
const state = vi.hoisted(() => ({ google: undefined as string | undefined }));

vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "GOOGLE_AUTH_ENABLED" ? state.google : undefined,
}));

afterEach(() => {
  state.google = undefined;
  vi.resetModules();
});

async function googleEnabled(): Promise<boolean> {
  const { GOOGLE_AUTH_ENABLED } = await import("./google-auth");
  return GOOGLE_AUTH_ENABLED;
}

describe("GOOGLE_AUTH_ENABLED", () => {
  // Default-closed is the property that matters: the button must not render
  // until BOTH consoles (Google Cloud OAuth client + the Supabase provider) are
  // configured, or it dead-ends on "provider is not enabled".
  it("is off when unset", async () => {
    expect(await googleEnabled()).toBe(false);
  });

  it('is on only for the exact string "true"', async () => {
    state.google = "true";
    expect(await googleEnabled()).toBe(true);
  });

  // Guards the classic env-var footgun: a var set to "false", "1" or "TRUE"
  // must not light a surface whose precondition is console work.
  it.each(["false", "TRUE", "1", "yes", ""])(
    "stays off for the near-miss value %o",
    async (value) => {
      state.google = value;
      expect(await googleEnabled()).toBe(false);
    },
  );
});
